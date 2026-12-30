import { ADMINISTRATIVE_EMPLOYEE_CODE } from '../adminAccount';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cache } from 'react';

// Shared read helpers backing both app/api/leave/departments (existing,
// refactored to call getDepartmentsWithManagers below instead of
// inlining the same query) and the new Organization Management page /
// app/api/leave/organization route. Kept in one place so "which manager
// owns this department" is computed exactly once, not twice with a risk
// of the two copies drifting.
//
// No `teams` concept here by design — see lib/attendanceExceptions.ts's
// header comment for why. Department is the only grouping; "Team" in the
// original requirement doc maps onto Department everywhere in this app.

export type DepartmentWithManager = {
  department: string;
  managerId: string | null;
  managerName: string | null;
  // The department's current lead, derived from its role='employee'
  // members' reporting_lead_id (there is no per-department column — bulk
  // assign fans the value out to each employee). leadId is set only when
  // EVERY such member has the same lead; leadMixed is true when members
  // disagree (different leads, or some unassigned) so the UI can say so.
  leadId: string | null;
  leadName: string | null;
  leadMixed: boolean;
};

export async function getDepartmentsWithManagers(
  supabase: SupabaseClient
): Promise<{ departments: DepartmentWithManager[]; error: string | null }> {
  const { data: employeeRows, error: empError } = await supabase
    .from('employees')
    .select('department, role, reporting_lead_id, full_name, employee_code, is_deleted')
    .eq('is_deleted', false)
    .neq('employment_status', 'exited')
    .order('department');
  if (empError) return { departments: [], error: empError.message };

  // Per-department lead, computed over the same rows bulk_assign_lead writes
  // to (role = 'employee'), so what's shown matches what was saved.
  const leadIdsByDept = new Map<string, (string | null)[]>();
  for (const e of employeeRows ?? []) {
    if ((e as any).is_deleted) continue;
    const name = (e.full_name || '').trim();
    const code = (e.employee_code || '').trim();
    if (code === ADMINISTRATIVE_EMPLOYEE_CODE) continue;
    if (!name || name.toLowerCase() === code.toLowerCase() || !/[a-zA-Z]/.test(name)) continue;
    if (!e.department || e.role !== 'employee') continue;
    const list = leadIdsByDept.get(e.department) ?? [];
    list.push(e.reporting_lead_id ?? null);
    leadIdsByDept.set(e.department, list);
  }
  const allLeadIds = Array.from(
    new Set(Array.from(leadIdsByDept.values()).flat().filter((id): id is string => !!id))
  );
  let leadNames: Record<string, string> = {};
  if (allLeadIds.length > 0) {
    const { data: leadRows } = await supabase.from('employees').select('id, full_name').in('id', allLeadIds);
    leadNames = Object.fromEntries((leadRows ?? []).map((l) => [l.id, l.full_name]));
  }

  const departmentNames = Array.from(
    new Set((employeeRows ?? []).map((e) => e.department).filter((d): d is string => !!d))
  ).sort((a, b) => a.localeCompare(b));

  const { data: managerRows, error: mgrError } = await supabase
    .from('department_managers')
    .select('department, manager_id');
  if (mgrError) return { departments: [], error: mgrError.message };

  const managerIdByDept = new Map((managerRows ?? []).map((r) => [r.department, r.manager_id] as const));
  for (const r of managerRows ?? []) {
    if (r.department && !departmentNames.includes(r.department)) {
      departmentNames.push(r.department);
    }
  }
  departmentNames.sort((a, b) => a.localeCompare(b));

  const managerIds = Array.from(new Set([...managerIdByDept.values()].filter((id): id is string => !!id)));
  let managerNames: Record<string, string> = {};
  if (managerIds.length > 0) {
    const { data: managers } = await supabase.from('employees').select('id, full_name').in('id', managerIds);
    managerNames = Object.fromEntries((managers ?? []).map((m) => [m.id, m.full_name]));
  }

  return {
    departments: departmentNames.map((department) => {
      const managerId = managerIdByDept.get(department) ?? null;
      const leadValues = leadIdsByDept.get(department) ?? [];
      const distinct = new Set(leadValues);
      const leadId = distinct.size === 1 ? [...distinct][0] : null;
      // "Mixed" = members disagree. All-unassigned (a single null) is not mixed.
      const leadMixed = distinct.size > 1;
      return {
        department,
        managerId,
        managerName: managerId ? managerNames[managerId] ?? null : null,
        leadId,
        leadName: leadId ? leadNames[leadId] ?? null : null,
        leadMixed,
      };
    }),
    error: null,
  };
}

export type ManagerSummary = {
  id: string;
  employeeCode: string;
  fullName: string;
  managedDepartments: string[];
  reportingManagerId: string | null;
  reportingManagerName: string | null;
};

