'use client';
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, BarChart3, Bell, BookOpen, Calendar, Check, CheckCircle2, Clock, CreditCard, Crown, Download, Eye, FileText, Headphones, History, Home, Laptop, LayoutGrid, Lock, LogOut, Mail, MessageCircle, Newspaper, Pencil, PieChart, RefreshCw, ShieldCheck, Upload, User, X, ZoomIn, ZoomOut } from 'lucide-react';
import QRCode from 'react-qr-code';
import {
  apiFetch, fetchAvatars, fetchMe, fetchNotifications, formatBytes, formatMB, notifyMeChanged, timeAgo, toArray, truncateMiddle,
  type AvatarOption, type MeResponse,
} from '@/lib/api';
import { Accordion, Badge, Button, Card, Container, CopyField, Input, Modal, PasswordField, Progress, Select, Switch, Tabs, Toast } from '@/components/ui';
import { ErrorBoundary } from '@/components/ErrorBoundary';

// ---------------------------------------------------------------------------
// Account page — 8 tabs, TOP tab navigation (final design, 2026-12-05).
// Colours: the site's own tokens (primary / ink / muted / surface /
// soft / line) for text and borders, PLUS the reference's purple/violet
// gradients and neon accents on the account page — the owner explicitly
// ordered the reference gradients on 2026-12-05 05:11, and on 05:14
// ordered them in BOTH light and dark themes (see .acct-* in
// app/globals.css: light = soft violet gradients, dark = the deep
// violet/indigo of the reference). Data is OURS and in CONVERSION COUNTS vs the daily plan
// limit (free 25, basic 100, pro 2000). There is no storage quota — no GB
// storage limit is shown anywhere. "Data Processed" is in MB, never GB.
// NO "Verified" badge on the frontend (owner rule): verification status
// shows ONLY in the admin panel.
// ---------------------------------------------------------------------------

