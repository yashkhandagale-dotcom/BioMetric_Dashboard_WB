let revision = 0;
const listeners = new Set<() => void>();

export function getPayableDaysRevision() {
  return revision;
}

export function subscribeToPayableDays(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function invalidatePayableDays() {
  revision += 1;
  listeners.forEach((listener) => listener());
}
