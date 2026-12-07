import type { MailAlert } from '@chatmail/core';
import { isTauri } from './backend/tauri.ts';

/**
 * Desktop notifications for new mail. In the app they go through the Tauri notification
 * plugin; in the browser (demo mode) through the Web Notifications API. Everything stays on
 * the device: the text is handed to the operating system and nowhere else.
 */

let allowed: Promise<boolean> | undefined;

/** Asks for permission once. In the browser this must run inside a click or key press. */
export function allowNotifications(): Promise<boolean> {
  allowed ??= (async () => {
    try {
      if (isTauri()) {
        const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
        return (await isPermissionGranted()) || (await requestPermission()) === 'granted';
      }
      if (typeof Notification === 'undefined' || Notification.permission === 'denied') return false;
      return Notification.permission === 'granted' || (await Notification.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  })();
  return allowed;
}

/** Whether the browser still has to ask, which needs a user gesture. */
export function needsAsking(): boolean {
  return !isTauri() && typeof Notification !== 'undefined' && Notification.permission === 'default' && !allowed;
}

/**
 * Shows the alerts. `onOpen` runs when one is clicked; the desktop plugin can't report clicks
 * yet, so there a click just brings the app forward where the operating system does that.
 */
export async function showAlerts(alerts: MailAlert[], onOpen: (conversationKey: string | undefined) => void): Promise<void> {
  if (!(await allowNotifications())) return;
  if (isTauri()) {
    const { sendNotification } = await import('@tauri-apps/plugin-notification');
    for (const a of alerts) sendNotification({ title: a.title, body: a.body });
    return;
  }
  for (const a of alerts) {
    const n = new Notification(a.title, { body: a.body, icon: '/favicon.svg', ...(a.conversationKey ? { tag: a.conversationKey } : {}) });
    n.onclick = () => {
      window.focus();
      onOpen(a.conversationKey);
      n.close();
    };
  }
}
