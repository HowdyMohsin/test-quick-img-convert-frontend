// Client-side API helper. Browser calls go same-origin to /api/*
// (rewritten to the backend); auth cookies are HttpOnly and never read in JS.
export interface ApiError { code: string; message: string; hint?: string }

// The code length is FIXED (verify 6, reset 8) and comes from the
// backend's `code_length` field on the responses that issue a code
// (register, login 403 email_not_verified, forgot, resends). Anything
// absent or out of range falls back to the caller's default (6 for
// verification, 8 for reset).
export function toCodeLength(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 4 && v <= 12 ? v : fallback;
}

// API list shapes are never trusted blindly: an error envelope, a wrapped
// object, or a future backend change must never turn a list into a
// non-array that crashes a .map/.filter during render. Anything that is
// not a real array becomes an empty list (the page then shows its friendly
// empty state instead of crashing).
export function toArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

// The user must NEVER see a raw technical error. Every message the UI shows
// comes through friendlyErrorMessage: the backend's friendly message when it
// has one, a mapped line for known error codes, and a generic line
// otherwise. "Request failed (403)" and friends can never leak through.
// The fallback must stay neutral: this helper backs EVERY apiFetch
// call, including auth, so a converter-flavoured line ("Upload
// failed…") must never appear on a login/register/forgot screen when
// the backend gave no message of its own.
const GENERIC_MESSAGE = 'Something went wrong. Please try again.';
const RAW_ERROR_PATTERN = /request failed\s*\(\s*\d{3}\s*\)/i;

function isRawTechnicalMessage(msg: string): boolean {
  const t = msg.trim();
  return RAW_ERROR_PATTERN.test(t)
    || /^failed to fetch$/i.test(t)
    || /^networkerror/i.test(t)
    || /^network request failed$/i.test(t)
    || /^load failed$/i.test(t);
}

// Friendly lines for error codes whose backend message is technical jargon
// (e.g. anything mentioning CSRF) or missing. Codes not listed here pass
// the backend's own message through — it is already written for users.
const CODE_MESSAGES: Record<string, string> = {
  unsupported_format: 'This file type is not supported.',
  file_too_large: 'This file is too large for your plan.',
  quota_exceeded: 'You have used all your free conversions for today.',
  csrf_required: 'Something went wrong — please refresh the page and try again.',
  csrf_invalid: 'Something went wrong — please refresh the page and try again.',
  account_banned: 'This account is banned. Contact support for help.',
  feature_locked: 'This feature needs Basic or Pro — see the pricing page to upgrade.',
  signin_required: 'Sign in — it’s free — to convert your files.',
  account_not_found: 'No account exists for that e-mail address.',
  not_found: 'That file could not be found — please upload it again.',
  rate_limited: 'Too many requests — please wait a moment and try again.',
  // Login 2FA step: a wrong/expired 2FA or recovery code. The
  // two_factor_required gate itself is never shown — the login page
  // intercepts it and shows the 2FA prompt instead.
  two_factor_invalid: 'That code did not work. Check it and try again.',
  invalid_two_factor_code: 'That code did not work. Check it and try again.',
  two_factor_expired: 'Your sign-in session expired. Please sign in again.',
};

export function friendlyErrorMessage(err: unknown, fallback: string = GENERIC_MESSAGE): string {
  if (!err) return fallback;
  const anyErr = err as any;
  const code = typeof anyErr?.code === 'string' ? anyErr.code : '';
  const raw = typeof anyErr?.message === 'string' ? anyErr.message : '';
  // A failed fetch never reaches the server, so there is no backend
  // message to show.
  if (anyErr instanceof TypeError || code === 'network_error') {
    return 'Could not reach the server — check your connection and try again.';
  }
  if (code === 'request_failed') return fallback;
  if (code && CODE_MESSAGES[code]) {
    // Prefer the backend's own wording when it is already friendly; the
    // CSRF codes are the exception — their message names the mechanism.
    if (raw && !isRawTechnicalMessage(raw) && code !== 'csrf_required' && code !== 'csrf_invalid') return raw;
    return CODE_MESSAGES[code];
  }
  if (raw && !isRawTechnicalMessage(raw)) return raw;
  return fallback;
}

