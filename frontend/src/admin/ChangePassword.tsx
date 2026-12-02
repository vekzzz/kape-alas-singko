import { MIN_PASSWORD_LENGTH } from '@kape/contract';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { changeMyPassword } from '../api/admin';
import { useStaffCall } from '../staff/useStaffCall';
import { adminErrorMessage } from './adminErrors';

/** Anyone can change their own password. Their other devices are signed out; this one stays. */
export function ChangePassword({ onDone }: { onDone: () => void }) {
  const call = useStaffCall();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => call((token) => changeMyPassword(token, current, next)),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setAgain('');
    },
    onError: (error) => setProblem(adminErrorMessage(error)),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (change.isPending) return;
    if (next.length < MIN_PASSWORD_LENGTH) return setProblem(`Use at least ${MIN_PASSWORD_LENGTH} characters for the new password.`);
    if (next !== again) return setProblem('The new password and the repeat do not match.');
    setProblem(null);
    change.mutate();
  };

  return (
    <section className="panel" aria-label="Change my password">
      <h2>Change my password</h2>
      {change.isSuccess ? (
        <>
          <p className="notice notice-ok" role="status">
            Password changed. Your other devices were signed out.
          </p>
          <button type="button" className="btn btn-quiet" onClick={onDone}>
            Close
          </button>
        </>
      ) : (
        <form className="form-grid" onSubmit={submit} aria-busy={change.isPending}>
          <label className="field">
            <span>Current password</span>
            <input type="password" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="current-password" required />
          </label>
          <label className="field">
            <span>New password</span>
            <input type="password" value={next} onChange={(event) => setNext(event.target.value)} autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required />
          </label>
          <label className="field">
            <span>New password again</span>
            <input type="password" value={again} onChange={(event) => setAgain(event.target.value)} autoComplete="new-password" required />
          </label>
          {problem && (
            <p className="form-error" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={change.isPending}>
              {change.isPending ? 'Saving…' : 'Change password'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={onDone}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
