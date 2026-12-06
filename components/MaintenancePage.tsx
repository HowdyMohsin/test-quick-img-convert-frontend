'use client';
import Link from 'next/link';
import { Wrench } from 'lucide-react';
import { brand } from '@/lib/brand';

// Maintenance page (owner order 2026-12-06): shown site-wide to public
// visitors while maintenance_mode is on. Our blue (#1E3A8A) design, no
// converter, no broken UI. The owner/admin (allowed=true) never sees
// this — the gate in SiteChrome renders the site normally for them.
export function MaintenancePage() {
  return (
    <div
      data-testid="maintenance-page"
      className="flex min-h-screen flex-col items-center justify-center px-4 py-16 text-center text-white"
      style={{ background: 'linear-gradient(180deg, #0A1F5C 0%, #1E3A8A 60%, #16295E 100%)' }}
    >
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/25">
        <Wrench className="h-8 w-8 text-white" aria-hidden />
      </span>
      <h1 className="mt-6 text-4xl font-extrabold tracking-tight sm:text-5xl">We&rsquo;ll be back soon</h1>
      <p className="mt-3 max-w-md text-lg text-blue-100">
        {brand.name} is under maintenance right now. We&rsquo;re working on improvements
        and will be back shortly. Thanks for your patience.
      </p>
      <p className="mt-8 text-sm text-blue-200">
        Site owner? <Link href="/login" className="font-semibold text-white underline underline-offset-2">Sign in</Link> to access the site while maintenance is on.
      </p>
    </div>
  );
}