// The single lookup every manager-scoped read/write should use — approvals
// queue, the read-only /leave/team view, and the manager's filtered Team
// Dashboard all need "which employees does this manager effectively
// manage", and per the design already established on the admin grid (see
// app/leave/admin/page.tsx's `effectiveManagerId` — "the auto-updated
// everywhere hierarchy is entirely driven off department_managers"), that
// answer is: every role='employee'/'lead' member of a department this
// manager owns in `department_managers`. NOT `employees.reporting_manager_id`
// — that column is for a *manager's own* reporting chain (who they report
// to), not for who reports to them; using it for scoping was the bug that
// made a freshly-assigned department manager see an empty approval queue
// and an empty team dashboard despite the assignment existing.
// Recursive Manager Hierarchy Resolution:
// Head Manager -> Subordinate Managers -> Subordinate Teams / Employees.
// Traverses reporting_manager_id chains recursively to collect all managers,
// their assigned departments from department_managers, and all employees/leads
// within those departments or reporting to any manager/lead in the subtree.
export const getManagedEmployeeIds = cache(async function getManagedEmployeeIds(
  supabase: SupabaseClient,
  managerId: string
): Promise<{ employeeIds: string[]; departments: string[]; error: string | null }> {
  // 1. Recursively find all managers/leads in this manager's subtree
  const allSubtreeManagerIds = new Set<string>([managerId]);
  let currentLevel = [managerId];
  const visited = new Set<string>([managerId]);

  while (currentLevel.length > 0) {
    const { data: subRows, error: subError } = await supabase
      .from('employees')
      .select('id')
      .in('reporting_manager_id', currentLevel);

    if (subError) {
      return { employeeIds: [], departments: [], error: subError.message };
    }

    const nextLevel: string[] = [];
    for (const r of subRows ?? []) {
      if (!visited.has(r.id)) {
        visited.add(r.id);
        allSubtreeManagerIds.add(r.id);
        nextLevel.push(r.id);
      }
    }
    currentLevel = nextLevel;
  }

  const managerIdList = Array.from(allSubtreeManagerIds);

  // 2. Fetch all departments managed by ANY manager in this subtree
  const { data: deptRows, error: deptError } = await supabase
    .from('department_managers')
    .select('department')
    .in('manager_id', managerIdList);

  if (deptError) {
    return { employeeIds: [], departments: [], error: deptError.message };
  }

  const departments = Array.from(
    new Set((deptRows ?? []).map((d) => d.department).filter((d): d is string => !!d))
  ).sort((a, b) => a.localeCompare(b));

  const employeeIdSet = new Set<string>();

  // 3. Include all role='employee'/'lead' members belonging to those managed departments
  if (departments.length > 0) {
    const { data: empRows, error: empError } = await supabase
      .from('employees')
      .select('id')
      .in('department', departments)
      .in('role', ['employee', 'lead']);

    if (empError) {
      return { employeeIds: [], departments, error: empError.message };
    }
    for (const e of empRows ?? []) {
      employeeIdSet.add(e.id);
    }
  }

  // 4. Also include direct reports to any manager/lead in the subtree (via reporting_manager_id or reporting_lead_id)
  const { data: directReports, error: dirError } = await supabase
    .from('employees')
    .select('id')
    .or(`reporting_manager_id.in.(${managerIdList.join(',')}),reporting_lead_id.in.(${managerIdList.join(',')})`);

  if (!dirError && directReports) {
    for (const r of directReports) {
      if (r.id !== managerId) {
        employeeIdSet.add(r.id);
      }
    }
  }

  return {
    employeeIds: Array.from(employeeIdSet),
    departments,
    error: null,
  };
});

// Resolves the ONE person who should approve/be notified about a given
// employee's leave, per the routing rule: a department's manager
// (department_managers) is the approver whenever one is assigned; a lead
// (employees.reporting_lead_id) only steps in when the employee's
// department currently has no manager. A lead is therefore optional per
// team — not every team needs one — while a manager, when present,
// always takes precedence over a lead for approval purposes.
//
// This is the single source of truth for "who approves this employee's
// leave" — app/api/leave/approvals/[id]/approve|reject and
// notifyLeaveEvent.ts both call this instead of reading
// employees.reporting_manager_id directly, which is NOT an employee's
// manager (see getManagedEmployeeIds's comment above) and was the root
// cause of managers/leads being unable to approve requests that the
// approvals queue (correctly, via department_managers) showed them.
export async function getEffectiveApproverId(
  supabase: SupabaseClient,
  employeeRow: { department: string | null; reporting_lead_id?: string | null }
): Promise<{ approverId: string | null; via: 'manager' | 'lead' | null }> {
  if (employeeRow.department) {
    const { data } = await supabase
      .from('department_managers')
      .select('manager_id, manager:employees!department_managers_manager_id_fkey(employment_status, is_deleted)')
      .eq('department', employeeRow.department)
      .maybeSingle();
    const mgr = Array.isArray(data?.manager) ? data.manager[0] : data?.manager;
    if (data?.manager_id && !mgr?.is_deleted && mgr?.employment_status !== 'exited') {
      return { approverId: data.manager_id, via: 'manager' };
    }
  }
  if (employeeRow.reporting_lead_id) {
    return { approverId: employeeRow.reporting_lead_id, via: 'lead' };
  }
  return { approverId: null, via: null };
}