const TABS = [
  { id: 'overview', label: 'Overview', icon: <Home className="h-4 w-4" aria-hidden /> },
  { id: 'conversions', label: 'Conversions', icon: <History className="h-4 w-4" aria-hidden /> },
  { id: 'plan', label: 'Plan & Billing', icon: <LayoutGrid className="h-4 w-4" aria-hidden /> },
  { id: 'usage', label: 'Usage Stats', icon: <BarChart3 className="h-4 w-4" aria-hidden /> },
  { id: 'notifications', label: 'Notifications', icon: <Bell className="h-4 w-4" aria-hidden /> },
  { id: 'security', label: 'Security', icon: <ShieldCheck className="h-4 w-4" aria-hidden /> },
  { id: 'profile', label: 'Profile', icon: <User className="h-4 w-4" aria-hidden /> },
  { id: 'help', label: 'Help & Support', icon: <Headphones className="h-4 w-4" aria-hidden /> },
];
const VALID_TABS = new Set(TABS.map((t) => t.id));
// Highest plan id: no Upgrade button is shown for it (F6).
const HIGHEST_PLAN = 'pro';
const PLAN_LABELS: Record<string, string> = { anonymous: 'Anonymous', free: 'Free', basic: 'Basic', pro: 'Pro' };
const PLAN_PRICES: Record<string, string> = { free: '$0', basic: '$4', pro: '$9' };
const fmtDate = (v: unknown): string => {
  if (typeof v !== 'string' && typeof v !== 'number') return '—';
  const d = new Date(v);
  // Fixed locale (F14): the Member-since date must not shift with the
  // browser's locale.
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};
const fmtDateTime = (v: unknown): string => {
  if (typeof v !== 'string' && typeof v !== 'number') return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
// Overview "Recent Conversions" date (reference collage, owner
// 2026-12-06): "2 Dec, 2026 • 2:15 PM" — day-first with a bullet
// separator. Used ONLY in the Overview list; fmtDateTime above stays
// the shared format for the Conversions tab and Security tab.
const fmtOverviewDate = (ms: number): string => {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let h = d.getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${months[d.getMonth()]}, ${d.getFullYear()} • ${h}:${mm} ${ampm}`;
};
const textOf = (v: unknown): string => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : '—');
const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clampPct = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const pluralConv = (n: number) => `${n} conversion${n === 1 ? '' : 's'}`;

// Payment History IDs (owner order 2026-12-06): the user's EMAIL and
// PAYMENT ID are the main identifiers the owner checks against Stripe +
// admin records, so every payment row shows its subscription/payment ID
// and receipt reference, copyable. The backend returns these on
// GET /v1/payments/history as subscription/payment ID + receipt_no;
// field names are read tolerantly (new names first, older aliases
// after) so the table works before and after the backend lands.
const paymentIdOf = (p: any): string => [p?.subscription_id, p?.payment_id, p?.provider_subscription_id, p?.stripe_subscription_id, p?.provider_payment_id, p?.id]
  .find((v) => typeof v === 'string' && v) || '';
const receiptOf = (p: any): string => [p?.receipt_no, p?.receipt_number, p?.receipt_id, p?.receipt]
  .find((v) => typeof v === 'string' && v) || '';
// Current subscription ID from /v1/me (same tolerant read: the backend
// exposes it as subscription_id / stripe_subscription_id / id).
const subscriptionIdOf = (s: any): string => [s?.subscription_id, s?.stripe_subscription_id, s?.provider_subscription_id, s?.id]
  .find((v) => typeof v === 'string' && v) || '';

// Small copyable ID cell for the Payment History table: the full value
// sits in the title attr, the cell shows a truncated mono value, and
// Copy puts the FULL value on the clipboard.
function CopyIdCell({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return <span className="inline-flex items-center gap-1.5">
    <code className="font-mono text-xs text-ink" title={value}>{truncateMiddle(value, 18)}</code>
    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable — the text stays selectable */ } }}
      className="shrink-0 rounded text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{copied ? 'Copied' : 'Copy'}</button>
  </span>;
}

// 2FA setup (owner 2026-12-05 05:32): the manual entry code is the
// base32 TOTP secret. The backend returns it as `secret`, but a
// backend that only returns the otpauth URL carries the same secret
// in its ?secret= query param — derive it so the manual code is
// ALWAYS shown below the QR code, never dropped when a QR image
// exists. Never invent a secret: null when neither source has one.
const secretFromOtpauthUrl = (url?: string | null): string | null => {
  if (!url) return null;
  try {
    const s = new URL(url).searchParams.get('secret');
    if (s) return s;
  } catch { /* not a parseable URL — fall through to the regex */ }
  const m = /[?&]secret=([^&]+)/.exec(url);
  return m ? decodeURIComponent(m[1]) : null;
};

// Avatar: square <img> when the backend gives an avatar_url, initial
// letter fallback when it is missing or the image fails to load.
// Q2 (owner 04:28): the 10 default avatars are ILLUSTRATED FILE FORMATS
// (JPG, PNG, WEBP, GIF, SVG, PDF, BMP, TIFF, AVIF, ICO), keys
// avatar-jpg … avatar-ico, 1:1 1024x1024, added via the admin. The
// picker renders whatever GET /v1/avatars returns — no hardcoded list,
// no images created here.
// Format pair (e.g. JPG → PNG): the arrow is a Lucide icon, never a
// text glyph — the HTML design file writes "JPG → PNG" as text, and the
// owner order (2026-12-05 05:20) replaces every such glyph with a
// React library icon. Used in the Overview list, the Conversions
// table and the preview caption so the three places cannot drift.
function FormatPair({ from, to }: { from: string; to: string }) {
  return <span className="inline-flex items-center gap-1">{from.toUpperCase()}<ArrowRight className="h-3 w-3 shrink-0" aria-hidden />{to.toUpperCase()}</span>;
}

function AvatarImg({ url, name, email, size = 64, rounded = 'rounded-full', className = '' }: { url?: string | null; name?: string; email?: string; size?: number; rounded?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const initial = ((name || email || '?')[0] || '?').toUpperCase();
  if (url && !failed) {
    // The backend returns a relative /v1/... avatar URL; on this
    // frontend host it must go through the /api rewrite to the
    // backend, or the <img> 404s (owner bug 2026-12-05 20:38: every
    // custom upload showed broken). Absolute URLs pass through.
    const src = url.startsWith('/v1/') ? `/api${url}` : url;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" width={size} height={size} onError={() => setFailed(true)}
      className={`shrink-0 ${rounded} object-cover ${className}`} style={{ width: size, height: size }} />;
  }
  return <span aria-hidden
    className={`flex shrink-0 items-center justify-center ${rounded} bg-primary font-bold text-white ${className}`}
    style={{ width: size, height: size, fontSize: Math.max(14, size * 0.38) }}>{initial}</span>;
}

// Custom avatar crop/position editor (Q7, owner 04:39): after the user
// picks their own photo, they DRAG it to position it and ZOOM in/out
// inside the square avatar area — the default position is CENTRED, so
// a tall/portrait photo (e.g. 512x1024 with the face at the top) can be
// dragged until the face shows. Plain React + canvas only: no crop
// library is added. On save, the visible square is drawn to a 512x512
// canvas and the PNG blob is handed to the caller for upload.
const CROP_PREVIEW = 280;
const CROP_OUTPUT = 512;
const CROP_ZOOM_MIN = 1;
const CROP_ZOOM_MAX = 3;

function AvatarCropEditor({ src, saving, onCancel, onSave }: {
  src: string; saving: boolean;
  onCancel: () => void; onSave: (blob: Blob) => void;
}) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  // Cover-fit base scale: the image always fills the square.
  const base = size ? Math.max(CROP_PREVIEW / size.w, CROP_PREVIEW / size.h) : 1;
  const dispW = size ? size.w * base * zoom : 0;
  const dispH = size ? size.h * base * zoom : 0;
  // Clamp the drag offset so the image always covers the square —
  // the user can never drag it far enough to show empty space.
  const clampOffset = (x: number, y: number, z: number) => {
    if (!size) return { x: 0, y: 0 };
    const mx = Math.max(0, (size.w * base * z - CROP_PREVIEW) / 2);
    const my = Math.max(0, (size.h * base * z - CROP_PREVIEW) / 2);
    return { x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) };
  };
  const applyZoom = (z: number) => {
    const nz = Math.max(CROP_ZOOM_MIN, Math.min(CROP_ZOOM_MAX, z));
    setZoom(nz);
    setOffset((o) => clampOffset(o.x, o.y, nz));
  };
  const resetView = () => { setZoom(1); setOffset({ x: 0, y: 0 }); };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!size || saving) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setOffset(clampOffset(d.ox + (e.clientX - d.px), d.oy + (e.clientY - d.py), zoom));
  };
  const endDrag = () => { dragRef.current = null; setDragging(false); };

  const save = () => {
    if (!size || saving) return;
    const img = new Image();
    img.onload = () => {
      const s = base * zoom;
      const left = CROP_PREVIEW / 2 + offset.x - dispW / 2;
      const top = CROP_PREVIEW / 2 + offset.y - dispH / 2;
      const sx = Math.max(0, -left / s);
      const sy = Math.max(0, -top / s);
      const sw = Math.min(size.w - sx, CROP_PREVIEW / s);
      const sh = Math.min(size.h - sy, CROP_PREVIEW / s);
      const canvas = document.createElement('canvas');
      canvas.width = CROP_OUTPUT; canvas.height = CROP_OUTPUT;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, CROP_OUTPUT, CROP_OUTPUT);
      canvas.toBlob((blob) => { if (blob) onSave(blob); }, 'image/png');
    };
    img.onerror = () => setLoadError(true);
    img.src = src;
  };

  if (loadError) {
    return <div>
      <p className="text-sm text-muted">That image could not be opened. Try a different PNG, JPEG or WebP file.</p>
      <div className="mt-4 flex justify-end"><Button variant="secondary" onClick={onCancel}>Close</Button></div>
    </div>;
  }
  return <div>
    <div
      className={`relative mx-auto touch-none select-none overflow-hidden rounded-card border border-line bg-soft ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      style={{ width: CROP_PREVIEW, height: CROP_PREVIEW }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
      role="img" aria-label="Drag the photo to position it inside your avatar">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" draggable={false} onDragStart={(e) => e.preventDefault()}
        onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        onError={() => setLoadError(true)}
        className="absolute max-w-none"
        style={size
          ? { width: dispW, height: dispH, left: CROP_PREVIEW / 2 + offset.x - dispW / 2, top: CROP_PREVIEW / 2 + offset.y - dispH / 2 }
          : { visibility: 'hidden' }} />
      {!size && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted">Loading image…</p>}
      {/* Round-avatar guide: the avatar shows as a circle, so the
          dashed circle shows what will actually be visible. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 rounded-full border-2 border-dashed border-white [box-shadow:0_0_0_1px_rgba(0,0,0,0.25)]" />
    </div>
    <div className="mt-4 flex items-center gap-2">
      <button type="button" onClick={() => applyZoom(zoom - 0.25)} disabled={saving || zoom <= CROP_ZOOM_MIN} aria-label="Zoom out"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-soft text-ink hover:bg-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">
        <ZoomOut className="h-4 w-4" aria-hidden />
      </button>
      <input type="range" min={CROP_ZOOM_MIN} max={CROP_ZOOM_MAX} step={0.05} value={zoom} disabled={saving}
        onChange={(e) => applyZoom(Number(e.target.value))} aria-label="Zoom"
        className="min-w-0 flex-1 accent-primary" />
      <button type="button" onClick={() => applyZoom(zoom + 0.25)} disabled={saving || zoom >= CROP_ZOOM_MAX} aria-label="Zoom in"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-soft text-ink hover:bg-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">
        <ZoomIn className="h-4 w-4" aria-hidden />
      </button>
      <span className="w-12 shrink-0 text-right text-xs font-semibold text-muted">{Math.round(zoom * 100)}%</span>
    </div>
    <p className="mt-2 text-xs text-muted">Drag the photo to position it — the circle shows what your round avatar will show. Zoom works from 100% to 300%.</p>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" onClick={resetView} disabled={saving}>Reset position</Button>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!size || saving}>{saving ? 'Saving…' : 'Save avatar'}</Button>
      </div>
    </div>
  </div>;
}

// Design fidelity (owner 2026-12-05 05:11 + 05:14): the reference uses
// illustrated/image icons throughout, set in gradient chips — never
// plain text or emoji. Lucide icons in a violet/amber/green/blue
// gradient chip are the site's icon system; the gradient + white icon
// reads identically in the light and dark themes.
function IconChip({ children, tone = 'violet', size = 40, iconSize = 20, className = '' }: {
  children: React.ReactNode; tone?: 'violet' | 'amber' | 'green' | 'blue'; size?: number; iconSize?: number; className?: string;
}) {
  const toneClass = tone === 'amber' ? 'acct-chip-amber' : tone === 'green' ? 'acct-chip-green' : tone === 'blue' ? 'acct-chip-blue' : 'acct-chip';
  return <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-xl ${toneClass} ${className}`}
    style={{ width: size, height: size }}>
    <span className="flex items-center justify-center" style={{ width: iconSize, height: iconSize }}>{children}</span>
  </span>;
}

// File thumbnail: a small format tile (no new images — the tile is a
// gradient chip with the format text, matching the reference's
// illustrated thumbnails in style).
function FileTile({ pair, from, to }: { pair?: string; from?: string; to?: string }) {
  const ext = (to || pair?.split('-to-')?.[1] || from || '?').toUpperCase().slice(0, 4);
  return <span aria-hidden className="acct-file-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-card text-[11px] font-extrabold tracking-wide">{ext}</span>;
}

// Recent Conversions thumbnail (owner 2026-12-06, reference collage):
// the REAL converted file image — preview_url == download_url (same
// signed URL, valid until expires_at) — with the format tile as the
// fallback for expired / non-image / failed loads. The href + expired
// flags come from the caller (same helpers as the Download button).
function HistoryThumb({ row, href, expired }: { row: HistoryRow; href: string; expired: boolean }) {
  const [failed, setFailed] = useState(false);
  if (row.status !== 'done' || expired || !row.id || failed) {
    return <FileTile pair={row.pair} from={row.from} to={row.to} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={href} alt="" loading="lazy" onError={() => setFailed(true)}
    className="h-12 w-12 shrink-0 rounded-lg object-cover" />;
}

// History row actions (shared by the Overview "Recent Conversions" list
// and the Conversions tab table, so the expiry rule cannot drift between
// them — F3). Eye = preview in a modal, never a download. When the
// download has expired there is no eye and no Download button, only the
// "Download expired" state — exactly the same in both places.
// showPreview / downloadOutline (owner 2026-12-06, reference collage):
// the Overview "Recent Conversions" rows have NO eye button and an
// OUTLINED purple Download button, as in the reference. Both default
// to the current behaviour, so the Conversions tab table is unchanged.
function HistoryRowActions({ row, expired, href, onPreview, showPreview = true, downloadOutline = false }: { row: HistoryRow; expired: boolean; href: string; onPreview: (row: HistoryRow) => void; showPreview?: boolean; downloadOutline?: boolean }) {
  if (row.status !== 'done' || !row.id) return null;
  if (expired) return <span className="shrink-0 text-xs text-muted">Download expired</span>;
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {showPreview && (
        <button type="button" onClick={() => onPreview(row)} aria-label={`Preview ${row.fileName}`} title="Preview"
          className="flex h-7 w-7 items-center justify-center rounded-card bg-soft text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <Eye className="h-4 w-4" aria-hidden />
        </button>
      )}
      <a href={href} className={downloadOutline
        ? 'inline-flex items-center gap-1 rounded-card border border-violet-500/60 bg-transparent px-3 py-1.5 text-xs font-semibold text-violet-600 hover:bg-violet-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-violet-300 dark:hover:bg-violet-500/10'
        : 'acct-btn-grad inline-flex items-center gap-1 rounded-card px-3 py-1.5 text-xs font-semibold'}><Download className="h-3.5 w-3.5" aria-hidden />Download</a>
    </span>
  );
}

// ---- Small SVG charts (the site uses no chart library; these are pure SVG) ----
// gradient = the reference's BLUE gradient ring (Usage Overview);
// otherwise the solid primary ring. centerTopClass sizes the centre %
// (the Usage Overview % is larger than the Popular Formats %).
function Donut({ pct, size = 148, stroke = 14, centerTop, centerBottom, legend, gradient = false, centerTopClass = 'text-xl font-extrabold' }: {
  pct: number; size?: number; stroke?: number; centerTop: string; centerBottom: string;
  legend?: { label: string; value: string; dot: string }[]; gradient?: boolean; centerTopClass?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = clampPct(pct);
  return <div className="flex flex-wrap items-center gap-5">
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${p}% used`}>
      {gradient && <defs><linearGradient id="donut-blue-grad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#3b82f6" />
        <stop offset="100%" stopColor="#38bdf8" />
      </linearGradient></defs>}
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-soft" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
        stroke={gradient ? 'url(#donut-blue-grad)' : undefined}
        className={gradient ? undefined : 'stroke-primary'} strokeDasharray={`${(p / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="47%" textAnchor="middle" className={`fill-ink ${centerTopClass}`}>{centerTop}</text>
      <text x="50%" y="62%" textAnchor="middle" className="fill-muted text-[11px]">{centerBottom}</text>
    </svg>
    {legend && <ul className="min-w-0 flex-1 space-y-3 text-sm">
      {legend.map((l) => <li key={l.label} className="flex items-center gap-2">
        <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: l.dot }} />
        <span className="text-muted">{l.label}</span><strong className="ml-auto pl-4 text-ink">{l.value}</strong>
      </li>)}
    </ul>}
  </div>;
}

function LineChart({ points, height = 120, color = '#4F46E5' }: { points: number[]; height?: number; color?: string }) {
  const w = 560; const h = height; const pad = 6;
  const max = Math.max(1, ...points);
  const step = points.length > 1 ? (w - pad * 2) / (points.length - 1) : 0;
  const xy = points.map((v, i) => [pad + i * step, h - pad - (v / max) * (h - pad * 2)] as const);
  const line = xy.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${(pad + (points.length - 1) * step).toFixed(1)},${h - pad} L${pad},${h - pad} Z`;
  return <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Trend chart" preserveAspectRatio="none" style={{ height }}>
    <path d={area} fill={color} opacity={0.12} />
    <path d={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
    {xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={3.5} fill={color} stroke="var(--color-surface)" strokeWidth={1.5} />)}
  </svg>;
}

function BarChart({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(1, ...values);
  return <div className="flex items-end gap-2" role="img" aria-label="Activity chart" style={{ height: 120 }}>
    {values.map((v, i) => (
      <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
        <div className="w-full max-w-10 rounded-t-md bg-gradient-to-t from-indigo-600 to-violet-400" style={{ height: Math.max(4, (v / max) * 88) }} title={`${labels[i]}: ${v}`} />
        <span className="text-[11px] text-muted">{labels[i]}</span>
      </div>
    ))}
  </div>;
}

// Notification category: the backend may send `category`; otherwise
// classify from the title/body keywords so the left filter still works.
function notifCategory(n: any): string {
  const c = typeof n?.category === 'string' ? n.category.toLowerCase() : '';
  if (['conversion', 'conversions'].includes(c)) return 'conversion';
  if (['plan', 'billing', 'payment'].includes(c)) return 'plan';
  if (['security', 'login'].includes(c)) return 'security';
  if (['news', 'update', 'announcement'].includes(c)) return 'news';
  const t = `${n?.title || ''} ${n?.body || ''}`.toLowerCase();
  if (/convert|download|file|format/.test(t)) return 'conversion';
  if (/plan|billing|payment|subscription|upgrade/.test(t)) return 'plan';
  if (/login|security|password|session|sign.?in/.test(t)) return 'security';
  if (/welcome|news|update|feature|announce/.test(t)) return 'news';
  return 'all';
}
const NOTIF_FILTERS = [
  { id: 'all', label: 'All Notifications', icon: <Bell className="h-4 w-4" aria-hidden /> },
  { id: 'conversion', label: 'Conversion Alerts', icon: <RefreshCw className="h-4 w-4" aria-hidden /> },
  { id: 'plan', label: 'Plan & Billing', icon: <Crown className="h-4 w-4" aria-hidden /> },
  { id: 'security', label: 'Security Alerts', icon: <ShieldCheck className="h-4 w-4" aria-hidden /> },
  { id: 'news', label: 'News & Updates', icon: <Newspaper className="h-4 w-4" aria-hidden /> },
];
// Reference notification rows carry a gradient icon chip (bell / crown /
// shield) per category — the same chip style as the rest of the page.
function notifChip(category: string) {
  if (category === 'plan') return <IconChip tone="amber" size={40} iconSize={20}><Crown className="h-5 w-5" aria-hidden /></IconChip>;
  if (category === 'security') return <IconChip tone="blue" size={40} iconSize={20}><ShieldCheck className="h-5 w-5" aria-hidden /></IconChip>;
  if (category === 'news') return <IconChip tone="green" size={40} iconSize={20}><Newspaper className="h-5 w-5" aria-hidden /></IconChip>;
  if (category === 'conversion') return <IconChip size={40} iconSize={20}><RefreshCw className="h-5 w-5" aria-hidden /></IconChip>;
  return <IconChip size={40} iconSize={20}><Bell className="h-5 w-5" aria-hidden /></IconChip>;
}

type HistoryRow = {
  id: string; fileName: string; pair: string; from: string; to: string; status: string;
  inSize: number | null; outSize: number | null; created: string; createdMs: number;
  expiresAt: string | null; downloadUrl: string | null;
};
function normalizeHistory(j: any): HistoryRow | null {
  if (!j || typeof j !== 'object') return null;
  const pair = typeof j.pair_slug === 'string' ? j.pair_slug : (typeof j.pair === 'string' ? j.pair : '');
  const parts = pair.split('-to-');
  const from = typeof j.from_slug === 'string' ? j.from_slug : (parts[0] || '');
  const to = typeof j.to_slug === 'string' ? j.to_slug : (parts[1] || '');
  // B5: prefer the backend's original filename when it sends one; never
  // show an internal path (B6) — out_path is never rendered.
  const fileName = typeof j.original_filename === 'string' && j.original_filename ? j.original_filename
    : typeof j.file_name === 'string' && j.file_name ? j.file_name
    : typeof j.out_name === 'string' && j.out_name ? j.out_name
    : (from && to ? `${from}-to-${to}` : pair || 'Conversion');
  const createdMs = new Date(j.created_at).getTime();
  return {
    id: typeof j.id === 'string' ? j.id : '',
    fileName, pair, from, to,
    status: typeof j.status === 'string' ? j.status : '',
    inSize: numOf(j.in_size), outSize: numOf(j.out_size),
    created: fmtDateTime(j.created_at), createdMs: Number.isNaN(createdMs) ? 0 : createdMs,
    expiresAt: typeof j.expires_at === 'string' ? j.expires_at : null,
    // B2: prefer the backend download_url when present.
    downloadUrl: typeof j.download_url === 'string' && j.download_url ? j.download_url : null,
  };
}

function AccountInner() {
  const params = useSearchParams();
  const router = useRouter();
  const rawTab = params.get('tab') || 'overview';
  // F1: an invalid ?tab= must never render a blank area — redirect to Overview.
  const tab = VALID_TABS.has(rawTab) ? rawTab : 'overview';
  useEffect(() => {
    if (rawTab !== tab) router.replace('/account?tab=overview', { scroll: false });
  }, [rawTab, tab, router]);

  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);

  // History (F2: error state is distinct from empty).
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyError, setHistoryError] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPages, setHistoryPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [rangeFilter, setRangeFilter] = useState('30');
  // Usage Overview range (owner 2026-12-06, reference collage): the
  // "Last 30 Days" selector on the Overview Usage card. Default '30'
  // matches the design.
  const [usageRange, setUsageRange] = useState<'7' | '30' | 'today'>('30');
  const [historyPageLoading, setHistoryPageLoading] = useState(false);

  // Eye preview: which history row is open in the preview modal, and
  // whether its image failed to load (non-image output — no <img> can
  // render it, so the modal says so instead of showing a broken image).
  const [previewRow, setPreviewRow] = useState<HistoryRow | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const openPreview = (row: HistoryRow) => { setPreviewFailed(false); setPreviewRow(row); };

  const [notifications, setNotifications] = useState<any[]>([]);
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [notificationsError, setNotificationsError] = useState(false);
  const [notifFilter, setNotifFilter] = useState('all');
  const [signingOut, setSigningOut] = useState(false);
  const [sessions, setSessions] = useState<any[]>([]);
  const [sessionsError, setSessionsError] = useState(false);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [payments, setPayments] = useState<any[]>([]);
  const [paymentsError, setPaymentsError] = useState(false);
  // Item 12 (owner order 2026-12-06): saved card + auto-renewal.
  // GET /v1/payments/card returns {card: {brand, last4, exp_month,
  // exp_year} | null} — null while Stripe is unconfigured, which is
  // the expected state until the owner adds the keys in admin.
  const [card, setCard] = useState<any | null>(null);
  const [cardLoaded, setCardLoaded] = useState(false);
  // Auto-renewal: null = no active subscription / not loaded yet.
  const [autoRenew, setAutoRenew] = useState<boolean | null>(null);
  const [autoRenewSaving, setAutoRenewSaving] = useState(false);
  const [removeCardConfirm, setRemoveCardConfirm] = useState(false);
  const [removingCard, setRemovingCard] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deletePw, setDeletePw] = useState('');
  const [deleteTyped, setDeleteTyped] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [newEmail, setNewEmail] = useState('');
  const [emailPw, setEmailPw] = useState('');
  const [avatars, setAvatars] = useState<AvatarOption[] | null>(null);
  const [avatarsError, setAvatarsError] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);
  // Avatar picker (owner 2026-12-05 05:06): the pencil on the avatar
  // opens it; the circle morphs into a slightly rounded square box and
  // the name/email fields make room for the upload box + avatar grid.
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  // Pending avatar selection (owner 2026-12-06): clicking a default
  // avatar in the picker only SELECTS it locally — it does NOT save.
  // The Save button (shown at the top while the picker is open) saves
  // the pending choice; the X button cancels it. null = no pending
  // default (e.g. the user currently has a custom upload).
  const [pendingAvatarKey, setPendingAvatarKey] = useState<string | null>(null);
  // Custom avatar upload (Q7, owner 04:39): the picked file's object
  // URL (shown in the crop/position editor) and the editor's state.
  const customFileRef = useRef<HTMLInputElement>(null);
  const [editorSrc, setEditorSrc] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  // Revoke the previous object URL whenever it is replaced or cleared.
  useEffect(() => () => { if (editorSrc) URL.revokeObjectURL(editorSrc); }, [editorSrc]);

  // 2FA state. Endpoints are the user-2FA contract (POST /v1/auth/2fa/*);
  // every call tolerates a 404 — the backend may not have the endpoints
  // yet, in which case the card says so instead of breaking the page.
  const [twoFaEnabled, setTwoFaEnabled] = useState<boolean | null>(null);
  const [twoFaAvailable, setTwoFaAvailable] = useState(true);
  const [twoFaSetup, setTwoFaSetup] = useState<{ otpauth_url?: string; qr_data_url?: string; qr_url?: string; secret?: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [twoFaBusy, setTwoFaBusy] = useState(false);
  // FE-4: disabling 2FA needs proof — the current 6-digit TOTP code OR
  // the account password (backend TwoFactorDisableBody {code, password}).
  // Collected in a confirm modal that opens only when the user clicks
  // "Disable 2FA"; nothing is sent until they confirm with one of them.
  const [disableTwoFaOpen, setDisableTwoFaOpen] = useState(false);
  const [disableTwoFaCode, setDisableTwoFaCode] = useState('');
  const [disableTwoFaPw, setDisableTwoFaPw] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [twoFaError, setTwoFaError] = useState('');

  // Change password is NOT done inline in the Security tab (owner order
  // 2026-12-05 05:39/05:40). The Change Password button navigates to the
  // reset page (forgot-password), which verifies the email by OTP code
  // first and then sets the new password. After the reset the user signs
  // in with the new password and lands on the account page.

  const load = async () => {
    const m = await fetchMe();
    if (!m?.user) { router.replace('/login?next=/account'); return; }
    setMe(m);
    setDisplayName(m.user.display_name || '');
    setMarketing((m as any)?.user?.marketing_opt_in ?? false);
    setEmailNotifications((m as any)?.user?.email_notifications ?? true);
    setLoading(false);
  };
  useEffect(() => { load().catch(() => { setLoadError(true); setLoading(false); }); }, []);

  // Q4: retention is an ADMIN SETTING (history_retention_days) — never
  // hardcoded here. If /v1/site exposes it, the note below uses it;
  // otherwise no retention claim is shown at all.
  useEffect(() => {
    fetch('/api/v1/site', { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then((d) => {
      if (d && typeof d.history_retention_days === 'number') setRetentionDays(d.history_retention_days);
    }).catch(() => {});
  }, []);

  const loadHistoryPage = async (page: number, days: string) => {
    setHistoryPageLoading(true);
    try {
      // Q4: the "Last 30 Days" filter queries the backend with days=30;
      // the backend returns what exists within retention (live 7 days).
      const q = new URLSearchParams({ page: String(page), page_size: '10' });
      if (days !== 'all') q.set('days', days);
      const res = await fetch(`/api/v1/history?${q.toString()}`, { credentials: 'include' });
      if (!res.ok) throw new Error('history failed');
      const d = await res.json();
      const rows = toArray(Array.isArray(d) ? d : (d.jobs ?? d.history))
        .map(normalizeHistory).filter((r): r is HistoryRow => r !== null)
        // F5: client-side sort by created_at desc as a guard.
        .sort((a, b) => b.createdMs - a.createdMs);
      setHistory(rows);
      setHistoryTotal(typeof d?.total === 'number' ? d.total : rows.length);
      setHistoryPages(typeof d?.pages === 'number' && d.pages >= 1 ? d.pages : 1);
      setHistoryError(false);
    } catch { setHistoryError(true); }
    setHistoryLoaded(true);
    setHistoryPageLoading(false);
  };
  // Overview + Usage Stats need a wider window than one conversions page.
  // FE-6: pass days= for the selected range, or the backend defaults to
  // the retention window (~7 days) and "Last 30 Days" counts are capped
  // at ~7 days of conversions. 30 for Last 30 Days, 7 for Last 7 Days,
  // 1 for Today. The Usage Stats tab always wants the full 30-day
  // window for its 14-day chart, so it fetches days=30 explicitly.
  const statsDaysRef = useRef<number | null>(null);
  const rangeDays = () => (usageRange === 'today' ? 1 : usageRange === '7' ? 7 : 30);
  const loadHistoryStats = async (days?: number) => {
    const d = days ?? rangeDays();
    try {
      const res = await fetch(`/api/v1/history?page=1&page_size=100&days=${d}`, { credentials: 'include' });
      if (!res.ok) throw new Error('history failed');
      const d2 = await res.json();
      const rows = toArray(Array.isArray(d2) ? d2 : (d2.jobs ?? d2.history))
        .map(normalizeHistory).filter((r): r is HistoryRow => r !== null)
        .sort((a, b) => b.createdMs - a.createdMs);
      setHistory(rows);
      setHistoryTotal(typeof d2?.total === 'number' ? d2.total : rows.length);
      setHistoryPages(1);
      setHistoryError(false);
      statsDaysRef.current = d;
    } catch { setHistoryError(true); }
    setHistoryLoaded(true);
  };
  useEffect(() => {
    if (!me) return;
    if (tab === 'conversions') void loadHistoryPage(historyPage, rangeFilter);
    else if (tab === 'usage' && statsDaysRef.current !== 30) void loadHistoryStats(30);
    else if (!historyLoaded) void loadHistoryStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, tab]);
  // The Overview range selector changes the stats window — re-fetch
  // when it changes (or when returning to Overview with a different
  // range than the last stats fetch), so the donut is never served
  // from a stale window.
  useEffect(() => {
    if (!me || tab !== 'overview' || !historyLoaded) return;
    if (statsDaysRef.current !== rangeDays()) void loadHistoryStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usageRange, tab]);
  useEffect(() => {
    if (!me || tab !== 'conversions') return;
    void loadHistoryPage(1, rangeFilter);
    setHistoryPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeFilter]);

  useEffect(() => {
    if (!me) return;
    fetchNotifications().then((res) => {
      if (!res) { setNotificationsError(true); return; }
      setNotifications(res.list);
      setNotificationsLoaded(true);
      setNotificationsError(false);
    });
    fetch('/api/v1/auth/sessions', { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then((d) => {
      if (d) { setSessions(toArray(d.sessions)); setSessionsLoaded(true); }
      else { setSessionsError(true); setSessionsLoaded(true); }
    }).catch(() => { setSessionsError(true); setSessionsLoaded(true); });
    fetch('/api/v1/payments/history', { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then((d) => {
      if (d) {
        setPayments(toArray(Array.isArray(d) ? d : d.payments));
      } else setPaymentsError(true);
    }).catch(() => setPaymentsError(true));
    // Saved card (Item 12): a 404 (endpoint not live yet) or any
    // failure means "no card shown" — never break the page. Stripe
    // unconfigured also returns {card: null} here.
    fetch('/api/v1/payments/card', { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then((d) => {
      setCard(d && d.card && typeof d.card === 'object' ? d.card : null); setCardLoaded(true);
    }).catch(() => { setCard(null); setCardLoaded(true); });
    fetchAvatars().then((list) => {
      if (list === null) { setAvatarsError(true); setAvatars([]); }
      else setAvatars(list);
    });
    // 2FA status — 404 means the endpoints are not live yet.
    fetch('/api/v1/auth/2fa/status', { credentials: 'include' }).then((r) => {
      if (r.status === 404) { setTwoFaAvailable(false); return null; }
      return r.ok ? r.json() : null;
    }).then((d) => { if (d && typeof d.enabled === 'boolean') setTwoFaEnabled(d.enabled); }).catch(() => { setTwoFaAvailable(false); });
  }, [me]);
  // Auto-renewal state (Item 12) derives from /v1/me's subscription:
  // an explicit auto_renew flag when the backend sends one, otherwise
  // an active subscription that is NOT set to cancel at period end is
  // auto-renewing. No active subscription → null (toggle hidden).
  useEffect(() => {
    const s: any = me?.subscription;
    if (!s) { setAutoRenew(null); return; }
    if (typeof s.auto_renew === 'boolean') setAutoRenew(s.auto_renew);
    else if (s.status === 'active') setAutoRenew(!s.cancel_at_period_end);
    else setAutoRenew(null);
  }, [me]);
  useEffect(() => {
    if (tab !== 'notifications' || !me) return;
    fetchNotifications().then((res) => {
      if (!res) { setNotificationsError(true); return; }
      setNotifications(res.list);
      setNotificationsLoaded(true);
      setNotificationsError(false);
    });
  }, [tab, me]);

  const setTab = (t: string) => router.replace(`/account?tab=${t}`, { scroll: false });
  const user = me?.user;
  const unreadCount = notificationsLoaded
    ? notifications.filter((n: any) => n && !n.read).length
    : (me?.unread_notifications || 0);
  const planId = (user?.plan || 'free').toLowerCase();
  const planLabel = PLAN_LABELS[planId] || planId;
  const isHighestPlan = planId === HIGHEST_PLAN;
  const dailyLimit = me?.usage?.limit ?? (planId === 'pro' ? 2000 : planId === 'basic' ? 100 : 25);
  const usedToday = me?.usage?.used ?? 0;

  // Usage Overview window (owner 2026-12-06, reference collage): the
  // range selector drives the donut + legend + progress bar. 'today'
  // uses the authoritative /v1/me usage; '7'/'30' count conversions
  // in that window from the loaded history rows (the history load is
  // Usage window (owner 2026-12-06: the limit is the DAILY plan limit
  // — 25 for Free — and must NEVER be multiplied by the number of days.
  // Daily limits do not accumulate, so a "750" 30-day total is wrong.
  // The range only changes which window the USED count comes from; the
  // limit shown is always the daily limit.
  const usageWindow = useMemo(() => {
    if (usageRange === 'today') return { used: usedToday, limit: dailyLimit, days: 1, label: 'today' };
    const days = usageRange === '7' ? 7 : 30;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const used = history.filter((h) => h.createdMs >= cutoff).length;
    return { used, limit: dailyLimit, days, label: `last ${days} days` };
  }, [usageRange, history, usedToday, dailyLimit]);
  const usagePct = usageWindow.limit > 0 ? (usageWindow.used / usageWindow.limit) * 100 : 0;

  // --- derived stats (all from OUR history, in conversion counts / MB) ---
  const stats = useMemo(() => {
    const total = historyTotal || history.length;
    const done = history.filter((h) => h.status === 'done');
    const dataBytes = history.reduce((s, h) => s + (h.inSize || 0), 0);
    const days: { label: string; key: string }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      days.push({ label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), key: d.toDateString() });
    }
    const perDay = days.map(({ key }) => history.filter((h) => new Date(h.createdMs).toDateString() === key).length);
    const mbPerDay = days.map(({ key }) => history.filter((h) => new Date(h.createdMs).toDateString() === key).reduce((s, h) => s + (h.inSize || 0), 0) / (1024 * 1024));
    const fmtCounts: Record<string, number> = {};
    history.forEach((h) => { if (h.to) fmtCounts[h.to.toUpperCase()] = (fmtCounts[h.to.toUpperCase()] || 0) + 1; });
    const fmtTotal = Object.values(fmtCounts).reduce((a, b) => a + b, 0) || 1;
    const popular = Object.entries(fmtCounts).sort((a, b) => b[1] - a[1]).slice(0, 4)
      .map(([f, n]) => ({ format: f, share: Math.round((n / fmtTotal) * 100) }));
    const weekDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const perWeekday = weekDays.map((_, i) => history.filter((h) => new Date(h.createdMs).getDay() === i).length);
    return { total, doneCount: done.length, dataBytes, perDay, mbPerDay, dayLabels: days.map((d) => d.label), popular, perWeekday, weekDays };
  }, [history, historyTotal]);

  const filteredHistory = history.filter((h) => statusFilter === 'all' || h.status === statusFilter);
  const downloadExpired = (r: HistoryRow) => {
    if (!r.expiresAt) return false;
    const t = new Date(r.expiresAt).getTime();
    return !Number.isNaN(t) && t < Date.now();
  };
  const downloadHref = (r: HistoryRow) => r.downloadUrl || `/api/v1/jobs/${r.id}/download`;

  // Mark All as Read must also update the HEADER bell: the header reads
  // its own /v1/me (useMe in SiteChrome), not this page's local me, so
  // without notifyMeChanged() the red dot kept ringing until a route
  // change or window focus. The event makes the header re-fetch /v1/me
  // (unread_notifications = 0) and drop the red dot + vibration at once.
  const markAllRead = async () => {
    try { await apiFetch('/v1/notifications/read-all', { method: 'POST' }); setNotifications((n) => n.map((x) => ({ ...x, read: true }))); setMe((m) => (m ? { ...m, unread_notifications: 0 } : m)); notifyMeChanged(); setToast('All notifications marked as read.'); } catch { setToast('Could not update notifications.'); }
  };
  const changeEmail = async () => {
    try { const res: any = await apiFetch('/v1/auth/change-email', { method: 'POST', body: { new_email: newEmail, password: emailPw } }); setToast(res?.message || 'Your email has been changed.'); setNewEmail(''); setEmailPw(''); load(); }
    catch (e: any) { setToast(e?.message || 'Could not change the email.'); }
  };
  const revokeSession = async (id: string) => {
    try { await apiFetch(`/v1/auth/sessions/${id}`, { method: 'DELETE' }); setSessions((s) => s.filter((x) => x.id !== id)); setToast('Session revoked.'); } catch { setToast('Could not revoke that session.'); }
  };
  const revokeOthers = async () => {
    try {
      await apiFetch('/v1/auth/sessions/revoke-others', { method: 'POST', body: {} });
      // F16: keep the CURRENT session (flagged `current` by the backend),
      // never assume sessions[0] is the current one.
      setSessions((s) => s.filter((x) => x.current));
      setToast('All other sessions signed out.');
    } catch { setToast('Could not sign out other sessions.'); }
  };
  const saveSettings = async () => {
    if (!displayName.trim()) { setToast('Display name cannot be blank.'); return; }
    try { await apiFetch('/v1/me', { method: 'PATCH', body: { display_name: displayName.trim() } }); setToast('Settings saved.'); load(); }
    catch (e: any) { setToast(e?.message || 'Could not save settings.'); }
  };
  // Email preferences (Notifications tab, owner 2026-12-05): the two
  // email toggles moved here from Settings → Preferences. Both save to
  // the backend via PATCH /v1/me — marketing_opt_in and
  // email_notifications — and the page reads both back from GET /v1/me.
  const saveEmailPreferences = async () => {
    try { await apiFetch('/v1/me', { method: 'PATCH', body: { marketing_opt_in: marketing, email_notifications: emailNotifications } }); setToast('Email preferences saved.'); load(); }
    catch (e: any) { setToast(e?.message || 'Could not save email preferences.'); }
  };
  // Avatar picker: open (pending = current default, if any), close
  // (discard the pending choice), select (local only, no save), and
  // save the pending choice. Owner 2026-12-06: clicking an avatar must
  // only select it; only the Save button saves it.
  const openAvatarPicker = () => { setPendingAvatarKey(user?.avatar_key ?? null); setAvatarPickerOpen(true); };
  const closeAvatarPicker = () => { setAvatarPickerOpen(false); setPendingAvatarKey(null); };
  const selectAvatar = (key: string) => { setPendingAvatarKey(key); };
  const savePendingAvatar = async () => {
    if (!pendingAvatarKey || pendingAvatarKey === user?.avatar_key) return;
    setAvatarSaving(true);
    try {
      await apiFetch('/v1/me', { method: 'PATCH', body: { avatar_key: pendingAvatarKey } });
      setToast('Avatar updated.');
      await load();
      closeAvatarPicker();
      // A default replaces a custom upload (and vice versa) — the
      // header reads /v1/me itself, so tell it to re-fetch.
      notifyMeChanged();
    } catch (e: any) { setToast(e?.message || 'Could not update your avatar.'); }
    setAvatarSaving(false);
  };
  // Custom upload, step 1: validate the picked file (same rules as the
  // backend — PNG/JPEG/WebP, max 5 MB) and open the crop/position
  // editor. The value is cleared so the same file can be picked again.
  const onCustomAvatarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { setToast('Choose a PNG, JPEG or WebP image.'); return; }
    if (f.size > 5 * 1024 * 1024) { setToast('That image is too large (maximum 5 MB).'); return; }
    setEditorSrc(URL.createObjectURL(f));
    setEditorOpen(true);
  };
  // Custom upload, step 2: the editor cropped the visible square to a
  // 512x512 PNG — upload it as multipart to POST /v1/me/avatar. The
  // backend returns the new avatar_url and clears avatar_key, so the
  // custom upload replaces any default (and vice versa).
  const saveCustomAvatar = async (blob: Blob) => {
    setAvatarUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', blob, 'avatar.png');
      await apiFetch('/v1/me/avatar', { method: 'POST', body: fd });
      setEditorOpen(false);
      setEditorSrc(null);
      setToast('Avatar updated.');
      await load();
      setAvatarPickerOpen(false);
      setPendingAvatarKey(null);
      notifyMeChanged();
    } catch (e: any) { setToast(e?.message || 'Could not upload your avatar.'); }
    setAvatarUploading(false);
  };
  const deleteAccount = async () => {
    if (deleteTyped !== 'DELETE') { setToast('Type DELETE to confirm.'); return; }
    try {
      await apiFetch('/v1/me/delete', { method: 'POST', body: { password: deletePw, confirmation: 'DELETE' } });
      router.push('/');
    } catch (e: any) { setToast(e?.message || 'Could not delete the account.'); }
  };
  // FE-2: POST /v1/payments/subscription/cancel with body {} — the old
  // payment-request cancel endpoint was removed 2026-12-06 and never
  // cancelled a subscription. Success returns
  // {cancelled, cancel_at_period_end, plan, current_period_end, status};
  // 400 no_active_subscription means there is nothing to cancel.
  const cancelSubscription = async () => {
    try {
      const res: any = await apiFetch('/v1/payments/subscription/cancel', { method: 'POST', body: {} });
      setCancelConfirm(false);
      const end = res?.current_period_end;
      setToast(end ? `Your subscription will end on ${fmtDate(end)}.` : 'Your subscription will end at the current period end.');
      load();
    } catch (e: any) {
      if (e?.code === 'no_active_subscription') setToast("You don't have an active subscription to cancel.");
      else setToast(e?.message || 'Could not cancel the subscription.');
    }
  };
  // Item 12 — auto-renewal toggle: POST /v1/payments/subscription/
  // auto-renew {auto_renew} → {auto_renew, cancel_at_period_end, ...}.
  // The UI follows the RETURNED state, never the optimistic guess.
  // apiFetch already turns backend errors into friendly messages.
  const toggleAutoRenew = async (v: boolean) => {
    if (autoRenewSaving) return;
    setAutoRenewSaving(true);
    try {
      const res: any = await apiFetch('/v1/payments/subscription/auto-renew', { method: 'POST', body: { auto_renew: v } });
      const next = typeof res?.auto_renew === 'boolean' ? res.auto_renew : v;
      setAutoRenew(next);
      setMe((m) => (m && m.subscription ? { ...m, subscription: { ...m.subscription, auto_renew: next, cancel_at_period_end: typeof res?.cancel_at_period_end === 'boolean' ? res.cancel_at_period_end : m.subscription.cancel_at_period_end } } : m));
      setToast(next ? 'Auto-renewal is on — your card will be charged automatically each period.' : 'Auto-renewal is off — no auto-charge; you renew manually.');
    } catch (e: any) { setToast(e?.message || 'Could not change auto-renewal. Please try again.'); }
    finally { setAutoRenewSaving(false); }
  };
  // Item 12 — remove saved card: DELETE /v1/payments/card →
  // {removed: true, auto_renew}. Removing the card turns auto-renewal
  // OFF (the modal warns first) — a subscription must never be left
  // auto-renewing with no payment method.
  const removeCard = async () => {
    if (removingCard) return;
    setRemovingCard(true);
    try {
      const res: any = await apiFetch('/v1/payments/card', { method: 'DELETE' });
      setCard(null);
      const next = typeof res?.auto_renew === 'boolean' ? res.auto_renew : false;
      setAutoRenew(next);
      setMe((m) => (m && m.subscription ? { ...m, subscription: { ...m.subscription, auto_renew: next } } : m));
      setRemoveCardConfirm(false);
      setToast('Your card was removed. Auto-renewal is now off.');
    } catch (e: any) { setToast(e?.message || 'Could not remove the card. Please try again.'); }
    finally { setRemovingCard(false); }
  };
  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    const logout = apiFetch('/v1/auth/logout', { method: 'POST' }).catch(() => {});
    await Promise.race([logout, new Promise((r) => setTimeout(r, 5000))]);
    router.push('/');
    router.refresh();
  };

  // ---- 2FA ----
  const startTwoFaSetup = async () => {
    setTwoFaBusy(true); setTwoFaError('');
    try {
      const res: any = await apiFetch('/v1/auth/2fa/setup', { method: 'POST', body: {} });
      if (!res?.otpauth_url && !res?.qr_data_url && !res?.qr_url) throw new Error('Two-factor setup did not return a code. Please try again.');
      setTwoFaSetup({ otpauth_url: res.otpauth_url, qr_data_url: res.qr_data_url, qr_url: res.qr_url, secret: res.secret });
    } catch (e: any) { setTwoFaError(e?.message || 'Could not start two-factor setup.'); }
    setTwoFaBusy(false);
  };
  const verifyTwoFa = async () => {
    if (!/^\d{6}$/.test(twoFaCode.trim())) { setTwoFaError('Enter the 6-digit code from your authenticator app.'); return; }
    setTwoFaBusy(true); setTwoFaError('');
    try {
      const res: any = await apiFetch('/v1/auth/2fa/verify', { method: 'POST', body: { code: twoFaCode.trim() } });
      const codes = toArray(res?.recovery_codes);
      if (codes.length === 0) throw new Error('Two-factor was enabled, but no recovery codes were returned. Contact support.');
      setRecoveryCodes(codes.map(String));
      setTwoFaEnabled(true);
      setTwoFaSetup(null);
      setTwoFaCode('');
      setToast('Two-factor authentication enabled. Save your recovery codes.');
    } catch (e: any) { setTwoFaError(e?.message || 'That code did not work. Check it and try again.'); }
    setTwoFaBusy(false);
  };
  const disableTwoFa = async () => {
    const code = disableTwoFaCode.trim();
    const password = disableTwoFaPw;
    if (!/^\d{6}$/.test(code) && !password) { setTwoFaError('Enter the 6-digit code from your authenticator app or your account password.'); return; }
    setTwoFaBusy(true); setTwoFaError('');
    try {
      // The backend checks code first, then password — send the code
      // when a valid 6-digit one was entered, otherwise the password.
      await apiFetch('/v1/auth/2fa/disable', { method: 'POST', body: /^\d{6}$/.test(code) ? { code } : { password } });
      setTwoFaEnabled(false); setRecoveryCodes(null);
      setDisableTwoFaOpen(false); setDisableTwoFaCode(''); setDisableTwoFaPw('');
      setToast('Two-factor authentication disabled.');
    } catch (e: any) { setTwoFaError(e?.message || 'Could not disable two-factor authentication.'); }
    setTwoFaBusy(false);
  };
  const regenerateRecoveryCodes = async () => {
    setTwoFaBusy(true); setTwoFaError('');
    try {
      const res: any = await apiFetch('/v1/auth/2fa/recovery-codes/regenerate', { method: 'POST', body: {} });
      const codes = toArray(res?.recovery_codes);
      if (codes.length === 0) throw new Error('No recovery codes were returned. Please try again.');
      setRecoveryCodes(codes.map(String));
      setToast('New recovery codes generated. The old ones no longer work.');
    } catch (e: any) { setTwoFaError(e?.message || 'Could not generate new recovery codes.'); }
    setTwoFaBusy(false);
  };
  // Recovery codes txt (Vercel-style): email + provider + date + codes.
  // Built client-side from the codes the backend returned on enable.
  const downloadRecoveryCodes = () => {
    if (!recoveryCodes || !user) return;
    const lines = [
      'Quick IMG Convert — Two-Factor Authentication Recovery Codes',
      '',
      `Account: ${user.email}`,
      `Provider: Quick IMG Convert`,
      `Generated: ${new Date().toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`,
      '',
      'Keep these codes somewhere safe. Each code can be used once if you lose access to your authenticator app.',
      '',
      ...recoveryCodes,
      '',
      'If you lose these codes and your authenticator, contact support to recover your account.',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'quick-img-convert-recovery-codes.txt'; a.click(); URL.revokeObjectURL(url);
  };

  // Copy the recovery codes to the clipboard WITHOUT showing them on
  // screen (owner order 2026-12-05 19:45): the codes are shown once,
  // only as Download or Copy — never as visible text in the preview.
  const copyRecoveryCodes = async () => {
    if (!recoveryCodes) return;
    try { await navigator.clipboard.writeText(recoveryCodes.join('\n')); setCopiedRecovery(true); setTimeout(() => setCopiedRecovery(false), 2000); } catch { setToast('Could not copy the codes. Download the file instead.'); }
  };

  // (Change password now navigates to the reset page — see the Password
  // card below. No inline reset flow lives here anymore.)

  if (loading) return <Container className="py-10"><p className="text-muted">Loading your account…</p></Container>;
  if (loadError || !user) return <Container className="py-10">
    <Card className="p-6"><h1 className="text-lg font-bold text-ink">Could not load your account</h1>
    <p className="mt-1 text-sm text-muted">Check your connection and try again.</p>
    <div className="mt-4 flex gap-2"><Button onClick={() => { setLoading(true); setLoadError(false); load(); }}>Retry</Button><Link href="/login" className="rounded-card bg-soft px-5 py-2.5 text-sm font-semibold text-ink">Sign in</Link></div></Card>
  </Container>;

  const planFeatures = [
    `${dailyLimit} conversions per day`,
    planId === 'free' ? 'Conversion history' : 'Conversion history + priority support',
    planId === 'pro' ? 'Priority conversions' : planId === 'basic' ? 'No ads' : 'Ads supported',
    planId !== 'free' ? 'No ads' : 'Free plan',
  ];
  // Your Plan card description (reference collage, owner 2026-12-06):
  // the reference's line, filled with the REAL plan limit — never the
  // mockup's "unlimited".
  const planDesc = `Unlock premium features and enjoy ${dailyLimit} conversions per day${planId !== 'free' ? ' with no ads' : ''}.`;
  const currentSession = sessions.find((s: any) => s.current);
  const loginActivity = sessionsLoaded ? sessions : [];
  const notifCounts: Record<string, number> = {};
  notifications.forEach((n: any) => { const c = notifCategory(n); notifCounts[c] = (notifCounts[c] || 0) + 1; });
  const filteredNotifs = notifFilter === 'all' ? notifications : notifications.filter((n: any) => notifCategory(n) === notifFilter);

  // 2FA setup: the manual code shown below the QR code — the backend
  // `secret` when present, else the secret parsed out of the otpauth
  // URL, so the manual code is always available (owner 05:32).
  const twoFaManualSecret = twoFaSetup ? (twoFaSetup.secret || secretFromOtpauthUrl(twoFaSetup.otpauth_url)) : null;

  // Q7: avatar_key and the custom upload are mutually exclusive on the
  // backend — exactly one is current. When the custom upload is
  // current, its tile shows SECOND in the grid (right after the Upload
  // box, owner 2026-12-05 05:30) with the selected ring.
  const isCustomAvatar = Boolean(user?.avatar_custom && user?.avatar_url);
  const customAvatarTile = isCustomAvatar ? (
    <div key="your-upload" aria-label="Your uploaded avatar (current)" title="Your uploaded avatar"
      className="relative aspect-square w-full overflow-hidden rounded-card border-2 border-primary">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={user?.avatar_url ? (user.avatar_url.startsWith('/v1/') ? `/api${user.avatar_url}` : user.avatar_url) : ''} alt="Your uploaded avatar" className="h-full w-full object-cover" />
      <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-white" aria-hidden><Check className="h-3 w-3" aria-hidden /></span>
    </div>
  ) : null;
  // Avatar picker grid — shared by the Profile tab and the Overview card
  // (owner 2026-12-06: same avatar + pencil + settings working on
  // Overview as on Profile). The "Upload your image" box is a tile
  // INSIDE the grid at the FIRST position, then the current custom photo
  // (if any), then the default avatars. Tiles are smaller: 6 columns in
  // a capped-width grid. The upload tile stays available while the
  // defaults load or fail, so uploading never depends on the defaults.
  const avatarPickerGrid = (
    <div>
      <div className="mt-3 grid max-w-xl grid-cols-6 gap-3" role="radiogroup" aria-label="Choose an avatar">
        <button type="button" onClick={() => customFileRef.current?.click()}
          disabled={avatarSaving || avatarUploading} aria-label="Upload your image" title="Upload your image"
          className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed border-line bg-surface text-muted transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">
          <Upload className="h-5 w-5" aria-hidden />
          <span className="text-[11px] font-semibold leading-none">Upload</span>
        </button>
        {customAvatarTile}
        {avatars?.map((a) => {
            const selected = pendingAvatarKey === a.key;
            const img = a.image_url ? `/api${a.image_url}` : null;
            return (
              <button key={a.key} role="radio" aria-checked={selected} aria-label={a.label || a.key}
                disabled={avatarSaving} onClick={() => selectAvatar(a.key)}
                className={`relative aspect-square w-full overflow-hidden rounded-card border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${selected ? 'border-primary' : 'border-line hover:border-primary/50'}`}>
                {img ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={img} alt={a.label || a.key} className="h-full w-full object-cover"
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; (e.currentTarget.nextElementSibling as HTMLElement)?.classList.remove('hidden'); }} />
                ) : null}
                <span aria-hidden className={`${img ? 'hidden' : ''} flex h-full w-full items-center justify-center bg-primary text-lg font-bold text-white`}>
                  {((a.label || a.key)[0] || '?').toUpperCase()}
                </span>
                {selected && <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-white" aria-hidden><Check className="h-3 w-3" aria-hidden /></span>}
              </button>
            );
          })}
      </div>
      <p className="mt-2 text-xs text-muted">PNG, JPEG or WebP, up to 5 MB.</p>
      {avatarsError ? (
        <p className="mt-3 text-sm text-muted">Avatars unavailable — try again later.</p>
      ) : avatars === null ? (
        <p className="mt-3 text-sm text-muted">Loading avatars…</p>
      ) : avatars.length === 0 && !customAvatarTile ? (
        <p className="mt-3 text-sm text-muted">No avatars yet.</p>
      ) : null}
    </div>
  );
  return <Container className="py-10">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-3xl font-extrabold text-ink">My Account</h1>
        <p className="mt-1 text-sm text-muted">Manage your account, view usage and keep track of your activity.</p>
      </div>
      <Button variant="secondary" onClick={signOut} loading={signingOut}><LogOut className="h-4 w-4" aria-hidden />{signingOut ? 'Signing out…' : 'Sign out'}</Button>
    </div>
    {me?.grace_banner && <div className="mt-4 rounded-card border border-warn/40 bg-amber-50 p-4 text-sm dark:bg-amber-950"><p className="font-bold text-ink">Payment past due</p><p className="mt-1 text-muted">{typeof me.grace_banner === 'string' ? me.grace_banner : (me.grace_banner.message || 'Your subscription payment is past due. Update your payment details to keep your plan.')}</p></div>}
    {/* Sticky tab bar, like the HTML design file's .tabs-wrap (sticky,
        top 10px): the icon + label pills stay visible while scrolling. */}
    <div className="sticky top-2 z-20 mt-6">
      <Tabs tabs={TABS.map((t) => ({
        id: t.id,
        label: t.label,
        icon: t.icon,
        // HTML design: a red count pill on the Notifications tab.
        badge: t.id === 'notifications' && unreadCount > 0
          ? <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white" aria-label={`${unreadCount} unread notifications`}>{unreadCount}</span>
          : undefined,
      }))} value={tab} onChange={setTab} />
    </div>
    <ErrorBoundary key={tab}>
    <div className="mt-6">
      {tab === 'overview' && (
        <div className="space-y-4">
          {/* Overview grid (reference design, owner 2026-12-05 05:27 — this
              REPLACES the 05:25 "equal heights" instruction: NO forced
              equal heights, replicate the design's own grid exactly).
              Three separate rows with the design's own column ratios:
              Row 1 — profile card + the 3 stat cards as SEPARATE boxes
              beside it (1.13fr / .87fr), not crammed inside the profile
              card. items-start so the stat cards do NOT stretch when the
              profile card grows (avatar picker open) — they stay at their
              own height (owner 2026-12-06: "side waly card stretch na
              hoo, ye wasy rhy"). */}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {/* Overview profile card — same avatar + pencil working as on
                the Profile tab (owner 2026-12-06: same working on
                Overview). The pencil opens the avatar picker right here.
                Owner 2026-12-06: no Edit Profile button here, bigger
                name/email/join lines with icons, bigger avatar, less
                top/bottom padding. */}
            <Card className="acct-hero flex min-h-[132px] flex-col justify-center px-6 py-3.5">
              <div className="flex w-full flex-wrap items-center gap-4">
              <div className="relative shrink-0">
                <AvatarImg url={user.avatar_url} name={user.display_name} email={user.email}
                  size={avatarPickerOpen ? 120 : 104}
                  rounded={avatarPickerOpen ? 'rounded-lg' : 'rounded-[50%]'}
                  className="avatar-morph" />
                <button type="button" onClick={() => { if (avatarPickerOpen) closeAvatarPicker(); else openAvatarPicker(); }}
                  aria-label={avatarPickerOpen ? 'Close avatar picker' : 'Change avatar'}
                  title={avatarPickerOpen ? 'Close avatar picker' : 'Change avatar'}
                  className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-sm transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  {avatarPickerOpen ? <X className="h-3.5 w-3.5" aria-hidden /> : <Pencil className="h-3.5 w-3.5" aria-hidden />}
                </button>
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-3xl font-bold text-ink">{user.display_name || 'Account'}</h2>
                <p className="flex items-center gap-1.5 text-lg text-muted">
                  <Mail className="h-[19px] w-[19px] shrink-0" aria-hidden />
                  <span className="truncate">{user.email}</span>
                </p>
                <p className="flex items-center gap-1.5 text-base text-muted">
                  <Calendar className="h-[17px] w-[17px] shrink-0" aria-hidden />
                  Member since {fmtDate(user.created_at)}
                </p>
              </div>
              {/* Avatar edit actions (owner 2026-12-06): shown ONLY while
                  the picker is open. Clicking an avatar only selects it;
                  Save saves the pending choice; X cancels the edit. */}
              {avatarPickerOpen && (
                <div className="flex shrink-0 items-center gap-2">
                  <Button className="acct-btn-grad" onClick={() => void savePendingAvatar()}
                    disabled={!pendingAvatarKey || pendingAvatarKey === user?.avatar_key || avatarSaving}>Save</Button>
                  <Button variant="secondary" onClick={closeAvatarPicker} aria-label="Cancel avatar change" title="Cancel" className="!px-3.5">
                    <X className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              )}
              </div>
              {avatarPickerOpen && <div className="mt-5 w-full">{avatarPickerGrid}</div>}
            </Card>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="acct-stat flex min-h-[136px] flex-col items-center justify-between rounded-xl p-4 text-center">
                <IconChip size={40} iconSize={20} className="mx-auto"><RefreshCw className="h-5 w-5" aria-hidden /></IconChip>
                <p className="mt-2 text-xl font-extrabold text-ink">{historyError ? '—' : stats.total}</p>
                <p className="text-xs font-semibold text-muted">Total Conversions</p>
              </div>
              <div className="acct-stat flex min-h-[136px] flex-col items-center justify-between rounded-xl p-4 text-center">
                <IconChip tone="blue" size={40} iconSize={20} className="mx-auto"><Download className="h-5 w-5" aria-hidden /></IconChip>
                <p className="mt-2 text-xl font-extrabold text-ink">{historyError ? '—' : formatMB(stats.dataBytes)}</p>
                <p className="text-xs font-semibold text-muted">Data Processed</p>
              </div>
              <div className="acct-stat flex min-h-[136px] flex-col items-center justify-between rounded-xl p-4 text-center">
                <IconChip tone="amber" size={40} iconSize={20} className="mx-auto"><Crown className="h-5 w-5" aria-hidden /></IconChip>
                <p className="mt-2 text-xl font-extrabold text-ink">{planLabel} Plan</p>
                <p className="text-xs font-semibold text-muted"><Badge tone="success">Active</Badge></p>
              </div>
            </div>
          </div>
          {/* Rows 2-3 — owner's explicit ratios (2026-12-06 02:31, new):
              Your Plan 48 / Usage Overview 62 (Row 2, fr ratio 48:62)
              and Recent Conversions 60% / right column 40% (Row 3).
              Row 1 (profile 50% / stats 50%) is set on its own grid
              above. minmax(0,...) lets the tracks shrink below content
              min-width; min-w-0 on the children removes their
              automatic minimum-size floor. */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,48fr)_minmax(0,62fr)]">
            <Card className="acct-plan min-w-0 p-6">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-2">
                  <Crown className="h-5 w-5 text-amber-400" aria-hidden />
                  <h3 className="font-bold text-ink">Your Plan</h3>
                </div>
                <span className="rounded-full bg-green-500 px-2.5 py-1 text-xs font-bold text-white">Active</span>
              </div>
              <div className="mt-3 flex items-center gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[28px] font-extrabold leading-tight text-ink">{planLabel} Plan</p>
                  <p className="mt-1 max-w-[320px] text-sm text-slate-600 dark:text-violet-100/85">{planDesc}</p>
                </div>
                {/* Gold 3D crown image (generated, transparent PNG) — the
                    reference shows a large crown image on the right, not
                    a lucide icon. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/crown-gold.png" alt="" className="h-32 w-32 shrink-0 object-contain sm:h-36 sm:w-36" />
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {!isHighestPlan && <Link href="/pricing" className="acct-btn-grad inline-flex min-h-[44px] items-center gap-1.5 rounded-card px-4 py-2 text-sm font-semibold">Manage Plan <ArrowRight className="h-4 w-4" aria-hidden /></Link>}
                {isHighestPlan && <span className="rounded-card bg-soft px-4 py-2 text-sm font-semibold text-muted">Highest plan</span>}
                <Button variant="secondary" onClick={() => setTab('plan')}>View Features</Button>
              </div>
            </Card>
            <Card className="acct-ov min-w-0 p-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-5 w-5 text-violet-500 dark:text-violet-400" aria-hidden />
                  <h3 className="font-bold text-ink">Usage Overview</h3>
                </div>
                <select value={usageRange} onChange={(e) => setUsageRange(e.target.value as '7' | '30' | 'today')} aria-label="Usage range"
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30">
                  <option value="30">Last 30 Days</option>
                  <option value="7">Last 7 Days</option>
                  <option value="today">Today</option>
                </select>
              </div>
              <div className="mt-4">
                <Donut pct={usagePct} size={180} gradient centerTop={`${clampPct(usagePct)}%`}
                  centerTopClass="text-2xl font-extrabold"
                  centerBottom="of daily limit"
                  legend={[
                    { label: 'Used', value: pluralConv(usageWindow.used), dot: '#3b82f6' },
                    { label: 'Remaining', value: pluralConv(Math.max(0, usageWindow.limit - usageWindow.used)), dot: '#64748b' },
                  ]} />
                <div className="mt-4"><Progress value={usageWindow.used} max={usageWindow.limit} label="" barClassName="bg-gradient-to-r from-blue-500 to-sky-400" trackClassName="bg-slate-200 dark:bg-slate-700" heightClassName="h-3" /></div>
              </div>
            </Card>
          </div>
          {/* Row 2 — Recent Conversions 60% + the right-column stack
              40% (owner 2026-12-06 02:16). */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card className="acct-ov min-w-0 p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-5 w-5 text-violet-500 dark:text-violet-400" aria-hidden />
                <h3 className="font-bold text-ink">Recent Conversions</h3>
              </div>
              <button type="button" onClick={() => setTab('conversions')}
                className="inline-flex items-center gap-1 text-sm font-semibold text-blue-600 hover:text-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-blue-400 dark:hover:text-blue-300">
                View All <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {historyError ? (
              <p className="mt-3 text-sm text-muted">Could not load your conversions — check your connection and try again.</p>
            ) : history.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No conversions yet. Convert a file and it will show up here.</p>
            ) : (
              <ul className="mt-4 space-y-4">
                {history.slice(0, 3).map((h) => (
                  <li key={h.id} className="flex items-center gap-3">
                    <HistoryThumb row={h} href={downloadHref(h)} expired={downloadExpired(h)} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{h.fileName}</p>
                      <p className="text-xs text-muted">{h.from ? <FormatPair from={h.from} to={h.to} /> : h.pair}</p>
                    </div>
                    <span className="hidden shrink-0 text-xs text-muted sm:block">{fmtOverviewDate(h.createdMs)}</span>
                    {h.status === 'done' && h.id ? (
                      <HistoryRowActions row={h} expired={downloadExpired(h)} href={downloadHref(h)} onPreview={openPreview} showPreview={false} downloadOutline />
                    ) : (
                      <Badge tone="soft">{h.status || '—'}</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="grid min-w-0 content-start gap-4">
            <Card className="acct-ov p-6">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-blue-500 dark:text-blue-400" aria-hidden />
                <h3 className="font-bold text-ink">Account Security</h3>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-semibold text-green-600 dark:text-green-400">
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
                  {twoFaEnabled ? 'Two-factor authentication is enabled.' : 'Your account is secure.'}
                </p>
                <button type="button" onClick={() => setTab('security')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-card border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  Manage Security <ArrowRight className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </Card>
            <Card className="acct-ov p-6">
              <div className="flex items-center gap-2">
                <Headphones className="h-5 w-5 text-violet-500 dark:text-violet-400" aria-hidden />
                <h3 className="font-bold text-ink">Need Help?</h3>
              </div>
              <p className="mt-2 pl-7 text-sm text-muted">Our support team is here for you.</p>
            </Card>
          </div>
        </div>
      </div>
      )}

      {tab === 'conversions' && (
        <Card className="acct-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <IconChip size={40} iconSize={20}><FileText className="h-5 w-5" aria-hidden /></IconChip>
              <div>
                <h2 className="text-lg font-bold text-ink">Conversion History</h2>
                <p className="text-sm text-muted">Track all your conversions and download files.</p>
              </div>
            </div>
            <Select label="" value={rangeFilter} onChange={(e) => setRangeFilter(e.target.value)}>
              <option value="30">Last 30 Days</option>
              <option value="7">Last 7 Days</option>
              <option value="all">All Time</option>
            </Select>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Select label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="done">Completed</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
              <option value="converting">Converting</option>
            </Select>
          </div>
          {retentionDays != null && (
            <p className="mt-3 text-xs text-muted">Conversion history is kept for {retentionDays} days. Downloads expire 24 hours after conversion.</p>
          )}
          {historyError ? (
            <div className="mt-4 rounded-card border border-danger/40 bg-red-50 p-4 text-sm dark:bg-red-950">
              <p className="font-bold text-ink">Could not load your conversion history</p>
              <p className="mt-1 text-muted">Check your connection and try again.</p>
              <Button variant="secondary" className="mt-3" onClick={() => void loadHistoryPage(historyPage, rangeFilter)}>Retry</Button>
            </div>
          ) : !historyLoaded || historyPageLoading ? (
            <p className="mt-4 text-sm text-muted">Loading conversions…</p>
          ) : filteredHistory.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No conversions match. Try a different filter, or convert your first file.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead><tr className="border-b border-line text-muted"><th className="py-2">File Name</th><th>Format</th><th>Converted On</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {filteredHistory.map((r) => (
                    <tr key={r.id} className="border-b border-line">
                      <td className="py-2.5"><span className="flex items-center gap-2.5"><FileTile pair={r.pair} from={r.from} to={r.to} /><span className="min-w-0 truncate font-semibold text-ink">{r.fileName}</span></span></td>
                      <td className="text-muted">{r.from && r.to ? <FormatPair from={r.from} to={r.to} /> : r.pair || '—'}</td>
                      <td className="text-muted">{r.created}</td>
                      <td><Badge tone={r.status === 'done' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'cancelled' ? 'warn' : 'soft'}>{r.status === 'done' ? 'Completed' : r.status || '—'}</Badge></td>
                      <td>
                        {r.status === 'done' && r.id ? (
                          <HistoryRowActions row={r} expired={downloadExpired(r)} href={downloadHref(r)} onPreview={openPreview} />
                        ) : r.status === 'failed' ? (
                          <span className="text-xs text-muted">Failed</span>
                        ) : r.status === 'cancelled' ? (
                          <span className="text-xs text-muted">Cancelled</span>
                        ) : (
                          <span className="text-xs text-muted">Waiting…</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-4 flex items-center gap-2">
                <Button variant="secondary" disabled={historyPage <= 1} onClick={() => { const p = historyPage - 1; setHistoryPage(p); void loadHistoryPage(p, rangeFilter); }}>Previous</Button>
                <span className="text-sm text-muted">Page {historyPage} of {historyPages}</span>
                <Button variant="secondary" disabled={historyPage >= historyPages} onClick={() => { const p = historyPage + 1; setHistoryPage(p); void loadHistoryPage(p, rangeFilter); }}>Next</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {tab === 'plan' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="acct-plan p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <IconChip tone="amber" size={36} iconSize={18}><Crown className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <h3 className="font-bold text-ink">Current Plan: {planLabel} Plan</h3>
              </div>
              <Badge tone="success">Active</Badge>
            </div>
            <p className="mt-1 text-sm text-muted">
              {PLAN_PRICES[planId] ? `${PLAN_PRICES[planId]}/month` : ''} · {dailyLimit} conversions per day
              {me?.subscription?.current_period_end ? ` · next billing ${fmtDate(me.subscription.current_period_end)}` : ''}
            </p>
            {subscriptionIdOf(me?.subscription) && (
              <div className="mt-4">
                <CopyField label="Subscription ID" value={subscriptionIdOf(me.subscription)} />
              </div>
            )}
            <ul className="mt-4 space-y-2 text-sm text-muted">
              {planFeatures.map((f) => <li key={f} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />{f}</li>)}
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              {!isHighestPlan && <Link href="/pricing" className="acct-btn-grad rounded-card px-4 py-2 text-sm font-semibold">Upgrade Plan</Link>}
              <Link href="/pricing" className="rounded-card bg-soft px-4 py-2 text-sm font-semibold text-ink">Change Plan</Link>
              {me?.subscription?.status === 'active' && !me.subscription.cancel_at_period_end && (
                <Button variant="secondary" onClick={() => setCancelConfirm(true)}>Cancel subscription</Button>
              )}
            </div>
            {me?.subscription?.cancel_at_period_end && <p className="mt-3 text-sm font-semibold text-warn">Cancels at period end.</p>}
            {me?.subscription?.status === 'active' ? (
              <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
                <div>
                  <p className="text-sm font-semibold text-ink">Auto-renewal</p>
                  <p className="text-xs text-muted">{autoRenew === null ? 'Loading…' : autoRenew ? 'On — your card is charged automatically each period.' : 'Off — no auto-charge; you renew manually.'}</p>
                </div>
                <div className={autoRenewSaving ? 'pointer-events-none opacity-50' : ''}>
                  <Switch checked={autoRenew === true} onChange={(v) => void toggleAutoRenew(v)} label="Auto-renewal" />
                </div>
              </div>
            ) : (
              <p className="mt-5 border-t border-line pt-4 text-xs text-muted">Auto-renewal is available once you have an active subscription.</p>
            )}
          </Card>
          <Card className="acct-card p-6">
            <div className="flex items-center gap-2.5">
              <IconChip size={36} iconSize={18}><CreditCard className="h-[18px] w-[18px]" aria-hidden /></IconChip>
              <h3 className="font-bold text-ink">Payment History</h3>
            </div>
            {paymentsError ? (
              <p className="mt-2 text-sm text-muted">Could not load your payment history — check your connection and try again.</p>
            ) : payments.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No payments yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead><tr className="border-b border-line text-muted"><th className="py-2">Date</th><th>Plan</th><th>Amount</th><th>Status</th><th>Payment ID</th><th>Receipt</th></tr></thead>
                  <tbody>
                    {payments.slice(0, 20).map((p: any, i: number) => (
                      <tr key={p.id || i} className="border-b border-line">
                        <td className="py-2.5 text-muted">{fmtDate(p.created_at)}</td>
                        <td className="font-semibold text-ink">{PLAN_LABELS[String(p.plan_id || p.plan || '').toLowerCase()] || textOf(p.plan_id || p.plan)}</td>
                        <td className="text-muted">{p.display_amount || (typeof p.amount_cents === 'number' ? `$${(p.amount_cents / 100).toFixed(2)}` : '—')}</td>
                        <td><Badge tone={p.status === 'approved' || p.status === 'paid' ? 'success' : p.status === 'pending' ? 'warn' : 'soft'}>{textOf(p.status)}</Badge></td>
                        <td className="py-2.5">{paymentIdOf(p) ? <CopyIdCell value={paymentIdOf(p)} /> : <span className="text-muted">—</span>}</td>
                        <td className="py-2.5">{receiptOf(p) ? <CopyIdCell value={receiptOf(p)} /> : <span className="text-muted">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card className="acct-card p-6 lg:col-span-2">
            <div className="flex items-center gap-2.5">
              <IconChip tone="blue" size={36} iconSize={18}><CreditCard className="h-[18px] w-[18px]" aria-hidden /></IconChip>
              <h3 className="font-bold text-ink">Payment Methods</h3>
            </div>
            <p className="mt-1 text-sm text-muted">
              We do not store cards. Payments go through Stripe, Paddle or Lemon Squeezy at checkout, plus Payoneer. Your payment history is listed above.
            </p>
            {!cardLoaded ? (
              <p className="mt-4 text-sm text-muted">Loading your saved card…</p>
            ) : card && typeof card.last4 === 'string' ? (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-card border border-line bg-soft p-4">
                <IconChip size={36} iconSize={18}><CreditCard className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{typeof card.brand === 'string' && card.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : 'Card'} •••• {card.last4}</p>
                  <p className="text-sm text-muted">{typeof card.exp_month === 'number' && typeof card.exp_year === 'number' ? `Expires ${String(card.exp_month).padStart(2, '0')}/${card.exp_year}` : 'Expiry not shown'}</p>
                </div>
                <Button variant="secondary" onClick={() => setRemoveCardConfirm(true)}>Remove card</Button>
              </div>
            ) : (
              <p className="mt-4 text-sm text-muted">No card saved. Your card is saved automatically when you pay by card at checkout.</p>
            )}
            <Link href="/pricing" className="mt-3 inline-flex items-center gap-1.5 rounded-card bg-soft px-4 py-2 text-sm font-semibold text-ink">Manage Payment Methods <ArrowRight className="h-4 w-4" aria-hidden /></Link>
          </Card>
        </div>
      )}

      {tab === 'usage' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink">Usage Statistics</h2>
              <p className="text-sm text-muted">Track your usage and conversion activity.</p>
            </div>
            <Badge tone="soft">Last 14 days</Badge>
          </div>
          {historyError ? (
            <Card className="p-6"><p className="text-sm text-muted">Could not load your usage — check your connection and try again.</p>
              <Button variant="secondary" className="mt-3" onClick={() => void loadHistoryStats(30)}>Retry</Button></Card>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="acct-stat p-6">
                  <div className="flex items-center gap-2.5">
                    <IconChip size={36} iconSize={18}><RefreshCw className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                    <h3 className="font-bold text-ink">Total Converting</h3>
                  </div>
                  <p className="mt-1 text-3xl font-extrabold text-ink">{stats.total}</p>
                  <p className="text-xs text-muted">conversions · {stats.doneCount} completed</p>
                  <div className="mt-4"><LineChart points={stats.perDay} /></div>
                  <p className="mt-2 flex justify-between text-[11px] text-muted"><span>{stats.dayLabels[0]}</span><span>{stats.dayLabels[stats.dayLabels.length - 1]}</span></p>
                </Card>
                <Card className="acct-stat p-6">
                  <div className="flex items-center gap-2.5">
                    <IconChip tone="blue" size={36} iconSize={18}><Download className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                    <h3 className="font-bold text-ink">Data Processed</h3>
                  </div>
                  <p className="mt-1 text-3xl font-extrabold text-ink">{formatMB(stats.dataBytes)}</p>
                  <p className="text-xs text-muted">in MB — not GB</p>
                  <div className="mt-4"><LineChart points={stats.mbPerDay} color="#0891B2" /></div>
                  <p className="mt-2 flex justify-between text-[11px] text-muted"><span>{stats.dayLabels[0]}</span><span>{stats.dayLabels[stats.dayLabels.length - 1]}</span></p>
                </Card>
                <Card className="acct-stat p-6">
                  <div className="flex items-center gap-2.5">
                    <IconChip tone="amber" size={36} iconSize={18}><PieChart className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                    <h3 className="font-bold text-ink">Popular Formats</h3>
                  </div>
                  {stats.popular.length === 0 ? (
                    <p className="mt-3 text-sm text-muted">No conversions yet.</p>
                  ) : (
                    <div className="mt-4">
                      <Donut pct={stats.popular[0]?.share || 0} centerTop={`${stats.popular[0]?.share || 0}%`} centerBottom={stats.popular[0]?.format || ''}
                        legend={stats.popular.map((f, i) => ({ label: f.format, value: `${f.share}%`, dot: ['#4F46E5', '#0891B2', '#16A34A', '#D97706'][i % 4] }))} />
                    </div>
                  )}
                </Card>
              </div>
              <Card className="acct-card p-6">
                <div className="flex items-center gap-2.5">
                  <IconChip size={36} iconSize={18}><BarChart3 className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                  <h3 className="font-bold text-ink">Activity Overview</h3>
                </div>
                <p className="text-xs text-muted">Conversions by day of the week</p>
                <div className="mt-4"><BarChart values={stats.perWeekday} labels={stats.weekDays} /></div>
              </Card>
            </>
          )}
        </div>
      )}

      {tab === 'notifications' && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink">Notifications</h2>
              <p className="text-sm text-muted">Manage your notifications and alerts.</p>
            </div>
            {unreadCount > 0 && <Button variant="secondary" className="acct-btn-grad" onClick={markAllRead}>Mark All as Read</Button>}
          </div>
          <div className="mt-5 grid gap-4 lg:grid-cols-[240px_1fr]">
            <div className="flex gap-1 overflow-x-auto rounded-card bg-soft p-1 lg:flex-col">
              {NOTIF_FILTERS.map((f) => (
                <button key={f.id} onClick={() => setNotifFilter(f.id)} aria-pressed={notifFilter === f.id}
                  className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg px-4 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${notifFilter === f.id ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-500/30' : 'text-muted hover:text-ink'}`}>
                  {f.icon}
                  {f.label}{f.id !== 'all' && notifCounts[f.id] ? ` (${notifCounts[f.id]})` : f.id === 'all' && notifications.length ? ` (${notifications.length})` : ''}
                </button>
              ))}
            </div>
            <Card className="acct-card p-6">
              {notificationsError && notifications.length === 0 ? (
                <p className="text-sm text-muted">Could not load your notifications — check your connection and try again.</p>
              ) : filteredNotifs.length === 0 ? (
                <p className="text-sm text-muted">{notifications.length === 0 ? 'No notifications yet.' : 'No notifications in this category.'}</p>
              ) : (
                <ul className="space-y-3">
                  {filteredNotifs.map((n: any, i: number) => (
                    <li key={n.id || i} className={`flex items-start gap-3 rounded-card border p-4 text-sm ${n.read ? 'border-line' : 'border-primary/40 bg-indigo-50 dark:bg-indigo-950/50'}`}>
                      {notifChip(notifCategory(n))}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-semibold text-ink">{n.title || 'Notification'}</p>
                          <span className="shrink-0 text-xs text-muted">{timeAgo(n.created_at)}</span>
                        </div>
                        {n.body && <p className="mt-0.5 text-muted">{n.body}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card className="acct-card mt-4 p-6">
            <div className="flex items-center gap-2.5">
              <IconChip size={36} iconSize={18}><Mail className="h-[18px] w-[18px]" aria-hidden /></IconChip>
              <h3 className="font-bold text-ink">Email Preferences</h3>
            </div>
            <p className="mt-1 text-sm text-muted">Choose which emails you receive from us.</p>
            <div className="mt-4 flex items-center gap-3">
              <Switch checked={marketing} onChange={setMarketing} label="Marketing emails" />
              <span className="text-sm text-muted">Marketing emails (transactional emails are always on)</span>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <Switch checked={emailNotifications} onChange={setEmailNotifications} label="Email notifications" />
              <span className="text-sm text-muted">Email notifications for conversions and plan updates</span>
            </div>
            <Button className="mt-5" onClick={saveEmailPreferences}>Save Changes</Button>
          </Card>
        </div>
      )}

      {tab === 'security' && (
        <div className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-ink">Account Security</h2>
              <Badge tone="success">Protected</Badge>
            </div>
            <p className="text-sm text-muted">Keep your account safe and secure.</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {/* HTML design: the green shield status card at the top of
                Security ("Your account is secure"). Display only — the
                2FA card next to it is the wired control. */}
            <Card className="acct-card p-6 lg:col-span-2">
              <div className="flex items-center gap-4">
                <IconChip tone="green" size={64} iconSize={32} className="rounded-2xl"><ShieldCheck className="h-8 w-8" aria-hidden /></IconChip>
                <div>
                  <h3 className="font-bold text-ink">Your account is secure</h3>
                  <p className="mt-0.5 text-sm text-muted">Your security settings are up to date. Keep protecting your account.</p>
                </div>
              </div>
            </Card>
            <Card className="acct-card p-6">
              <div className="flex items-center gap-2.5">
                <IconChip size={36} iconSize={18}><Lock className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <h3 className="font-bold text-ink">Password</h3>
              </div>
              <p className="mt-1 text-sm text-muted">Change your password — we first send a verification code to your email, then the new password applies.</p>
              <div className="mt-4">
                <Button onClick={() => router.push('/forgot-password')}>Change Password <ArrowRight className="h-4 w-4" aria-hidden /></Button>
                <p className="mt-2 text-xs text-muted">A code will be sent to {user.email}.</p>
              </div>
            </Card>
            <Card className="acct-card p-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <IconChip tone="green" size={36} iconSize={18}><ShieldCheck className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                  <h3 className="font-bold text-ink">Two-Factor Authentication</h3>
                </div>
                <Badge tone={twoFaEnabled ? 'success' : 'soft'}>{twoFaEnabled ? 'Enabled' : 'Not enabled'}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted">Add an extra layer of security to your account.</p>
              {!twoFaAvailable ? (
                <p className="mt-3 text-sm text-muted">Two-factor authentication is not available yet. Please check back later.</p>
              ) : twoFaError ? (
                <p role="alert" className="mt-3 text-sm font-medium text-danger">{twoFaError}</p>
              ) : null}
              {twoFaAvailable && twoFaEnabled === false && !twoFaSetup && (
                <Button className="mt-4" onClick={startTwoFaSetup} loading={twoFaBusy}>Enable 2FA</Button>
              )}
              {twoFaAvailable && twoFaSetup && (
                <div className="mt-4 space-y-3">
                  <p className="text-sm text-muted">Scan this code with your authenticator app, then enter the 6-digit code below.</p>
                  {twoFaSetup.qr_data_url || twoFaSetup.qr_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={twoFaSetup.qr_data_url || twoFaSetup.qr_url} alt="Two-factor setup QR code" className="h-44 w-44 rounded-card border border-line bg-white p-2" />
                  ) : twoFaSetup.otpauth_url ? (
                    <div className="h-44 w-44 rounded-card border border-line bg-white p-2" role="img" aria-label="Two-factor setup QR code">
                      <QRCode value={twoFaSetup.otpauth_url} size={160} style={{ height: 'auto', maxWidth: '100%', width: '100%' }} />
                    </div>
                  ) : null}
                  {/* Manual setup code (owner 2026-12-05 05:32): ALWAYS
                      shown, below the QR code at the end of the setup —
                      the base32 TOTP secret the user types into the
                      authenticator app when they cannot scan the QR
                      code. The QR code above is generated in the
                      browser from the otpauth URL (react-qr-code); the
                      secret never leaves this page (never sent to a
                      third-party QR service). */}
                  {twoFaManualSecret && (
                    <div>
                      <CopyField label="Manual setup code" value={twoFaManualSecret} />
                      <p className="mt-1 text-xs text-muted">Can&apos;t scan the code? Enter this key manually in your authenticator app.</p>
                    </div>
                  )}
                  <Input label="6-digit code" inputMode="numeric" value={twoFaCode} maxLength={6}
                    onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={verifyTwoFa} loading={twoFaBusy}>Verify and enable</Button>
                    <Button variant="secondary" onClick={() => { setTwoFaSetup(null); setTwoFaCode(''); }}>Cancel</Button>
                  </div>
                </div>
              )}
              {twoFaAvailable && twoFaEnabled && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => { setTwoFaError(''); setDisableTwoFaOpen(true); }} loading={twoFaBusy}>Disable 2FA</Button>
                  <Button variant="secondary" onClick={regenerateRecoveryCodes} loading={twoFaBusy}>Regenerate recovery codes</Button>
                </div>
              )}
              {recoveryCodes && (
                <div className="mt-4 rounded-card border border-warn/40 bg-amber-50 p-4 dark:bg-amber-950">
                  <p className="text-sm font-bold text-ink">Your recovery codes — save them now</p>
                  <p className="mt-1 text-xs text-muted">Your 3 recovery codes were generated once. They are not shown here — download the file or copy them, and keep them somewhere safe. Each code works once if you lose your authenticator.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={downloadRecoveryCodes}>Download recovery codes (.txt)</Button>
                    <Button variant="secondary" onClick={copyRecoveryCodes}>{copiedRecovery ? 'Copied' : 'Copy recovery codes'}</Button>
                  </div>
                </div>
              )}
            </Card>
          </div>
          <Card className="acct-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <IconChip tone="blue" size={36} iconSize={18}><Clock className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <div>
                  <h3 className="font-bold text-ink">Login Activity</h3>
                  <p className="text-xs text-muted">
                    {currentSession ? `Last login: ${timeAgo(currentSession.last_seen_at || currentSession.created_at)}${currentSession.ip ? ` from ${currentSession.ip}` : ''}.` : 'Your recent sign-ins.'}
                  </p>
                </div>
              </div>
              <Button variant="secondary" onClick={revokeOthers}>Sign out all other devices</Button>
            </div>
            {sessionsError ? (
              <p className="mt-3 text-sm text-muted">Could not load your login activity — check your connection and try again.</p>
            ) : !sessionsLoaded ? (
              <p className="mt-3 text-sm text-muted">Loading login activity…</p>
            ) : loginActivity.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No login activity recorded yet.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {loginActivity.map((s: any) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line p-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">
                        {textOf(s.device || s.user_agent)} {s.browser ? `· ${s.browser}` : ''}
                        {s.current && <Badge tone="success" className="ml-2">This device</Badge>}
                      </p>
                      <p className="text-xs text-muted">
                        {s.ip ? `${s.ip} · ` : ''}{s.last_seen_at ? `last active ${fmtDateTime(s.last_seen_at)}` : s.created_at ? `signed in ${fmtDateTime(s.created_at)}` : ''}
                      </p>
                    </div>
                    {!s.current && <Button variant="ghost" onClick={() => revokeSession(s.id)}>Revoke</Button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="acct-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <IconChip size={36} iconSize={18}><Laptop className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <h3 className="font-bold text-ink">Active Sessions</h3>
              </div>
              <span className="text-sm text-muted">{sessions.length} session{sessions.length === 1 ? '' : 's'}</span>
            </div>
            {sessionsError ? (
              <p className="mt-3 text-sm text-muted">Could not load your sessions — check your connection and try again.</p>
            ) : sessions.length === 0 ? (
              <p className="mt-3 text-sm text-muted">Only this session is active.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {sessions.map((s: any) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line p-3">
                    <span className="text-muted">
                      {textOf(s.device || s.user_agent)}{s.browser ? ` · ${s.browser}` : ''}{s.ip ? ` · ${s.ip}` : ''}
                      {s.current ? ' · This device' : ''} · last active {s.last_seen_at ? fmtDateTime(s.last_seen_at) : '—'}
                    </span>
                    {!s.current && <Button variant="ghost" onClick={() => revokeSession(s.id)}>Revoke</Button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="acct-card p-6">
            <div className="flex items-center gap-2.5">
              <IconChip tone="blue" size={36} iconSize={18}><Mail className="h-[18px] w-[18px]" aria-hidden /></IconChip>
              <h3 className="font-bold text-ink">Change email</h3>
            </div>
            <div className="mt-3 space-y-3">
              <Input label="New email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              <PasswordField label="Current password" id="email-change-password" value={emailPw} onChange={(e) => setEmailPw(e.target.value)} />
              <Button onClick={changeEmail} disabled={!newEmail || !emailPw}>Change email</Button>
            </div>
          </Card>
          {/* Danger zone (owner 2026-12-05): moved here from Settings →
              Advanced Settings. The delete-account modal below is shared,
              so the flow is unchanged. */}
          <Card className="border-danger/40 p-6">
            <h3 className="font-bold text-danger">Danger zone</h3>
            <p className="mt-1 text-sm text-muted">Deleting your account cancels your subscription, removes your files immediately, and anonymizes your personal data.</p>
            <Button variant="danger" className="mt-3" onClick={() => setDeleteConfirm(true)}>Delete account</Button>
          </Card>
        </div>
      )}

      {tab === 'profile' && (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-bold text-ink">Profile</h2>
            <p className="text-sm text-muted">Manage your profile information.</p>
          </div>
          <Card className="acct-card p-6">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <IconChip size={36} iconSize={18}><User className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                      <div>
                        <h3 className="font-bold text-ink">Profile Information</h3>
                        <p className="text-sm text-muted">Update your profile information.</p>
                      </div>
                    </div>
                    {avatarPickerOpen ? (
                      <div className="flex items-center gap-2">
                        <Button className="acct-btn-grad" onClick={() => void savePendingAvatar()}
                          disabled={!pendingAvatarKey || pendingAvatarKey === user?.avatar_key || avatarSaving}>Save</Button>
                        <Button variant="secondary" onClick={closeAvatarPicker} aria-label="Cancel avatar change" title="Cancel" className="!px-3.5">
                          <X className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>
                    ) : (
                      <Button className="acct-btn-grad" onClick={saveSettings}>Save Changes</Button>
                    )}
                  </div>
                  <div className="mt-5 flex flex-wrap items-start gap-5">
                    {/* Avatar picker (owner 2026-12-05 05:06 + 05:30, flow
                        changed 2026-12-06): a pencil sits on the circular
                        avatar and opens the picker. Opening morphs the
                        circle into a slightly rounded 1x1 square box,
                        hides the name/email fields, and shows the avatar
                        grid (upload box first) in their place. Clicking
                        a default only SELECTS it (pending); the Save
                        button at the top saves it and the X button
                        cancels. Uploading a photo still saves through
                        the crop editor. The morph MUST stay smooth: this
                        is ONE element that never remounts — only its size
                        (88 -> 120) and border-radius change, animated by
                        .avatar-morph (see globals.css). The circle uses
                        rounded-[50%], NOT rounded-full (9999px): a 9999px
                        radius stays circular until the last instant, which
                        is why the old morph looked sudden. */}
                    <div className="relative shrink-0">
                      <AvatarImg url={user.avatar_url} name={user.display_name} email={user.email}
                        size={avatarPickerOpen ? 120 : 88}
                        rounded={avatarPickerOpen ? 'rounded-lg' : 'rounded-[50%]'}
                        className="avatar-morph" />
                      <button type="button" onClick={() => { if (avatarPickerOpen) closeAvatarPicker(); else openAvatarPicker(); }}
                        aria-label={avatarPickerOpen ? 'Close avatar picker' : 'Change avatar'}
                        title={avatarPickerOpen ? 'Close avatar picker' : 'Change avatar'}
                        className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-sm transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                        {avatarPickerOpen ? <X className="h-3.5 w-3.5" aria-hidden /> : <Pencil className="h-3.5 w-3.5" aria-hidden />}
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      {!avatarPickerOpen ? (
                        <div className="w-full max-w-[340px] space-y-3">
                          <Input label="Full Name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                          <Input label="Email Address" type="email" value={user.email} disabled />
                          <p className="text-xs text-muted">To change your email, use Change email under the Security tab.</p>
                        </div>
                      ) : (
                        avatarPickerGrid
                      )}
                    </div>
                  </div>
                </Card>
        </div>
      )}

      {tab === 'help' && (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-bold text-ink">Help &amp; Support</h2>
            <p className="text-sm text-muted">Answers, guides and a way to reach us.</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="acct-card p-6">
              <div className="flex items-center gap-2.5">
                <IconChip size={36} iconSize={18}><Headphones className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <h3 className="font-bold text-ink">Contact Support</h3>
              </div>
              <p className="mt-1 text-sm text-muted">Something not working? Tell us what happened and we will help.</p>
              <Link href="/contact" className="acct-btn-grad mt-4 inline-flex items-center gap-1.5 rounded-card px-4 py-2 text-sm font-semibold">Contact Support <ArrowRight className="h-4 w-4" aria-hidden /></Link>
            </Card>
            <Card className="acct-card p-6">
              <div className="flex items-center gap-2.5">
                <IconChip tone="blue" size={36} iconSize={18}><BookOpen className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <h3 className="font-bold text-ink">Documentation</h3>
              </div>
              <p className="mt-1 text-sm text-muted">How conversions, plans and limits work.</p>
              <Link href="/#formats" className="mt-4 inline-flex items-center gap-1.5 rounded-card bg-soft px-4 py-2 text-sm font-semibold text-ink">Browse converters <ArrowRight className="h-4 w-4" aria-hidden /></Link>
            </Card>
            <Card className="acct-card p-6">
              <div className="flex items-center gap-2.5">
                <IconChip tone="green" size={36} iconSize={18}><MessageCircle className="h-[18px] w-[18px]" aria-hidden /></IconChip>
                <h3 className="font-bold text-ink">Live Chat</h3>
              </div>
              <p className="mt-1 text-sm text-muted">Live chat is not available yet — contact support and we will reply by email.</p>
              <Link href="/contact" className="mt-4 inline-flex items-center gap-1.5 rounded-card bg-soft px-4 py-2 text-sm font-semibold text-ink">Message us <ArrowRight className="h-4 w-4" aria-hidden /></Link>
            </Card>
          </div>
          <Card className="acct-card p-6">
            <div className="flex items-center gap-2.5">
              <IconChip tone="amber" size={36} iconSize={18}><BookOpen className="h-[18px] w-[18px]" aria-hidden /></IconChip>
              <h3 className="font-bold text-ink">Frequently Asked Questions</h3>
            </div>
            <div className="mt-4">
              <Accordion items={[
                { q: 'How many conversions do I get per day?', a: `Your daily limit depends on your plan: Free gives 25 conversions per day, Basic gives 100, and Pro gives 2000. Your usage resets every day — the header and your account page show how many you have used today.` },
                { q: 'How long are my files kept?', a: 'Converted files can be downloaded for 24 hours after conversion. After that the download link expires, but the conversion stays in your history while the retention period lasts.' },
                { q: 'How do I upgrade my plan?', a: 'Open Plan & Billing from your account page and choose Upgrade Plan, or visit the Pricing page. Payments go through Stripe, Paddle or Lemon Squeezy — we do not store cards.' },
                { q: 'I forgot my password. What do I do?', a: 'Use Forgot password on the sign-in page, or Change Password under the Security tab here. We send a verification code to your email first, and only then can a new password be set.' },
                { q: 'How do I turn on two-factor authentication?', a: 'Open the Security tab, choose Enable 2FA, scan the code with your authenticator app and enter the 6-digit code. Save the recovery codes file — each code works once if you lose your authenticator.' },
              ]} />
            </div>
          </Card>
          <Card className="acct-card p-6">
            <div className="flex items-center gap-2.5">
              <IconChip size={36} iconSize={18}><Headphones className="h-[18px] w-[18px]" aria-hidden /></IconChip>
              <h3 className="font-bold text-ink">Need Help?</h3>
            </div>
            <p className="mt-1 text-sm text-muted">Our support team is here for you — describe the problem and include the file name or plan if it helps.</p>
            <Link href="/contact" className="acct-btn-grad mt-3 inline-flex items-center gap-1.5 rounded-card px-4 py-2 text-sm font-semibold">Contact Support <ArrowRight className="h-4 w-4" aria-hidden /></Link>
          </Card>
        </div>
      )}
    </div>
    </ErrorBoundary>
    <Modal open={cancelConfirm} onClose={() => setCancelConfirm(false)} title="Cancel subscription?">
      <p className="text-sm text-muted">Your plan stays active until the end of the current period, then you move to the free plan.</p>
      <div className="mt-5 flex gap-2"><Button variant="danger" onClick={cancelSubscription}>Cancel at period end</Button><Button variant="secondary" onClick={() => setCancelConfirm(false)}>Keep my plan</Button></div>
    </Modal>
    {/* Item 12 — remove card: warn when auto-renew is ON, because
        removing the card turns auto-renewal OFF with it. */}
    <Modal open={removeCardConfirm} onClose={() => { if (!removingCard) setRemoveCardConfirm(false); }} title="Remove saved card?">
      <p className="text-sm text-muted">Your saved card will be removed and can no longer be charged.</p>
      {autoRenew === true && <p className="mt-2 text-sm font-semibold text-warn">Auto-renewal is currently ON — removing your card will turn auto-renewal OFF, so your subscription will not renew automatically.</p>}
      <div className="mt-5 flex gap-2"><Button variant="danger" loading={removingCard} onClick={removeCard}>Remove card</Button><Button variant="secondary" onClick={() => setRemoveCardConfirm(false)}>Keep my card</Button></div>
    </Modal>
    {/* Disable 2FA confirm: the backend requires the current TOTP code
        OR the account password — either one proves it is really you. */}
    <Modal open={disableTwoFaOpen} onClose={() => { if (!twoFaBusy) { setDisableTwoFaOpen(false); setTwoFaError(''); } }} title="Disable two-factor authentication?">
      <p className="text-sm text-muted">Enter the current 6-digit code from your authenticator app or your account password to confirm.</p>
      <div className="mt-4 space-y-3">
        <Input label="6-digit code" inputMode="numeric" value={disableTwoFaCode} maxLength={6}
          onChange={(e) => setDisableTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        <PasswordField label="Account password" id="disable-2fa-password" value={disableTwoFaPw} onChange={(e) => setDisableTwoFaPw(e.target.value)} />
      </div>
      {twoFaError && <p className="mt-3 text-sm font-semibold text-danger">{twoFaError}</p>}
      <div className="mt-5 flex gap-2">
        <Button variant="danger" onClick={disableTwoFa} loading={twoFaBusy}>Disable 2FA</Button>
        <Button variant="secondary" onClick={() => { setDisableTwoFaOpen(false); setTwoFaError(''); }}>Cancel</Button>
      </div>
    </Modal>
    <Modal open={deleteConfirm} onClose={() => setDeleteConfirm(false)} title="Delete your account?">
      <p className="text-sm text-muted">This cannot be undone. Your subscription is cancelled, your files are removed, and your personal data is anonymized.</p>
      <div className="mt-4 space-y-3">
        <PasswordField label="Password" id="delete-password" value={deletePw} onChange={(e) => setDeletePw(e.target.value)} />
        <Input label="Type DELETE to confirm" value={deleteTyped} onChange={(e) => setDeleteTyped(e.target.value)} />
      </div>
      <div className="mt-5 flex gap-2"><Button variant="danger" onClick={deleteAccount} disabled={deleteTyped !== 'DELETE' || !deletePw}>Delete my account</Button><Button variant="secondary" onClick={() => setDeleteConfirm(false)}>Cancel</Button></div>
    </Modal>
    {/* Eye preview: shows the converted file in a modal — no download is
        triggered. Only reachable for unexpired rows (the eye is not
        rendered once expired). Non-image output cannot render in an
        <img>, so the modal says so instead of a broken image. */}
    <Modal open={previewRow !== null} onClose={() => setPreviewRow(null)} title={previewRow ? `Preview — ${previewRow.fileName}` : 'Preview'}>
      {previewRow && (
        <div>
          {previewFailed ? (
            <p className="text-sm text-muted">Preview is not available for this file type. Use Download on the conversion row to open the file instead.</p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={downloadHref(previewRow)} alt={previewRow.fileName} onError={() => setPreviewFailed(true)}
              className="max-h-[65vh] w-full rounded-card bg-soft object-contain" />
          )}
          <p className="mt-3 truncate text-sm text-muted">
            {previewRow.fileName} · {previewRow.from && previewRow.to ? <FormatPair from={previewRow.from} to={previewRow.to} /> : previewRow.pair}
          </p>
        </div>
      )}
    </Modal>
    {/* Avatar upload + crop editor — page level (not inside the Profile
        tab) so the avatar picker works from the Overview card too
        (owner 2026-12-06: same working on Overview as on Profile). */}
    <input ref={customFileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" tabIndex={-1} aria-hidden
      onChange={onCustomAvatarFile} />
    <Modal open={editorOpen} onClose={() => { if (!avatarUploading) setEditorOpen(false); }} title="Adjust your avatar">
      {editorSrc && (
        <AvatarCropEditor src={editorSrc} saving={avatarUploading}
          onCancel={() => setEditorOpen(false)} onSave={(blob) => void saveCustomAvatar(blob)} />
      )}
    </Modal>
    {toast && <Toast message={toast} onClose={() => setToast(null)} />}
  </Container>;
}

export default function AccountPage() {
  return <Suspense fallback={<Container className="py-10 text-muted">Loading…</Container>}><AccountInner /></Suspense>;
}
