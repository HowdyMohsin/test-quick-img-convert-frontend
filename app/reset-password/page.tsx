'use client';
import React, { Suspense, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiFetch, withRequestTimeout, TIMEOUT_MESSAGE } from '@/lib/api';
import { AuthLayout, AuthTitle, AuthSub, AuthMsg, AuthPasswordField, AuthPill } from '@/components/AuthDesign';

function ResetInner() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  // The backend's `hint` for the current error — shown as a small muted
  // line under the main error, only when present.
  const [hint, setHint] = useState('');
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(!token);
  const [loading, setLoading] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (password.length > 128) { setError('Password must be at most 128 characters.'); return; }
    if (password !== confirmPassword) { setError('Passwords do not match.'); return; }
    setLoading(true);
    setError('');
    setHint('');
    try {
      await withRequestTimeout(apiFetch('/v1/auth/reset-password', { method: 'POST', body: { token, password } }));
      setDone(true);
    } catch (err: any) {
      // Backend raises code "invalid_token" for a missing, used, or expired link.
      if (err?.code === 'invalid_token') setExpired(true);
      else if (err?.message === 'REQUEST_TIMEOUT') setError(TIMEOUT_MESSAGE);
      else {
        setError(err?.message || 'Something went wrong.');
        if (typeof err?.hint === 'string' && err.hint) setHint(err.hint);
      }
    } finally { setLoading(false); }
  };
  return <AuthLayout>
    <AuthTitle>Reset your password</AuthTitle>
    {done ? (
      <div className="mt-4 text-center">
        <AuthSub>Your password has been changed and all other sessions were signed out. You can now sign in with your new password.</AuthSub>
        <div className="mt-6 flex justify-center"><AuthPill onClick={() => router.push('/login')}>Sign in</AuthPill></div>
      </div>
    ) : expired ? (
      <div className="mt-4 text-center">
        <AuthSub>This reset link has expired or was already used. Reset links are valid for 60 minutes and work once.</AuthSub>
        <div className="mt-6 flex justify-center"><AuthPill onClick={() => router.push('/forgot-password')}>Request a new code</AuthPill></div>
      </div>
    ) : (
      <form onSubmit={submit} className="mt-6 grid gap-[18px]" noValidate>
        {error && <AuthMsg kind="error">{error}{hint && <span className="mt-1 block text-[12.5px] opacity-80">{hint}</span>}</AuthMsg>}
        <AuthPasswordField label="New password" id="new-password" name="new-password" autoComplete="new-password" placeholder="At least 8 characters"
          value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} showStrength />
        <AuthPasswordField label="Confirm password" id="confirm-password" name="confirm-password" autoComplete="new-password" placeholder="Re-enter your password"
          value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }} />
        <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
          <AuthPill type="submit" loading={loading}>Reset password</AuthPill>
        </div>
      </form>
    )}
  </AuthLayout>;
}
export default function ResetPasswordPage() {
  return <Suspense fallback={<div className="mx-auto max-w-md py-12 text-muted">Loading…</div>}><ResetInner /></Suspense>;
}
