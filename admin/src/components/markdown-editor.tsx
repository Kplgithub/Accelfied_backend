'use client';

import { Bold, Heading2, Heading3, Italic, Link2, List, ListOrdered, Quote } from 'lucide-react';
import { useRef, useState } from 'react';
import { Markdown } from './markdown';

interface Props {
  name: string;
  value: string;
  onChange: (next: string) => void;
  rows?: number;
  maxLength?: number;
}

export function MarkdownEditor({ name, value, onChange, rows = 22, maxLength = 60_000 }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const savedSelection = useRef<{ start: number; end: number }>({ start: 0, end: 0 });

  const applyEdit = (next: string, selStart: number, selEnd: number) => {
    onChange(next);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(selStart, selEnd);
    });
  };

  const wrap = (before: string, after: string, placeholder: string) => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    applyEdit(next, start + before.length, start + before.length + selected.length);
  };

  const prefixLines = (prefix: string) => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = value.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const allPrefixed = lines.every((line) => line.startsWith(prefix));
    const updated = lines
      .map((line, idx) => {
        if (allPrefixed) return line.slice(prefix.length);
        if (prefix === '1. ') return `${idx + 1}. ${line}`;
        return `${prefix}${line}`;
      })
      .join('\n');
    const next = value.slice(0, lineStart) + updated + value.slice(lineEnd);
    applyEdit(next, lineStart, lineStart + updated.length);
  };

  const openLinkBar = () => {
    const el = ref.current;
    if (el) savedSelection.current = { start: el.selectionStart, end: el.selectionEnd };
    setLinkUrl('https://');
    setLinkOpen(true);
  };

  const insertLink = () => {
    const url = linkUrl.trim();
    if (!url || url === 'https://') {
      setLinkOpen(false);
      return;
    }
    const { start, end } = savedSelection.current;
    const selected = value.slice(start, end) || 'link text';
    const insertion = `[${selected}](${url})`;
    const next = value.slice(0, start) + insertion + value.slice(end);
    setLinkOpen(false);
    applyEdit(next, start + 1, start + 1 + selected.length);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      wrap('**', '**', 'bold text');
    } else if (key === 'i') {
      event.preventDefault();
      wrap('*', '*', 'italic text');
    } else if (key === 'k') {
      event.preventDefault();
      openLinkBar();
    }
  };

  const btn =
    'inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink disabled:pointer-events-none disabled:opacity-40';

  return (
    <div className="overflow-hidden rounded-xl border border-line-strong bg-surface focus-within:border-accent">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper/70 px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label="Formatting">
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => prefixLines('## ')} title="Heading (H2)">
            <Heading2 className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => prefixLines('### ')} title="Small heading (H3)">
            <Heading3 className="size-4" aria-hidden="true" />
          </button>
          <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => wrap('**', '**', 'bold text')} title="Bold (Ctrl+B)">
            <Bold className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => wrap('*', '*', 'italic text')} title="Italic (Ctrl+I)">
            <Italic className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={openLinkBar} title="Insert link (Ctrl+K)">
            <Link2 className="size-4" aria-hidden="true" />
          </button>
          <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => prefixLines('- ')} title="Bullet list">
            <List className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => prefixLines('1. ')} title="Numbered list">
            <ListOrdered className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className={btn} disabled={tab !== 'write'} onClick={() => prefixLines('> ')} title="Quote">
            <Quote className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div role="tablist" className="flex rounded-full bg-paper-deep p-0.5 text-xs">
          {(['write', 'preview'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={tab === mode}
              onClick={() => {
                setLinkOpen(false);
                setTab(mode);
              }}
              className={`cursor-pointer rounded-full px-3 py-1 font-medium capitalize ${tab === mode ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'}`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {linkOpen && tab === 'write' && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper px-3 py-2">
          <input
            type="url"
            value={linkUrl}
            onChange={(event) => setLinkUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                insertLink();
              } else if (event.key === 'Escape') {
                setLinkOpen(false);
              }
            }}
            placeholder="https://example.com"
            autoFocus
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-line-strong bg-surface px-2.5 text-sm outline-none focus:border-accent"
          />
          <button type="button" onClick={insertLink} className="h-8 cursor-pointer rounded-lg bg-brand px-3 text-xs font-medium text-white hover:bg-brand-strong">
            Add link
          </button>
          <button type="button" onClick={() => setLinkOpen(false)} className="h-8 cursor-pointer rounded-lg px-2.5 text-xs text-ink-soft hover:text-ink">
            Cancel
          </button>
        </div>
      )}

      <textarea
        ref={ref}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        rows={rows}
        maxLength={maxLength}
        aria-label="Post"
        className={`w-full resize-y bg-surface px-4 py-3 font-mono text-[13px] leading-6 text-ink outline-none ${tab === 'write' ? 'block' : 'hidden'}`}
      />

      {tab === 'preview' && (
        <div className="min-h-96 px-6 py-5">
          {value.trim() ? <Markdown source={value} className="prose-post" /> : <p className="text-sm text-ink-faint">Nothing written yet.</p>}
        </div>
      )}
    </div>
  );
}
