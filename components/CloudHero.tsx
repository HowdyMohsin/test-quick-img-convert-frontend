'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, RefreshCw, Search, X } from 'lucide-react';
import { brand } from '@/lib/brand';
import type { Catalog } from '@/lib/catalog';
import { CATEGORIES, popularTargets } from '@/lib/catalog';
import { iconForFormat } from '@/lib/formatIcons';
import { dispatchHeroPair } from '@/lib/api';

// CloudConvert-style hero (owner order 2026-12-06 19:45): EXACT CloudConvert
// hero layout, in OUR blue (#1E3A8A dark blue hero) instead of their dark
// charcoal/red. Full-width hero under a WHITE sticky header (the header
// is no longer a transparent overlay); left text column (~55%) with big
// bold title + description; format boxes on the right; the white upload
// card (HeroPicker, rendered by the home page) overlaps the hero's bottom
// edge. Background: dark blue with a faint fine grid + soft glow + faint
// concentric circles behind the boxes — all STATIC.
//
// ANIMATION (owner order 2026-12-06, item 1 — CloudConvert observation
// 2026-12-06 21:46, 23 samples): the ONLY motion is the format pair
// AUTO-CYCLING, ~2 SECONDS per pair, with a ~0.5s FADE inside the cycle
// — the icon + format text inside each box fade out to very faint
// ghostly outlines, then fade back in with the new pair. No old/new text
// overlap, nothing moves sideways, nothing changes size, NO slide. The
// circular arrow is COMPLETELY STILL (no rotation, spin or pulse). The
// RIGHT (output) box always carries a soft blue glow/halo; the LEFT
// (input) box has none. Heading, subtitle, upload card, header and
// background are all motionless.
//
// PICKER (items 5 + 6 + 7, redesigned 2026-12-06): clicking a format box
// opens a compact DROPDOWN PANEL directly BELOW the hero format boxes —
// NOT a centered modal. The panel's LEFT edge aligns with the LEFT edge
// of the format-boxes group and it shrinks to fit narrow viewports
// (max 600px). Its "nose" (pointer triangle) on the top edge sits
// directly under the SPECIFIC box that opened it, not centered. The
// picker is SIDE-AWARE: the input box opens it for "from", the output
// box for "to" — the header shows a FROM/TO pill and the footer hint
// names the side, and picking applies ONLY that side (via the
// qic:hero-pair event detail {from, to, side, slug}). It is smaller
// than the old modal, with thin scrollbars and no scrollbar arrows.
// Picking a format sets the home converter's Convert from / Convert to
// and does NOT navigate to a pair page. Tiles show the format code
// ONCE (no duplicate label line).

const DESIRED_PAIRS: [string, string][] = [
  ['heic', 'jpg'],
  ['mp4', 'mp3'],
  ['mov', 'gif'],
  ['svg', 'png'],
  ['wav', 'mp3'],
  ['webp', 'png'],
];
// CloudConvert's own loop is 10 pairs in this order: PDF→DOCX, HEIC→JPG,
// MP4→MP3, MOV→GIF, SVG→PNG, EPUB→PDF, XLSX→CSV, WAV→MP3, WEBP→PNG,
// DOCX→PDF. Four of those do NOT exist in our 238-pair catalog (verified
// against catalog.json targets_by_input 2026-12-06): PDF→DOCX (PDF only
// converts to images), EPUB→PDF, XLSX→CSV and DOCX→PDF (DOCX, EPUB and
// XLSX are not formats our tool converts at all). The six pairs above
// are the CloudConvert loop with those four removed, in the same order —
// a full loop is ~12s. The filter below is a safety net, never the
// source of truth.
const CYCLE_MS = 2000;
const FADE_MS = 250;

function FormatBox({ slug, label, category, accent, glow, fading, side, onClick }: {
  slug: string; label: string; category: string; accent?: boolean; glow?: boolean;
  fading: boolean; side: 'from' | 'to'; onClick: () => void;
}) {
  const Icon = iconForFormat(slug, category);
  return (
    <button type="button" onClick={onClick}
      aria-label={`${side === 'from' ? 'Convert from' : 'Convert to'} ${label} — change format`}
      className="relative z-10 flex h-[120px] w-[112px] shrink-0 flex-col items-center justify-center rounded-2xl border border-white/25 bg-white/10 backdrop-blur-sm transition-colors hover:border-white/50 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      style={glow ? { boxShadow: '0 0 28px rgba(147,197,253,0.45), 0 0 64px rgba(147,197,253,0.20)' } : undefined}>
      {/* Only the icon + format text fade (to faint ghostly outlines,
          then back in). The box, its border, the glow and the chevron
          never move or fade. */}
      <span className="flex flex-col items-center justify-center gap-2"
        style={{ opacity: fading ? 0.08 : 1, transition: `opacity ${FADE_MS}ms ease` }}>
        <Icon className={`h-8 w-8 ${accent ? 'text-[#BFDBFE]' : 'text-white'}`} aria-hidden />
        <span className="text-base font-extrabold uppercase tracking-wide text-white">{slug.toUpperCase()}</span>
      </span>
      <ChevronDown className="absolute bottom-1.5 left-1/2 h-4 w-4 -translate-x-1/2 text-white/70" aria-hidden />
    </button>
  );
}

