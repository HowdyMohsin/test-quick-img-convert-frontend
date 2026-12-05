'use client';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { brand } from '@/lib/brand';
import { apiFetch, fetchMe, fetchNotifications, ME_REFRESH_EVENT, type MeResponse } from '@/lib/api';
import { Container } from './ui';
import { ArrowLeftRight, Bell, CreditCard, LogOut, User, X } from 'lucide-react';

export function useMe() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loaded, setLoaded] = useState(false);
  const pathname = usePathname();
  const firstPath = useRef(true);
  const refresh = useCallback(async () => {
    const m = await fetchMe();
    setMe(m);
    setLoaded(true);
  }, []);
  useEffect(() => {
    let live = true;
    fetchMe().then((m) => { if (live) { setMe(m); setLoaded(true); } });
    // The session is known once — but usage changes when the user
    // converts (possibly in another tab), and the header must not keep
    // showing the old numbers. Re-fetch when the window regains focus
    // and whenever a conversion tells us the session data changed.
    const onRefresh = () => { void refresh(); };
    window.addEventListener(ME_REFRESH_EVENT, onRefresh);
    window.addEventListener('focus', onRefresh);
    return () => {
      live = false;
      window.removeEventListener(ME_REFRESH_EVENT, onRefresh);
      window.removeEventListener('focus', onRefresh);
    };
  }, [refresh]);
  // The header and the account page fetch /v1/me independently. When
  // the user navigates (e.g. to /account after a conversion was
  // refunded), the header must not keep showing the number it fetched
  // before the refund — re-fetch on every route change so both always
  // show the same fresh count. The first run is skipped: the mount
  // fetch above already covered it.
  useEffect(() => {
    if (firstPath.current) { firstPath.current = false; return; }
    void refresh();
  }, [pathname, refresh]);
  return { me, loaded, refresh };
}

