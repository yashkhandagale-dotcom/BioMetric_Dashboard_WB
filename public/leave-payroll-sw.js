self.addEventListener('push', event => {
  const { body, path, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification('Payroll cutoff today', { body, tag, data: path }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = event.notification.data;
  if (['/leave/attendance', '/leave/approvals', '/leave/admin/reports/payable-days'].includes(path)) {
    event.waitUntil(self.clients.openWindow(path));
  }
});
