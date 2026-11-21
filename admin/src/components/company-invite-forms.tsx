'use client';

import { useActionState } from 'react';
import { connectReplies, followUpInvite, inviteMany, inviteOne, type InviteState, type RepliesState } from '@/app/invite-actions';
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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Email">
          <input name="email" type="email" required maxLength={200} placeholder="founder@company.com" className={inputClass} />
        </Field>
        <Field label="Company name">
          <input name="companyName" required maxLength={120} className={inputClass} />
        </Field>
        <Field label="Website" hint="Optional. If we already list them, the email asks them to claim it." className="sm:col-span-2">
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
      <Field label="CSV file" hint='Columns: email, company, website. "website" is optional. Up to 5,000 rows.'>
        <input name="file" type="file" accept=".csv,text/csv,text/plain" className={`${inputClass} cursor-pointer`} />
      </Field>
      <Field label="Or paste the rows">
        <textarea name="csv" rows={5} placeholder={'email,company,website\nfounder@company.com,Company Pvt Ltd,company.com'} className={`${inputClass} font-mono text-xs`} />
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
    <form action={action} className="flex items-center justify-end gap-2">
      <input type="hidden" name="id" value={id} />
      {canFollowUp && (
        <Submit name="action" value="follow-up" tone="plain" pendingText="…" className="h-8! whitespace-nowrap px-3! text-xs!">
          Follow up now
        </Submit>
      )}
      <Submit name="action" value="stop" tone="stop" pendingText="…" className="h-8! whitespace-nowrap px-3! text-xs!">
        Stop
      </Submit>
      {state.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

/** Connects Brevo inbound parsing so company replies show up in this list. */
export function ConnectRepliesForm() {
  const [state, action] = useActionState<RepliesState, FormData>(connectReplies, {});
  if (state.connected) {
    return (
      <p role="status" className="text-sm font-medium text-success">
        Connected. Replies to new invite emails now come back here (through {state.domain}).
      </p>
    );
  }
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Reply domain" hint="Needs two MX records: inbound1.sendinblue.com (10) and inbound2.sendinblue.com (20).">
          <input name="domain" defaultValue="reply.accelfied.com" maxLength={200} className={inputClass} />
        </Field>
        <Field label="Brevo API key" hint="Brevo > SMTP & API > API keys. Used once to set this up, not saved.">
          <input name="brevoApiKey" type="password" required autoComplete="off" maxLength={300} className={inputClass} />
        </Field>
      </div>
      <Submit pendingText="Connecting…">Connect replies</Submit>
      {state.error && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-tint px-3 py-2 text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}