export type LeadSummary = {
  id: string;
  employeeCode: string;
  fullName: string;
  managedEmployeeCount: number;
  reportingManagerId: string | null;
  reportingManagerName: string | null;
};

export type ReportingHierarchy = {
  managers: ManagerSummary[];
  leads: LeadSummary[];
};

export async function getReportingHierarchy(
  supabase: SupabaseClient
): Promise<{ hierarchy: ReportingHierarchy | null; error: string | null }> {
  const [
    { data: managerRows, error: managerError },
    { data: leadRows, error: leadError },
    { data: deptManagers, error: deptError },
    { data: allEmployees, error: allError },
    { data: reportingTargets, error: targetsError },
  ] = await Promise.all([
    supabase.from('employees').select('id, employee_code, full_name, reporting_manager_id').eq('role', 'manager').eq('is_deleted', false).neq('employment_status', 'exited'),
    supabase.from('employees').select('id, employee_code, full_name, reporting_manager_id').eq('role', 'lead').eq('is_deleted', false).neq('employment_status', 'exited'),
    supabase.from('department_managers').select('department, manager_id'),
    supabase.from('employees').select('id, reporting_lead_id, full_name, employee_code').eq('role', 'employee').eq('is_deleted', false).neq('employment_status', 'exited'),
    supabase.from('employees').select('id, full_name, employee_code').eq('is_deleted', false).neq('employment_status', 'exited'),
  ]);

  const firstError = managerError || leadError || deptError || allError || targetsError;
  if (firstError) return { hierarchy: null, error: firstError.message };

  const validManagerRows = (managerRows ?? []).filter((m) => {
    const name = (m.full_name || '').trim();
    const code = (m.employee_code || '').trim();
    return name && name.toLowerCase() !== code.toLowerCase() && /[a-zA-Z]/.test(name);
  });

  const validLeadRows = (leadRows ?? []).filter((l) => {
    const name = (l.full_name || '').trim();
    const code = (l.employee_code || '').trim();
    return name && name.toLowerCase() !== code.toLowerCase() && /[a-zA-Z]/.test(name);
  });

  const validAllEmployees = (allEmployees ?? []).filter((e) => {
    const name = (e.full_name || '').trim();
    const code = (e.employee_code || '').trim();
    if (code === ADMINISTRATIVE_EMPLOYEE_CODE) return false;
    return name && name.toLowerCase() !== code.toLowerCase() && /[a-zA-Z]/.test(name);
  });

  const departmentsByManagerId = new Map<string, string[]>();
  for (const d of deptManagers ?? []) {
    if (!d.manager_id) continue;
    const list = departmentsByManagerId.get(d.manager_id) ?? [];
    list.push(d.department);
    departmentsByManagerId.set(d.manager_id, list);
  }

  const namesById = new Map((reportingTargets ?? []).map((e) => [e.id, e.full_name]));

  const managers: ManagerSummary[] = validManagerRows.map((m) => ({
    id: m.id,
    employeeCode: m.employee_code,
    fullName: m.full_name,
    managedDepartments: departmentsByManagerId.get(m.id) ?? [],
    reportingManagerId: m.reporting_manager_id,
    reportingManagerName: m.reporting_manager_id ? namesById.get(m.reporting_manager_id) ?? null : null,
  }));

  const leadCounts = new Map<string, number>();
  for (const e of validAllEmployees) {
    if (!e.reporting_lead_id) continue;
    leadCounts.set(e.reporting_lead_id, (leadCounts.get(e.reporting_lead_id) ?? 0) + 1);
  }

  const leads: LeadSummary[] = validLeadRows.map((t) => ({
    id: t.id,
    employeeCode: t.employee_code,
    fullName: t.full_name,
    managedEmployeeCount: leadCounts.get(t.id) ?? 0,
    reportingManagerId: t.reporting_manager_id,
    reportingManagerName: t.reporting_manager_id ? namesById.get(t.reporting_manager_id) ?? null : null,
  }));

  return { hierarchy: { managers, leads }, error: null };
}

