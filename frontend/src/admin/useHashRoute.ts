import { useSyncExternalStore } from 'react';

export const ADMIN_PAGES = ['today', 'orders', 'reports', 'menu', 'groups', 'shop', 'staff', 'audit'] as const;
export type AdminPage = (typeof ADMIN_PAGES)[number];

/** `#/staff` is the staff page. Anything unknown, or nothing, is the Today page. */
export function pageFromHash(hash: string): AdminPage {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return (ADMIN_PAGES as readonly string[]).includes(name ?? '') ? (name as AdminPage) : 'today';
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** The admin page named in the address. Plain links, back and forward work, and there is no router to load. */
export function useAdminPage(): AdminPage {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  return pageFromHash(hash);
}