// One in-flight CSRF fetch is shared by every concurrent caller. The
// anonymous CSRF secret is minted by the backend when the browser has no
// qic_csrf_secret cookie yet — two parallel fetches used to mint two
// different secrets, and only the last Set-Cookie won, so a token from the
// losing call could mismatch the stored cookie (403 csrf_invalid on the
// next CSRF-checked mutation). Fetching once per batch removes the race.
let csrfPromise: Promise<string> | null = null;
export async function getCsrf(): Promise<string> {
  if (!csrfPromise) {
    const p = (async () => {
      try {
        const res = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
        if (!res.ok) return '';
        const data = await res.json();
        return data.csrf_token || '';
      } catch { return ''; }
    })();
    csrfPromise = p;
    // Clear after settling so the next batch fetches a fresh token.
    void p.finally(() => { if (csrfPromise === p) csrfPromise = null; });
  }
  return csrfPromise;
}

// The free backend sleeps when idle and can take up to a minute to wake
// up — a call with no timeout spins forever. Auth calls race against
// this so the user gets a plain error instead of an endless spinner.
// The rejection is a plain Error('REQUEST_TIMEOUT') so callers can tell
// a timeout apart from a backend error.
export const REQUEST_TIMEOUT_MS = 90_000;
export const TIMEOUT_MESSAGE = 'The server is taking too long to respond — it may be waking up from sleep. Please try again.';
export function withRequestTimeout<T>(promise: Promise<T>, ms = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('REQUEST_TIMEOUT')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function apiFetch<T>(path: string, init: Omit<RequestInit, 'body'> & { body?: any } = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> || {}) };
  let body = init.body;
  if (body && typeof body === 'object' && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    headers['X-CSRF-Token'] = await getCsrf();
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, body, headers, credentials: 'include' });
  } catch {
    throw Object.assign(new Error('Could not reach the server — check your connection and try again.'), {
      code: 'network_error', status: 0,
    });
  }
  const text = await res.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!res.ok) {
    const err = data?.error || {};
    const message = friendlyErrorMessage({ code: err.code || 'request_failed', message: err.message || '' });
    throw Object.assign(new Error(message), {
      code: err.code || 'request_failed', hint: err.hint, status: res.status,
      // Some errors carry extra data at the top level of the body (e.g.
      // resend_cooldown's retry_after) — pass it through so callers can
      // surface the exact wait instead of guessing.
      retry_after: typeof data.retry_after === 'number' ? data.retry_after : undefined,
      // The email_not_verified gate carries the configured OTP length
      // the same way (top level, or inside the error object) — pass it
      // through so the OTP screen can render that many digits.
      code_length: typeof data.code_length === 'number' ? data.code_length
        : (typeof err.code_length === 'number' ? err.code_length : undefined),
      // The two_factor_required gate carries the short-lived 2FA token
      // the same way (top level, or inside the error object) — pass it
      // through so the login page can complete the 2FA step.
      two_factor_token: typeof data.two_factor_token === 'string' ? data.two_factor_token
        : (typeof err.two_factor_token === 'string' ? err.two_factor_token : undefined),
    });
  }
  return data as T;
}

export interface MeResponse {
  user?: { id: string; email: string; display_name: string; email_verified_at?: string | null; plan: string; created_at: string; banned?: boolean; ban_reason?: string | null; avatar_key?: string | null; avatar_custom?: boolean; avatar_url?: string | null };
  plan?: any; usage?: { used: number; limit: number; resets_at?: string };
  limits?: any; subscription?: any; unread_notifications?: number; grace_banner?: string | { message?: string; grace_ends_at?: string } | null;
  // /v1/me also returns the user's payment requests (see backend main.py).
  payments?: any[];
}

// GET /v1/avatars — the backend-seeded list of default avatars
// ({key, label, image_url, sort, active}). Returns null when the endpoint
// does not exist yet / the fetch fails, so callers show a friendly
// "not available yet" state instead of crashing or inventing a list.
// The list is NEVER hardcoded in the frontend.
export interface AvatarOption { key: string; label?: string; image_url?: string | null; storage_path?: string | null; sort?: number; active?: boolean }
export async function fetchAvatars(): Promise<AvatarOption[] | null> {
  try {
    const res = await fetch('/api/v1/avatars', { credentials: 'include' });
    if (!res.ok) return null;
    const d = await res.json();
    const list = toArray(Array.isArray(d) ? d : (d.avatars ?? d.items));
    return list.filter((a: any) => a && typeof a.key === 'string').map((a: any) => ({
      key: a.key, label: typeof a.label === 'string' ? a.label : a.key,
      image_url: typeof a.image_url === 'string' ? a.image_url : null,
      storage_path: typeof a.storage_path === 'string' ? a.storage_path : null,
      sort: typeof a.sort === 'number' ? a.sort : 0,
      active: a.active !== false,
    })).sort((x, y) => (x.sort || 0) - (y.sort || 0));
  } catch { return null; }
}

