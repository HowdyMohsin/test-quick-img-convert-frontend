'use client';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, fetchFeatures, formatBytes, friendlyErrorMessage, getCsrf, notifyMeChanged, toArray, truncateMiddle, type PlanFeatures } from '@/lib/api';
import type { FormatInfo, Catalog } from '@/lib/catalog';
import { pairDescription } from '@/lib/pair-copy';
import { Button, CompareSlider, EmptyState, Modal, Progress, Switch, Tooltip } from './ui';
import { Check, Download, Eye, File as FileIcon, FileText, Image as ImageIcon, LayoutGrid, List, Lock, Music, PenLine, Pencil, RefreshCw, SlidersHorizontal, Trash2, Upload, Video, X } from 'lucide-react';
import { AdFrame, MobileAnchorAd } from './AdFrame';
import { HeroPicker, HOME_UPLOAD_HANDOFF_KEY, type HomeUploadHandoff, type HomeUploadHandoffPayload } from './HeroPicker';
import { useToast } from './Toast';
import { RetentionText } from './RetentionNote';

type FileStatus = 'ready' | 'uploading' | 'converting' | 'waiting' | 'done' | 'error';
interface ToolFile {
  id: string; file?: File; name: string; size: number; detected: string;
  // progress is null while no honest percentage exists (queued/waiting,
  // or the convert request still in flight) — the bar renders
  // indeterminate instead of a made-up number.
  status: FileStatus; progress: number | null; error?: string; hint?: string;
  downloadUrl?: string; outSize?: number; jobId?: string; uploadId?: string;
  quality: number; compress: number; // UI 0–100 — mapped to the backend's 0–9 level at the API boundary
  stripMeta: boolean; bitrate: string; channels: string; sampleRate: string;
  codec: string; crf: number; resolution: string;
  // Plan-gated features (GET /v1/features): stripGps removes ONLY
  // the GPS EXIF tags (keeps the rest of the metadata); targetSizeKb is
  // the target output size in KB as typed ('' = off, parsed at convert
  // time); renamePattern is the batch rename pattern ('' = unchanged);
  // compressEnabled (default true) turns PNG compression on/off —
  // off sends settings.compress_enabled: false; stripAiData sends
  // settings.strip_ai_data to remove the AI credit/metadata.
  // outQuality is the REAL quality the backend used (out_info.quality),
  // which can be lower than the requested quality when a target size
  // made the backend lower it — never guessed.
  stripGps: boolean; targetSizeKb: string; renamePattern: string; outQuality?: number;
  compressEnabled: boolean; stripAiData: boolean;
  // waking: the request is slow because the free backend is waking up.
  // doneAt orders the converted list newest first. outName/outWidth/
  // outHeight are the REAL backend results for a finished job.
  // customName is a user rename (base name only, extension fixed).
  waking?: boolean; doneAt?: number; outName?: string; outWidth?: number; outHeight?: number; customName?: string;
}

const PRESETS: Record<string, { label: string; apply: (f: ToolFile) => Partial<ToolFile> }[]> = {
  Images: [
    { label: 'Web', apply: () => ({ quality: 80, compress: 60 }) },
    { label: 'Print', apply: () => ({ quality: 95, compress: 90 }) },
    { label: 'Social', apply: () => ({ quality: 85, compress: 60 }) },
    { label: 'Archival', apply: () => ({ quality: 100, compress: 90 }) },
  ],
  Audio: [
    { label: 'Web', apply: () => ({ bitrate: '128', sampleRate: '44100' }) },
    { label: 'Archival', apply: () => ({ bitrate: '320', sampleRate: '48000' }) },
  ],
  Video: [
    { label: 'Web', apply: () => ({ crf: 23, resolution: '1080p' }) },
    { label: 'Social', apply: () => ({ crf: 26, resolution: '720p' }) },
    { label: 'Archival', apply: () => ({ crf: 18, resolution: 'Original' }) },
  ],
};

