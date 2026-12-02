import { MIN_PASSWORD_LENGTH, STAFF_ROLES, type AdminStaff, type AdminStaffListResponse, type StaffRole } from '@kape/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { createAdminStaff, fetchAdminStaff, resetAdminStaffPassword, updateAdminStaff } from '../api/admin';
import { useSessionStore } from '../staff/sessionStore';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage, editConflictAccount } from './adminErrors';
import { PasswordReveal } from './PasswordReveal';

export const STAFF_KEY = ['admin', 'staff'] as const;

type Reveal = { heading: string; name: string; email: string; password: string };

const ROLE_LABELS: Record<StaffRole, string> = { barista: 'Barista', manager: 'Manager' };

function RoleSelect({ value, onChange, label }: { value: StaffRole; onChange: (role: StaffRole) => void; label: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value as StaffRole)}>
        {STAFF_ROLES.map((role) => (
          <option key={role} value={role}>
            {ROLE_LABELS[role]}
          </option>
        ))}
      </select>
    </label>
  );
}

function NewStaffForm({ onCreated }: { onCreated: (reveal: Reveal) => void }) {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('barista');

  const create = useMutation({
    mutationFn: () => call((token) => createAdminStaff(token, { name, email, role })),
    onSuccess: ({ staff, password }) => {
      void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
      onCreated({ heading: 'Account created', name: staff.name, email: staff.email, password });
      setName('');
      setEmail('');
      setRole('barista');
      setOpen(false);
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!create.isPending) create.mutate();
  };

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add a person
      </button>
    );
  }

  return (
    <form className="panel form-grid" onSubmit={submit} aria-label="Add a person" aria-busy={create.isPending}>
      <h2>Add a person</h2>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required autoFocus />
      </label>
      <label className="field">
        <span>Email</span>
        <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" required />
      </label>
      <RoleSelect label="Role" value={role} onChange={setRole} />
      {create.isError && (
        <p className="form-error" role="alert">
          {adminErrorMessage(create.error)}
        </p>
      )}
      <p className="muted">The server makes a password. You will see it once, to hand over.</p>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create account'}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Mode = 'view' | 'edit' | 'confirm-off' | 'confirm-reset' | 'set-password';

type StaffRowProps = {
  member: AdminStaff;
  isMe: boolean;
  onChanged: (account: AdminStaff) => void;
  onReveal: (reveal: Reveal) => void;
};

function StaffRow({ member, isMe, onChanged, onReveal }: StaffRowProps) {
  const call = useStaffCall();
  const [mode, setMode] = useState<Mode>('view');
  const [name, setName] = useState(member.name);
  const [email, setEmail] = useState(member.email);
  const [role, setRole] = useState<StaffRole>(member.role);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordAgain, setNewPasswordAgain] = useState('');

  const finish = (account: AdminStaff) => {
    onChanged(account);
    setMode('view');
    setProblem(null);
  };

  const update = useMutation({
    mutationFn: (patch: { name?: string; email?: string; role?: StaffRole; isActive?: boolean }) => call((token) => updateAdminStaff(token, member.id, { ...patch, updatedAt: member.updatedAt })),
    onSuccess: finish,
    onError: (error) => {
      const current = editConflictAccount(error);
      if (current) {
        onChanged(current);
        setName(current.name);
        setEmail(current.email);
        setRole(current.role);
        setMode('view');
        setProblem(`${current.name} was changed by someone else while you were editing. The latest is showing. Make your change again.`);
      } else {
        setProblem(adminErrorMessage(error));
        if (mode !== 'edit') setMode('view');
      }
    },
  });

  const reset = useMutation({
    mutationFn: () => call((token) => resetAdminStaffPassword(token, member.id)),
    onSuccess: ({ password }) => {
      setMode('view');
      setProblem(null);
      setNotice(null);
      onReveal({ heading: 'New password', name: member.name, email: member.email, password });
    },
    onError: (error) => {
      setProblem(adminErrorMessage(error));
      setMode('view');
    },
  });

  // The manager typed this one, so there is nothing to reveal: just say it worked.
  const setChosen = useMutation({
    mutationFn: (password: string) => call((token) => resetAdminStaffPassword(token, member.id, password)),
    onSuccess: () => {
      setNewPassword('');
      setNewPasswordAgain('');
      setMode('view');
      setProblem(null);
      setNotice(`Password set for ${member.name}. They were signed out everywhere and can sign in with the new one now.`);
    },
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  const busy = update.isPending || reset.isPending || setChosen.isPending;

  const startSetPassword = () => {
    setNewPassword('');
    setNewPasswordAgain('');
    setProblem(null);
    setNotice(null);
    setMode('set-password');
  };

  const saveChosen = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (newPassword.length < MIN_PASSWORD_LENGTH) return setProblem(`Use at least ${MIN_PASSWORD_LENGTH} characters for the new password.`);
    if (newPassword !== newPasswordAgain) return setProblem('The new password and the repeat do not match.');
    setProblem(null);
    setChosen.mutate(newPassword);
  };
  const startEdit = () => {
    setName(member.name);
    setEmail(member.email);
    setRole(member.role);
    setProblem(null);
    setMode('edit');
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    update.mutate({ name, email, role });
  };

  return (
    <li className={member.isActive ? 'person' : 'person person-off'}>
      {mode === 'edit' ? (
        <form className="form-grid" onSubmit={save} aria-label={`Edit ${member.name}`} aria-busy={busy}>
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required autoFocus />
          </label>
          <label className="field">
            <span>Email</span>
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" required />
          </label>
          <RoleSelect label="Role" value={role} onChange={setRole} />
          {problem && (
            <p className="form-error" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {update.isPending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setMode('view')} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="person-main">
            <div>
              <strong>{member.name}</strong>
              {isMe && <span className="tag"> you</span>}
              <div className="muted">{member.email}</div>
            </div>
            <div className="person-tags">
              <span className={member.role === 'manager' ? 'tag tag-manager' : 'tag'}>{ROLE_LABELS[member.role]}</span>
              <span className={member.isActive ? 'tag tag-on' : 'tag tag-off'}>{member.isActive ? 'Active' : 'Switched off'}</span>
            </div>
          </div>

          {problem && mode !== 'set-password' && (
            <p className="form-error" role="alert">
              {problem}
            </p>
          )}
          {notice && mode === 'view' && (
            <p className="notice notice-ok" role="status">
              {notice}
            </p>
          )}

          {mode === 'view' && (
            <div className="actions">
              <button type="button" className="btn btn-quiet" onClick={startEdit} disabled={busy}>
                Edit
              </button>
              {member.isActive ? (
                !isMe && (
                  <button type="button" className="btn btn-danger-quiet" onClick={() => setMode('confirm-off')} disabled={busy}>
                    Switch off
                  </button>
                )
              ) : (
                <button type="button" className="btn btn-quiet" onClick={() => update.mutate({ isActive: true })} disabled={busy}>
                  {update.isPending ? 'Switching on…' : 'Switch on'}
                </button>
              )}
              {!isMe && (
                <button type="button" className="btn btn-quiet" onClick={() => setMode('confirm-reset')} disabled={busy}>
                  Reset password
                </button>
              )}
            </div>
          )}

          {mode === 'confirm-off' && (
            <div className="confirm" role="alert">
              <p>
                Switch off {member.name}? They are signed out at once and cannot sign in until you switch them back on.
              </p>
              <div className="actions">
                <button type="button" className="btn btn-danger" onClick={() => update.mutate({ isActive: false })} disabled={busy}>
                  {update.isPending ? 'Switching off…' : `Yes, switch off ${member.name}`}
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setMode('view')} disabled={busy}>
                  Keep them on
                </button>
              </div>
            </div>
          )}

          {mode === 'confirm-reset' && (
            <div className="confirm" role="alert">
              <p>Give {member.name} a new password? Their old one stops working and they are signed out everywhere.</p>
              <div className="actions">
                <button type="button" className="btn btn-danger" onClick={() => reset.mutate()} disabled={busy}>
                  {reset.isPending ? 'Resetting…' : 'Yes, make a random one'}
                </button>
                <button type="button" className="btn btn-quiet" onClick={startSetPassword} disabled={busy}>
                  Type one instead
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setMode('view')} disabled={busy}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {mode === 'set-password' && (
            <form className="form-grid" onSubmit={saveChosen} aria-label={`Set a password for ${member.name}`} aria-busy={busy}>
              <p className="muted">
                {member.name} is signed out everywhere and signs in again with this password. Tell it to them in person or in a private message.
              </p>
              <label className="field">
                <span>New password</span>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                  autoFocus
                />
              </label>
              <label className="field">
                <span>New password again</span>
                <input type="password" value={newPasswordAgain} onChange={(event) => setNewPasswordAgain(event.target.value)} autoComplete="new-password" required />
              </label>
              {problem && (
                <p className="form-error" role="alert">
                  {problem}
                </p>
              )}
              <div className="actions">
                <button type="submit" className="btn btn-danger" disabled={busy}>
                  {setChosen.isPending ? 'Setting…' : 'Set password'}
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => setMode('view')} disabled={busy}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </li>
  );
}

export function StaffPage() {
  const call = useStaffCall();
  const queryClient = useQueryClient();
  const myId = useSessionStore((state) => state.staff?.id);
  const [reveal, setReveal] = useState<Reveal | null>(null);

  const list = useQuery({
    queryKey: STAFF_KEY,
    queryFn: ({ signal }) => call((token) => fetchAdminStaff(token, signal)),
  });

  const replace = (account: AdminStaff) =>
    queryClient.setQueryData<AdminStaffListResponse>(STAFF_KEY, (current) => current && { staff: current.staff.map((member) => (member.id === account.id ? account : member)) });

  return (
    <>
      <div className="page-head">
        <h1>Staff</h1>
        <p className="muted">Who can sign in, and what they can do. Baristas run the board. Managers also use this admin.</p>
      </div>

      {reveal && <PasswordReveal {...reveal} onClose={() => setReveal(null)} />}

      <NewStaffForm onCreated={setReveal} />

      {list.isPending && <p className="muted">Loading staff…</p>}
      {list.isError && (
        <p className="form-error" role="alert">
          {adminErrorMessage(list.error)}
        </p>
      )}
      {list.data && (
        <ul className="people" aria-label="Staff accounts">
          {list.data.staff.map((member) => (
            <StaffRow key={member.id} member={member} isMe={member.id === myId} onChanged={replace} onReveal={setReveal} />
          ))}
        </ul>
      )}
    </>
  );
}
