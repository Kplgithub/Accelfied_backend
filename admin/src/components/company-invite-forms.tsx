'use client';

import { useActionState } from 'react';
import { followUpInvite, inviteMany, inviteOne, type InviteState } from '@/app/invite-actions';
import { Field, inputClass, Submit } from './form';

function Result({ state }: { state: InviteState }) {
  if (state.error) {
    return (
      <p role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger-tint px-3 py-2 text-sm font-medium text-danger">
        {state.error}
      </p>
    );
  }
  if (state.created === undefined) return null;
  return (
    <div role="status" className="mt-3 text-sm">
      <p className="font-medium text-success">
        {state.created} {state.created === 1 ? 'company' : 'companies'} invited.
        {state.emailOn === false && ' They will be emailed as soon as email sending is switched on.'}
      </p>
      {state.skipped && state.skipped.length > 0 && (
        <details className="mt-2 text-ink-soft">
          <summary className="cursor-pointer">{state.skipped.length} skipped</summary>
          <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-xs">
            {state.skipped.map((item) => (
              <li key={`${item.line}-${item.email}`}>
                Row {item.line}, {item.email}: {item.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function FollowUpToggle() {
  return (
    <label className="flex items-start gap-2 text-sm text-ink">
      <input type="checkbox" name="followUps" defaultChecked className="mt-0.5 size-4 accent-[var(--color-accent)]" />
      <span>
        Send follow-ups
        <span className="block text-xs text-ink-faint">A reminder after 3 days and a last note 7 days later, unless they join or unsubscribe first.</span>
      </span>
    </label>
  );
}

export function InviteOneForm() {
  const [state, action] = useActionState<InviteState, FormData>(inviteOne, {});
  return (
    <form action={action} key={state.created ? state.done : undefined} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Email">
          <input name="email" type="email" required maxLength={200} placeholder="founder@company.com" className={inputClass} />
        </Field>
        <Field label="Company name">
          <input name="companyName" required maxLength={120} className={inputClass} />
        </Field>
        <Field label="Contact name" hint="Optional. Used in the greeting.">
          <input name="contactName" maxLength={120} className={inputClass} />
        </Field>
        <Field label="Website" hint="Optional. If we already list them, the email asks them to claim it.">
          <input name="website" maxLength={300} placeholder="company.com" className={inputClass} />
        </Field>
      </div>
      <FollowUpToggle />
      <Submit pendingText="Inviting…">Send invite</Submit>
      <Result state={state} />
    </form>
  );
}

export function InviteManyForm() {
  const [state, action] = useActionState<InviteState, FormData>(inviteMany, {});
  return (
    <form action={action} key={state.created ? state.done : undefined} className="space-y-3">
      <Field label="CSV file" hint='Columns: email, company, name, website. "name" and "website" are optional. Up to 5,000 rows.'>
        <input name="file" type="file" accept=".csv,text/csv,text/plain" className={`${inputClass} cursor-pointer`} />
      </Field>
      <Field label="Or paste the rows">
        <textarea name="csv" rows={5} placeholder={'email,company,name,website\nfounder@company.com,Company Pvt Ltd,Riya,company.com'} className={`${inputClass} font-mono text-xs`} />
      </Field>
      <FollowUpToggle />
      <Submit pendingText="Inviting…">Invite all</Submit>
      <Result state={state} />
    </form>
  );
}

/** Follow up now, or stop the follow-ups, for one invite. */
export function InviteRowActions({ id, canFollowUp }: { id: string; canFollowUp: boolean }) {
  const [state, action] = useActionState<InviteState, FormData>(followUpInvite, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      {canFollowUp && (
        <Submit name="action" value="follow-up" tone="plain" pendingText="…" className="h-8 px-3 text-xs">
          Follow up now
        </Submit>
      )}
      <Submit name="action" value="stop" tone="stop" pendingText="…" className="h-8 px-3 text-xs">
        Stop
      </Submit>
      {state.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}