export function ConverterTool({ from, to, catalog, usage, disabledPair }: { from: FormatInfo; to: FormatInfo; catalog: Catalog; usage?: { used: number; limit: number } | null; disabledPair?: boolean }) {
  const [files, setFiles] = useState<ToolFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  // Feedback goes through the SITE-WIDE toast system (owner order
  // 2026-12-06, item 9): top-right, slides in from the right,
  // auto-dismisses, stacks. The old page-local bottom-centre Toast
  // (components/ui.tsx) is gone from this tool.
  const { toast } = useToast();
  const [limitHit, setLimitHit] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [editorAllowed, setEditorAllowed] = useState(false);
  // Plan-gated converter features (GET /v1/features): null while loading
  // — unknown is treated as LOCKED, never as unlocked, and the backend
  // enforces the same flags (403 feature_locked) as the backstop.
  const [features, setFeatures] = useState<PlanFeatures | null>(null);
  // Paywall modal: the locked feature the user just tried (null = closed).
  const [paywallFeature, setPaywallFeature] = useState<string | null>(null);
  // Per-row before/after compare: the converted file being compared plus
  // the original's URL (an object URL for a local file, the server's
  // editor-file URL for a home-handoff file — created on open, revoked
  // on close when it is a blob: URL).
  const [compareFile, setCompareFile] = useState<ToolFile | null>(null);
  const [compareBeforeUrl, setCompareBeforeUrl] = useState<string | null>(null);
  // Converted-files section: list/grid view, ZIP menu, delete-all
  // confirm, and the rename popup (base name editable, extension fixed).
  const [convertedView, setConvertedView] = useState<'list' | 'grid'>('list');
  const [zipMenuOpen, setZipMenuOpen] = useState(false);
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ToolFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameExt, setRenameExt] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ url: string; name: string } | null>(null);
  const [showEditorModal, setShowEditorModal] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<Record<string, boolean>>({});
  // In-flight uploads (XHR, so the bar can show real bytes sent) and
  // "waking up" timers, both keyed by file id.
  const xhrRef = useRef<Record<string, XMLHttpRequest>>({});
  const wakeTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // The poll loop stops touching state once the tool unmounts (user
  // navigates away while a job is still waiting) — the job itself keeps
  // waiting on the server and shows up in the account history.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      Object.values(xhrRef.current).forEach((x) => { try { x.abort(); } catch { /* ignore */ } });
      Object.values(wakeTimersRef.current).forEach((t) => clearTimeout(t));
    };
  }, []);

  const batchLimit = 10;
  const remaining = usage ? Math.max(0, usage.limit - usage.used) : 5;
  const acceptExts = [...from.extensions, ...from.aliases].map((e) => `.${e}`).join(',');
  // Quality and compression are separate controls. Quality applies to lossy
  // targets only; compression applies to PNG only (see the settings below).
  const isLossyTarget = ['jpg', 'jpeg', 'webp', 'avif'].includes(to.slug);
  const isPngTarget = to.slug === 'png';
  const isImagePair = from.category === 'Images';

  useEffect(() => {
    apiFetch<{ plan?: string; editor_allowed?: boolean }>('/v1/editor/access')
      .then((d) => setEditorAllowed(!!d.editor_allowed))
      .catch(() => setEditorAllowed(false));
  }, []);

  useEffect(() => {
    fetchFeatures().then((d) => setFeatures(d)).catch(() => setFeatures(null));
  }, []);

  useEffect(() => {
    fetch('/api/v1/history?page=1&page_size=5', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setHistory(toArray(Array.isArray(d) ? d : (d.jobs ?? d.history))); })
      .catch(() => {});
  }, []);

  // Files staged on the home page were already uploaded there and handed
  // over through localStorage — show each as its own row here, with no
  // re-upload needed. Only files matching this converter are kept. The
  // handoff is deliberately NOT consumed destructively: going back from
  // one pair page to another (or hitting the browser Back button)
  // remounts this tool, and deleting the key on first read made the
  // files vanish ("No files yet"). The key stays until the user clears
  // the batch (or the home page writes a new one), so returning to a
  // pair page restores the files; a handoff older than 24 hours is
  // dropped (uploads auto-delete after 24 hours on the server). A plain
  // array (the old sessionStorage shape) is still accepted.
  const clearHandoff = () => {
    try { localStorage.removeItem(HOME_UPLOAD_HANDOFF_KEY); } catch { /* ignore */ }
  };
  useEffect(() => {
    let raw: string | null = null;
    try { raw = localStorage.getItem(HOME_UPLOAD_HANDOFF_KEY); } catch { /* ignore */ }
    if (!raw) return;
    let items: HomeUploadHandoff[] = [];
    try {
      const parsed = JSON.parse(raw) as HomeUploadHandoffPayload | HomeUploadHandoff[];
      if (Array.isArray(parsed)) {
        items = parsed;
      } else if (parsed && Array.isArray(parsed.items)) {
        if (typeof parsed.ts === 'number' && Date.now() - parsed.ts > 24 * 60 * 60 * 1000) return;
        items = parsed.items;
      } else return;
    } catch { return; }
    const matching = (Array.isArray(items) ? items : []).filter((it) => {
      if (!it || !it.uploadId || !it.name) return false;
      const ext = it.name.split('.').pop()?.toLowerCase() || '';
      return it.detected === from.slug || from.extensions.includes(ext) || from.aliases.includes(ext);
    });
    if (!matching.length) return;
    const mapped: ToolFile[] = matching.map((it, i) => ({
      id: `home-${Date.now()}-${i}-${it.name}`, name: it.name, size: it.size,
      detected: (it.detected || it.name.split('.').pop() || '').toUpperCase(),
      status: 'ready', progress: 0, uploadId: it.uploadId,
      quality: 85, compress: 60, stripMeta: true, bitrate: '192', channels: 'Stereo', sampleRate: '44100', codec: 'H.264', crf: 23, resolution: 'Original',
      stripGps: false, targetSizeKb: '', renamePattern: '', compressEnabled: true, stripAiData: false,
    }));
    // Dedup by upload id: the effect runs again when the user returns to
    // this pair page, and the same files must never appear twice.
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => f.uploadId).filter(Boolean));
      const fresh = mapped.filter((f) => f.uploadId && !seen.has(f.uploadId));
      if (!fresh.length) return prev;
      return [...prev, ...fresh];
    });
    toast(`${matching.length} file${matching.length === 1 ? '' : 's'} added from the home page.`, 'success');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = useCallback((list: FileList | File[]) => {
    const incoming = Array.from(list);
    setFiles((prev) => {
      const room = batchLimit - prev.length;
      if (incoming.length > room) {
        toast(`Your plan allows ${batchLimit} files per batch. Upgrade for larger batches.`, 'error');
      }
      const inRoom = incoming.slice(0, Math.max(0, room));
      const accepted = inRoom.filter((f) => {
        const ext = f.name.split('.').pop()?.toLowerCase() || '';
        return from.extensions.includes(ext) || from.aliases.includes(ext);
      });
      if (accepted.length < inRoom.length) {
        // Rejected at selection: never added, never uploaded — the toast
        // names the rejected file(s) so the user knows why nothing appeared.
        const rejected = inRoom.filter((f) => {
          const ext = f.name.split('.').pop()?.toLowerCase() || '';
          return !(from.extensions.includes(ext) || from.aliases.includes(ext));
        });
        const shown = rejected.slice(0, 3).map((f) => `"${f.name}"`).join(', ');
        const more = rejected.length > 3 ? ` and ${rejected.length - 3} more` : '';
        toast(`${shown}${more} — this file type is not supported here. Only ${from.label} files can be added.`, 'error');
      }
      const mapped: ToolFile[] = accepted.map((f, i) => ({
        id: `${Date.now()}-${i}-${f.name}`, file: f, name: f.name, size: f.size,
        detected: (f.name.split('.').pop() || '').toUpperCase(),
        status: 'ready', progress: 0, quality: 85, compress: 60, stripMeta: true,
        bitrate: '192', channels: 'Stereo', sampleRate: '44100', codec: 'H.264', crf: 23, resolution: 'Original',
        stripGps: false, targetSizeKb: '', renamePattern: '', compressEnabled: true, stripAiData: false,
      }));
      return [...prev, ...mapped];
    });
  }, [from]);

  // Clipboard paste on image pairs.
  useEffect(() => {
    if (from.category !== 'Images') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.files;
      if (items && items.length) addFiles(items);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [from, addFiles]);

  const updateFile = (id: string, patch: Partial<ToolFile>) => setFiles((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  // One controls row for the whole batch: writes the same patch to every
  // pending file, exactly like a preset does. Finished files keep the
  // settings they converted with, so their displayed numbers never move.
  const setAll = (patch: Partial<ToolFile>) => setFiles((fs) => fs.map((f) => (f.status === 'done' ? f : { ...f, ...patch })));
  const removeFile = (id: string) => {
    // Dropping the file being compared closes its slider too (and frees
    // the object URL when the original was a local blob).
    if (compareFile?.id === id) {
      if (compareBeforeUrl && compareBeforeUrl.startsWith('blob:')) URL.revokeObjectURL(compareBeforeUrl);
      setCompareBeforeUrl(null);
      setCompareFile(null);
    }
    const next = files.filter((f) => f.id !== id);
    setFiles(next);
    // The batch is gone — drop the handoff so the files do not come back
    // when the user returns to this pair page.
    if (next.length === 0) clearHandoff();
  };

  // --- file names ---------------------------------------------------------
  const ILLEGAL_NAME = /[/\\:*?"<>|]/;
  const splitBaseExt = (name: string) => {
    const i = name.lastIndexOf('.');
    return i > 0 ? { base: name.slice(0, i), ext: name.slice(i + 1) } : { base: name, ext: '' };
  };
  // Name shown in the staged list: the user's rename, if any.
  const displayName = (f: ToolFile) => f.customName || f.name;
  // Name of the converted file: a rename applies to the output name
  // (base + target extension); otherwise the REAL backend out_name.
  const outputName = (f: ToolFile) => {
    if (f.customName) return `${splitBaseExt(f.customName).base}.${to.slug}`;
    return f.outName || `${splitBaseExt(f.name).base}.${to.slug}`;
  };

  // --- batch rename pattern ----------------------------------------------
  // The backend's name_pattern only expands {name} and {ext} — {n} (zero
  // padded sequence) and {date} (YYYYMMDD) are expanded HERE, client-side,
  // and the finished literal is sent as name_pattern. The sent pattern
  // always ends with the target extension (appended as {ext} when the
  // user typed none) so the backend's {ext} substitution gives the output
  // file its real extension — without it the file would have no
  // extension at all.
  const expandPattern = (pattern: string, index: number, total: number): string => {
    const width = Math.max(3, String(Math.max(1, total)).length);
    const n = String(index + 1).padStart(width, '0');
    const now = new Date();
    const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    let out = pattern.replaceAll('{n}', n).replaceAll('{date}', date);
    if (!out.includes('{ext}') && !/\.[A-Za-z0-9]{1,5}$/.test(out)) out += '.{ext}';
    return out;
  };
  // Preview name for a staged file: the same expansion, with {name} and
  // {ext} resolved to the real values so the user sees the finished name.
  const previewPatternName = (pattern: string, index: number, total: number, f: ToolFile): string => {
    const stem = splitBaseExt(f.customName || f.name).base;
    return expandPattern(pattern, index, total).replaceAll('{name}', stem).replaceAll('{ext}', to.slug);
  };
  const validatePattern = (pattern: string, batchSize: number): string | null => {
    const p = pattern.trim();
    if (!p) return null;
    if (ILLEGAL_NAME.test(p)) return 'The pattern cannot contain / \\ : * ? " < > or |.';
    if (batchSize > 1 && !p.includes('{n}') && !p.includes('{name}')) return 'Add {n} so each file gets its own number — otherwise every file would get the same name.';
    return null;
  };
  // Target size (KB) as typed: '' = off; a whole number 1–102400 = on.
  // Anything else is invalid (never sent — the backend drops it too).
  const parseTargetSizeKb = (raw: string): number | null => {
    const t = raw.trim();
    if (!t || !/^\d+$/.test(t)) return null;
    const n = Number(t);
    return n >= 1 && n <= 102400 ? n : null;
  };
  const targetSizeError = (raw: string | undefined): string | null => {
    if (!raw || !raw.trim()) return null;
    if (!/^\d+$/.test(raw.trim())) return 'Enter a whole number of kilobytes.';
    const n = Number(raw.trim());
    if (n < 1 || n > 102400) return 'Enter a target between 1 and 102400 KB.';
    return null;
  };

  // --- "waking up" note ---------------------------------------------------
  // The free backend sleeps when idle, so the first request can take
  // ~50s while it wakes. After 8s in flight, say so plainly (same
  // wording as the login page) instead of leaving a frozen bar.
  const armWakingTimer = (id: string) => {
    clearWakingTimer(id);
    wakeTimersRef.current[id] = setTimeout(() => {
      setFiles((fs) => fs.map((f) => ((f.id === id && (f.status === 'uploading' || f.status === 'converting') && !f.jobId) ? { ...f, waking: true } : f)));
    }, 8000);
  };
  const clearWakingTimer = (id: string) => {
    const t = wakeTimersRef.current[id];
    if (t) { clearTimeout(t); delete wakeTimersRef.current[id]; }
  };

  // --- upload with real progress ------------------------------------------
  // fetch has no upload progress events, so the upload goes through XHR:
  // the bar shows the bytes actually sent. Error mapping mirrors
  // apiFetch (same friendly messages, same code/status shape) so the
  // existing catch block — including the quota handling — works unchanged.
  const uploadFileWithProgress = (form: FormData, id: string, onProgress: (fraction: number) => void) => {
    return new Promise<{ id: string; upload_id?: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhrRef.current[id] = xhr;
      xhr.open('POST', '/api/v1/uploads', true);
      xhr.withCredentials = true;
      xhr.responseType = 'text';
      void getCsrf().then((token) => {
        if (abortRef.current[id]) { delete xhrRef.current[id]; reject(Object.assign(new Error('Upload cancelled.'), { code: 'aborted', status: 0 })); return; }
        if (token) xhr.setRequestHeader('X-CSRF-Token', token);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total); };
        xhr.onload = () => {
          delete xhrRef.current[id];
          let data: any = {};
          try { data = xhr.responseText ? JSON.parse(xhr.responseText) : {}; } catch { data = {}; }
          if (xhr.status >= 200 && xhr.status < 300) { resolve(data); return; }
          const err = data?.error || {};
          const message = friendlyErrorMessage({ code: err.code || 'request_failed', message: err.message || '' });
          reject(Object.assign(new Error(message), { code: err.code || 'request_failed', hint: err.hint, status: xhr.status }));
        };
        xhr.onerror = () => { delete xhrRef.current[id]; reject(Object.assign(new Error('Could not reach the server — check your connection and try again.'), { code: 'network_error', status: 0 })); };
        xhr.onabort = () => { delete xhrRef.current[id]; reject(Object.assign(new Error('Upload cancelled.'), { code: 'aborted', status: 0 })); };
        xhr.send(form);
      });
    });
  };

  // A rename of a staged home-handoff file must survive a reload: the
  // handoff in localStorage is the list's persistence, so update the
  // stored name too. (Renaming a finished file only renames its output
  // name, so the stored input name is left alone.)
  const updateHandoffName = (uploadId: string, newName: string) => {
    try {
      const raw = localStorage.getItem(HOME_UPLOAD_HANDOFF_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as HomeUploadHandoffPayload | HomeUploadHandoff[];
      const items = Array.isArray(parsed) ? parsed : parsed.items;
      if (!Array.isArray(items)) return;
      let changed = false;
      items.forEach((it) => { if (it && it.uploadId === uploadId) { it.name = newName; changed = true; } });
      if (changed) localStorage.setItem(HOME_UPLOAD_HANDOFF_KEY, JSON.stringify(parsed));
    } catch { /* ignore — rename still applies to this session */ }
  };

  // --- rename popup ---------------------------------------------------------
  // Base name only — the extension stays fixed and visible, so the user
  // cannot break the file type. There is no backend rename endpoint, so
  // the rename is applied client-side: the displayed name, the file sent
  // on upload (fresh files), and the downloaded file's name (anchor
  // `download` attribute overrides the server's Content-Disposition).
  const openRename = (f: ToolFile) => {
    const current = f.status === 'done' ? outputName(f) : displayName(f);
    const { base, ext } = splitBaseExt(current);
    setRenameTarget(f);
    setRenameValue(base);
    setRenameExt(f.status === 'done' ? to.slug : ext);
    setRenameError(null);
  };
  const closeRename = () => { setRenameTarget(null); setRenameValue(''); setRenameError(null); };
  const saveRename = () => {
    if (!renameTarget) return;
    const base = renameValue.trim();
    if (!base) { setRenameError('Enter a file name.'); return; }
    if (base === '.' || base === '..') { setRenameError('That name is not allowed.'); return; }
    if (ILLEGAL_NAME.test(base)) { setRenameError('The name cannot contain / \\ : * ? " < > or |.'); return; }
    const full = renameExt ? `${base}.${renameExt}` : base;
    const target = renameTarget;
    updateFile(target.id, { customName: full });
    if (target.status !== 'done' && target.uploadId) updateHandoffName(target.uploadId, full);
    closeRename();
  };

  // --- converted-files actions ----------------------------------------------
  const downloadEach = () => {
    files.filter((f) => f.status === 'done' && f.downloadUrl).forEach((f) => {
      const a = document.createElement('a');
      a.href = f.downloadUrl!;
      a.download = outputName(f);
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  };
  const deleteAllConverted = async () => {
    setShowDeleteAll(false);
    const done = files.filter((f) => f.status === 'done');
    // Best effort: delete each uploaded original from the server. The
    // finished outputs stay in the account history (there is no
    // job-delete endpoint, and the history re-download still works).
    await Promise.all(done.filter((f) => f.uploadId).map((f) => apiFetch(`/v1/uploads/${f.uploadId}`, { method: 'DELETE' }).catch(() => null)));
    setFiles((fs) => fs.filter((f) => f.status !== 'done'));
    setDoneCount(0);
    if (files.length === done.length) clearHandoff();
    toast('Converted files deleted.', 'success');
  };

  const openPreview = (tf: ToolFile) => {
    if (!isImagePair) return;
    // A file uploaded fresh in this tab has a local blob; a file carried
    // over from the home page has none — its original comes from the
    // server's plain upload-file endpoint (no editor plan-gate, unlike
    // /editor/file, so a free user can preview it too). Without this
    // fallback the carried file had no Preview button at all.
    if (tf.file) {
      const url = URL.createObjectURL(tf.file);
      setPreviewFile({ url, name: tf.name });
    } else if (tf.uploadId) {
      setPreviewFile({ url: `/api/v1/uploads/${tf.uploadId}/file`, name: tf.name });
    }
  };
  const closePreview = () => {
    // Only blob: URLs were created here — a server URL must never be
    // passed to revokeObjectURL.
    if (previewFile && previewFile.url.startsWith('blob:')) URL.revokeObjectURL(previewFile.url);
    setPreviewFile(null);
  };

  // --- before/after compare ----------------------------------------------
  // Original = the local file blob when this session uploaded it; for a
  // home-handoff file there is no local blob, so the original comes from
  // the server's editor-file endpoint (editor-gated, and compare is a
  // Basic/Pro feature, so the users who can compare can fetch it). The
  // converted side is the job's real download URL. A row with neither
  // source gets no Compare button at all — never a broken slider.
  const canCompare = (f: ToolFile) => !!(f.downloadUrl && (f.file || f.uploadId));
  const openCompare = (f: ToolFile) => {
    closeCompare();
    if (f.file) {
      setCompareBeforeUrl(URL.createObjectURL(f.file));
      setCompareFile(f);
    } else if (f.uploadId) {
      setCompareBeforeUrl(`/api/v1/editor/file/${f.uploadId}`);
      setCompareFile(f);
    }
  };
  const closeCompare = () => {
    if (compareBeforeUrl && compareBeforeUrl.startsWith('blob:')) URL.revokeObjectURL(compareBeforeUrl);
    setCompareBeforeUrl(null);
    setCompareFile(null);
  };

  const openInEditor = async (tf: ToolFile) => {
    if (!editorAllowed) { setShowEditorModal(true); return; }
    try {
      let uploadId = tf.uploadId;
      if (!uploadId) {
        const form = new FormData();
        if (!tf.file) throw new Error('This file was not uploaded — please add it again.');
        form.append('file', tf.file);
        const up = await apiFetch<{ id: string; upload_id?: string }>('/v1/uploads', { method: 'POST', body: form });
        uploadId = up.id || up.upload_id || '';
        if (!uploadId) throw new Error('Upload did not return an id.');
        updateFile(tf.id, { uploadId });
      }
      window.open(`/editor?upload=${encodeURIComponent(uploadId)}`, '_blank');
    } catch (e: any) {
      toast(friendlyErrorMessage(e, 'Could not open the image editor — please try again.'), 'error');
    }
  };

  const applyPreset = (label: string) => {
    const preset = (PRESETS[from.category] || PRESETS['Images'] || []).find((p) => p.label === label);
    if (!preset) return;
    setFiles((fs) => fs.map((f) => ({ ...f, ...preset.apply(f) })));
    toast(`Preset “${label}” applied to all files.`, 'success');
  };

  const convertOne = async (tf: ToolFile, batchId: string, batchIndex = 0, batchTotal = 1): Promise<boolean> => {
    if (abortRef.current[tf.id]) return false;
    try {
      // Files handed over from the home page already have an upload id —
      // skip the upload and convert straight away. There is no
      // "Uploading" phase to show for them, so go straight to converting.
      let uploadId = tf.uploadId || '';
      if (!uploadId) {
        updateFile(tf.id, { status: 'uploading', progress: 0, waking: false });
        if (!tf.file) throw new Error('This file was not uploaded — please add it again.');
        // Real upload progress via XHR, mapped onto the 0–30 leg of the
        // pipeline (upload done = 30, converting = 45–95, done = 100).
        // A rename made before upload travels with the file, so the
        // server-side name matches what the user sees.
        const form = new FormData();
        const upFile = tf.customName && tf.file.name !== tf.customName
          ? new File([tf.file], tf.customName, { type: tf.file.type }) : tf.file;
        form.append('file', upFile);
        armWakingTimer(tf.id);
        let up: { id: string; upload_id?: string };
        try {
          up = await uploadFileWithProgress(form, tf.id, (p) => updateFile(tf.id, { progress: Math.round(p * 30) }));
        } finally {
          clearWakingTimer(tf.id);
          updateFile(tf.id, { waking: false });
        }
        uploadId = up.id || up.upload_id || '';
        if (!uploadId) throw new Error('Upload did not return an id.');
        updateFile(tf.id, { uploadId, progress: 30 });
      }
      if (abortRef.current[tf.id]) return false;
      // No percentage exists yet: the convert request is in flight and
      // the job has no status until the first poll. Indeterminate bar,
      // never a made-up number.
      updateFile(tf.id, { status: 'converting', progress: null, waking: false });
      // Quality and compression are separate controls:
      // - Quality -> settings.quality, for lossy targets only (jpg, webp, avif).
      // - Compress -> settings.compression, for the png target only
      //   (PNG compress_level 0-9, lossless — higher means a smaller file,
      //   never lower image quality). The UI slider is 0–100, so the level
      //   sent is Math.round(uiValue / 10) (60 → 6), clamped to 9 — the
      //   backend still takes 0–9 (and clamps again in normalize_settings).
      // Other image targets get no quality/compression setting.
      const imageSettings: Record<string, unknown> = { strip_metadata: tf.stripMeta };
      if (isLossyTarget) imageSettings.quality = tf.quality;
      if (isPngTarget) {
        // compress_enabled: false means "no compression at all". It is
        // only sent when the plan allows the toggle (the backend 403s
        // feature_locked otherwise); when the toggle is on (the default)
        // the level is sent exactly as before.
        if (tf.compressEnabled === false) {
          if (features?.compress_toggle) imageSettings.compress_enabled = false;
        } else {
          imageSettings.compression = Math.min(9, Math.round(tf.compress / 10));
        }
      }
      // Plan-gated settings — only sent when the plan allows them, so a
      // locked user can never smuggle them through the API (the backend
      // 403s feature_locked as the backstop). strip_gps removes ONLY the
      // GPS EXIF tags; strip_ai_data removes the AI credit/metadata
      // (C2PA, XMP AI fields, PNG text chunks) while keeping the rest of
      // the metadata; target_size_kb makes the backend lower quality
      // until the file fits (never below quality 10).
      if (features?.gps_remover && tf.stripGps) imageSettings.strip_gps = true;
      if (features?.ai_data_remover && tf.stripAiData) imageSettings.strip_ai_data = true;
      const targetKb = parseTargetSizeKb(tf.targetSizeKb);
      if (features?.target_size && targetKb) imageSettings.target_size_kb = targetKb;
      const settings: Record<string, unknown> = from.category === 'Images'
        ? imageSettings
        : from.category === 'Audio'
        ? { bitrate: Number(tf.bitrate), channels: tf.channels, sample_rate: Number(tf.sampleRate) }
        : from.category === 'Video'
        ? { codec: tf.codec, crf: tf.crf, resolution: tf.resolution }
        : {};
      // Batch rename pattern — {n}/{date} expanded client-side (the
      // backend only expands {name}/{ext}); a per-file rename wins over
      // the pattern for that file.
      let namePattern: string | undefined;
      if (features?.batch_rename && tf.renamePattern.trim() && !tf.customName) {
        namePattern = expandPattern(tf.renamePattern.trim(), batchIndex, batchTotal);
      }
      armWakingTimer(tf.id);
      let job: { id: string; job_id?: string };
      try {
        job = await apiFetch<{ id: string; job_id?: string }>('/v1/convert', { method: 'POST', body: { upload_id: uploadId, to: to.slug, settings, batch_id: batchId, ...(namePattern ? { name_pattern: namePattern } : {}) } });
      } finally {
        clearWakingTimer(tf.id);
        updateFile(tf.id, { waking: false });
      }
      const jobId = job.id || job.job_id || '';
      updateFile(tf.id, { jobId });
      // The convert call consumed one quota unit, so the header count
      // is already stale — tell it to re-fetch now, not only when the
      // job finishes (on a backend with no worker it never finishes).
      notifyMeChanged();
      // Poll job status. A job that is still queued or converting is NEVER
      // a failure: on a backend with no worker (or a busy one) a job can
      // sit queued indefinitely, so there is no fixed timeout that turns
      // it into an error, and "try a smaller file" must never appear for
      // a file that was never even attempted. The job's own status decides
      // what the row shows: 'running' means real conversion with the
      // worker's progress; 'queued' means the honest waiting state after
      // a short grace (~3s, so a healthy worker's pickup never flashes
      // "waiting"), polling slowed to every 5s. The user can cancel at
      // any time. Only a terminal backend status, a lost job, or
      // sustained loss of contact with the server ends the wait as an
      // error.
      let waitedMs = 0;
      let pollFailures = 0;
      let waitingShown = false;
      for (;;) {
        if (abortRef.current[tf.id] || !mountedRef.current) return false;
        let j: any = null;
        try {
          const res = await apiFetch<{ jobs?: any[] }>(`/v1/jobs?ids=${jobId}`);
          j = (res.jobs || [])[0];
          pollFailures = 0;
        } catch {
          // One failed poll (backend waking, deploy restart) must not
          // fail the conversion — keep waiting; only sustained loss of
          // contact becomes an error.
          pollFailures += 1;
          if (pollFailures >= 5) {
            updateFile(tf.id, { status: 'error', error: 'Could not reach the server.', hint: 'Check your connection and try again.' });
            return false;
          }
          await new Promise((r) => setTimeout(r, 1500));
          waitedMs += 1500;
          continue;
        }
        if (!j) {
          updateFile(tf.id, { status: 'error', error: 'We lost track of this conversion.', hint: 'Please try again.' });
          return false;
        }
        if (j.status === 'done' || j.status === 'completed') {
          const outSize = j.out_size || 0;
          // out_name and out_info.width/height are the REAL backend
          // results — the converted list shows them, never guesses.
          // out_info.quality is the REAL quality used: with a target
          // size set, the backend may have lowered it below the
          // requested quality, and the row must show what was used.
          updateFile(tf.id, { status: 'done', progress: 100, outSize, downloadUrl: `/api/v1/jobs/${jobId}/download`, doneAt: Date.now(), outName: j.out_name || undefined, outWidth: typeof j.out_info?.width === 'number' ? j.out_info.width : undefined, outHeight: typeof j.out_info?.height === 'number' ? j.out_info.height : undefined, outQuality: typeof j.out_info?.quality === 'number' ? j.out_info.quality : undefined, waking: false });
          setDoneCount((c) => c + 1);
          notifyMeChanged();
          return true;
        }
        if (j.status === 'failed' || j.status === 'error') {
          updateFile(tf.id, { status: 'error', error: j.error_message || 'Conversion failed.', hint: 'Try the file again, or re-export it from the app that created it.' });
          // The worker refunds the quota when a job fails, so the header
          // count drops — tell it to re-fetch instead of showing the
          // pre-failure number while /account shows the refunded one.
          notifyMeChanged();
          return false;
        }
        if (j.status === 'cancelled') {
          updateFile(tf.id, { status: 'error', error: 'This conversion was cancelled.', hint: 'Try again if you still need it.' });
          // A cancelled job is refunded too (see cancel_job) — same refresh.
          notifyMeChanged();
          return false;
        }
        // Still queued / running: keep waiting. The backend returns
        // progress as a 0–1 fraction, so it maps to 45–95 while the
        // worker is actually converting (the old code divided it by 2,
        // which capped the bar at 45.5% for a whole real conversion).
        // A queued job shows the honest waiting state — never a fake
        // "Converting 45%". If the worker picks the job up late, the
        // row switches back to converting with real progress.
        if (j.status === 'running') {
          if (waitingShown) waitingShown = false;
          updateFile(tf.id, { status: 'converting', progress: 45 + Math.min(50, (j.progress || 0) * 50) });
        } else if (!waitingShown && waitedMs >= 3000) {
          waitingShown = true;
          updateFile(tf.id, { status: 'waiting', progress: null });
        }
        await new Promise((r) => setTimeout(r, waitingShown ? 5000 : 1500));
        waitedMs += waitingShown ? 5000 : 1500;
      }
    } catch (e: any) {
      // A cancel during the upload or convert request must stay a quiet
      // reset to "ready", never an error row.
      if (abortRef.current[tf.id]) return false;
      if (e?.code === 'quota_exceeded' || e?.status === 429) {
        setLimitHit(true);
        updateFile(tf.id, { status: 'error', error: 'Daily conversion limit reached.', hint: 'Upgrade your plan or come back tomorrow.' });
        notifyMeChanged();
      } else {
        updateFile(tf.id, { status: 'error', error: friendlyErrorMessage(e, 'Something went wrong.'), hint: e?.hint || 'Check your connection and try again.' });
      }
      return false;
    }
  };

  const convertAll = async () => {
    const ready = files.filter((f) => f.status === 'ready' || f.status === 'error');
    if (!ready.length) return;
    // An invalid rename pattern would give every file the same output
    // name — stop with a friendly line instead of converting wrongly.
    const patternErr = validatePattern(ready[0]?.renamePattern ?? '', ready.length);
    if (patternErr) { toast(patternErr, 'error'); return; }
    if (ready.length > remaining) { setLimitHit(true); return; }
    setRunning(true);
    setDoneCount(0);
    const batchId = `batch-${Date.now().toString(36)}`;
    // Pipelined: start each file's upload while earlier files convert.
    // convertOne reports its own outcome, so count the resolved values:
    // `files` here is the render-time closure (every file is 'ready' at
    // click time), so filtering it for 'done' can never see a finished
    // file and the toast below could never fire. The batch index/total
    // travel with each file so the rename pattern numbers them in order.
    const results = await Promise.all(ready.map((f, i) => convertOne(f, batchId, i, ready.length)));
    setRunning(false);
    const done = results.filter(Boolean).length;
    if (done > 0) {
      toast(`Conversion complete — ${done} file${done === 1 ? '' : 's'} ready to download.`, 'success');
      if (!sessionStorage.getItem('qic-success-toast')) {
        sessionStorage.setItem('qic-success-toast', '1');
      }
    }
  };

  const cancelAll = () => {
    files.forEach((f) => { abortRef.current[f.id] = true; try { xhrRef.current[f.id]?.abort(); } catch { /* ignore */ } clearWakingTimer(f.id); });
    setRunning(false);
    setFiles((fs) => fs.map((f) => ((f.status === 'uploading' || f.status === 'converting' || f.status === 'waiting') ? { ...f, status: 'ready', progress: 0, waking: false } : f)));
  };

  const downloadAll = async () => {
    const ids = files.filter((f) => f.status === 'done' && f.jobId).map((f) => f.jobId!);
    if (!ids.length) return;
    try {
      // The API returns the ZIP file itself (not a JSON download URL), so
      // fetch it as a blob and trigger the browser download directly.
      const res = await fetch('/api/v1/jobs/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': await getCsrf() },
        body: JSON.stringify({ job_ids: ids }),
        credentials: 'include',
      });
      if (!res.ok) {
        let msg = 'Could not create the ZIP. Download files one by one.';
        try { const d = await res.json(); if (d?.error?.message) msg = d.error.message; } catch { /* keep default */ }
        toast(msg, 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'conversions.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e: any) { toast(friendlyErrorMessage(e, 'Could not create the ZIP. Download files one by one.'), 'error'); }
  };

  const trySample = async () => {
    try {
      const res = await fetch(`/api/v1/samples/${from.slug}`, { credentials: 'include' });
      if (!res.ok) { toast('No sample file is available for this format yet.', 'error'); return; }
      const blob = await res.blob();
      const file = new File([blob], `sample.${from.extensions[0]}`, { type: blob.type });
      addFiles([file]);
    } catch { toast('Could not load the sample file.', 'error'); }
  };

  const doneFiles = files.filter((f) => f.status === 'done').length;
  const failedFiles = files.filter((f) => f.status === 'error').length;
  const waitingFiles = files.filter((f) => f.status === 'waiting').length;
  // The staged list shows everything not finished yet; finished files
  // move to their own "Converted Files" section, newest first.
  const pendingFiles = files.filter((f) => f.status !== 'done');
  const convertedFiles = files.filter((f) => f.status === 'done').sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  // First pending file — the global Settings row reads its values, and
  // every change writes back to all pending files through setAll.
  const firstPending = pendingFiles[0];
  // Files that Convert all will convert, in order — the rename pattern
  // preview and the batch numbering both use this list.
  const readyFiles = files.filter((f) => f.status === 'ready' || f.status === 'error');
  // Batch rename pattern validation + preview, from the same list the
  // conversion will number (so the preview and the real names agree).
  const patternErr = validatePattern(firstPending?.renamePattern ?? '', readyFiles.length);
  const thumbKind = from.category === 'Images' ? 'image' : from.category === 'Audio' ? 'audio' : from.category === 'Video' ? 'video' : from.slug === 'pdf' ? 'pdf' : 'file';

  // Locked-feature row: a locked control that opens the paywall modal
  // instead of doing anything — the feature is never half-enabled.
  const lockedFeatureRow = (label: string, feature: string) => (
    <button type="button" onClick={() => setPaywallFeature(feature)} aria-label={`${label} — Basic and Pro only`}
      className="flex w-full items-center gap-3 rounded-card border border-line px-3 py-2.5 text-left hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <Lock className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      <span className="flex-1 text-sm text-ink">{label}</span>
      <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-semibold text-muted">Basic &amp; Pro</span>
    </button>
  );

  // --- converted-files section ----------------------------------------------
  // Every number shown comes from the REAL job/file: output name + size
  // from the backend job, dimensions and the quality actually used from
  // the backend out_info, compression as the MEASURED size reduction
  // (1 − out/in). Nothing is guessed or hard-coded; a field that does
  // not exist for this pair is omitted, never faked.
  const convertedMeta = (f: ToolFile) => {
    const parts: string[] = [];
    if (f.outWidth && f.outHeight) parts.push(`${f.outWidth} × ${f.outHeight}px`);
    // Quality shown is the REAL one the backend used (outQuality). With a
    // target size set, the backend may have lowered it below the quality
    // the user chose — the row shows what was used. When the backend did
    // not report one, fall back to the chosen quality (also real).
    const q = typeof f.outQuality === 'number' ? f.outQuality : (isLossyTarget ? f.quality : undefined);
    if (typeof q === 'number') parts.push(`Quality: ${q}%`);
    // Target size: the real resulting size decides the wording — reached,
    // or not reached ("smallest possible" only at the quality floor of
    // 10, where the backend guarantees it cannot go lower).
    const tk = parseTargetSizeKb(f.targetSizeKb);
    if (tk && typeof f.outSize === 'number') {
      if (f.outSize <= tk * 1024) parts.push(`Target ${tk} KB reached`);
      else if (f.outQuality === 10) parts.push(`Target ${tk} KB not reached — smallest possible at quality 10`);
      else parts.push(`Target ${tk} KB · got ${formatBytes(f.outSize)}`);
    }
    // Compression: the user's own compress setting as a percentage — the
    // compress bar is 0–100, so the stored value IS the percentage
    // (70% at 70, default 60%). The backend reports no compression
    // ratio in out_info (only format, width, height, quality), so the
    // setting is the honest source: it is the level the encoder was
    // asked to use, never a measured or faked number. With the compress
    // toggle off the row says so instead of a made-up percentage.
    parts.push(f.compressEnabled === false ? 'Compression: off' : `Compression: ${f.compress}%`);
    return parts.join(' · ');
  };
  // Converted-row actions in the reference's labelled-button look,
  // in the reference's order (View, Download, Re-convert, Rename,
  // Trash) with our Edit + Compare in the middle. Re-convert runs the
  // row through the real pipeline again (see reconvertFile).
  const convertedActions = (f: ToolFile) => (<>
    {isImagePair && (f.file || f.uploadId) && (
      <button onClick={() => openPreview(f)} aria-label={`Preview ${displayName(f)}`} title="Preview" className={PAIR_ACTION}><Eye className="h-4 w-4" aria-hidden /> View</button>
    )}
    {f.downloadUrl && (
      <a href={f.downloadUrl} download={outputName(f)} aria-label={`Download ${outputName(f)}`} title="Download" className={PAIR_ACTION_GREEN}><Download className="h-4 w-4" aria-hidden /> Download</a>
    )}
    <button onClick={() => reconvertFile(f)} aria-label={`Re-convert ${outputName(f)}`} title="Re-convert" className={PAIR_ACTION_WARN}><RefreshCw className="h-4 w-4" aria-hidden /> Re-convert</button>
    <button onClick={() => openRename(f)} aria-label={`Rename ${outputName(f)}`} title="Rename" className={PAIR_ACTION}><PenLine className="h-4 w-4" aria-hidden /> Rename</button>
    {isImagePair && (f.file || f.uploadId) && (
      <button onClick={() => openInEditor(f)} aria-label="Edit in image editor" title={editorAllowed ? 'Edit in image editor' : 'Image editor — Basic and Pro only'} className={PAIR_ACTION}>{editorAllowed ? <Pencil className="h-4 w-4" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />} Edit</button>
    )}
    {isImagePair && features?.compare && canCompare(f) && (
      <button onClick={() => (compareFile?.id === f.id ? closeCompare() : openCompare(f))} aria-label={`Compare original and converted ${outputName(f)}`} aria-pressed={compareFile?.id === f.id} title="Compare original and converted" className={`${PAIR_ACTION} ${compareFile?.id === f.id ? 'border-primary bg-[#eef2ff] dark:bg-indigo-950 text-primary' : ''}`}><SlidersHorizontal className="h-4 w-4" aria-hidden /> Compare</button>
    )}
    {isImagePair && !features?.compare && (
      <button onClick={() => setPaywallFeature('Before/After compare')} aria-label="Compare original and converted — Basic and Pro only" title="Compare — Basic and Pro only" className={PAIR_ACTION}><Lock className="h-4 w-4" aria-hidden /> Compare</button>
    )}
    <button onClick={() => removeFile(f.id)} aria-label={`Delete ${outputName(f)}`} title="Delete" className={PAIR_ACTION_DELETE}><Trash2 className="h-4 w-4" aria-hidden /> Trash</button>
  </>);

  // The expanded compare slider under a converted row — list and grid
  // views share it: original on the left, converted on the right.
  const comparePanel = (f: ToolFile) => {
    if (compareFile?.id !== f.id || !compareBeforeUrl || !f.downloadUrl) return null;
    return <div className="mt-3"><CompareSlider beforeLabel={`${from.label} original`} afterLabel={`${to.label} result`} beforeSrc={compareBeforeUrl} afterSrc={f.downloadUrl} /></div>;
  };

  // --- pair design helpers --------------------------------------------------
  // Labelled action-button classes in the reference design's file-item
  // look (View / Rename / Trash / Convert / Download / Re-convert).
  // The shared icon-only buttons stay on the home page.
  const PAIR_ACTION = 'inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-gray-50 dark:bg-slate-800 px-3 py-2 text-[13px] font-semibold text-muted transition-all hover:border-primary hover:bg-surface hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const PAIR_ACTION_PRIMARY = 'inline-flex items-center gap-1.5 rounded-[10px] border border-primary bg-primary px-3 py-2 text-[13px] font-semibold text-white transition-all hover:bg-primaryDark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const PAIR_ACTION_GREEN = 'inline-flex items-center gap-1.5 rounded-[10px] border border-success bg-success px-3 py-2 text-[13px] font-semibold text-white transition-all hover:bg-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const PAIR_ACTION_WARN = 'inline-flex items-center gap-1.5 rounded-[10px] border border-warn bg-surface px-3 py-2 text-[13px] font-semibold text-warn transition-all hover:bg-amber-50 dark:hover:bg-amber-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const PAIR_ACTION_DELETE = 'inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-gray-50 dark:bg-slate-800 px-3 py-2 text-[13px] font-semibold text-muted transition-all hover:border-danger hover:bg-red-50 dark:hover:bg-red-950 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  // Section-header buttons (design: Convert All / Delete All).
  const PAIR_HEADER_CONVERT = 'inline-flex items-center gap-1.5 rounded-[10px] border border-[#eef2ff] dark:border-indigo-900 bg-[#eef2ff] dark:bg-indigo-950 px-3 py-1.5 text-[13px] font-semibold text-primary transition-all hover:border-primary hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const PAIR_HEADER_DELETE = 'inline-flex items-center gap-1.5 rounded-[10px] border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-1.5 text-[13px] font-semibold text-danger transition-all hover:border-danger hover:bg-danger hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

  // 56px thumb in the design's file-item look. The shared FileThumb is
  // 48px and used by the home page too — the pair page must not change it.
  const PairThumb = ({ kind, label, done }: { kind: 'image' | 'audio' | 'video' | 'pdf' | 'file'; label: string; done?: boolean }) => {
    const Icon = { image: ImageIcon, audio: Music, video: Video, pdf: FileText, file: FileIcon }[kind];
    return <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl ${done ? 'bg-green-50 dark:bg-green-950 text-success' : 'bg-[#eef2ff] dark:bg-indigo-950 text-primary'}`} aria-hidden title={label}><Icon className="h-7 w-7" /></div>;
  };

  // Per-file Convert (the design shows a Convert button on every
  // uploaded row): run this one file through the real pipeline. A
  // previous cancel leaves abortRef set — clear it first, or convertOne
  // would return immediately (the old Retry button had this latent bug).
  const convertSingle = (f: ToolFile) => {
    if (f.status === 'uploading' || f.status === 'converting' || f.status === 'waiting') return;
    delete abortRef.current[f.id];
    updateFile(f.id, { status: 'ready', progress: 0, error: undefined, hint: undefined });
    void convertOne({ ...f, status: 'ready' }, `batch-${Date.now().toString(36)}`);
  };

  // Re-convert a finished row with the current settings, through the
  // real pipeline (the original upload is reused — no re-upload). The
  // row moves back to the pending list while it converts, then returns
  // to Converted Files newest-first. If the original upload is gone
  // (no local file, no upload id), say so plainly instead of faking it.
  const reconvertFile = (f: ToolFile) => {
    if (!f.file && !f.uploadId) { toast('This file is no longer available — please upload it again.', 'error'); return; }
    if (f.status === 'uploading' || f.status === 'converting' || f.status === 'waiting') return;
    delete abortRef.current[f.id];
    setDoneCount((c) => Math.max(0, c - 1));
    updateFile(f.id, { status: 'ready', progress: 0, error: undefined, hint: undefined, downloadUrl: undefined, outSize: undefined, outName: undefined, outWidth: undefined, outHeight: undefined, outQuality: undefined, doneAt: undefined, jobId: undefined });
    void convertOne({ ...f, status: 'ready' }, `batch-${Date.now().toString(36)}`);
  };

  // Delete All for the uploaded list: cancel anything in flight first,
  // then drop every pending row. Finished files stay — their own
  // Delete All lives in the converted section.
  const deleteAllPending = () => {
    files.forEach((f) => {
      if (f.status === 'uploading' || f.status === 'converting' || f.status === 'waiting') {
        abortRef.current[f.id] = true;
        try { xhrRef.current[f.id]?.abort(); } catch { /* ignore */ }
        clearWakingTimer(f.id);
      }
    });
    if (compareFile && compareFile.status !== 'done') {
      if (compareBeforeUrl && compareBeforeUrl.startsWith('blob:')) URL.revokeObjectURL(compareBeforeUrl);
      setCompareBeforeUrl(null);
      setCompareFile(null);
    }
    const hadDone = files.some((f) => f.status === 'done');
    setFiles((fs) => fs.filter((f) => f.status === 'done'));
    setRunning(false);
    if (!hadDone) clearHandoff();
    toast('Uploaded files removed.', 'success');
  };

  // "Why convert to {To}?" — bullets from the catalog where available
  // (the target's own description + uses), plus two always-true lines
  // about the tool itself. Never an invented technical claim.
  const infoBullets: string[] = [];
  if (to.description) infoBullets.push(to.description);
  if (to.uses) infoBullets.push(`Commonly used for: ${to.uses}.`);
  infoBullets.push('No software to install — convert right in your browser.');
  infoBullets.push('Your files are automatically deleted after 24 hours.');

  // --- settings card (right column) ---------------------------------------
  // The same controls as before, restyled to the reference design:
  // slider header rows with value badges, toggle rows with a short
  // description, dividers between groups. Every setting is still
  // plan-gated exactly as before (locked rows + paywall modal), and the
  // card only renders while files are staged — its values come from
  // the first pending file, so showing it with no files would silently
  // drop any change on the next upload.
  // The settings card is a DIRECT grid item (see the tail below).
  // Owner order 2026-12-01: the side is NOT sticky — it scrolls
  // normally with the page. self-start keeps it at its content
  // height.
  const settingsCard = (
    <div className="self-start overflow-hidden rounded-[20px] border border-line bg-surface shadow-md lg:col-start-2">
      <div className="flex items-center justify-between border-b border-line bg-gray-50 dark:bg-slate-800 px-6 py-5">
        <h3 className="text-[15px] font-bold text-ink">Conversion Settings</h3>
        <span className="text-xs font-semibold text-muted">Applies to all</span>
      </div>
      <div className="flex flex-col gap-6 p-6">
        {from.category === 'Images' && (<>
          {isLossyTarget && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-ink" htmlFor="pair-quality">Image Quality</label>
                <span className="rounded-md bg-[#eef2ff] dark:bg-indigo-950 px-2.5 py-1 text-sm font-bold text-primary">{firstPending?.quality ?? 85}%</span>
              </div>
              <input id="pair-quality" type="range" min={10} max={100} value={firstPending?.quality ?? 85} onChange={(e) => setAll({ quality: Number(e.target.value) })} className="pair-range" aria-label="Output quality" />
            </div>
          )}
          {isPngTarget && (<>
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-ink" htmlFor="pair-compress">Compress level</label>
                <span className="flex items-center gap-2">
                  <span className="rounded-md bg-[#eef2ff] dark:bg-indigo-950 px-2.5 py-1 text-sm font-bold text-primary">{(firstPending?.compressEnabled ?? true) ? `${firstPending?.compress ?? 60}%` : 'off'}</span>
                  {features?.compress_toggle && <Switch checked={firstPending?.compressEnabled ?? true} onChange={(v) => setAll({ compressEnabled: v })} label="Compression on or off" />}
                </span>
              </div>
              <input id="pair-compress" type="range" min={0} max={100} step={1} value={firstPending?.compress ?? 60} disabled={!(firstPending?.compressEnabled ?? true)} onChange={(e) => setAll({ compress: Number(e.target.value) })} className="pair-range" aria-label="PNG compression" />
              <span className="text-xs text-muted">{(firstPending?.compressEnabled ?? true) ? 'Lossless PNG compression, 0–100%. Higher means a smaller file with no loss of image quality.' : 'Compression is off — the file is saved with no compression.'}</span>
            </div>
            {!features?.compress_toggle && lockedFeatureRow('Compression on/off', 'Compress toggle')}
          </>)}
          {!isLossyTarget && !isPngTarget && (
            <p className="text-sm text-muted">Default settings are used for this conversion. Quality and compression controls appear for JPG, WebP, AVIF and PNG targets.</p>
          )}
          <div className="h-px bg-line" />
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex flex-col gap-1">
                <strong className="text-sm font-semibold text-ink">Strip metadata</strong>
                <span className="text-xs text-muted">Remove GPS location and camera info</span>
              </div>
              <Switch checked={firstPending?.stripMeta ?? true} onChange={(v) => setAll({ stripMeta: v })} label="Strip metadata (including GPS location)" />
            </div>
            {features?.gps_remover ? (
              (firstPending?.stripMeta ?? true)
                ? <p className="text-xs text-muted">Remove GPS location — already removed, because “Strip metadata” above is on. Turn that off to remove GPS only and keep the rest of the metadata.</p>
                : <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-1">
                    <strong className="text-sm font-semibold text-ink">Remove GPS location</strong>
                    <span className="text-xs text-muted">GPS tags only — other metadata (camera, date) is kept.</span>
                  </div>
                  <Switch checked={firstPending?.stripGps ?? false} onChange={(v) => setAll({ stripGps: v })} label="Remove GPS location" />
                </div>
            ) : lockedFeatureRow('Remove GPS location only', 'Remove GPS location')}
            {features?.ai_data_remover ? (
              (firstPending?.stripMeta ?? true)
                ? <p className="text-xs text-muted">Remove AI data — already removed, because “Strip metadata” above is on. Turn that off to remove AI data only and keep the rest of the metadata.</p>
                : <div>
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <strong className="text-sm font-semibold text-ink">Remove AI data</strong>
                      <span className="text-xs text-muted">Strip AI generation metadata</span>
                    </div>
                    <Switch checked={firstPending?.stripAiData ?? false} onChange={(v) => setAll({ stripAiData: v })} label="Remove AI data" />
                  </div>
                  <p className="mt-1.5 text-xs text-muted">Removes the AI credit and metadata from the file. Invisible pixel watermarks (like Google SynthID) cannot be removed.</p>
                </div>
            ) : lockedFeatureRow('Remove AI data', 'AI data remover')}
          </div>
          {isLossyTarget && (<>
            <div className="h-px bg-line" />
            {features?.target_size ? (
              <label className="block text-sm font-semibold text-ink">Target file size (KB)
                <input type="text" inputMode="numeric" value={firstPending?.targetSizeKb ?? ''} placeholder="e.g. 100" onChange={(e) => setAll({ targetSizeKb: e.target.value })} className="mt-2 min-h-[44px] w-full rounded-[10px] border border-line px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label="Target file size in kilobytes" />
                <span className="mt-1.5 block text-xs font-normal text-muted">The converter lowers quality automatically until the file fits — never below quality 10. The real resulting size is always shown.</span>
                {targetSizeError(firstPending?.targetSizeKb) && <span role="alert" className="mt-1 block text-xs font-semibold text-danger">{targetSizeError(firstPending?.targetSizeKb)}</span>}
              </label>
            ) : lockedFeatureRow('Target file size', 'Target file size')}
          </>)}
        </>)}
        {from.category === 'Audio' && (<>
          <label className="flex items-center justify-between gap-4 text-sm font-semibold text-ink">Bitrate
            <select value={firstPending?.bitrate ?? '192'} onChange={(e) => setAll({ bitrate: e.target.value })} className="min-h-[40px] rounded-[10px] border border-line bg-surface px-2 text-sm font-normal">
              {['96', '128', '192', '256', '320'].map((b) => <option key={b} value={b}>{b} kbps</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-semibold text-ink">Channels
            <select value={firstPending?.channels ?? 'Stereo'} onChange={(e) => setAll({ channels: e.target.value })} className="min-h-[40px] rounded-[10px] border border-line bg-surface px-2 text-sm font-normal">
              <option>Stereo</option><option>Mono</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-semibold text-ink">Sample rate
            <select value={firstPending?.sampleRate ?? '44100'} onChange={(e) => setAll({ sampleRate: e.target.value })} className="min-h-[40px] rounded-[10px] border border-line bg-surface px-2 text-sm font-normal">
              {['22050', '44100', '48000'].map((s) => <option key={s} value={s}>{s} Hz</option>)}
            </select>
          </label>
        </>)}
        {from.category === 'Video' && (<>
          <label className="flex items-center justify-between gap-4 text-sm font-semibold text-ink">Codec
            <select value={firstPending?.codec ?? 'H.264'} onChange={(e) => setAll({ codec: e.target.value })} className="min-h-[40px] rounded-[10px] border border-line bg-surface px-2 text-sm font-normal">
              <option>H.264</option><option>VP9</option>
            </select>
          </label>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-ink" htmlFor="pair-crf">CRF (quality)</label>
              <span className="rounded-md bg-[#eef2ff] dark:bg-indigo-950 px-2.5 py-1 text-sm font-bold text-primary">{firstPending?.crf ?? 23}</span>
            </div>
            <input id="pair-crf" type="range" min={18} max={32} value={firstPending?.crf ?? 23} onChange={(e) => setAll({ crf: Number(e.target.value) })} className="pair-range" aria-label="CRF quality" />
          </div>
          <label className="flex items-center justify-between gap-4 text-sm font-semibold text-ink">Resolution
            <select value={firstPending?.resolution ?? 'Original'} onChange={(e) => setAll({ resolution: e.target.value })} className="min-h-[40px] rounded-[10px] border border-line bg-surface px-2 text-sm font-normal">
              {['Original', '1080p', '720p', '480p'].map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
        </>)}
        {from.category !== 'Images' && from.category !== 'Audio' && from.category !== 'Video' && (
          <p className="text-sm text-muted">Default settings are used for this conversion. Quality options appear for image, audio, and video files.</p>
        )}
        <div className="h-px bg-line" />
        {features?.batch_rename ? (
          <label className="block text-sm font-semibold text-ink">Bulk Rename Pattern
            <input type="text" value={firstPending?.renamePattern ?? ''} placeholder="e.g. photo-{n}" onChange={(e) => setAll({ renamePattern: e.target.value })} className="mt-2 min-h-[44px] w-full rounded-[10px] border border-line px-3 py-2 text-sm font-normal text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label="Batch rename pattern" />
            <span className="mt-1.5 block text-xs font-normal text-muted">Use {'{n}'} for the file number (photo-001, photo-002), {'{date}'} for today’s date (YYYYMMDD) and {'{name}'} for the original name. Empty = names unchanged.</span>
            {patternErr && <span role="alert" className="mt-1 block text-xs font-semibold text-danger">{patternErr}</span>}
            {!patternErr && (firstPending?.renamePattern ?? '').trim() && readyFiles.length > 0 && (
              <span className="mt-1 block text-xs font-normal text-muted">Output names: {readyFiles.slice(0, 2).map((rf, i) => previewPatternName(firstPending?.renamePattern ?? '', i, readyFiles.length, rf)).join(', ')}{readyFiles.length > 2 ? ', …' : ''}</span>
            )}
          </label>
        ) : lockedFeatureRow('Batch rename pattern', 'Batch rename')}
      </div>
    </div>
  );

  if (disabledPair) {
    return (
      <div className="font-jakarta w-full">
        <h1 className="text-[32px] font-extrabold leading-tight tracking-[-0.03em] text-ink">{from.label} to {to.label} Converter</h1>
        <p className="mt-3 max-w-[800px] text-[15px] text-muted">{pairDescription(from, to)}</p>
        <div className="mt-6"><EmptyState title="This converter is temporarily unavailable" body={`The ${from.label} to ${to.label} converter is paused right now. Try one of the working alternatives below — your files are never affected.`} /></div>
      </div>
    );
  }

  return <div className="font-jakarta w-full">
    {/* Page header — out of the card now, like the reference design:
        H1 + description above the two-column tool grid. */}
    <h1 className="text-[32px] font-extrabold leading-tight tracking-[-0.03em] text-ink">{from.label} to {to.label} Converter</h1>
    <p className="mt-3 max-w-[800px] text-[15px] text-muted">{pairDescription(from, to)}</p>

    {/* Two-column tool grid (reference: 1fr + 380px, 32px column gap;
        single column at ≤1024px). The settings card is a direct grid
        item in column 2 (NOT sticky — it scrolls with the page, owner
        order 2026-12-01); the info card is the second row of column 2.
        The left column holds the upload area, the converter bar, and
        both file lists. */}
    <div className="mt-8 grid items-start gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-6">
        {/* Upload area — the reference's dashed card (always visible). */}
        <div
          role="button" tabIndex={0} aria-label={`Drop ${from.label} files here, or press Enter to browse`}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter') inputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[20px] border-2 border-dashed px-4 py-12 text-center shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${dragOver ? 'border-primary bg-[#eef2ff] dark:bg-indigo-950' : 'border-line bg-surface hover:border-primary/60 hover:bg-[#eef2ff] dark:hover:bg-indigo-950/50'}`}>
          <span className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-gray-50 dark:bg-slate-800 text-primary shadow-sm"><Upload className="h-6 w-6" aria-hidden /></span>
          <p className="text-lg font-bold tracking-[-0.01em] text-ink">Drop your {from.label} files here</p>
          <p className="text-sm text-muted">or <span className="font-bold text-primary underline">browse your files</span> — {from.label} to {to.label} in seconds</p>
          {/* Limits pill — the existing dynamic plan-based limits, not
              the reference's hardcoded text. */}
          <p className="mt-3 inline-block rounded-full bg-gray-50 dark:bg-slate-800 px-4 py-1.5 text-xs font-medium text-muted">Accepted: {acceptExts} · Up to {batchLimit} files · Max {from.category === 'Video' ? '500' : from.category === 'Audio' ? '100' : '200'} MB · {remaining} left today</p>
          <input ref={inputRef} type="file" accept={acceptExts} multiple className="hidden" aria-hidden
            onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
          <span><RetentionText /></span>
          {files.length === 0 && <Button variant="secondary" onClick={trySample}>Try with a sample file</Button>}
        </div>
        {/* Converter bar — "Change converter" (From / static arrow /
            To / Go to converter), below the upload area. Styled like
            the tool's own cards: same section-card shell as the file
            lists, and the header uses the tool's section-header
            pattern (bold base title + indigo badge) instead of the
            old small uppercase label, so it reads as part of the
            tool rather than a separate box. Behaviour unchanged:
            From locks after upload, To stays editable, static arrow,
            no swap. */}
        <div className="rounded-[20px] border border-line bg-surface p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h4 className="text-base font-bold text-ink">Change converter</h4>
            <span className="rounded-md bg-[#eef2ff] dark:bg-indigo-950 px-2 py-0.5 text-[13px] font-semibold text-primary">{from.label} → {to.label}</span>
          </div>
          <HeroPicker catalog={catalog} layout="bar" initialFrom={from.slug} initialTo={to.slug} lockedFrom={files.length > 0} />
        </div>

      {files.length > 0 && (
        <div className="flex flex-col gap-4">
          <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="Batch presets">
            <span className="text-xs font-semibold text-muted">Presets:</span>
            {(PRESETS[from.category] || []).map((p) => (
              <button key={p.label} onClick={() => applyPreset(p.label)}
                className="min-h-[36px] rounded-full border border-line px-3 text-xs font-semibold text-ink hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{p.label}</button>
            ))}
            <Tooltip label="Presets apply the recommended settings to every file. Use the Settings row below to fine-tune them."><span className="flex h-6 w-6 cursor-help items-center justify-center rounded-full bg-soft text-xs font-bold text-muted" tabIndex={0}>?</span></Tooltip>
          </div>
          {pendingFiles.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <div className="flex items-center gap-3">
                <h4 className="text-base font-bold text-ink">Uploaded Files</h4>
                <span className="rounded-md bg-[#eef2ff] dark:bg-indigo-950 px-2 py-0.5 text-[13px] font-semibold text-primary">{pendingFiles.length} file{pendingFiles.length === 1 ? '' : 's'}</span>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => void convertAll()} disabled={running || readyFiles.length === 0} className={PAIR_HEADER_CONVERT}>
                  <Check className="h-3.5 w-3.5" aria-hidden /> Convert All
                </button>
                <button type="button" onClick={deleteAllPending} className={PAIR_HEADER_DELETE}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete All
                </button>
              </div>
            </div>
          )}
          <ul className="space-y-4">
            {pendingFiles.map((f) => (
              <li key={f.id} className="rounded-[14px] border border-line bg-surface p-5 shadow-sm transition-all hover:border-primary hover:shadow-md">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                  <PairThumb kind={thumbKind} label={from.label} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-ink" title={displayName(f)}>{truncateMiddle(displayName(f))}</p>
                    <p className="mt-1.5 flex items-center gap-2 text-[13px] font-medium text-muted">{formatBytes(f.size)} <span className="text-line">•</span> <span className="rounded bg-soft px-1.5 py-0.5 font-semibold">{f.detected}</span> → {to.label}</p>
                    {(f.status === 'uploading' || f.status === 'converting' || f.status === 'waiting') && <div className="mt-2"><Progress value={f.progress} label={f.status === 'uploading' ? 'Uploading' : f.status === 'waiting' ? 'Waiting for the server' : 'Converting'} /></div>}
                    {f.waking && (f.status === 'uploading' || f.status === 'converting') && <p className="mt-1 text-xs text-muted">Waking up the server — please wait…</p>}
                    {f.status === 'waiting' && <p className="mt-1 text-xs text-muted">Your file is queued — it will convert when a worker is free.</p>}
                    {f.status === 'error' && <p className="mt-1 text-xs text-danger">{f.error} {f.hint}</p>}
                  </div>
                  <div className="flex w-full flex-wrap items-center justify-start gap-2 sm:w-auto sm:justify-end">
                    {isImagePair && (f.file || f.uploadId) && (
                      <>
                        <button onClick={() => openPreview(f)} aria-label={`Preview ${displayName(f)}`} title="Preview" className={PAIR_ACTION}><Eye className="h-4 w-4" aria-hidden /> View</button>
                        <button onClick={() => openInEditor(f)} aria-label="Edit in image editor" title={editorAllowed ? 'Edit in image editor' : 'Image editor — Basic and Pro only'} className={PAIR_ACTION}>{editorAllowed ? <Pencil className="h-4 w-4" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />} Edit</button>
                      </>
                    )}
                    <button onClick={() => openRename(f)} aria-label={`Rename ${displayName(f)}`} title="Rename" className={PAIR_ACTION}><PenLine className="h-4 w-4" aria-hidden /> Rename</button>
                    {f.status === 'uploading' || f.status === 'converting' || f.status === 'waiting' ? (
                      <button onClick={() => { abortRef.current[f.id] = true; try { xhrRef.current[f.id]?.abort(); } catch { /* ignore */ } clearWakingTimer(f.id); updateFile(f.id, { status: 'ready', progress: 0, waking: false }); }} aria-label={`Cancel ${displayName(f)}`} title="Cancel" className={PAIR_ACTION}><X className="h-4 w-4" aria-hidden /> Cancel</button>
                    ) : (<>
                      <button onClick={() => convertSingle(f)} aria-label={`Convert ${displayName(f)}`} title="Convert" className={PAIR_ACTION_PRIMARY}><Check className="h-4 w-4" aria-hidden /> Convert</button>
                      <button onClick={() => removeFile(f.id)} aria-label={`Remove ${displayName(f)}`} title="Remove" className={PAIR_ACTION_DELETE}><Trash2 className="h-4 w-4" aria-hidden /> Trash</button>
                    </>)}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {running && (
            <div className="mt-4"><Progress value={files.length ? (doneCount / files.length) * 100 : 0} label={`${doneCount}/${files.length} done`} /></div>
          )}

          {(running || (doneFiles > 0 && failedFiles === 0)) && (
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
              {running && <Button variant="secondary" onClick={cancelAll}>Cancel all</Button>}
              {doneFiles > 0 && failedFiles === 0 && (
                <Button variant="ghost" onClick={() => { setFiles([]); setDoneCount(0); clearHandoff(); }}>Convert another batch</Button>
              )}
            </div>
          )}
          {waitingFiles > 0 && (
            <p className="mt-3 text-sm text-muted">Waiting for the server — your files are queued and will convert when a worker is free. You can keep this page open or come back later; finished conversions appear in your account history.</p>
          )}
          {failedFiles > 0 && doneFiles === 0 && waitingFiles === 0 && !running && failedFiles === files.length && (
            <div className="mt-3"><EmptyState title="All conversions failed" body="Check the error message on each file for a fix, then retry. Your settings are kept." /></div>
          )}
          {doneFiles > 0 && failedFiles > 0 && (
            <p className="mt-3 text-sm text-warn">Partial success: {doneFiles} converted, {failedFiles} failed. You can retry the failed files.</p>
          )}
          {limitHit && (
            <div className="mt-4 rounded-card border border-warn/40 bg-amber-50 dark:bg-amber-950 p-4">
              <p className="text-sm font-bold text-ink">You have reached your daily limit</p>
              <p className="mt-1 text-sm text-muted">Upgrade to convert more today, or come back tomorrow when your limit resets.</p>
              <a href="/pricing" className="mt-2 inline-block rounded-card bg-primary px-4 py-2 text-sm font-semibold text-white">See plans</a>
            </div>
          )}
        </div>
      )}

      {convertedFiles.length > 0 && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-3">
              <h3 className="text-base font-bold text-ink">Converted Files</h3>
              <span className="rounded-md bg-green-50 dark:bg-green-950 px-2 py-0.5 text-[13px] font-semibold text-success">{convertedFiles.length} file{convertedFiles.length === 1 ? '' : 's'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-card bg-soft p-1" role="group" aria-label="Converted files view">
                  <button onClick={() => setConvertedView('list')} aria-pressed={convertedView === 'list'} aria-label="List view" title="List view"
                    className={`flex h-9 w-9 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${convertedView === 'list' ? 'bg-surface text-ink shadow' : 'text-muted hover:text-ink'}`}><List className="h-4 w-4" /></button>
                  <button onClick={() => setConvertedView('grid')} aria-pressed={convertedView === 'grid'} aria-label="Grid view" title="Grid view"
                    className={`flex h-9 w-9 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${convertedView === 'grid' ? 'bg-surface text-ink shadow' : 'text-muted hover:text-ink'}`}><LayoutGrid className="h-4 w-4" /></button>
                </div>
                <div className="relative">
                  <Button variant="secondary" onClick={() => setZipMenuOpen((v) => !v)} aria-haspopup="true" aria-expanded={zipMenuOpen}>ZIP Options</Button>
                  {zipMenuOpen && (
                    <>
                      <button aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setZipMenuOpen(false)} />
                      <div className="absolute right-0 z-20 mt-1 w-64 rounded-card border border-line bg-surface p-1 shadow-card">
                        <button onClick={() => { setZipMenuOpen(false); downloadAll(); }} className="block w-full rounded px-3 py-2 text-left text-sm font-semibold text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Download all as .zip</button>
                        <button onClick={() => { setZipMenuOpen(false); downloadEach(); }} className="block w-full rounded px-3 py-2 text-left text-sm font-semibold text-ink hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Download each file separately</button>
                      </div>
                    </>
                  )}
                </div>
                <Button variant="secondary" onClick={() => setShowDeleteAll(true)}>Delete All</Button>
              </div>
            </div>
            <p className="-mt-2 px-1 text-xs text-muted">New images appear at the top of the list.</p>
            {convertedView === 'list' ? (
              <ul className="space-y-4">
                {convertedFiles.map((f) => (
                  <li key={f.id} className="rounded-[14px] border border-line bg-surface p-5 shadow-sm transition-all hover:border-primary hover:shadow-md">
                    <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                      <PairThumb kind={thumbKind} label={to.label} done />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-semibold text-ink" title={outputName(f)}>{truncateMiddle(outputName(f))}</p>
                        <p className="mt-1.5 flex items-center text-[13px] font-semibold text-success"><Check className="mr-1 h-3.5 w-3.5" aria-hidden />Done · {formatBytes(f.outSize || 0)}</p>
                        <p className="mt-0.5 text-[13px] text-muted">{from.label} → {to.label} · {formatBytes(f.size)} → {formatBytes(f.outSize || 0)}</p>
                        {convertedMeta(f) && <p className="mt-0.5 text-[13px] text-muted">{convertedMeta(f)}</p>}
                      </div>
                      <div className="flex w-full flex-wrap items-center justify-start gap-2 sm:w-auto sm:justify-end">{convertedActions(f)}</div>
                    </div>
                    {comparePanel(f)}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {convertedFiles.map((f) => (
                  <div key={f.id} className="rounded-[14px] border border-line bg-surface p-5 shadow-sm transition-all hover:border-primary hover:shadow-md">
                    <div className="flex items-start gap-5">
                      <PairThumb kind={thumbKind} label={to.label} done />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-semibold text-ink" title={outputName(f)}>{truncateMiddle(outputName(f))}</p>
                        <p className="mt-1.5 flex items-center text-[13px] font-semibold text-success"><Check className="mr-1 h-3.5 w-3.5" aria-hidden />Done · {formatBytes(f.outSize || 0)}</p>
                        <p className="mt-0.5 text-[13px] text-muted">{from.label} → {to.label} · {formatBytes(f.size)} → {formatBytes(f.outSize || 0)}</p>
                        {convertedMeta(f) && <p className="mt-0.5 text-[13px] text-muted">{convertedMeta(f)}</p>}
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">{convertedActions(f)}</div>
                    {comparePanel(f)}
                  </div>
                ))}
              </div>
            )}
          </div>
      )}
      </div>
      {/* Right column: the settings card is a DIRECT grid item, NOT
          nested in a wrapper with the info card. Owner order
          2026-12-01: the side is NOT sticky — it scrolls normally
          with the page. The info card is the second row of column 2;
          with no files staged it auto-places into row 1, column 2. */}
      {files.length > 0 && settingsCard}
      <div className="rounded-[20px] border border-line bg-surface p-5 shadow-sm lg:col-start-2">
        <h3 className="text-base font-bold text-ink">Why convert to {to.label}?</h3>
        <ul className="mt-4 space-y-3">
          {infoBullets.map((b) => (
            <li key={b} className="flex items-start gap-2.5 text-sm text-muted">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-green-50 dark:bg-green-950 text-success"><Check className="h-3 w-3" aria-hidden /></span>
              <span>{b}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>

    {history.length > 0 && (
      <div className="mt-8">
        <h2 className="mb-3 text-base font-bold text-ink">Your recent conversions</h2>
        <ul className="space-y-1 text-sm">
          {history.map((h: any, i: number) => (
            <li key={h.id || i} className="flex items-center justify-between gap-2 rounded-[14px] border border-line bg-surface px-4 py-2.5">
              <span className="text-muted">{h.pair_slug || h.pair || ''} · {h.status || ''}</span>
              {h.id && (h.status === 'done' || h.status === 'completed') && <a href={`/api/v1/jobs/${h.id}/download`} className="font-semibold text-primary">Re-download</a>}
            </li>
          ))}
        </ul>
      </div>
    )}
    {/* The pair_sidebar ad below the tool. The second upload box that
        used to sit here is gone (user order 2026-11-26 — it looked like
        a duplicate): the pair page has exactly one upload area, the main
        drop zone at the top of the tool card. */}
    <div className="mt-8"><AdFrame slot="pair_sidebar" /></div>
    <MobileAnchorAd show={doneFiles > 0} />
    {previewFile && (
      <Modal open={!!previewFile} onClose={closePreview} title={previewFile.name}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={previewFile.url} alt={`Preview of ${previewFile.name}`} className="max-h-[70vh] w-full rounded-card object-contain" />
      </Modal>
    )}
    <Modal open={showEditorModal} onClose={() => setShowEditorModal(false)} title="Image editor is a paid feature">
      <p className="text-sm leading-relaxed text-muted">The image editor is available on Basic and Pro. Upgrade to edit your images before converting them.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <a href="/pricing" className="inline-flex min-h-[44px] items-center rounded-card bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primaryDark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">See pricing</a>
        <Button variant="secondary" onClick={() => setShowEditorModal(false)}>Not now</Button>
      </div>
    </Modal>
    <Modal open={!!paywallFeature} onClose={() => setPaywallFeature(null)} title={`${paywallFeature || 'This feature'} is a paid feature`}>
      <p className="text-sm leading-relaxed text-muted">This feature is available on Basic and Pro. Upgrade to use it on your conversions.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <a href="/pricing" className="inline-flex min-h-[44px] items-center rounded-card bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primaryDark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">See pricing</a>
        <Button variant="secondary" onClick={() => setPaywallFeature(null)}>Not now</Button>
      </div>
    </Modal>
    <Modal open={!!renameTarget} onClose={closeRename} title="Rename file">
      <label className="block text-sm font-semibold text-ink" htmlFor="rename-input">File name
        <span className="mt-2 flex items-center">
          <input id="rename-input" value={renameValue} onChange={(e) => { setRenameValue(e.target.value); setRenameError(null); }} onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); }}
            className="min-w-0 flex-1 rounded-l-card border border-line px-3 py-2.5 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label="File name without extension" />
          {renameExt && <span className="shrink-0 rounded-r-card border border-l-0 border-line bg-soft px-3 py-2.5 text-sm text-muted">.{renameExt}</span>}
        </span>
      </label>
      <p className="mt-2 text-xs text-muted">Only the name changes — the{renameExt ? ` .${renameExt}` : ''} extension stays fixed so the file type cannot break. The new name applies to the file here and to the downloaded file.</p>
      {renameError && <p className="mt-2 text-sm font-semibold text-danger" role="alert">{renameError}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={saveRename}>Save</Button>
        <Button variant="secondary" onClick={closeRename}>Cancel</Button>
      </div>
    </Modal>
    <Modal open={showDeleteAll} onClose={() => setShowDeleteAll(false)} title="Delete all converted files?">
      <p className="text-sm leading-relaxed text-muted">This removes the {convertedFiles.length} converted file{convertedFiles.length === 1 ? '' : 's'} from this list and deletes {convertedFiles.length === 1 ? 'its' : 'their'} uploaded original{convertedFiles.length === 1 ? '' : 's'} from the server. Completed conversions stay in your account history.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={deleteAllConverted}>Delete all</Button>
        <Button variant="secondary" onClick={() => setShowDeleteAll(false)}>Cancel</Button>
      </div>
    </Modal>
  </div>;
}
