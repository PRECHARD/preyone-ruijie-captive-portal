/**
 * Desktop notifications for the admin console.
 *
 * Uses the browser Notification API, which Windows renders as a native toast
 * (Chrome/Edge) while the console tab is open. No service worker is involved,
 * so this is deliberately best-effort: unsupported or blocked environments
 * simply get no toast.
 */

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!notificationsSupported()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

export function notifyDesktop(title: string, body?: string): void {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: '/favicon-96x96.png',
      tag: `${title}|${body || ''}`,
    });
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}