export function Header({ me, loaded, onSignOut }: { me: MeResponse | null; loaded: boolean; onSignOut?: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Clicking anywhere outside the profile dropdown (or the avatar
  // button) closes it. The avatar button itself toggles via onClick;
  // the mousedown listener only fires for clicks outside the wrapper.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [unread, setUnread] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const user = me?.user;
  const resetsIn = me?.usage?.resets_at ? Math.max(0, new Date(me.usage.resets_at).getTime() - Date.now()) : null;
  const resetsText = resetsIn == null ? '' : `${Math.floor(resetsIn / 3600000)}h ${Math.floor((resetsIn % 3600000) / 60000)}m`;

  // The unread count is refreshed from the notifications endpoint (one
  // fetch gives list + count from the same query). There is NO drawer
  // any more: the bell navigates to /account?tab=notifications.
  useEffect(() => {
    if (!user) return;
    setUnread(me?.unread_notifications || 0);
    fetchNotifications().then((res) => {
      if (!res) return;
      setUnread(res.unread);
      setNotificationsLoaded(true);
    });
  }, [user, me?.unread_notifications]);

  useEffect(() => { if (!user) setSigningOut(false); }, [user]);

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setMenuOpen(false);
    // The free backend sleeps when idle: awaiting the logout call can
    // take up to a minute, during which the first click looked dead.
    // Fire it, but never make the user wait more than 5s — the local
    // sign-out (clearing the header state and leaving the page) happens
    // regardless.
    const logout = apiFetch('/v1/auth/logout', { method: 'POST' }).catch(() => {});
    await Promise.race([logout, new Promise((r) => setTimeout(r, 5000))]);
    onSignOut?.();
    router.push('/');
    router.refresh();
  };

  return <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
    <Container className="flex h-16 items-center gap-4">
      <Link href="/" aria-label={brand.name} className="flex shrink-0 items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded">
        {/* Logo: the bolt mark (logo-mark.svg, white bolt on indigo — the
            same in both themes) + the name as REAL TEXT. The old
            logo.svg baked the name in as SVG text with a hardcoded
            fill="#0F172A" (near-black), and an <img> cannot inherit the
            theme — so in dark theme the name was dark-on-dark and
            invisible (owner bug 2026-12-05 05:22). text-ink is
            #0F172A in light theme and #E2E8F0 in dark theme, so the
            name is readable in both. */}
        <img src={brand.logoMark} alt="" className="h-8 w-8 shrink-0" />
        <span className="whitespace-nowrap text-[19px] font-extrabold leading-none tracking-tight text-ink">{brand.name}</span>
      </Link>
      <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
        <Link href="/#formats" className="rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Converters</Link>
        <Link href="/pricing" className="rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Pricing</Link>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        {!loaded ? (
          // The session is not known yet (fresh tab, backend waking).
          // Show a neutral placeholder, never "Log in / Sign up" for a
          // user who is actually signed in.
          <span className="hidden h-10 w-36 animate-pulse rounded-card bg-soft sm:block" aria-hidden="true" />
        ) : !user ? (
          <>
            <Link href="/login" className="rounded-card px-3 py-2 text-sm font-semibold text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Log in</Link>
            <Link href="/login?mode=register" className="rounded-card bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primaryDark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Sign up</Link>
          </>
        ) : (
          <>
            {/* Bell BEFORE the avatar: a real button that navigates to the
                Notifications tab. Confirmed spec (2026-12-05): simple
                light-purple outline bell, NO number badge — only a small
                red dot at the top-right while there are unread
                notifications, and the bell rings (subtle shake) while
                unread > 0. No drawer, no dropdown. */}
            <button onClick={() => router.push('/account?tab=notifications')}
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
              className="relative flex h-9 w-9 items-center justify-center rounded-full text-indigo-400 hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <Bell className={`h-5 w-5${unread > 0 ? ' animate-bell-ring' : ''}`} aria-hidden />
              {unread > 0 && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-danger ring-2 ring-surface" aria-hidden />
              )}
            </button>
            <div className="relative" ref={menuRef}>
              <button onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen} aria-haspopup="menu"
                aria-label="Account menu"
                className="relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-primary text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                {user.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.avatar_url.startsWith('/v1/') ? `/api${user.avatar_url}` : user.avatar_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  (user.display_name || user.email || '?')[0].toUpperCase()
                )}
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 mt-2 w-64 rounded-card-lg border border-line bg-surface py-1 shadow-card">
                  <div className="border-b border-line px-4 py-2.5">
                    <p className="flex items-center gap-2 text-sm font-bold text-ink">
                      <span className="min-w-0 truncate">{user.display_name || user.email}</span>
                      {/* The plan comes from the signed-in user's own
                          session (/v1/me user.plan) — never hard-coded,
                          so it shows whichever plan the user has,
                          including an admin-created plan they bought. */}
                      <span className="shrink-0 rounded-full bg-indigo-50 dark:bg-indigo-950 px-2 py-0.5 text-[11px] font-bold text-primary">{(user.plan || 'free').split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}</span>
                    </p>
                    <p className="truncate text-xs text-muted">{user.email}</p>
                    {me?.usage && (
                      <p className="mt-1 text-xs text-muted">{me.usage.used} of {me.usage.limit} conversions used today{resetsText ? ` · resets in ${resetsText}` : ''}</p>
                    )}
                  </div>
                  {[
                    { href: '/account?tab=overview', label: 'Account', Icon: User },
                    { href: '/account?tab=conversions', label: 'Conversions', Icon: ArrowLeftRight },
                    { href: '/account?tab=plan', label: 'Plan and billing', Icon: CreditCard },
                  ].map((l) => (
                    <Link key={l.href} role="menuitem" href={l.href} onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"><l.Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden />{l.label}</Link>
                  ))}
                  {/* Notifications is a link to the Notifications tab now —
                      the drawer is deleted. */}
                  <Link role="menuitem" href="/account?tab=notifications" onClick={() => setMenuOpen(false)}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
                    <Bell className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    Notifications
                    {unread > 0 && <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-white">{unread}</span>}
                  </Link>
                  <button role="menuitem" onClick={signOut} disabled={signingOut} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-danger hover:bg-soft disabled:opacity-50"><LogOut className="h-4 w-4 shrink-0" aria-hidden />{signingOut ? 'Signing out…' : 'Sign out'}</button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Container>
  </header>;
}

export function AnnouncementBar({ text }: { text?: string | null }) {
  const [dismissed, setDismissed] = useState(false);
  if (!text || dismissed) return null;
  return <div className="bg-primary px-4 py-2 text-center text-sm font-medium text-white">
    <span>{text}</span>
    <button onClick={() => setDismissed(true)} aria-label="Dismiss announcement" className="ml-3 inline-flex items-center justify-center rounded px-2 py-0.5 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"><X className="h-4 w-4" /></button>
  </div>;
}
