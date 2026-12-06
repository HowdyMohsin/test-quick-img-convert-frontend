'use client';
import { useEffect, useState } from 'react';
import { fetchSite } from '@/lib/api';

// Dynamic retention line (owner order 2026-12-06, item 10): the upload
// box must show the ACTUAL retention that applies — from the backend's
// `history_retention_days` admin setting (GET /v1/site), never a
// hardcoded value. The backend applies ONE global retention to every
// file (app/pipeline.py retention_hours_for_store): the setting in days
// × 24h. Code default is 1 day when unset, live value is 7 days.
// Formatting: 1 day reads as "24 hours" (the line users already know),
// more days read as "N days" — the wording fits every plan and every
// admin value (1 / 7 / 30 days).
// While the value is still loading (or the fetch fails), the line shows
// the code default ("24 hours") — the same fallback the backend uses.

export function retentionLine(days: number | null): string {
  const d = typeof days === 'number' && Number.isFinite(days) && days >= 1 ? Math.floor(days) : 1;
  return d <= 1 ? 'Files auto-delete after 24 hours' : `Files auto-delete after ${d} days`;
}

export function useRetentionDays(): number | null {
  const [days, setDays] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetchSite().then((d) => {
      if (!live) return;
      if (d && typeof d.history_retention_days === 'number') setDays(d.history_retention_days);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  return days;
}

// The upload-box retention line (HeroPicker). Renders the dynamic line.
export function RetentionLine() {
  const days = useRetentionDays();
  return <p className="mt-3 text-center text-xs text-muted">{retentionLine(days)}</p>;
}

// The same dynamic text as a trust-chip line (home page / pair page
// "Files auto-delete after 24 hours" chips). Renders only the text.
export function RetentionText() {
  const days = useRetentionDays();
  return <>{retentionLine(days)}</>;
}
