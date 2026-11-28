import type { StaffRole } from '@kape/contract';
import { LoginScreen } from '../staff/LoginScreen';
import { useSessionStore } from '../staff/sessionStore';
import { AdminShell } from './AdminShell';
import { ManagersOnly } from './ManagersOnly';

/** Who sees what: nobody signed in gets the sign-in, a barista is sent back to the board, a manager gets the tools. */
export function AdminGate({ signedIn, role }: { signedIn: boolean; role: StaffRole | undefined }) {
  if (!signedIn) return <LoginScreen title="Kapé admin" blurb="Managers sign in here to run the menu, staff and orders." />;
  if (role !== 'manager') return <ManagersOnly />;
  return <AdminShell />;
}

export function AdminApp() {
  const token = useSessionStore((state) => state.token);
  const role = useSessionStore((state) => state.staff?.role);
  return <AdminGate signedIn={token !== null} role={role} />;
}
