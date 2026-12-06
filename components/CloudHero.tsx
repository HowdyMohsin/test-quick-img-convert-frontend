'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, RefreshCw, Search, X } from 'lucide-react';
import { brand } from '@/lib/brand';
import type { Catalog } from '@/lib/catalog';
import { CATEGORIES, popularTargets } from '@/lib/catalog';
import { iconForFormat } from '@/lib/formatIcons';

// CloudConvert-style hero (owner order 2026-12-06 19:45): EXACT CloudConvert
// hero layout, in OUR blue (#1E3A8A dark blue hero) instead of their dark
// charcoal/red. Full-width hero under a transparent header (the header
// overlay lives in SiteChrome/Header); left text column (~55%) with big
// bold title + description; format boxes on the right; the white upload
// card (HeroPicker, rendered by the home page) overlaps the hero's bottom
// edge. Background: dark blue with a faint fine grid + soft glow + faint
// concentric circles behind the boxes — all STATIC. The ONLY motion is the
// format pair AUTO-CYCLING (quick swap/fade every few seconds). The
// circular arrow does NOT rotate; the boxes do NOT pulse or glow; the
// circular arrow is NOT a swap button (it is "Operation: convert",
// disabled before a file is chosen — clicking does nothing). There is NO
// "Convert with AI" button anywhere. Clicking a format box opens the
// format picker; picking a format navigates to that pair page and
// auto-cycling stops.

// Popular pairs from OUR 238 converters, in cycling order. Only pairs
// that really exist in the catalog are used (verified against
// targetsByInput at runtime, never hard-coded as valid).
const DESIRED_PAIRS: [string, string][] = [
  ['png', 'jpg'],
  ['jpg', 'png'],
  ['heic', 'jpg'],
  ['webp', 'png'],
  ['png', 'webp'],
];
const CYCLE_MS = 3500;

function FormatBox({ slug, label, category, accent, side, onClick }: {
  slug: string; label: string; category: string; accent?: boolean;
  side: 'from' | 'to'; onClick: () => void;
}) {
  const Icon = iconForFormat(slug, category);
  return (
    <button type="button" onClick={onClick}
      aria-label={`${side === 'from' ? 'Convert from' : 'Convert to'} ${label} — change format`}
      className="relative z-10 flex h-[110px] w-[130px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-white/25 bg-white/10 backdrop-blur-sm transition-colors hover:border-white/50 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
      <Icon className={`h-8 w-8 ${accent ? 'text-[#BFDBFE]' : 'text-white'}`} aria-hidden />
      <span className="text-base font-extrabold uppercase tracking-wide text-white">{slug.toUpperCase()}</span>
      <ChevronDown className="absolute bottom-1.5 left-1/2 h-4 w-4 -translate-x-1/2 text-white/70" aria-hidden />
    </button>
  );
}

