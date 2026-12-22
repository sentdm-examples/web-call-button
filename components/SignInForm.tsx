'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { signIn } from '../lib/client/api';
import { RollButton } from './Roll';
import { TextField } from './TextField';

export function SignInForm() {
  const router = useRouter();
  const [userId, setUserId] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(userId, passphrase);
      router.replace('/');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} aria-busy={busy} aria-label="Sign in">
      <TextField label="User" name="user" autoComplete="username" value={userId} onChange={setUserId} />
      <TextField label="Passphrase" name="passphrase" type="password" autoComplete="current-password" reveal value={passphrase} onChange={setPassphrase} />
      {error ? (
        <div className="error-note" role="alert">
          <strong>Could not sign in</strong>
          <span>{error}</span>
        </div>
      ) : null}
      <div className="form-foot">
        <span className="muted">Sessions last 8 hours.</span>
        <RollButton type="submit" className="btn-primary" text="Sign in" disabled={busy} />
      </div>
    </form>
  );
}
