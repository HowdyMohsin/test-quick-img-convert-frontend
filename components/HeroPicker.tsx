'use client';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, Trash2, Upload } from 'lucide-react';
import { Combobox, formatOptions } from './Combobox';
import { CategoryBar } from './CategoryBar';
import { FileThumb, Modal } from './ui';
import type { Catalog } from '@/lib/catalog';
import { popularTargets } from '@/lib/catalog';
import { apiFetch, formatBytes, friendlyErrorMessage, HERO_PAIR_EVENT, type HeroPairDetail } from '@/lib/api';
import { useToast } from './Toast';
import { RetentionLine } from './RetentionNote';

// The tool converts images (and the other catalog formats) — a .md, .txt
// or any other unsupported file is rejected with this friendly line, never
// a raw error code. All tool messages are in English.
export const UNSUPPORTED_FILE_MESSAGE = 'This file type is not supported.';

function fileExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

// Files dropped on the home page are uploaded straight away (the backend
// detects each file's format) and handed to the pair page through
// localStorage, so the converter shows every file as its own row without
// the user having to upload again. localStorage (not sessionStorage) is
// used on purpose: "Start converting" opens the pair page in a new tab,
// and sessionStorage does not cross tabs, so the handoff was lost.
export const HOME_UPLOAD_HANDOFF_KEY = 'qic-home-uploads';
export interface HomeUploadHandoff { uploadId: string; name: string; size: number; detected: string }
export interface HomeUploadHandoffPayload { ts: number; items: HomeUploadHandoff[] }

interface StagedFile { id: string; name: string; size: number; detected: string; status: 'uploading' | 'ready' | 'error'; error?: string; uploadId?: string; file?: File }

function thumbKindFor(catalog: Catalog, slug: string): 'image' | 'audio' | 'video' | 'pdf' | 'file' {
  const f = catalog.formats.find((x) => x.slug === slug);
  if (!f) return 'file';
  if (f.category === 'Images') return 'image';
  if (f.category === 'Audio') return 'audio';
  if (f.category === 'Video') return 'video';
  if (f.slug === 'pdf') return 'pdf';
  return 'file';
}

