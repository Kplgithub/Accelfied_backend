'use client';

import { Check, Copy, MessageCircle } from 'lucide-react';
import { useActionState, useState } from 'react';
import { createPersonalLink, deletePersonalLink, type PersonalLinkState } from '@/app/personal-link-actions';
import { Field, inputClass, Submit } from './form';
import { personalMessage, whatsAppUrl } from '@/lib/personal-message';

export function WhatsAppButton({ phone, message }: { phone: string; message: string }) {
  return (
    <a
      href={whatsAppUrl(phone, message)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#1fa855] px-3 text-xs font-medium text-white transition-colors hover:bg-[#178a45]"
    >
      <MessageCircle className="size-3.5" aria-hidden="true" />
      Send on WhatsApp
    </a>
  );
}

export function CopyButton({ value, label, className = '' }: { value: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard blocked (http, old browser): the text is still on screen to copy by hand.
        }
      }}
      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-surface px-3 text-xs font-medium text-ink ring-1 ring-line-strong transition-colors hover:bg-paper ${className}`}
    >
      {copied ? <Check className="size-3.5 text-success" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

function NewLink({ url, companyName, phone }: { url: string; companyName: string; phone?: string }) {
  const [message, setMessage] = useState(() => personalMessage(companyName, url));
  return (
    <div role="status" className="mt-4 space-y-3 rounded-xl border border-accent/30 bg-accent-tint/40 p-4">
      <p className="text-sm font-medium text-success">Link ready for {companyName}.</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-surface px-3 py-2 text-sm text-ink ring-1 ring-line">{url}</code>
        <CopyButton value={url} label="Copy link" />
      </div>
      <Field label="Message to send" hint="Edit it if you like, then copy and paste it into WhatsApp or your email.">
        <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={10} className={`${inputClass} text-sm`} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={message} label="Copy message" />
        {phone && <WhatsAppButton phone={phone} message={message} />}
      </div>
    </div>
  );
}

export function PersonalLinkForm() {
  const [state, action] = useActionState<PersonalLinkState, FormData>(createPersonalLink, {});
  return (
    <div>
      <form action={action} key={state.url ? state.done : undefined} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Company name">
            <input name="companyName" required minLength={2} maxLength={120} placeholder="Brightcode Labs" className={inputClass} />
          </Field>
          <Field label="Note" hint="Optional, only you see it: contact person.">
            <input name="note" maxLength={200} placeholder="Rahul, founder" className={inputClass} />
          </Field>
          <Field label="WhatsApp number" hint="Optional. Then one click opens WhatsApp with the message ready.">
            <input name="phone" type="tel" inputMode="tel" maxLength={30} placeholder="98290 00000" className={inputClass} />
          </Field>
        </div>
        <Submit pendingText="Making link…">Create link</Submit>
        {state.error && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger-tint px-3 py-2 text-sm font-medium text-danger">
            {state.error}
          </p>
        )}
      </form>
      {state.url && state.companyName && <NewLink key={state.done} url={state.url} companyName={state.companyName} phone={state.phone} />}
    </div>
  );
}

export function PersonalLinkDelete({ id }: { id: string }) {
  const [state, action] = useActionState<PersonalLinkState, FormData>(deletePersonalLink, {});
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm('Delete this link? Its clicks will be gone and the link will stop being counted.')) event.preventDefault();
      }}
      className="inline-flex items-center gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <Submit tone="stop" pendingText="…" className="h-8 px-3 text-xs">
        Delete
      </Submit>
      {state.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}