export function CloudHero({ catalog }: { catalog: Catalog }) {
  const pairs = useMemo(() => {
    const valid = DESIRED_PAIRS.filter(([f, t]) => (catalog.targetsByInput[f] || []).includes(t));
    if (valid.length) return valid;
    return catalog.pairs.slice(0, 5).map((p) => [p.from, p.to] as [string, string]);
  }, [catalog]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState(false);
  const [pickedPair, setPickedPair] = useState<[string, string] | null>(null);
  const [fading, setFading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSide, setPickerSide] = useState<'from' | 'to'>('from');
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerCat, setPickerCat] = useState('All');
  const [panelPos, setPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);
  // Nose offset (px from the panel's left edge) — the nose sits under
  // the centre of whichever box opened the picker, not panel-centred.
  const [noseLeft, setNoseLeft] = useState(0);
  const boxesRef = useRef<HTMLDivElement>(null);
  const fromBoxWrapRef = useRef<HTMLDivElement>(null);
  const toBoxWrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const fadeTimer = useRef<number | undefined>(undefined);

  // Auto-cycle the format pair (~2s per pair). Each tick fades the box
  // contents out (250ms), swaps the pair, then fades back in (250ms) —
  // ~0.5s of fade inside the ~2s cycle. Stops once a format is picked.
  useEffect(() => {
    if (picked || pairs.length < 2) return;
    const iv = window.setInterval(() => {
      setFading(true);
      fadeTimer.current = window.setTimeout(() => {
        setIdx((i) => (i + 1) % pairs.length);
        setFading(false);
      }, FADE_MS);
    }, CYCLE_MS);
    return () => {
      window.clearInterval(iv);
      if (fadeTimer.current) window.clearTimeout(fadeTimer.current);
    };
  }, [picked, pairs.length]);

  // The displayed pair: the picked pair once the user picks a format,
  // otherwise the cycling pair.
  const [fromSlug, toSlug] = pickedPair ?? pairs[idx % pairs.length];
  const fromFmt = catalog.formats.find((f) => f.slug === fromSlug);
  const toFmt = catalog.formats.find((f) => f.slug === toSlug);

  const openPicker = (side: 'from' | 'to') => {
    setPickerSide(side);
    setPickerQuery('');
    setPickerCat('All');
    setPickerOpen(true);
  };

  // Position the dropdown panel directly below the format boxes. The
  // panel is `fixed` so the hero's overflow-hidden cannot clip it.
  // LEFT-ALIGNED: its left edge aligns with the left edge of the
  // format-boxes group; it shrinks to fit (max 600px) instead of
  // shifting right or overflowing on narrow viewports. The nose sits
  // under the centre of the box that opened the picker (measured from
  // that box's wrapper). It tracks the boxes on scroll/resize and on
  // side change, and closes if the boxes scroll out of view.
  const updatePanelPos = useCallback(() => {
    const el = boxesRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) { setPickerOpen(false); return; }
    const left = Math.max(8, r.left);
    const width = Math.min(600, window.innerWidth - left - 16);
    setPanelPos({ top: r.bottom + 10, left, width });
    const boxEl = pickerSide === 'from' ? fromBoxWrapRef.current : toBoxWrapRef.current;
    if (boxEl) {
      const b = boxEl.getBoundingClientRect();
      // Nose is 14px wide: its left edge = box centre - panel left - 7.
      setNoseLeft(Math.max(6, Math.min(b.left + b.width / 2 - left - 7, width - 20)));
    }
  }, [pickerSide]);
  useEffect(() => {
    if (!pickerOpen) return;
    updatePanelPos();
    window.addEventListener('scroll', updatePanelPos, { passive: true });
    window.addEventListener('resize', updatePanelPos);
    return () => {
      window.removeEventListener('scroll', updatePanelPos);
      window.removeEventListener('resize', updatePanelPos);
    };
  }, [pickerOpen, pickerSide, updatePanelPos]);
  useEffect(() => {
    if (!pickerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPickerOpen(false); };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (boxesRef.current?.contains(t)) return;
      setPickerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [pickerOpen]);

  // Picker lists. Input: every format that has at least one target.
  // Output: only the valid outputs for the current input (like
  // CloudConvert, which filters the output picker to the input's
  // targets); with no input yet, every format that is a target of
  // something. Categories come from the catalog, never hard-coded.
  const pickerFormats = useMemo(() => {
    if (pickerSide === 'from') {
      return catalog.formats.filter((f) => (catalog.targetsByInput[f.slug] || []).length > 0);
    }
    const targets = catalog.targetsByInput[fromSlug] || [];
    return catalog.formats.filter((f) => targets.includes(f.slug));
  }, [catalog, pickerSide, fromSlug]);
  const pickerCategories = useMemo(() => {
    const present = new Set(pickerFormats.map((f) => f.category));
    return ['All', ...CATEGORIES.filter((c) => present.has(c))];
  }, [pickerFormats]);
  const pickerItems = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return pickerFormats
      .filter((f) => pickerCat === 'All' || f.category === pickerCat)
      .filter((f) => !q || f.label.toLowerCase().includes(q) || f.slug.toLowerCase().includes(q))
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [pickerFormats, pickerCat, pickerQuery]);

  // Picking a format sets the home converter's Convert from / Convert to
  // (via the qic:hero-pair event, which HeroPicker listens for) and
  // shows the picked pair in the hero boxes. It does NOT navigate to a
  // pair page (owner order 2026-12-06, item 7). Auto-cycling stops.
  // The event carries side + slug so HeroPicker applies ONLY the picked
  // side; from/to still carry the resulting pair for compatibility.
  const pick = (slug: string) => {
    setPicked(true);
    setPickerOpen(false);
    let next: [string, string];
    if (pickerSide === 'from') {
      const out = (catalog.targetsByInput[slug] || []).includes(toSlug)
        ? toSlug
        : (popularTargets(slug, catalog.targetsByInput)[0] || null);
      if (!out) return;
      next = [slug, out];
    } else {
      next = [fromSlug, slug];
    }
    setPickedPair(next);
    dispatchHeroPair(next[0], next[1], pickerSide, slug);
  };

  if (!fromFmt || !toFmt) return null;
  return (
    <section data-hero="cloudconvert" aria-label="File converter" className="relative overflow-hidden"
      style={{ background: 'linear-gradient(180deg, #0A1F5C 0%, #1E3A8A 55%, #16295E 100%)' }}>
      {/* Faint fine grid (static) */}
      <div aria-hidden className="absolute inset-0"
        style={{
          backgroundImage: 'linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }} />
      {/* Soft glow, top-right (static) */}
      <div aria-hidden className="absolute -right-32 -top-32 h-96 w-96 rounded-full"
        style={{ background: 'radial-gradient(circle, rgba(147,197,253,0.35) 0%, transparent 65%)' }} />
      <div className="relative mx-auto max-w-7xl px-4 pb-36 pt-20 sm:pt-24">
        <div className="grid items-center gap-10 lg:grid-cols-[55%_45%]">
          <div>
            <h1 className="text-5xl font-extrabold tracking-tight text-white sm:text-6xl">Convert Anything to Anything</h1>
            <p className="mt-4 max-w-xl text-lg text-blue-100">{brand.tagline}</p>
          </div>
          <div className="relative flex items-center justify-center">
            {/* Faint concentric circles behind the boxes (static) */}
            <div aria-hidden className="absolute left-1/2 top-1/2 h-[250px] w-[250px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10" />
            <div aria-hidden className="absolute left-1/2 top-1/2 h-[360px] w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10" />
            <div aria-hidden className="absolute left-1/2 top-1/2 h-[470px] w-[470px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.07]" />
            {/* The pair never moves: the boxes stay in exactly the same
                place and size; only the icon + text inside each box fade
                (via the `fading` state). The circular arrow is completely
                still — it does not rotate, spin or pulse. */}
            <div ref={boxesRef} className="relative flex items-center justify-center">
              {/* Thin horizontal line joining the boxes, behind the circle.
                  At the vertical centre of the 120px-tall boxes. */}
              <div aria-hidden className="absolute left-0 right-0 top-[60px] h-px bg-white/25" />
              <div ref={fromBoxWrapRef} className="shrink-0">
                <FormatBox slug={fromFmt.slug} label={fromFmt.label} category={fromFmt.category} side="from" fading={fading} onClick={() => openPicker('from')} />
              </div>
              {/* NOT a swap button: "Operation: convert", disabled before a
                  file is chosen — clicking does nothing. The 132px-wide
                  centre column is the edge-to-edge gap between the two
                  112px boxes (measured from CloudConvert screenshots);
                  the 44px circle stays centred inside it. The circular
                  arrow is COMPLETELY STATIC — no rotation, spin or pulse. */}
              <div className="relative z-10 flex w-[132px] shrink-0 flex-col items-center" title="Operation: convert" aria-label="Operation: convert">
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#60A5FA] bg-[#0A1F5C]">
                  <RefreshCw className="h-5 w-5 text-[#93C5FD]" aria-hidden />
                </span>
                <span className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-blue-200">To</span>
              </div>
              <div ref={toBoxWrapRef} className="shrink-0">
                <FormatBox slug={toFmt.slug} label={toFmt.label} category={toFmt.category} side="to" accent glow fading={fading} onClick={() => openPicker('to')} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {pickerOpen && panelPos && (
        <div ref={panelRef} role="dialog" aria-label={pickerSide === 'from' ? 'Choose a format to convert from' : 'Choose a format to convert to'}
          className="fixed z-50 rounded-[20px] border border-line bg-white text-left shadow-[0_24px_60px_-16px_rgba(15,23,42,0.35),0_2px_8px_rgba(15,23,42,0.08)]"
          style={{ top: panelPos.top, left: panelPos.left, width: panelPos.width }}>
          {/* The "nose": a small pointer triangle on the panel's top edge,
              sitting directly under the centre of the box that opened the
              picker (style.left = noseLeft, computed from that box's
              bounding rect — NOT panel-centred). */}
          <div aria-hidden className="absolute -top-[7px] h-3.5 w-3.5 rotate-45 border-l border-t border-line bg-white"
            style={{ left: noseLeft }} />
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <h2 className="truncate text-[15px] font-extrabold tracking-tight text-ink">{pickerSide === 'from' ? 'Choose a format to convert from' : 'Choose a format to convert to'}</h2>
              {/* Side indicator — unmistakable which box this picker fills. */}
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white ${pickerSide === 'from' ? 'bg-[#1E3A8A]' : 'bg-emerald-700'}`}>
                {pickerSide === 'from' ? 'From' : 'To'}
              </span>
            </div>
            <button onClick={() => setPickerOpen(false)} aria-label="Close format picker"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <div className="px-5 pt-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
              <input autoFocus value={pickerQuery} onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search Format" aria-label="Search Format"
                className="min-h-[44px] w-full rounded-xl border border-line bg-surface pl-10 pr-3.5 text-sm text-ink shadow-sm placeholder:text-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
          </div>
          <div className="grid gap-4 px-5 py-3.5 sm:grid-cols-[150px_1fr]">
            <div className="thin-scroll max-h-[260px] overflow-y-auto pr-1" role="listbox" aria-label="Categories">
              {pickerCategories.map((c) => (
                <button key={c} type="button" onClick={() => setPickerCat(c)} aria-current={pickerCat === c}
                  className={`mb-1 block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold transition-colors ${pickerCat === c ? 'bg-primaryBtn text-white shadow-sm' : 'text-ink hover:bg-soft'}`}>
                  {c}
                </button>
              ))}
            </div>
            <div className="thin-scroll max-h-[260px] overflow-y-auto pr-0.5">
              {pickerItems.length === 0 && <p className="px-2 py-3 text-sm text-muted">No formats match &ldquo;{pickerQuery}&rdquo;.</p>}
              <div className="grid grid-cols-2 gap-2 min-[460px]:grid-cols-3">
                {pickerItems.map((f) => (
                  <button key={f.slug} type="button" onClick={() => pick(f.slug)} title={f.label}
                    className="flex items-center justify-center rounded-xl border border-line bg-surface px-2 py-2.5 text-sm font-extrabold uppercase tracking-wide text-ink transition-all hover:-translate-y-px hover:border-primary hover:bg-indigo-50/70 hover:shadow-sm hover:ring-1 hover:ring-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    {f.slug}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="border-t border-line bg-soft/60 px-5 py-3 text-xs leading-relaxed text-muted">
            Pick a format — it fills in <span className="font-semibold text-ink">Convert {pickerSide === 'from' ? 'from' : 'to'}</span> below. Press Escape to close.
          </p>
        </div>
      )}
    </section>
  );
}
