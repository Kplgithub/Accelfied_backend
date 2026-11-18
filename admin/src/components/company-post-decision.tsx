'use client';

import { useActionState, useState } from 'react';
import { decideCompanyPost } from '@/app/company-post-actions';
import type { ActionState } from '@/app/actions';

const button = 'inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-4 text-sm font-medium transition-colors disabled:opacity-60';
const input = 'mt-1 w-full rounded-xl border border-line-strong bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-accent';

/** Publish a company's paid post on the blog, or send it back with a reason. */
export function CompanyPostDecision({ id, title }: { id: string; title: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(decideCompanyPost, {});
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      {mode === 'approve' && (
        <>
          <input type="hidden" name="status" value="published" />
          <label className="block text-xs font-medium text-ink-soft">
            Search title (optional, up to 70 characters)
            <input name="seoTitle" maxLength={70} placeholder={title.slice(0, 70)} className={input} />
          </label>
          <label className="block text-xs font-medium text-ink-soft">
            Search description (optional, up to 170 characters)
            <textarea name="seoDescription" rows={2} maxLength={170} className={input} />
          </label>
          <p className="text-xs text-ink-faint">The post goes live on the blog at once, under &ldquo;Company stories&rdquo;, and shows on the company&rsquo;s profile.</p>
        </>
      )}
      {mode === 'reject' && (
        <>
          <input type="hidden" name="status" value="rejected" />
          <label className="block text-xs font-medium text-ink-soft">
            Reason (the company sees this)
            <textarea name="note" rows={3} maxLength={1000} required autoFocus className={input} />
          </label>
          <p className="text-xs text-ink-faint">The company can fix the post and send it again without paying twice.</p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {mode ? (
          <>
            <button key="back" type="button" onClick={() => setMode(null)} className={`${button} bg-surface text-ink ring-1 ring-line-strong hover:bg-paper`}>
              Back
            </button>
            <button
              key="confirm"
              type="submit"
              disabled={pending}
              className={`${button} ${mode === 'approve' ? 'bg-brand text-white hover:bg-brand-strong' : 'bg-surface text-danger ring-1 ring-danger/40 hover:bg-danger-tint'}`}
            >
              {pending ? 'Saving…' : mode === 'approve' ? 'Confirm: publish on the blog' : 'Confirm: send back'}
            </button>
          </>
        ) : (
          <>
            <button key="reject" type="button" onClick={() => setMode('reject')} className={`${button} bg-surface text-danger ring-1 ring-danger/40 hover:bg-danger-tint`}>
              Send back
            </button>
            <button key="approve" type="button" onClick={() => setMode('approve')} className={`${button} bg-brand text-white hover:bg-brand-strong`}>
              Approve and publish
            </button>
          </>
        )}
      </div>
      {state.error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}
