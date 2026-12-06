'use client';
import React, { useEffect, useState } from 'react';
import { Header, AnnouncementBar, TopBar, useMe } from './Header';
import { ToastProvider } from './Toast';
import { Footer } from './Footer';
import { ConsentBar } from './ConsentBar';
import { ExitPopup } from './Popups';
import { MaintenancePage } from './MaintenancePage';
import { fetchSiteStatus } from '@/lib/api';
import { usePathname } from 'next/navigation';

const NO_CHROME_POPUP = ['/login', '/account', '/forgot-password', '/reset-password', '/verify-email', '/privacy-policy', '/terms'];

// Auth pages are exempt from the maintenance gate: a signed-out owner
// must be able to reach /login and sign in (which is what makes
// allowed=true) while maintenance is on.
const AUTH_PATHS = ['/login', '/forgot-password', '/reset-password', '/verify-email'];

export function SiteChrome({ children }: { children: React.ReactNode }) {
  const { me, loaded, refresh } = useMe();
  const pathname = usePathname();
  const [announcement, setAnnouncement] = useState<string | null>(null);
  // Maintenance gate (owner order 2026-12-06): GET /v1/site-status on
  // load. maintenance==true AND allowed==false renders the maintenance
  // page instead of the whole site (header/footer included). Any other
  // outcome — maintenance off, allowed owner/admin, endpoint missing
  // (404), network failure, or a slow backend — renders the site
  // normally (fail open). The status starts unknown and the site renders
  // underneath; a slow fetch resolves to normal after 3 s at the latest
  // so the gate can never leave visitors staring at a blank page while
  // the backend wakes up.
  const [maintenanceBlocked, setMaintenanceBlocked] = useState(false);
  useEffect(() => {
    if (AUTH_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) { setMaintenanceBlocked(false); return; }
    let live = true;
    const timer = setTimeout(() => { if (live) setMaintenanceBlocked(false); }, 3000);
    fetchSiteStatus().then((s) => {
      if (!live) return;
      clearTimeout(timer);
      setMaintenanceBlocked(!!s && s.maintenance && !s.allowed);
    });
    return () => { live = false; clearTimeout(timer); };
  }, [pathname]);
  // Re-fetch the session on navigation: after a login the header must
  // show the signed-in state on the very next page, not keep the stale
  // logged-out links from the previous page.
  useEffect(() => { refresh(); }, [pathname, refresh]);
  useEffect(() => {
    fetch('/api/v1/site', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.announcement?.text && d.announcement.enabled !== false) setAnnouncement(d.announcement.text); })
      .catch(() => {});
  }, []);
  const showExit = (pathname === '/' || pathname === '/pricing') && !NO_CHROME_POPUP.includes(pathname);
  if (maintenanceBlocked) return <MaintenancePage />;
  return <ToastProvider>
    <AnnouncementBar text={announcement} />
    {/* Top utility bar (Terms / Privacy / Help & Support, owner order
        2026-12-06 item 3) sits ABOVE the header and scrolls away; the
        white header below it is sticky (item 4). The header is white on
        every page now — no transparent overlay over the home hero. */}
    <TopBar />
    <Header me={me} loaded={loaded} />
    <main className="min-h-[60vh]">{children}</main>
    <Footer />
    <ConsentBar />
    {showExit && <ExitPopup />}
  </ToastProvider>;
}
