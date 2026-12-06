'use client';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { brand } from '@/lib/brand';
import { fetchMe, fetchNotifications, ME_REFRESH_EVENT, type MeResponse } from '@/lib/api';
import { Container } from './ui';
import { Bell, X } from 'lucide-react';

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
    // I-15: the header showed an empty grey pill forever when the
    // backend was slow to wake (cold Render can take 10s+), so
    // signed-out visitors never saw Log in / Sign up. Bound the
    // placeholder: after 6 s resolve as "loaded" (signed-out links
    // show); if the fetch later returns a signed-in user, the header
    // swaps to the avatar then. Never a perpetual pill.
    const timer = setTimeout(() => { if (live) setLoaded(true); }, 6000);
    fetchMe().then((m) => { if (live) { clearTimeout(timer); setMe(m); setLoaded(true); } });
    // The session is known once — but usage changes when the user
    // converts (possibly in another tab), and the header must not keep
    // showing the old numbers. Re-fetch when the window regains focus
    // and whenever a conversion tells us the session data changed.
    const onRefresh = () => { void refresh(); };
    window.addEventListener(ME_REFRESH_EVENT, onRefresh);
    window.addEventListener('focus', onRefresh);
    return () => {
      live = false;
      clearTimeout(timer);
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

export function Header({ me, loaded }: { me: MeResponse | null; loaded: boolean }) {
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [unread, setUnread] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const user = me?.user;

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

  // White sticky header on every page (owner order 2026-12-06, items 2
  // + 4): the old transparent overlay over the dark home hero is gone —
  // the header is solid surface (white in light theme) and sticks to
  // the top on scroll. The thin top utility bar above it scrolls away
  // (it lives in SiteChrome, outside this sticky header).
  return <header className="sticky top-0 z-40 border-b border-line bg-surface">
    <Container className="flex h-20 items-center gap-4">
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
            {/* Profile avatar (owner 2026-12-06): NO dropdown any more.
                The avatar is a bit bigger and shows ONLY the active plan
                badge, centred at its bottom edge. Clicking it goes
                straight to the account page. Sign out lives on the
                account page (Security tab). */}
            <button onClick={() => router.push('/account')} aria-label="Account"
              className="relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
              <span className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 border-primary bg-primary text-sm font-bold text-white">
                {user.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.avatar_url.startsWith('/v1/') ? `/api${user.avatar_url}` : user.avatar_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  (user.display_name || user.email || '?')[0].toUpperCase()
                )}
              </span>
              {/* Active plan badge (from the signed-in user's own session
                  /v1/me user.plan — never hard-coded, so it shows
                  whichever plan the user has, including an admin-created
                  plan they bought). */}
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-white ring-2 ring-surface shadow-sm">
                {(user.plan || 'free').split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}
              </span>
            </button>
          </>
        )}
      </div>
    </Container>
  </header>;
}

export function TopBar() {
  // Thin utility bar ABOVE the main header (owner order 2026-12-06,
  // item 3): Terms, Privacy and Help & Support on the right. It is a
  // normal block, NOT sticky — it scrolls away and only the main white
  // header sticks (item 4). Help & Support goes to the account page's
  // existing Help & Support tab; no new page is invented.
  return <div className="border-b border-line bg-soft">
    <Container className="flex h-8 items-center justify-end gap-1">
      <Link href="/terms" className="rounded px-2 py-1 text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Terms</Link>
      <Link href="/privacy-policy" className="rounded px-2 py-1 text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Privacy</Link>
      <Link href="/account?tab=help" className="rounded px-2 py-1 text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Help &amp; Support</Link>
    </Container>
  </div>;
}

export function AnnouncementBar({ text }: { text?: string | null }) {
  const [dismissed, setDismissed] = useState(false);
  if (!text || dismissed) return null;
  return <div className="bg-primary px-4 py-2 text-center text-sm font-medium text-white">
    <span>{text}</span>
    <button onClick={() => setDismissed(true)} aria-label="Dismiss announcement" className="ml-3 inline-flex items-center justify-center rounded px-2 py-0.5 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"><X className="h-4 w-4" /></button>
  </div>;
}
