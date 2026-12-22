// src/features/git/core/virtual/consent.ts
// Prompts the user before falling back to app-private virtual git storage.

import { useNotificationStore } from '@/store/notificationStore';
import { isSharedStorage, virtualApproved, virtualDeclined } from './state';

/**
 * Ask user (notification actions) whether to use virtual gitdir on app storage.
 * Returns true if user taps "Use Virtual Git".
 */
export function askVirtualGitConsent(cwd: string, reason?: string): Promise<boolean> {
  if (!isSharedStorage(cwd)) return Promise.resolve(false);
  if (virtualApproved.has(cwd)) return Promise.resolve(true);
  if (virtualDeclined.has(cwd)) return Promise.resolve(false);

  return new Promise((resolve) => {
    const notif = useNotificationStore.getState();
    const id = notif.addNotification({
      type: 'confirmation',
      title: 'Storage Permission',
      source: 'Git',
      message:
        reason ||
        'Git cannot write .git on this shared storage path. Use a virtual git directory inside app storage instead?',
      actions: [
        {
          label: 'Use Virtual Git',
          variant: 'type1',
          onClick: () => {
            notif.removeNotification(id);
            virtualApproved.add(cwd);
            virtualDeclined.delete(cwd);
            resolve(true);
          },
        },
        {
          label: 'Not Now',
          variant: 'type2',
          onClick: () => {
            notif.removeNotification(id);
            virtualDeclined.add(cwd);
            resolve(false);
          },
        },
      ],
    });
  });
}
