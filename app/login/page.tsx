'use client';
import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, fetchMe, toCodeLength, withRequestTimeout, TIMEOUT_MESSAGE } from '@/lib/api';
import { brand } from '@/lib/brand';
import { Toast } from '@/components/ui';
import { Captcha } from '@/components/Captcha';
import { AuthLayout, AuthTitle, AuthSub, AuthMsg, AuthField, AuthPasswordField, AuthPill } from '@/components/AuthDesign';

function LoginInner() {
  const params = useSearchParams();
  const router = useRouter();
  const mode = params.get('mode') === 'register' ? 'register' : 'signin';
  const next = params.get('next') || '/account';
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/account';
  const resetDone = params.get('reset') === 'done';
  const [tab, setTab] = useState(mode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The backend's `hint` for the current form error (e.g. the 409
  // "Sign in instead, or reset your password.") — shown as a small
  // muted line under the main error, only when present.
  const [formHint, setFormHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [otpContext, setOtpContext] = useState<'register' | 'login' | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  // Captcha (test mode) + email OTP verification.
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  // Same as formHint, for the OTP screen's error.
  const [otpHint, setOtpHint] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  // Login 2FA step (owner order 04:49, superseded 04:52/04:54): TOTP
  // authenticator app + recovery codes at the main prompt, PLUS an
  // "email OTP verify" text-line alternative on this screen (latest
  // order wins). Set when the login call answers 401
  // two_factor_required with a short-lived two_factor_token; the
  // 2FA prompt below is a separate screen from the email-verification
  // OTP screen (that OTP verifies email, it is not a second factor).
  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorError, setTwoFactorError] = useState('');
  const [twoFactorLoading, setTwoFactorLoading] = useState(false);
  // Email OTP alternative on the 2FA screen (owner order 04:52,
  // refined 04:54): POST /v1/auth/2fa/email-otp/send then /verify.
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [emailOtpError, setEmailOtpError] = useState('');
  const [emailOtpSending, setEmailOtpSending] = useState(false);
  const [emailOtpVerifying, setEmailOtpVerifying] = useState(false);
  const [emailOtpCooldown, setEmailOtpCooldown] = useState(0);
  // The verification code's length is FIXED (verify 6, reset 8) and
  // comes from the backend's `code_length`; 6 is the default until a
  // response says otherwise.
  const [otpLength, setOtpLength] = useState(6);

  useEffect(() => { setTab(mode); setErrors({}); setFormHint(''); }, [mode]);
  useEffect(() => {
    fetchMe().then((m) => { if (m?.user) router.replace('/account'); });
  }, [router]);
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);
  useEffect(() => {
    if (emailOtpCooldown <= 0) return;
    const t = setTimeout(() => setEmailOtpCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [emailOtpCooldown]);

  // A field's error clears the moment the user changes that field, so a
  // corrected field never keeps showing its old red message.
  const clearError = (field: string) => setErrors((prev) => {
    if (!(field in prev)) return prev;
    const next = { ...prev };
    delete next[field];
    return next;
  });

  // Switching tabs must not carry the other form's error over: a failed
  // "Email or password is incorrect." must never still be sitting on the
  // registration form after the user switches tabs (and vice versa).
  const switchTab = (v: string) => {
    setTab(v);
    setErrors({});
    setFormHint('');
  };

  // Validate one field only. Blur validates just the field that was left —
  // never the whole form, so tabbing through empty fields shows nothing.
  const fieldError = (field: string): string | undefined => {
    if (field === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? undefined : 'Enter a valid email address.';
    if (field === 'password') {
      if (tab === 'register') {
        if (password.length < 8) return 'Password must be at least 8 characters.';
        if (password.length > 128) return 'Password must be at most 128 characters.';
      } else if (!password) return 'Enter your password.';
      return undefined;
    }
    if (field === 'name') return name.trim().length >= 2 ? undefined : 'Enter your name.';
    if (field === 'confirmPassword') return confirmPassword === password ? undefined : 'Passwords do not match.';
    if (field === 'terms') return terms ? undefined : 'You must accept the Terms and Privacy Policy.';
    return undefined;
  };

  const validateField = (field: string) => {
    const err = fieldError(field);
    setErrors((prev) => {
      const next = { ...prev };
      if (err) next[field] = err; else delete next[field];
      return next;
    });
    return !err;
  };

  // Full validation runs only on submit.
  const validate = () => {
    const fields = tab === 'register'
      ? ['name', 'email', 'password', 'confirmPassword', 'terms']
      : ['email', 'password'];
    const e: Record<string, string> = {};
    for (const f of fields) { const err = fieldError(f); if (err) e[f] = err; }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!validate()) return;
    setLoading(true);
    setFormHint('');
    try {
      if (tab === 'register') {
        // Captcha: verify the token server-side first. If the verify
        // endpoint is not deployed yet (or the network fails), test mode
        // allows registration through and only logs a warning. The
        // verify call is timed out like the register call below, so a
        // hung backend cannot spin forever here either.
        if (captchaToken) {
          try {
            const res = await withRequestTimeout(apiFetch<{ ok?: boolean }>('/v1/captcha/verify', { method: 'POST', body: { token: captchaToken } }));
            if (res && res.ok === false) {
              setCaptchaResetKey((k) => k + 1);
              setErrors({ form: 'Captcha verification failed. Please tick the checkbox again.' });
              return;
            }
          } catch (err) {
            console.warn('[captcha] verify endpoint unavailable, continuing in test mode:', err);
          }
        }
        const res = await withRequestTimeout(apiFetch<{ require_email_verification?: boolean; code_length?: number }>('/v1/auth/register', { method: 'POST', body: { name: name.trim(), email: email.trim(), password, terms_accepted: terms, remember_me: remember } }));
        // Email verification is ON (user order 2026-12-04): a fresh
        // code is emailed at registration (its length comes from the
        // backend) and the account is only usable once the code is
        // entered — show the OTP screen. The OTP entry screen has no
        // "Go to my account" button; the "Email verified" success
        // screen keeps it.
        if (res?.require_email_verification === false) {
          router.push('/account');
          router.refresh();
          return;
        }
        setOtpLength(toCodeLength(res?.code_length, 6));
        setOtpContext('register');
        setResendCooldown(60);
      } else {
        // The free backend sleeps when idle and can take up to a minute to
        // wake up — surface a proper error if it still has not answered
        // after 90 seconds.
        await withRequestTimeout(apiFetch('/v1/auth/login', { method: 'POST', body: { email: email.trim(), password, remember_me: remember } }));
        router.push(safeNext);
        router.refresh();
      }
    } catch (e: any) {
      // Login gate: the password was right, but the email still
      // needs its code — no session was created. Show the OTP screen
      // for the email just typed (a fresh code was emailed, its length
      // in the 403 body); never a generic error here.
      if (tab === 'signin' && e?.code === 'email_not_verified') {
        setOtpCode('');
        setOtpError('');
        setOtpHint('');
        setOtpLength(toCodeLength(e?.code_length, 6));
        setOtpContext('login');
        setResendCooldown(60);
        return;
      }
      // Login 2FA gate: the password was right and 2FA is enabled, so
      // no session was created and no email OTP was sent yet. Show the
      // 2FA prompt with the short-lived token — the second factor is
      // the TOTP / recovery code, with "email OTP verify" as the
      // alternative on that screen (owner order 04:52/04:54).
      if (tab === 'signin' && e?.code === 'two_factor_required' && typeof e?.two_factor_token === 'string' && e.two_factor_token) {
        setTwoFactorToken(e.two_factor_token);
        setTwoFactorCode('');
        setTwoFactorError('');
        return;
      }
      if (e?.message === 'REQUEST_TIMEOUT') {
        setErrors({ form: TIMEOUT_MESSAGE });
      } else {
        setErrors({ form: e?.message || 'Something went wrong. Please try again.' });
        // The backend's hint (e.g. the 409 "Sign in instead, or reset
        // your password.") rides along with the error — show it under
        // the message instead of dropping it.
        if (typeof e?.hint === 'string' && e.hint) setFormHint(e.hint);
      }
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!new RegExp(`^\\d{${otpLength}}$`).test(otpCode.trim())) { setOtpError(`Enter the ${otpLength}-digit code.`); return; }
    setOtpLoading(true);
    setOtpError('');
    setOtpHint('');
    try {
      // The login form's "Keep me signed in" choice goes through, so a
      // user verifying from the login gate keeps the session length they
      // asked for. On success the session cookie is set and the user is
      // signed in (login gate) or the account is verified (registration
      // — a session already existed there).
      await withRequestTimeout(apiFetch('/v1/auth/verify-otp', { method: 'POST', body: { email: email.trim(), code: otpCode.trim(), remember_me: remember } }));
      if (otpContext === 'login') {
        router.push(safeNext);
        router.refresh();
        return;
      }
      setOtpVerified(true);
    } catch (err: any) {
      if (err?.message === 'REQUEST_TIMEOUT') {
        setOtpError(TIMEOUT_MESSAGE);
      } else {
        setOtpError(err?.message || 'That code did not work. Check it and try again.');
        if (typeof err?.hint === 'string' && err.hint) setOtpHint(err.hint);
      }
    } finally {
      setOtpLoading(false);
    }
  };

  // Login 2FA step: one field takes EITHER the 6-digit TOTP code from
  // the authenticator app OR a recovery code (passkey, long string).
  // POST /v1/auth/2fa/login creates the session + sets the cookie on
  // success — the user then goes to the account like a normal login.
  // The email OTP alternative (owner order 04:52/04:54) lives in
  // sendEmailOtp / verifyEmailOtp below, not in this handler.
  const verifyTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = twoFactorCode.trim();
    if (!code) { setTwoFactorError('Enter your 2FA code or recovery code.'); return; }
    // A digits-only entry must be the 6-digit authenticator code;
    // anything else is treated as a recovery code.
    if (/^\d+$/.test(code) && code.length !== 6) { setTwoFactorError('Enter the 6-digit code from your authenticator app, or paste a recovery code.'); return; }
    if (!twoFactorToken) { setTwoFactorError('Your sign-in session expired. Please sign in again.'); return; }
    setTwoFactorLoading(true);
    setTwoFactorError('');
    try {
      await withRequestTimeout(apiFetch('/v1/auth/2fa/login', { method: 'POST', body: { two_factor_token: twoFactorToken, code } }));
      router.push(safeNext);
      router.refresh();
    } catch (err: any) {
      if (err?.message === 'REQUEST_TIMEOUT') {
        setTwoFactorError(TIMEOUT_MESSAGE);
      } else if (err?.code === 'two_factor_expired') {
        // The short-lived token ran out — back to the sign-in form so
        // the user can start over with email + password.
        setTwoFactorToken(null);
        setTwoFactorCode('');
        setTwoFactorError('');
        setErrors({ form: err?.message || 'Your sign-in session expired. Please sign in again.' });
      } else {
        setTwoFactorError(err?.message || 'That code did not work. Check it and try again.');
      }
    } finally {
      setTwoFactorLoading(false);
    }
  };

  // Email OTP alternative on the 2FA screen (owner order 04:52/04:54):
  // "email OTP verify" sends a 6-digit OTP to the user's email, then
  // verifies it to complete the login — same session + ?next= handling
  // as the main 2FA prompt. Backend endpoints (implemented in
  // parallel): POST /v1/auth/2fa/email-otp/send {two_factor_token}
  // then POST /v1/auth/2fa/email-otp/verify {two_factor_token, code}.
  const resetEmailOtp = () => {
    setEmailOtpSent(false);
    setEmailOtpCode('');
    setEmailOtpError('');
    setEmailOtpSending(false);
    setEmailOtpVerifying(false);
    setEmailOtpCooldown(0);
  };

  const backToSignIn = () => {
    setTwoFactorToken(null);
    setTwoFactorCode('');
    setTwoFactorError('');
    resetEmailOtp();
  };

  const sendEmailOtp = async () => {
    if (!twoFactorToken || emailOtpSending || emailOtpCooldown > 0) return;
    setEmailOtpSending(true);
    setTwoFactorError('');
    setEmailOtpError('');
    try {
      await withRequestTimeout(apiFetch('/v1/auth/2fa/email-otp/send', { method: 'POST', body: { two_factor_token: twoFactorToken } }));
      setEmailOtpSent(true);
      setEmailOtpCode('');
      setEmailOtpCooldown(60);
    } catch (err: any) {
      if (err?.message === 'REQUEST_TIMEOUT') {
        setTwoFactorError(TIMEOUT_MESSAGE);
      } else if (err?.code === 'two_factor_expired') {
        // The short-lived token ran out — back to the sign-in form so
        // the user can start over with email + password.
        backToSignIn();
        setErrors({ form: err?.message || 'Your sign-in session expired. Please sign in again.' });
      } else {
        setTwoFactorError(err?.message || 'Could not send the code. Please try again.');
      }
    } finally {
      setEmailOtpSending(false);
    }
  };

  const verifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(emailOtpCode.trim())) { setEmailOtpError('Enter the 6-digit code sent to your email.'); return; }
    if (!twoFactorToken) { setEmailOtpError('Your sign-in session expired. Please sign in again.'); return; }
    setEmailOtpVerifying(true);
    setEmailOtpError('');
    try {
      await withRequestTimeout(apiFetch('/v1/auth/2fa/email-otp/verify', { method: 'POST', body: { two_factor_token: twoFactorToken, code: emailOtpCode.trim() } }));
      router.push(safeNext);
      router.refresh();
    } catch (err: any) {
      if (err?.message === 'REQUEST_TIMEOUT') {
        setEmailOtpError(TIMEOUT_MESSAGE);
      } else if (err?.code === 'two_factor_expired') {
        backToSignIn();
        setErrors({ form: err?.message || 'Your sign-in session expired. Please sign in again.' });
      } else {
        setEmailOtpError(err?.message || 'That code did not work. Check it and try again.');
      }
    } finally {
      setEmailOtpVerifying(false);
    }
  };

  const resendOtp = async () => {
    try {
      const res = await withRequestTimeout(apiFetch<{ ok?: boolean; message?: string; code_length?: number }>('/v1/auth/resend-otp', { method: 'POST', body: { email: email.trim() } }));
      setOtpLength(toCodeLength(res?.code_length, otpLength));
      setResendCooldown(60);
      setToast('A new code was sent.');
    } catch (err: any) {
      // 60-second server cooldown: the backend answers 429 with the
      // exact wait — run the countdown from that, honestly, instead of
      // guessing.
      if (err?.code === 'resend_cooldown' && typeof err?.retry_after === 'number') {
        setResendCooldown(err.retry_after);
        setToast(`Please wait ${err.retry_after} seconds before requesting another code.`);
      } else if (err?.message === 'REQUEST_TIMEOUT') {
        setToast(TIMEOUT_MESSAGE);
      } else {
        setToast(err?.message || 'Could not resend the code.');
      }
    }
  };

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  if (twoFactorToken) {
    // The 2FA prompt — deliberately a different screen from the
    // email-verification OTP screen below: this step verifies the
    // second factor (authenticator app / recovery code), with the
    // "email OTP verify" text line below the input as the login
    // alternative (owner order 04:52/04:54).
    return <AuthLayout>
      <Link href="/login" onClick={(e) => { e.preventDefault(); backToSignIn(); }} className="mb-[18px] inline-block text-[13.5px] font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">← Back to sign in</Link>
      <div className="text-center">
        <AuthTitle>Two-factor authentication</AuthTitle>
        <AuthSub>Your account has two-factor authentication turned on. Enter the 6-digit code from your authenticator app, or a recovery code, to finish signing in as <strong className="text-ink">{email}</strong>.</AuthSub>
        {!emailOtpSent ? (
        <form onSubmit={verifyTwoFactor} className="mt-6 grid gap-[18px] text-left" noValidate>
          <AuthField label="2FA code or recovery code" name="two-factor-code" autoFocus autoComplete="one-time-code" placeholder="6-digit code or recovery code" maxLength={128}
            value={twoFactorCode} onChange={(e) => { setTwoFactorCode(e.target.value.trimStart().slice(0, 128)); setTwoFactorError(''); }} error={twoFactorError} />
          <div className="flex justify-center text-[13px]">
            <button type="button" onClick={sendEmailOtp} disabled={emailOtpSending || emailOtpCooldown > 0} className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b52c4] dark:focus-visible:ring-[#8ab4f8] disabled:opacity-60 disabled:no-underline">{emailOtpSending ? 'Sending…' : 'email OTP verify'}</button>
          </div>
          <div className="rounded-[14px] border border-[#c7dbfa] bg-[#e8f0fe] px-4 py-3.5 text-center dark:border-blue-900 dark:bg-blue-950/50">
            <p className="text-[12.5px] text-[#1e40af] dark:text-blue-200">Lost your authenticator app? Enter one of your recovery codes here.</p>
          </div>
          <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
            <AuthPill type="submit" loading={twoFactorLoading}>Verify &amp; sign in</AuthPill>
          </div>
        </form>
        ) : (
          <form onSubmit={verifyEmailOtp} className="mt-6 grid gap-[18px] text-left" noValidate>
            <AuthField label="Email OTP code" name="email-otp-code" inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={6}
              value={emailOtpCode} onChange={(e) => { setEmailOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setEmailOtpError(''); }} error={emailOtpError} />
            <p className="text-[12.5px] text-muted">We sent a 6-digit code to <strong className="text-ink">{email}</strong> — enter it below to finish signing in.</p>
            <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
              <AuthPill type="submit" loading={emailOtpVerifying}>Verify email OTP</AuthPill>
            </div>
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-[13px]">
              <button type="button" onClick={sendEmailOtp} disabled={emailOtpSending || emailOtpCooldown > 0} className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b52c4] dark:focus-visible:ring-[#8ab4f8] disabled:opacity-60 disabled:no-underline">{emailOtpSending ? 'Sending…' : emailOtpCooldown > 0 ? `Resend email OTP in ${emailOtpCooldown}s` : 'Resend email OTP'}</button>
              <button type="button" onClick={() => { setEmailOtpSent(false); setEmailOtpError(''); }} className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b52c4] dark:focus-visible:ring-[#8ab4f8]">Use authenticator app instead</button>
            </div>
          </form>
        )}
      </div>
    </AuthLayout>;
  }

  if (otpContext) {
    // "a 6-digit" but "an 8-digit" — only 8 and 11 take "an" for the
    // fixed code lengths.
    const codeArticle = otpLength === 8 || otpLength === 11 ? 'an' : 'a';
    if (otpVerified) {
      return <AuthLayout>
        <div className="text-center">
          <AuthTitle>Email verified</AuthTitle>
          <AuthSub>Your email <strong className="text-ink">{email}</strong> is verified. Payments and higher limits are unlocked.</AuthSub>
          <div className="mt-6 flex flex-col items-center gap-3">
            <AuthPill onClick={() => router.push('/account')}>Go to my account</AuthPill>
          </div>
        </div>
      </AuthLayout>;
    }
    return <AuthLayout>
      <Link href="/login" className="mb-[18px] inline-block text-[13.5px] font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">← Back to sign in</Link>
      <div className="text-center">
        <AuthTitle>{otpContext === 'login' ? 'Verify your email to sign in' : `Enter the ${otpLength}-digit code`}</AuthTitle>
        <AuthSub>{otpContext === 'login'
          ? <>We sent {codeArticle} {otpLength}-digit code to <strong className="text-ink">{email}</strong> — enter it below to sign in.</>
          : <>We sent {codeArticle} {otpLength}-digit verification code to <strong className="text-ink">{email}</strong>. Enter it below to verify your email.</>}</AuthSub>
        <form onSubmit={verifyOtp} className="mt-6 grid gap-[18px] text-left" noValidate>
          <AuthField label="Verification code" name="code" inputMode="numeric" autoComplete="one-time-code" placeholder={'123456789012'.slice(0, otpLength)} maxLength={otpLength}
            value={otpCode} onChange={(e) => { setOtpCode(e.target.value.replace(/\D/g, '').slice(0, otpLength)); setOtpError(''); setOtpHint(''); }} error={otpError} />
          {otpHint && <p className="text-[12.5px] text-muted">{otpHint}</p>}
          <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
            <AuthPill type="submit" loading={otpLoading}>Verify email</AuthPill>
            <AuthPill variant="alt" disabled={resendCooldown > 0} onClick={resendOtp}>{resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}</AuthPill>
          </div>
        </form>
        {otpContext === 'register' && <div className="mt-5 flex justify-center text-[13px]">
          <button type="button" onClick={() => { setOtpContext(null); setOtpCode(''); setOtpError(''); setOtpHint(''); setTab('register'); }} className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b52c4] dark:focus-visible:ring-[#8ab4f8]">Use a different e-mail</button>
        </div>}
      </div>
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </AuthLayout>;
  }

  return <AuthLayout>
    <AuthTitle>{tab === 'register' ? 'Create your account' : 'Welcome back'}</AuthTitle>
    <AuthSub>{tab === 'register' ? 'Free forever — 25 conversions a day.' : `Sign in to ${brand.name}.`}</AuthSub>
    <form onSubmit={submit} className="mt-6 grid gap-[18px]" noValidate>
      {errors.form && <AuthMsg kind="error">{errors.form}{formHint && <span className="mt-1 block text-[12.5px] opacity-80">{formHint}</span>}</AuthMsg>}
      {resetDone && tab === 'signin' && <AuthMsg kind="ok">Your password has been reset. Please sign in.</AuthMsg>}
      {tab === 'register' && <AuthField label="Name" name="name" autoFocus autoComplete="name" placeholder="Enter your name"
        value={name} onChange={(e) => { setName(e.target.value); clearError('name'); }} error={errors.name} valid={name.trim().length >= 2} onBlur={() => validateField('name')} />}
      <AuthField label="E-mail address" name="email" type="email" autoFocus={tab === 'signin'} autoComplete="username" placeholder="Enter your e-mail"
        value={email} onChange={(e) => { setEmail(e.target.value); clearError('email'); }} error={errors.email} valid={emailValid} onBlur={() => validateField('email')} />
      <AuthPasswordField label="Password" id="password" name="password" autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
        placeholder={tab === 'register' ? 'At least 8 characters' : 'Enter your password'}
        value={password} onChange={(e) => { setPassword(e.target.value); clearError('password'); }} error={errors.password} showStrength={tab === 'register'} onBlur={() => validateField('password')} />
      {tab === 'register' && <AuthPasswordField label="Confirm password" id="confirm-password" name="confirm-password" autoComplete="new-password" placeholder="Re-enter your password"
        value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); clearError('confirmPassword'); }} error={errors.confirmPassword} onBlur={() => validateField('confirmPassword')} />}
      {tab === 'register' && (
        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-relaxed text-muted">
            <input type="checkbox" checked={terms} onChange={(e) => { setTerms(e.target.checked); clearError('terms'); }} onBlur={() => validateField('terms')} className="mt-px h-4 w-4 shrink-0 accent-[#0b52c4]" />
            <span>By signing up, I agree with the <Link href="/terms" className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">Terms &amp; Conditions</Link> and <Link href="/privacy-policy" className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">Privacy Policy</Link>.</span>
          </label>
          {errors.terms && <p role="alert" className="mt-1.5 text-[12.5px] text-[#c0322b] dark:text-red-400">{errors.terms}</p>}
        </div>
      )}
      {tab === 'register' && <Captcha onToken={setCaptchaToken} resetKey={captchaResetKey} />}
      {tab === 'signin' && (
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <label className="flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[#0b52c4]" /> Keep me signed in</label>
          <Link href="/forgot-password" className="font-semibold text-[#0b52c4] dark:text-[#8ab4f8] hover:underline">Forgot password?</Link>
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap justify-center gap-3.5">
        <AuthPill type="submit" loading={loading}>{tab === 'register' ? 'Create account' : 'Sign In'}</AuthPill>
        <AuthPill variant="alt" onClick={() => switchTab(tab === 'register' ? 'signin' : 'register')}>{tab === 'register' ? 'Sign In' : 'Create account'}</AuthPill>
      </div>
    </form>
    {toast && <Toast message={toast} onClose={() => setToast(null)} />}
  </AuthLayout>;
}

export default function LoginPage() {
  return <Suspense fallback={<div className="mx-auto max-w-md py-12 text-muted">Loading…</div>}><LoginInner /></Suspense>;
}
