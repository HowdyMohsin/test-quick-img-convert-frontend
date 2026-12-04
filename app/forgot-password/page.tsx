'use client';
import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, toCodeLength, withRequestTimeout, TIMEOUT_MESSAGE } from '@/lib/api';
import { AuthLayout, AuthTitle, AuthSub, AuthMsg, AuthField, AuthPasswordField, AuthPill } from '@/components/AuthDesign';

// Forgot-password flow (real e-mail OTP, user order 2026-12-04): the
// backend emails the reset code — it is NEVER shown on screen.
// Steps: 1) e-mail → 2) code (from the e-mail) → 3) new + confirm password.
// The code's length is FIXED (reset 8) and comes from the backend's
// `code_length`; 8 is the default until a response says otherwise.
type Step = 'email' | 'otp' | 'new';

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeLength, setCodeLength] = useState(8);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  // The backend's `hint` for the current error — shown as a small muted
  // line under the main error, only when present.
  const [hint, setHint] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  // "Send a new code" cooldown, same 60s as the login OTP resend.
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const fail = (err: any, fallback: string) => {
    if (err?.message === 'REQUEST_TIMEOUT') {
      setError(TIMEOUT_MESSAGE);
    } else {
      setError(err?.message || fallback);
      if (typeof err?.hint === 'string' && err.hint) setHint(err.hint);
    }
  };

  const sendCode = async () => {
    if (!emailOk) { setError('Enter a valid email address.'); return; }
    setLoading(true);
    setError('');
    setHint('');
    try {
      // The reset code is emailed by the backend — it is never in
      // this response. Tell the user where to find it. The backend
      // also sends the code's length (code_length); use it, falling
      // back to 8 when it is absent.
      const res = await withRequestTimeout(apiFetch<{ ok?: boolean; email_sent?: boolean; message?: string; code_length?: number }>('/v1/auth/forgot-password', { method: 'POST', body: { email: email.trim() } }));
      const n = toCodeLength(res?.code_length, 8);
      setCodeLength(n);
      setInfo(res?.message || `We sent ${n === 8 || n === 11 ? 'an' : 'a'} ${n}-digit code to ${email.trim()}. Check your inbox (and spam folder).`);
      setCode('');
      setStep('otp');
      setResendCooldown(60);
    } catch (err: any) {
      fail(err, 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    if (resendCooldown > 0 || loading) return;
    setLoading(true); setError(''); setHint(''); setInfo('');
    try {
      const res = await withRequestTimeout(apiFetch<{ ok?: boolean; message?: string; code_length?: number }>('/v1/auth/forgot-password', { method: 'POST', body: { email: email.trim() } }));
      setCodeLength(toCodeLength(res?.code_length, codeLength));
      setCode(''); setInfo(res?.message || 'A new code was sent to your email.');
      setResendCooldown(60);
    } catch (err: any) {
      // 60-second server cooldown: the backend answers 429 with the
      // exact wait — run the countdown from that, honestly, instead of
      // guessing.
      if (err?.code === 'resend_cooldown' && typeof err?.retry_after === 'number') {
        setResendCooldown(err.retry_after);
        setInfo(`Please wait ${err.retry_after} seconds before requesting another code.`);
      } else {
        fail(err, 'We could not create a new code. Please try again.');
      }
    } finally { setLoading(false); }
  };

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!new RegExp(`^\\d{${codeLength}}$`).test(code.trim())) { setError(`Enter the ${codeLength}-digit code.`); return; }
    setLoading(true);
    setError('');
    setHint('');
    try {
      const res = await withRequestTimeout(apiFetch<{ ok?: boolean; reset_token?: string }>('/v1/auth/verify-reset-otp', { method: 'POST', body: { email: email.trim(), code: code.trim() } }));
      if (!res?.reset_token) throw new Error('That code did not work. Check it and try again.');
      setResetToken(res.reset_token);
      setStep('new');
    } catch (err: any) {
      fail(err, 'That code did not work. Check it and try again.');
    } finally {
      setLoading(false);
    }
  };

  const resetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (newPassword.length > 128) { setError('Password must be at most 128 characters.'); return; }
    if (newPassword !== confirmPassword) { setError('Passwords do not match.'); return; }
    setLoading(true);
    setError('');
    setHint('');
    try {
      await withRequestTimeout(apiFetch('/v1/auth/reset-password', { method: 'POST', body: { token: resetToken, password: newPassword } }));
      router.push('/login?reset=done');
    } catch (err: any) {
      fail(err, 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return <AuthLayout>
    {step === 'email' && <>
      <Link href="/login" className="mb-[18px] inline-block text-[13.5px] font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">← Back to sign in</Link>
      <AuthTitle>Forgot your password?</AuthTitle>
      <AuthSub>Enter the e-mail you signed up with.</AuthSub>
      <form onSubmit={(e) => { e.preventDefault(); void sendCode(); }} className="mt-6 grid gap-[18px]" noValidate>
        {error && <AuthMsg kind="error">{error}{hint && <span className="mt-1 block text-[12.5px] opacity-80">{hint}</span>}</AuthMsg>}
        <AuthField label="E-mail address" name="email" type="email" autoComplete="email" placeholder="Enter your e-mail"
          value={email} onChange={(e) => { setEmail(e.target.value); setError(''); setHint(''); }} valid={emailOk} />
        <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
          <AuthPill type="submit" loading={loading}>Send OTP</AuthPill>
          <AuthPill variant="alt" onClick={() => router.push('/login')}>Cancel</AuthPill>
        </div>
      </form>
    </>}
    {step === 'otp' && <>
      <Link href="/login" className="mb-[18px] inline-block text-[13.5px] font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">← Back to sign in</Link>
      <AuthTitle>Enter your reset code</AuthTitle>
      <AuthSub>We sent {codeLength === 8 || codeLength === 11 ? 'an' : 'a'} {codeLength}-digit code to <strong className="text-ink">{email.trim()}</strong>. Enter it below to continue.</AuthSub>
      <form onSubmit={verifyCode} className="mt-6 grid gap-[18px]" noValidate>
        {error && <AuthMsg kind="error">{error}{hint && <span className="mt-1 block text-[12.5px] opacity-80">{hint}</span>}</AuthMsg>}
        {info && <AuthMsg kind="info">{info}</AuthMsg>}
        <AuthField label="Reset code" name="code" inputMode="numeric" autoComplete="one-time-code" placeholder={'123456789012'.slice(0, codeLength)} maxLength={codeLength}
          value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, codeLength)); setError(''); setHint(''); }} valid={new RegExp(`^\\d{${codeLength}}$`).test(code)} />
        <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
          <AuthPill type="submit" loading={loading}>Verify code</AuthPill>
          <AuthPill variant="alt" disabled={loading || resendCooldown > 0} onClick={resendCode}>{resendCooldown > 0 ? `Send a new code in ${resendCooldown}s` : 'Send a new code'}</AuthPill>
        </div>
      </form>
      <div className="mt-5 flex justify-center text-[13px]">
        <button type="button" onClick={() => { setStep('email'); setError(''); setHint(''); setInfo(''); }} className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b52c4] dark:focus-visible:ring-[#8ab4f8]">Use a different e-mail</button>
      </div>
    </>}
    {step === 'new' && <>
      <Link href="/login" className="mb-[18px] inline-block text-[13.5px] font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">← Back to sign in</Link>
      <AuthTitle>Set a new password</AuthTitle>
      <AuthSub>Choose a new password for <strong className="text-ink">{email.trim()}</strong>.</AuthSub>
      <form onSubmit={resetPassword} className="mt-6 grid gap-[18px]" noValidate>
        {error && <AuthMsg kind="error">{error}{hint && <span className="mt-1 block text-[12.5px] opacity-80">{hint}</span>}</AuthMsg>}
        <AuthPasswordField label="New password" id="new-password" name="new-password" autoComplete="new-password" placeholder="At least 8 characters"
          value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setError(''); }} showStrength />
        <AuthPasswordField label="Confirm password" id="confirm-password" name="confirm-password" autoComplete="new-password" placeholder="Re-enter your password"
          value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }} />
        <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
          <AuthPill type="submit" loading={loading}>Reset password</AuthPill>
        </div>
      </form>
    </>}
  </AuthLayout>;
}
