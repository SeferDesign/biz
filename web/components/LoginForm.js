'use client';

import { apiRequest } from '../lib/api-client.js';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startAuthentication } from '@simplewebauthn/browser';
import { LoginForm as SignIn } from '@seferdesign/ui';
import Brand from './Brand.js';

/** The sign-in page is the shared one; this is how Biz signs in. */
export default function LoginForm({ returnTo }) {
  const router = useRouter();

  async function signIn({ email, password, code }) {
    await apiRequest('/auth/login', { method: 'POST', body: { email, password, otp_attempt: code }, failure: 'Sign-in failed' });
    router.replace(returnTo);
  }

  async function signInWithPasskey() {
    const options = await apiRequest('/auth/passkeys/authentication/options', { method: 'POST', body: {}, failure: 'Passkey sign-in is unavailable' });
    const credential = await startAuthentication({ optionsJSON: options.publicKey });
    await apiRequest('/auth/passkeys/authentication/verify', {
      method: 'POST',
      body: { challenge_id: options.challenge_id, credential },
      failure: 'Passkey sign-in failed'
    });
    router.replace(returnTo);
  }

  return <SignIn brand={<Brand />} Link={Link} onSubmit={signIn} onPasskey={signInWithPasskey} />;
}