export function CloudHero({ catalog }: { catalog: Catalog }) {
  const router = useRouter();
  const pairs = useMemo(() => {
    const valid = DESIRED_PAIRS.filter(([f, t]) => (catalog.targetsByInput[f] || []).includes(t));
    if (valid.length) return valid;
    return catalog.pairs.slice(0, 5).map((p) => [p.from, p.to] as [string, string]);
  }, [catalog]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSide, setPickerSide] = useState<'from' | 'to'>('from');
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerCat, setPickerCat] = useState('All');

  // Auto-cycle the format pair. Stops once a format is picked.
  useEffect(() => {
    if (picked || pairs.length < 2) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % pairs.length), CYCLE_MS);
    return () => clearInterval(t);
  }, [picked, pairs.length]);

  const [fromSlug, toSlug] = pairs[idx % pairs.length];
  const fromFmt = catalog.formats.find((f) => f.slug === fromSlug);
  const toFmt = catalog.formats.find((f) => f.slug === toSlug);

  const openPicker = (side: 'from' | 'to') => {
    setPickerSide(side);
    setPickerQuery('');
    setPickerCat('All');
    setPickerOpen(true);
  };
  useEffect(() => {
    if (!pickerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPickerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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

  // Picking a format navigates to that converter/pair page immediately
  // (CloudConvert behaviour, mapped onto our /convert/{from}-to-{to}
  // URLs) and stops the auto-cycling.
  const pick = (slug: string) => {
    setPicked(true);
    setPickerOpen(false);
    if (pickerSide === 'from') {
      const out = (catalog.targetsByInput[slug] || []).includes(toSlug)
        ? toSlug
        : (popularTargets(slug, catalog.targetsByInput)[0] || null);
      if (out) router.push(`/convert/${slug}-to-${out}`);
    } else {
      router.push(`/convert/${fromSlug}-to-${slug}`);
    }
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
      <div className="relative mx-auto max-w-7xl px-4 pb-28 pt-24 sm:pt-28">
        <div className="grid items-center gap-10 lg:grid-cols-[55%_45%]">
          <div>
            <h1 className="text-5xl font-extrabold tracking-tight text-white sm:text-6xl">Convert Any File</h1>
            <p className="mt-4 max-w-xl text-lg text-blue-100">{brand.tagline}</p>
          </div>
          <div className="relative flex items-center justify-center">
            {/* Faint concentric circles behind the boxes (static) */}
            <div aria-hidden className="absolute left-1/2 top-1/2 h-[250px] w-[250px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10" />
            <div aria-hidden className="absolute left-1/2 top-1/2 h-[360px] w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10" />
            <div aria-hidden className="absolute left-1/2 top-1/2 h-[470px] w-[470px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.07]" />
            {/* The pair swaps together with a quick fade; nothing else moves. */}
            <div key={idx} className="animate-hero-swap relative flex items-center justify-center">
              {/* Thin horizontal line joining the boxes, behind the circle */}
              <div aria-hidden className="absolute left-0 right-0 top-[55px] h-px bg-white/25" />
              <FormatBox slug={fromFmt.slug} label={fromFmt.label} category={fromFmt.category} side="from" onClick={() => openPicker('from')} />
              {/* NOT a swap button: "Operation: convert", disabled before a
                  file is chosen — clicking does nothing. */}
              <div className="relative z-10 mx-1 flex flex-col items-center" title="Operation: convert" aria-label="Operation: convert">
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#60A5FA] bg-[#0A1F5C]">
                  <RefreshCw className="h-5 w-5 text-[#93C5FD]" aria-hidden />
                </span>
                <span className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-blue-200">To</span>
              </div>
              <FormatBox slug={toFmt.slug} label={toFmt.label} category={toFmt.category} side="to" accent onClick={() => openPicker('to')} />
            </div>
          </div>
        </div>
      </div>

      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:pt-16"
          role="dialog" aria-modal="true" aria-label={pickerSide === 'from' ? 'Choose a format to convert from' : 'Choose a format to convert to'}
          onClick={() => setPickerOpen(false)}>
          <div className="w-full max-w-3xl rounded-2xl bg-white text-left shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <h2 className="text-lg font-extrabold text-ink">{pickerSide === 'from' ? 'Choose a format to convert from' : 'Choose a format to convert to'}</h2>
              <button onClick={() => setPickerOpen(false)} aria-label="Close format picker"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="px-5 pt-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
                <input autoFocus value={pickerQuery} onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Search Format" aria-label="Search Format"
                  className="min-h-[48px] w-full rounded-card border border-line bg-surface pl-10 pr-3.5 text-sm text-ink placeholder:text-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
            </div>
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-[180px_1fr]">
              <div className="max-h-[320px] overflow-y-auto pr-1 sm:max-h-[420px]" role="listbox" aria-label="Categories">
                {pickerCategories.map((c) => (
                  <button key={c} type="button" onClick={() => setPickerCat(c)} aria-current={pickerCat === c}
                    className={`mb-1 block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold ${pickerCat === c ? 'bg-primaryBtn text-white' : 'text-ink hover:bg-soft'}`}>
                    {c}
                  </button>
                ))}
              </div>
              <div className="max-h-[320px] overflow-y-auto sm:max-h-[420px]">
                {pickerItems.length === 0 && <p className="px-2 py-3 text-sm text-muted">No formats match &ldquo;{pickerQuery}&rdquo;.</p>}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {pickerItems.map((f) => (
                    <button key={f.slug} type="button" onClick={() => pick(f.slug)}
                      className="rounded-card border border-line bg-surface px-3 py-2.5 text-left hover:border-primary hover:ring-2 hover:ring-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                      <span className="block text-sm font-extrabold uppercase text-ink">{f.slug}</span>
                      <span className="block truncate text-xs text-muted">{f.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <p className="border-t border-line px-5 py-3 text-xs text-muted">Pick a format to open its converter. Press Escape to close.</p>
          </div>
        </div>
      )}
    </section>
  );
}