// Data Processed is shown in MB (never GB): the user will not upload a
// GB file, and a GB figure would look wrong next to MB-sized files.
export function formatMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

// Short relative time ("2m ago", "3d ago") for notifications and sessions.
export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export async function fetchMe(): Promise<MeResponse | null> {
  try {
    const res = await fetch('/api/v1/me', { credentials: 'include' });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

// The header usage pill and the account page both read the session from
// /v1/me. A conversion changes usage, so the converter tells the header
// to re-fetch instead of the header showing yesterday's numbers.
export const ME_REFRESH_EVENT = 'qic:me-refresh';
export function notifyMeChanged() {
  try { window.dispatchEvent(new Event(ME_REFRESH_EVENT)); } catch { /* ignore */ }
}

// Hero pair pick (owner order 2026-12-06, item 7): picking a format in
// the hero's format picker sets the home converter's Convert from /
// Convert to — it does NOT navigate to a pair page. CloudHero dispatches
// this window event; HeroPicker listens and applies ONLY the picked side.
// Detail carries the resulting pair (from/to, for compatibility) plus
// which side was picked (side) and the picked format (slug).
export const HERO_PAIR_EVENT = 'qic:hero-pair';
export interface HeroPairDetail { from: string; to: string; side?: 'from' | 'to'; slug?: string }
export function dispatchHeroPair(from: string, to: string, side?: 'from' | 'to', slug?: string) {
  try { window.dispatchEvent(new CustomEvent<HeroPairDetail>(HERO_PAIR_EVENT, { detail: { from, to, side, slug } })); } catch { /* ignore */ }
}

// GET /v1/notifications returns {notifications: [...], unread: N}. The
// unread count in /v1/me and this list come from the same table, so they
// can only disagree if one of the two fetches failed or went stale —
// callers must take both values from this one response, never mix a
// count from /v1/me with a list from a failed fetch.
export async function fetchNotifications(): Promise<{ list: any[]; unread: number } | null> {
  try {
    const res = await fetch('/api/v1/notifications', { credentials: 'include' });
    if (!res.ok) return null;
    const d = await res.json();
    const list = toArray(Array.isArray(d) ? d : d.notifications);
    const unread = typeof d?.unread === 'number'
      ? d.unread
      : list.filter((n: any) => n && !n.read).length;
    return { list, unread };
  } catch { return null; }
}

export async function fetchSite(): Promise<any> {
  try {
    const res = await fetch('/api/v1/site', { credentials: 'include' });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

// GET /v1/site-status — maintenance gate (owner order 2026-12-06).
// Returns {maintenance, allowed}; allowed=true only for an admin session
// or the owner. The endpoint may not exist yet (404) or the backend may
// be asleep — null means "unknown", and callers must FAIL OPEN (render
// the site normally) so a missing/slow endpoint can never take the site
// down. Only an explicit {maintenance: true, allowed: false} blocks.
export interface SiteStatus { maintenance: boolean; allowed: boolean }
export async function fetchSiteStatus(): Promise<SiteStatus | null> {
  try {
    const res = await fetch('/api/v1/site-status', { credentials: 'include' });
    if (!res.ok) return null;
    const d = await res.json();
    return { maintenance: !!d?.maintenance, allowed: !!d?.allowed };
  } catch { return null; }
}

// GET /v1/features — which converter features this plan may use. The
// backend enforces the same flags (403 feature_locked), so a failed or
// stale fetch must never unlock a paid feature: null means "unknown",
// and callers treat unknown as locked.
export interface PlanFeatures { gps_remover: boolean; compare: boolean; batch_rename: boolean; target_size: boolean; compress_toggle: boolean; ai_data_remover: boolean }
export async function fetchFeatures(): Promise<PlanFeatures | null> {
  try {
    const res = await fetch('/api/v1/features', { credentials: 'include' });
    if (!res.ok) return null;
    const d = await res.json();
    return {
      gps_remover: !!d?.gps_remover,
      compare: !!d?.compare,
      batch_rename: !!d?.batch_rename,
      target_size: !!d?.target_size,
      compress_toggle: !!d?.compress_toggle,
      ai_data_remover: !!d?.ai_data_remover,
    };
  } catch { return null; }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function truncateMiddle(name: string, max = 34): string {
  if (name.length <= max) return name;
  const head = Math.ceil((max - 3) / 2), tail = Math.floor((max - 3) / 2);
  return `${name.slice(0, head)}…${name.slice(-tail)}`;
}
