import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { logoutStaff } from '../api/staff';
import { useSessionStore } from '../staff/sessionStore';
import { AuditPage } from './AuditPage';
import { ChangePassword } from './ChangePassword';
import { GroupsPage } from './GroupsPage';
import { MenuPage } from './MenuPage';
import { OrdersPage } from './OrdersPage';
import { ReportsPage } from './ReportsPage';
import { ShopPage } from './ShopPage';
import { StaffPage } from './StaffPage';
import { TodayPage } from './TodayPage';
import { ADMIN_PAGES, useAdminPage, type AdminPage } from './useHashRoute';

const LABELS: Record<AdminPage, string> = { today: 'Today', orders: 'Orders', reports: 'Reports', menu: 'Menu', groups: 'Groups & prices', shop: 'Hours', staff: 'Staff', audit: 'Changes' };

export function AdminShell() {
  const page = useAdminPage();
  const staff = useSessionStore((state) => state.staff);
  const token = useSessionStore((state) => state.token);
  const signOut = useSessionStore((state) => state.signOut);
  const queryClient = useQueryClient();
  const [changingPassword, setChangingPassword] = useState(false);

  const leave = () => {
    if (token) void logoutStaff(token).catch(() => undefined);
    queryClient.clear();
    signOut();
  };

  return (
    <div className="admin">
      <header className="admin-top">
        <strong className="admin-brand">Kapé admin</strong>
        <nav aria-label="Admin sections" className="admin-nav">
          {ADMIN_PAGES.map((name) => (
            <a key={name} href={`#/${name}`} aria-current={page === name ? 'page' : undefined}>
              {LABELS[name]}
            </a>
          ))}
        </nav>
        <div className="admin-who">
          <span>{staff?.name}</span>
          <a href="/staff">Board</a>
          <button type="button" className="link-btn" onClick={() => setChangingPassword((open) => !open)} aria-expanded={changingPassword}>
            Change password
          </button>
          <button type="button" className="link-btn" onClick={leave}>
            Sign out
          </button>
        </div>
      </header>

      <main className="admin-main">
        {changingPassword && <ChangePassword onDone={() => setChangingPassword(false)} />}
        {page === 'today' && <TodayPage />}
        {page === 'orders' && <OrdersPage />}
        {page === 'reports' && <ReportsPage />}
        {page === 'menu' && <MenuPage />}
        {page === 'groups' && <GroupsPage />}
        {page === 'shop' && <ShopPage />}
        {page === 'staff' && <StaffPage />}
        {page === 'audit' && <AuditPage />}
      </main>
    </div>
  );
}
