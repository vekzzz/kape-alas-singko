import { useQueryClient } from '@tanstack/react-query';
import { logoutStaff } from '../api/staff';
import { useSessionStore } from '../staff/sessionStore';

/** What a signed-in barista sees at /admin. The server would refuse them anyway; this saves them the confusion. */
export function ManagersOnly() {
  const name = useSessionStore((state) => state.staff?.name);
  const token = useSessionStore((state) => state.token);
  const signOut = useSessionStore((state) => state.signOut);
  const queryClient = useQueryClient();

  const leave = () => {
    if (token) void logoutStaff(token).catch(() => undefined);
    queryClient.clear();
    signOut();
  };

  return (
    <main className="login">
      <div className="login-card">
        <h1>Managers only</h1>
        <p>{name ? `${name}, this` : 'This'} page is for managers. The order board is where you work.</p>
        <a className="btn btn-primary btn-big" href="/staff">
          Go to the board
        </a>
        <button type="button" className="btn btn-quiet btn-big" onClick={leave}>
          Sign out
        </button>
      </div>
    </main>
  );
}
