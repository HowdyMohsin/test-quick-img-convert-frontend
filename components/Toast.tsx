'use client';
import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

// Site-wide toast system (owner order 2026-12-06, item 9): toasts slide
// in from the RIGHT into a TOP-RIGHT stack and auto-dismiss after a few
// seconds. Multiple toasts stack vertically — newest on TOP, older ones
// shift down. This replaces inline status lines (e.g. the old
// "Detected: PNG — now choose the format to convert to" line under the
// upload box) and is the one feedback channel for the whole site: file
// detected, conversion done, errors, and so on.
//
// Usage: wrap the app in <ToastProvider> (SiteChrome does this), then
// call const { toast } = useToast(); toast('File detected: PNG', 'success').
// Types: 'success' (green check), 'error' (red alert), 'info' (blue i).
// The old page-local Toast in components/ui.tsx (bottom-centre, single)
// stays for the account page, which already uses it; new feedback uses
// this system.

export type ToastType = 'success' | 'error' | 'info';
interface ToastItem { id: number; message: string; type: ToastType }
interface ToastCtx { toast: (message: string, type?: ToastType) => void }
const Ctx = createContext<ToastCtx | null>(null);

export function useToast(): ToastCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

const TOAST_MS = 5000;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const toast = useCallback((message: string, type: ToastType = 'success') => {
    const id = nextId.current++;
    // Newest FIRST so it lands on top and the older ones shift down.
    setItems((prev) => [{ id, message, type }, ...prev].slice(0, 5));
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, TOAST_MS);
  }, []);
  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);
  return <Ctx.Provider value={{ toast }}>
    {children}
    {/* Top-right stack; pointer-events none on the container so it never
        blocks the page, auto on each toast so its close button works. */}
    <div aria-live="polite" className="pointer-events-none fixed right-4 top-4 z-[70] flex w-[min(92vw,360px)] flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} role="status"
          className="animate-toast-in pointer-events-auto flex items-start gap-2.5 rounded-card-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-card">
          {t.type === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-400" aria-hidden />
            : t.type === 'error' ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden />
            : <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" aria-hidden />}
          <span className="min-w-0 flex-1">{t.message}</span>
          <button onClick={() => dismiss(t.id)} aria-label="Dismiss notification"
            className="rounded p-0.5 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  </Ctx.Provider>;
}
