'use client';

import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import type { ActionState } from '@/app/actions';

type Action = (prev: ActionState, form: FormData) => Promise<ActionState>;

export const inputClass =
  'mt-1 block w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-faint focus:border-accent focus:ring-2 focus:ring-accent/20';

const BUTTONS = {
  go: 'bg-brand text-white hover:bg-brand-strong',
  dark: 'bg-ink text-white hover:bg-night-soft',
  plain: 'bg-surface text-ink ring-1 ring-line-strong hover:bg-paper',
  stop: 'bg-surface text-danger ring-1 ring-danger/40 hover:bg-danger-tint',
};
export const buttonClass = (tone: keyof typeof BUTTONS = 'go') =>
  `inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${BUTTONS[tone]}`;

/**
 * A form bound to a server action, with the error or a short "Saved" note under it.
 * `reset` clears the fields after a successful save (for "add" forms).
 */
export function ActionForm({ action, children, className = '', reset = false, savedText = 'Saved' }: { action: Action; children: ReactNode; className?: string; reset?: boolean; savedText?: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(action, {});
  // The "Saved" note shows for a few seconds after each save.
  const [hidden, setHidden] = useState<number | undefined>(undefined);
  const seen = state.done !== undefined && hidden !== state.done;
  useEffect(() => {
    if (!state.done) return;
    const done = state.done;
    const timer = setTimeout(() => setHidden(done), 3000);
    return () => clearTimeout(timer);
  }, [state.done]);
  return (
    <form key={reset ? state.done : undefined} action={formAction} className={className}>
      {children}
      {state.error && (
        <p role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger-tint px-3 py-2 text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
      {seen && !state.error && (
        <p role="status" className="mt-3 text-sm font-medium text-success">
          {savedText}
        </p>
      )}
    </form>
  );
}

export function Submit({ children, tone = 'go', name, value, pendingText = 'Saving…', className = '' }: { children: ReactNode; tone?: keyof typeof BUTTONS; name?: string; value?: string; pendingText?: string; className?: string }) {
  const { pending, data } = useFormStatus();
  // Several buttons can share a form; only the one pressed shows the pending text.
  const mine = pending && (!name || data?.get(name) === value);
  return (
    <button type="submit" name={name} value={value} disabled={pending} className={`${buttonClass(tone)} ${className}`}>
      {mine ? pendingText : children}
    </button>
  );
}

export function Field({ label, hint, children, className = '' }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-sm font-medium text-ink ${className}`}>
      {label}
      {children}
      {hint && <span className="mt-1 block text-xs font-normal text-ink-faint">{hint}</span>}
    </label>
  );
}

export function Toggle({ name, label, defaultChecked, hint }: { name: string; label: string; defaultChecked?: boolean; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
      <span>
        <span className="font-medium text-ink">{label}</span>
        {hint && <span className="block text-xs text-ink-faint">{hint}</span>}
      </span>
    </label>
  );
}

/** Save button that stays on screen at the bottom while a long form scrolls. */
export function SaveBar({ note, children }: { note: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-4 py-3 shadow-[var(--shadow-lift)] backdrop-blur-md">
      <p className="min-w-0 text-sm text-ink-soft">{note}</p>
      {children}
    </div>
  );
}