export function HeroPicker({ catalog, showUploadBox = false, layout = 'default', initialFrom = null, initialTo = null, lockedFrom = false }: { catalog: Catalog; showUploadBox?: boolean; layout?: 'default' | 'bar'; initialFrom?: string | null; initialTo?: string | null; lockedFrom?: boolean }) {
  const router = useRouter();
  const [from, setFrom] = useState<string | null>(initialFrom);
  const [to, setTo] = useState<string | null>(initialTo);
  // Category pill bar (home layout only): filters both dropdowns to one
  // category. 'All' shows every format. The pair-page bar never
  // shows it — its pair is fixed.
  const [catFilter, setCatFilter] = useState<string>('All');
  const { toast } = useToast();
  const [dragOver, setDragOver] = useState(false);
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const detectInputRef = useRef<HTMLInputElement>(null);
  // File preview (eye icon on a staged row): the local file blob is kept
  // on the staged item, so the preview opens from it directly — the same
  // dialog pattern the pair page uses. Non-image files show a short note.
  const [preview, setPreview] = useState<{ url: string; name: string; isImage: boolean } | null>(null);
  const openStagedPreview = (f: StagedFile) => {
    if (f.file && f.file.type.startsWith('image/')) {
      setPreview({ url: URL.createObjectURL(f.file), name: f.name, isImage: true });
    } else {
      setPreview({ url: '', name: f.name, isImage: false });
    }
  };
  const closePreview = () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  // Extensions the catalog can actually convert. A format counts only if
  // it has at least one target — built from the catalog, never hard-coded.
  const supportedExts = useMemo(() => {
    const set = new Set<string>();
    for (const f of catalog.formats) {
      if (!(catalog.targetsByInput[f.slug]?.length)) continue;
      set.add(f.slug.toLowerCase());
      for (const e of [...(f.extensions || []), ...(f.aliases || [])]) set.add(e.toLowerCase());
    }
    return set;
  }, [catalog]);

  // Initial load shows BOTH dropdowns empty (user order 2026-11-26):
  // no last-used pair is restored, so "Convert from" and "Convert to"
  // both show their placeholder until the user picks — or uploads a
  // file, which locks "Convert from" to the detected format. The
  // pair-page bar is unaffected: it always shows its own pair through
  // initialFrom / initialTo.

  // Convert-from rows show the popular targets (JPG → WEBP PNG AVIF);
  // Convert-to rows keep the plain badge (no targets map passed).
  // Both lists are filtered to the chosen category ('All' = everything).
  const fromOptions = useMemo(() => formatOptions(
    catalog.formats.filter((f) => catalog.targetsByInput[f.slug]?.length && (catFilter === 'All' || f.category === catFilter)),
    catalog.targetsByInput), [catalog, catFilter]);
  const toOptions = useMemo(() => {
    if (!from) return [];
    const targets = catalog.targetsByInput[from] || [];
    return formatOptions(catalog.formats.filter((f) => targets.includes(f.slug) && (catFilter === 'All' || f.category === catFilter)), undefined, catalog.inputsByTarget);
  }, [catalog, from, catFilter]);

  const onFrom = (v: string | null) => {
    setFrom(v);
    if (v && to && !(catalog.targetsByInput[v] || []).includes(to)) setTo(null);
    if (!v) setTo(null);
  };
  // Switching category clears any selected format that does not belong
  // to it, so the dropdowns can never show a value outside the filter.
  const onCategory = (c: string) => {
    setCatFilter(c);
    if (c === 'All') return;
    const fromCat = from ? catalog.formats.find((f) => f.slug === from)?.category : null;
    if (from && fromCat !== c) { setFrom(null); setTo(null); return; }
    const toCat = to ? catalog.formats.find((f) => f.slug === to)?.category : null;
    if (to && toCat !== c) setTo(null);
  };
  // No swap button any more (user order 2026-11-26): the arrow between
  // the dropdowns is a static direction indicator, not a control.

  const fromLabel = catalog.formats.find((f) => f.slug === from)?.label;
  const toLabel = catalog.formats.find((f) => f.slug === to)?.label;
  const pairUrl = from && to ? `/convert/${from}-to-${to}` : '#';
  const category = from ? catalog.formats.find((f) => f.slug === from)?.category : null;

  // No last-pair persistence: the dropdowns start empty on every load
  // (user order 2026-11-26), so nothing writes 'qic-last-pair' any more.

  const writeHandoff = (list: StagedFile[]) => {
    try {
      const ready = list.filter((f) => f.status === 'ready' && f.uploadId);
      if (ready.length) {
        // Timestamped so the pair page can drop a stale handoff (uploads
        // auto-delete after 24 hours on the server).
        const payload: HomeUploadHandoffPayload = { ts: Date.now(), items: ready.map((f) => ({ uploadId: f.uploadId as string, name: f.name, size: f.size, detected: f.detected })) };
        localStorage.setItem(HOME_UPLOAD_HANDOFF_KEY, JSON.stringify(payload));
      } else {
        localStorage.removeItem(HOME_UPLOAD_HANDOFF_KEY);
      }
    } catch { /* ignore */ }
  };

  // Upload every dropped/selected file (not just the first one). Each file
  // gets its own row below, with its detected format; the first file that
  // detects a supported format pre-fills the "from" dropdown.
  //
  // Unsupported files (e.g. .md, .docx) are rejected BEFORE any network
  // call — they are never added to the staged list and never uploaded.
  // Instead a short notice under the drop zone names the rejected file(s),
  // while the other files upload normally. A file that the server still
  // rejects gets its row message from friendlyErrorMessage, so a raw
  // "Request failed (403)" can never appear.
  const uploadFiles = async (incoming: File[]) => {
    if (!incoming.length) return;
    const now = Date.now();
    const stagedItems: StagedFile[] = [];
    const toUpload: { item: StagedFile; file: File }[] = [];
    const rejected: string[] = [];
    incoming.forEach((f, i) => {
      const id = `${now}-${i}-${f.name}`;
      if (!supportedExts.has(fileExt(f.name))) {
        // Rejected at selection: never staged, never uploaded — only named
        // in the notice below the drop zone.
        rejected.push(f.name);
      } else {
        const item: StagedFile = { id, name: f.name, size: f.size, detected: '', status: 'uploading', file: f };
        stagedItems.push(item);
        toUpload.push({ item, file: f });
      }
    });
    if (rejected.length) {
      const shown = rejected.slice(0, 3).map((n) => `"${n}"`).join(', ');
      const more = rejected.length > 3 ? ` and ${rejected.length - 3} more` : '';
      // Rejected files are never staged or uploaded — the toast names
      // them (site-wide toast system, item 9), not an inline line.
      toast(rejected.length === 1
        ? `${shown} — ${UNSUPPORTED_FILE_MESSAGE}`
        : `${shown}${more} — these file types are not supported.`, 'error');
    }
    setStaged((prev) => [...prev, ...stagedItems]);
    if (!toUpload.length) return;
    const results = await Promise.all(toUpload.map(async ({ item, file }) => {
      try {
        const form = new FormData();
        form.append('file', file);
        const up = await apiFetch<{ id?: string; upload_id?: string; detected_format?: string; format?: string }>('/v1/uploads', { method: 'POST', body: form });
        const detected = String(up.detected_format || up.format || '').toLowerCase();
        const uploadId = up.id || up.upload_id || '';
        setStaged((prev) => {
          const next = prev.map((f) => (f.id === item.id ? { ...f, status: 'ready' as const, detected, uploadId } : f));
          writeHandoff(next);
          return next;
        });
        return { detected, name: item.name };
      } catch (e: any) {
        setStaged((prev) => prev.map((f) => (f.id === item.id ? { ...f, status: 'error' as const, error: friendlyErrorMessage(e) } : f)));
        return { detected: '', name: item.name };
      }
    }));
    // Prefill "from" from the first file in this batch that detected a
    // supported format (files may be mixed, so not necessarily the first).
    // There is no "couldn't detect" banner any more: a file that fails is
    // already explained by its own row message, and Convert-from is locked
    // while files are staged, so "pick the format manually" would be
    // impossible advice.
    const firstGood = results.find((r) => {
      const m = catalog.formats.find((f) => f.slug === r.detected);
      return r.detected && m && (catalog.targetsByInput[r.detected]?.length || 0) > 0;
    });
    // Whether the "Detected: ..." toast fired in this batch — if it did,
    // no separate "files ready" toast is needed.
    let detectToastShown = false;
    if (firstGood) {
      const match = catalog.formats.find((f) => f.slug === firstGood.detected)!;
      onFrom(firstGood.detected);
      // The category bar NEVER follows the upload (user order 2026-11-26):
      // it stays on "All" unless the user clicks a category. The detected
      // format still locks "Convert from" and the toast below still names
      // it — only the active tab must not move on its own.
      // File feedback is a TOAST (site-wide system, item 9), not the old
      // inline "Detected: ..." line under the drop zone.
      toast(`Detected: ${match.label} — now choose the format to convert to`, 'success');
      detectToastShown = true;
    }
    // Files that are ready but did not produce a "Detected" toast (their
    // format has no targets) still get one short toast — the staged rows
    // themselves carry the "Ready" badge.
    const readyDetected = results.filter((r) => r.detected).length;
    if (readyDetected > 0 && !detectToastShown) {
      toast(`${readyDetected} file${readyDetected === 1 ? '' : 's'} ready — choose the target format and start converting.`, 'success');
    }
  };

  const removeStaged = (id: string) => {
    setStaged((prev) => {
      const next = prev.filter((f) => f.id !== id);
      writeHandoff(next);
      return next;
    });
  };

  // The source format is locked while files are uploaded — it is detected
  // from the files, so the user cannot change it. Removing every file
  // unlocks it again. The pair-page converter passes lockedFrom when its
  // own file list is non-empty; the home box locks on its staged files.
  // Only uploading/ready files lock it: a batch of purely rejected files
  // (e.g. all .md) leaves it unlocked, so the user can still pick a format
  // manually for a file that does convert.
  const fromLocked = lockedFrom || staged.some((f) => f.status !== 'error');

  // Hero picker pick (owner order 2026-12-06, item 7; side-aware
  // redesign 2026-12-06): picking a format in the hero's format picker
  // fills in Convert from / Convert to here — it does NOT navigate to a
  // pair page. ONLY the picked side is applied (the event carries
  // side + slug). Side 'from': setFrom(slug) and repair 'to' — keep the
  // current 'to' if it is a valid target of the new 'from', otherwise
  // the first popular target of the new 'from', or clear it if none.
  // Side 'to': setTo(slug) only, validated against the current 'from'.
  // If files are staged, "from" is locked to the detected format, so a
  // 'from' pick is ignored and only a valid 'to' half applies.
  useEffect(() => {
    const onPair = (e: Event) => {
      const d = (e as CustomEvent<HeroPairDetail>).detail;
      if (!d) return;
      // Legacy shape ({from, to} only, no side/slug): apply both halves
      // as before, for compatibility.
      if (!d.side || !d.slug) {
        if (!d.from || !d.to) return;
        if (fromLocked) {
          if ((catalog.targetsByInput[from || ''] || []).includes(d.to)) setTo(d.to);
          return;
        }
        setFrom(d.from);
        setTo((catalog.targetsByInput[d.from] || []).includes(d.to) ? d.to : null);
        return;
      }
      if (d.side === 'from') {
        if (fromLocked) return;
        const targets = catalog.targetsByInput[d.slug] || [];
        setFrom(d.slug);
        if (to && targets.includes(to)) return; // keep current 'to'
        setTo(popularTargets(d.slug, catalog.targetsByInput)[0] || null);
        return;
      }
      // side 'to'
      const targets = catalog.targetsByInput[from || ''] || [];
      if (targets.includes(d.slug)) setTo(d.slug);
    };
    window.addEventListener(HERO_PAIR_EVENT, onPair);
    return () => window.removeEventListener(HERO_PAIR_EVENT, onPair);
  }, [catalog, from, to, fromLocked]);

  return <div className="rounded-card-xl border border-line bg-surface p-5 shadow-card sm:p-6">
    {layout === 'default' && (
      <div className="mb-5">
        <CategoryBar value={catFilter} onChange={onCategory} disabled={fromLocked}
          search={{ formats: catalog.formats.filter((f) => catalog.targetsByInput[f.slug]?.length), onSelect: (slug) => onFrom(slug) }} />
        {catFilter !== 'All' && <p className="mt-2 text-xs text-muted">Showing {catFilter} formats — pick “All” to see every format.</p>}
      </div>
    )}
    {showUploadBox && (
      <div className="mb-5">
        <div
          role="button" tabIndex={0} aria-label="Drop files here to detect their format, or press Enter to browse"
          onClick={() => detectInputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter') detectInputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void uploadFiles(Array.from(e.dataTransfer.files || [])); }}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed px-4 py-16 text-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:py-20 ${dragOver ? 'border-primary bg-indigo-50 dark:bg-indigo-950' : 'border-line bg-soft/40 hover:border-primary/50'}`}>
          <Upload className="h-7 w-7 text-muted" aria-hidden />
          <p className="text-sm font-bold text-ink">{catFilter === 'All' ? 'Drop files here to detect their format' : `Drop ${catFilter} files here to detect their format`}</p>
          <p className="text-xs text-muted">You can drop several files at once — or <span className="font-semibold text-primary underline">browse your files</span></p>
          <input ref={detectInputRef} type="file" multiple className="hidden" aria-hidden
            onChange={(e) => { void uploadFiles(Array.from(e.target.files || [])); e.target.value = ''; }} />
        </div>
        {staged.length > 0 && (
          <ul className="mt-3 space-y-2">
            {staged.map((f) => (
              <li key={f.id} className="flex items-center gap-3 rounded-card border border-line bg-surface p-2.5">
                <FileThumb kind={thumbKindFor(catalog, f.detected)} label={f.detected || 'file'} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink" title={f.name}>{f.name}</p>
                  <p className="text-xs text-muted">{formatBytes(f.size)}{f.detected ? <> · <span className="rounded bg-soft px-1.5 py-0.5 font-semibold">{f.detected.toUpperCase()}</span></> : ''}{f.status === 'uploading' ? ' · Uploading…' : ''}</p>
                  {f.status === 'error' && <p className="mt-0.5 text-xs text-danger">{f.error}</p>}
                </div>
                {f.status === 'ready' && <span className="shrink-0 rounded-full bg-green-50 dark:bg-green-950 px-2 py-0.5 text-xs font-semibold text-success">Ready</span>}
                <button onClick={() => openStagedPreview(f)} aria-label={`Preview ${f.name}`} title="Preview" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Eye className="h-4 w-4" /></button>
                <button onClick={() => removeStaged(f.id)} aria-label={`Remove ${f.name}`} title="Remove" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-red-100 dark:hover:bg-red-900 hover:text-red-600 dark:hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
        {/* File feedback is via the site-wide toast system (item 9):
            the old inline "Detected: ..." / "N files ready" / rejection
            lines are gone. The staged rows below still show each file's
            own status and Ready badge. */}
      </div>
    )}
    {layout === 'bar' ? (
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr_auto]">
        <Combobox id="hero-from" label="Convert from" placeholder="Choose a format…" options={fromOptions} value={from} onChange={onFrom} locked={fromLocked} />
        <div className="flex justify-center pb-1" aria-hidden="true">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-soft text-muted">
            <ArrowRight className="h-5 w-5" />
          </span>
        </div>
        <Combobox id="hero-to" label="Convert to" placeholder={from ? 'Choose a format…' : 'Choose “from” first'} options={toOptions} value={to} onChange={setTo} disabled={!from} />
        <button type="button" onClick={() => router.push(pairUrl)} disabled={!from || !to}
          className="flex min-h-[48px] items-center justify-center whitespace-nowrap rounded-card bg-primary px-5 text-sm font-bold text-white hover:bg-primaryDark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
          Go to converter
        </button>
      </div>
    ) : (
      <div className="grid items-end gap-4 sm:grid-cols-[1fr_auto_1fr]">
        <Combobox id="hero-from" label="Convert from" placeholder="Choose a format…" options={fromOptions} value={from} onChange={onFrom} locked={fromLocked} />
        <div className="flex justify-center pb-1" aria-hidden="true">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-soft text-muted">
            <ArrowRight className="h-5 w-5" />
          </span>
        </div>
        <Combobox id="hero-to" label="Convert to" placeholder={from ? 'Choose a format…' : 'Choose “from” first'} options={toOptions} value={to} onChange={setTo} disabled={!from} />
      </div>
    )}
    {from && to && (
      <p className="mt-4 text-center text-sm text-muted" aria-live="polite">
        {fromLabel} → {toLabel} · {category} converter
      </p>
    )}
    {/* The bar layout carries its own "Go to converter" button in the
        row above, so no bottom button is rendered for it. */}
    {layout !== 'bar' && (
    <div className="mt-4">
      {from && to ? (
        <a href={pairUrl} target="_blank" rel="noopener" aria-label="Start converting — opens in a new tab"
          className="flex min-h-[48px] w-full items-center justify-center rounded-card bg-primary px-5 py-3 text-base font-bold text-white hover:bg-primaryDark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
          Start converting <span className="ml-2 text-xs font-medium opacity-80">(opens in a new tab)</span>
        </a>
      ) : (
        <button disabled aria-disabled="true" className="min-h-[48px] w-full cursor-not-allowed rounded-card bg-primary/50 px-5 py-3 text-base font-bold text-white">
          Start converting
        </button>
      )}
    </div>
    )}
    {layout === 'default' && <RetentionLine />}
    {preview && (
      <Modal open={!!preview} onClose={closePreview} title={preview.name}>
        {preview.isImage ? (
          <img src={preview.url} alt={`Preview of ${preview.name}`} className="max-h-[70vh] w-full rounded-card object-contain" />
        ) : (
          <p className="text-sm text-muted">Preview is available for image files.</p>
        )}
      </Modal>
    )}
  </div>;
}
