const listeners = new Set();

export function showToast(message, type = 'success', duration = 3000, action = null) {
  listeners.forEach((listener) => listener({ message, type, duration, action }));
}

showToast.success = (message, duration = 3000, action = null) =>
  showToast(message, 'success', duration, action);
showToast.error = (message, duration = 3000, action = null) =>
  showToast(message, 'error', duration, action);
showToast.info = (message, duration = 3000, action = null) =>
  showToast(message, 'info', duration, action);
showToast.warn = (message, duration = 3000, action = null) =>
  showToast(message, 'warn', duration, action);

export function subscribeToast(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
