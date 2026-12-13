'use client';

import { useState } from 'react';
import { apiRequest } from '../lib/api-client.js';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startAuthentication } from '@simplewebauthn/browser';
import { KeyRound } from 'lucide-react';
import Brand from './Brand.js';
import { companyInfo } from '@seferbiz/company';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Card } from './ui/card.js';
import { Alert, AlertDescription } from './ui/alert.js';
import { Spinner } from './ui/spinner.js';

export default function LoginForm({ returnTo }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    setSubmitting('password');
    const form = new FormData(event.currentTarget);
    try {
      await apiRequest('/auth/login', {
        method: 'POST',
        body: { email: form.get('email'), password: form.get('password'), otp_attempt: form.get('otp_attempt') },
        failure: 'Sign-in failed'
      });
      router.replace(returnTo);
      router.refresh();
    } catch (cause) {
      setError(cause.message);
      setSubmitting('');
    }
  }

  async function signInWithPasskey() {
    setError('');
    setSubmitting('passkey');
    try {
      const optionsResult = await apiRequest('/auth/passkeys/authentication/options', { method: 'POST', body: {}, failure: 'Passkey sign-in is unavailable' });
      const credential = await startAuthentication({ optionsJSON: optionsResult.publicKey });
      await apiRequest('/auth/passkeys/authentication/verify', {
        method: 'POST',
        body: { challenge_id: optionsResult.challenge_id, credential },
        failure: 'Passkey sign-in failed'
      });
      router.replace(returnTo);
      router.refresh();
    } catch (cause) {
      setError(cause.message || 'Passkey sign-in was cancelled or failed. Try again.');
    } finally {
      setSubmitting('');
    }
  }

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 p-4">
      <Brand classes="inline-flex w-[190px] items-center justify-center [&_img]:h-auto [&_img]:w-full" />
      <Card className="w-full max-w-[420px] p-8">
        <form className="login-form" onSubmit={submit}>
          <label className="form-field">
            <span className="form-label">Email</span>
            <Input name="email" type="email" autoComplete="username" autoFocus required />
          </label>
          <label className="form-field">
            <span className="form-label">Password</span>
            <Input name="password" type="password" autoComplete="current-password" required />
          </label>
          <label className="form-field">
            <span className="form-label">Two-factor code</span>
            <Input name="otp_attempt" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={12} />
          </label>
          <Link className="auth-inline-link" href="/forgot-password">Forgot your password?</Link>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <Button className="login-submit" aria-busy={submitting === 'password'} disabled={Boolean(submitting)} type="submit">
            {submitting === 'password' && <Spinner />}
            {submitting === 'password' ? 'Signing in...' : 'Sign in'}
          </Button>
          <div className="flex w-full items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
            <span className="h-px flex-1 bg-border" />
            <span>or</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <Button className="login-submit passkey-submit" aria-busy={submitting === 'passkey'} variant="outline" disabled={Boolean(submitting)} onClick={signInWithPasskey} type="button">
            {submitting === 'passkey' ? <Spinner /> : <KeyRound aria-hidden="true" size={16} />}
            {submitting === 'passkey' ? 'Waiting for passkey...' : 'Sign in with a passkey'}
          </Button>
        </form>
      </Card>
      <p className="login-foot">{companyInfo.legalEntity}</p>
    </main>
  );
}