// ── Org tree ──────────────────────────────────────────────────────────────
// The flat `managers` + `leads` lists above are what the assignment tables
// on the Organization page edit (each row needs its own dropdown), but they
// don't show WHO reports to WHOM — that's why the page felt like two
// unrelated tables instead of one organization chart. This builds an actual
// nested tree instead.
//
// It deliberately does NOT hardcode "CEO / CTO / Delivery Head / Project
// Manager" as separate roles. Those titles don't need their own `role`
// value or column: `employees.role` already only needs to answer "who
// approves this person's leave" (employee → lead → manager → hr), and
// `reporting_manager_id` already accepts ANY employee as a target (see the
// note in app/api/leave/organization/route.ts's POST handler) — so a
// manager-role row can report to another manager-role row, any number of
// levels deep, which is exactly how CEO → CTO → Delivery Head → Project
// Manager → (department) Manager chains are represented here: they're all
// `role = 'manager'`, distinguished only by where they sit in the
// reporting_manager_id chain and what they're each called (full_name /
// designation), not by a separate enum value per title.
export type OrgTreeNode = {
  id: string;
  employeeCode: string;
  fullName: string;
  role: string;
  department: string | null;
  children: OrgTreeNode[];
};

export async function getOrgTree(
  supabase: SupabaseClient
): Promise<{ roots: OrgTreeNode[]; unassignedCount: number; error: string | null }> {
  const { data: rows, error } = await supabase
    .from('employees')
    .select('id, employee_code, full_name, role, department, reporting_manager_id, reporting_lead_id, is_deleted')
    .eq('is_deleted', false)
    .neq('employment_status', 'exited')
    .order('full_name');
  if (error) return { roots: [], unassignedCount: 0, error: error.message };

  // Filter out ghost entries (blank name, pure numbers, or name equals code)
  const validRows = (rows ?? []).filter((r) => {
    if ((r as any).is_deleted) return false;
    const name = (r.full_name || '').trim();
    const code = (r.employee_code || '').trim();
    if (code === ADMINISTRATIVE_EMPLOYEE_CODE) return false;
    if (!name || name.toLowerCase() === code.toLowerCase() || !/[a-zA-Z]/.test(name)) return false;
    return true;
  });

  // Pull department -> manager assignment so we can treat a department's
  // assigned manager as the effective parent for employees who don't
  // have an explicit reporting_lead_id set. This ensures the org chart
  // reflects department assignments (the "team" concept) even when the
  // per-employee reporting fields are unset.
  const { data: deptManagerRows } = await supabase.from('department_managers').select('department, manager_id');
  const deptManagerByDept = new Map((deptManagerRows ?? []).map((r) => [r.department, r.manager_id ? String(r.manager_id) : null] as const));

  const nodesById = new Map<string, OrgTreeNode>();
  for (const r of validRows) {
    const idStr = String(r.id);
    nodesById.set(idStr, {
      id: idStr,
      employeeCode: r.employee_code,
      fullName: r.full_name,
      role: r.role,
      department: r.department,
      children: [],
    });
  }

  // Parent for role='employee' rows is their lead (reporting_lead_id);
  // for everyone else (lead/manager/hr) it's reporting_manager_id — an
  // employee's leave chain climbs lead → manager → hr, so the tree should
  // mirror that, not force every row through the same column.
  const roots: OrgTreeNode[] = [];
  let unassignedCount = 0;

  // Manager-first construction:
  // 1) Build manager-only tree using reporting_manager_id (managers can nest under managers).
  // 2) Attach all non-manager rows (leads/employees/hr) to their department's assigned manager when present.
  const managerIds = new Set<string>();
  for (const r of validRows) if (r.role === 'manager') managerIds.add(String(r.id));

  // Attach managers under their reporting_manager_id if that target is also a manager.
  for (const r of validRows) {
    if (r.role !== 'manager') continue;
    const idStr = String(r.id);
    const node = nodesById.get(idStr)!;
    const parentIdStr = r.reporting_manager_id ? String(r.reporting_manager_id) : null;
    if (parentIdStr && managerIds.has(parentIdStr) && nodesById.has(parentIdStr)) {
      const parentNode = nodesById.get(parentIdStr)!;
      parentNode.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Now attach non-manager rows to their department's manager when possible.
  for (const r of validRows) {
    if (r.role === 'manager') continue;
    const idStr = String(r.id);
    const node = nodesById.get(idStr)!;
    const deptMgrId = deptManagerByDept.get(r.department ?? '') ?? null;
    if (deptMgrId && nodesById.has(String(deptMgrId))) {
      const mgrNode = nodesById.get(String(deptMgrId))!;
      mgrNode.children.push(node);
    } else {
      roots.push(node);
      if (r.role === 'employee') unassignedCount += 1;
    }
  }

  const sortChildren = (n: OrgTreeNode) => {
    n.children.sort((a, b) => a.fullName.localeCompare(b.fullName));
    n.children.forEach(sortChildren);
  };
  roots.sort((a, b) => a.fullName.localeCompare(b.fullName));
  roots.forEach(sortChildren);

  return { roots, unassignedCount, error: null };
}
