import { useState } from 'react';

type PasswordRevealProps = {
  heading: string;
  name: string;
  email: string;
  password: string;
  onClose: () => void;
};

/** A password the server made, shown once. It is not stored anywhere readable, so closing this loses it. */
export function PasswordReveal({ heading, name, email, password, onClose }: PasswordRevealProps) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };

  return (
    <section className="panel panel-key" aria-label={heading} role="status">
      <h2>{heading}</h2>
      <p>
        Give this to <strong>{name}</strong> ({email}) in person or in a private message. It is shown once. They can change it after signing in.
      </p>
      <div className="secret">
        <code aria-label="Password">{password}</code>
        <button type="button" className="btn btn-quiet" onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy'}
        </button>
      </div>
      {copied === 'no' && <p className="muted">Could not copy. Select the password and copy it by hand.</p>}
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          I have it, close
        </button>
      </div>
    </section>
  );
}
