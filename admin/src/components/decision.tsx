'use client';

import { useActionState, useState } from 'react';
import { decide, type ActionState } from '@/app/actions';

export interface Choice {
  status: string;
  label: string;
  tone: 'go' | 'stop' | 'plain';
  /** Asks for a reason first. Shown to the company where the API stores it. */
  note?: 'required' | 'optional';
}

const TONES = {
  go: 'bg-brand text-white hover:bg-brand-strong',
  stop: 'bg-surface text-danger ring-1 ring-danger/40 hover:bg-danger-tint',
  plain: 'bg-surface text-ink ring-1 ring-line-strong hover:bg-paper',
};

/** Approve / reject buttons for one queue item. */
export function Decision({ queue, id, choices }: { queue: string; id: string; choices: Choice[] }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(decide, {});
  const [asking, setAsking] = useState<Choice | null>(null);
  const button = 'inline-flex h-9 cursor-pointer items-center rounded-full px-4 text-sm font-medium transition-colors disabled:opacity-60';

  return (
    <form action={action} className="flex flex-col items-stretch gap-2 sm:items-end">
      <input type="hidden" name="queue" value={queue} />
      <input type="hidden" name="id" value={id} />
      {asking ? (
        <div className="w-full space-y-2 sm:w-80">
          <input type="hidden" name="status" value={asking.status} />
          <label className="block text-xs font-medium text-ink-soft">
            Reason {asking.note === 'required' ? '(the company sees this)' : '(optional)'}
            <textarea
              name="note"
              rows={2}
              maxLength={1000}
              required={asking.note === 'required'}
              autoFocus
              className="mt-1 w-full rounded-xl border border-line-strong bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-accent"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAsking(null)} className={`${button} ${TONES.plain}`}>
              Back
            </button>
            <button type="submit" disabled={pending} className={`${button} ${TONES[asking.tone]}`}>
              {pending ? 'Saving…' : `Confirm: ${asking.label}`}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {choices.map((choice) =>
            choice.note ? (
              <button key={choice.status} type="button" onClick={() => setAsking(choice)} className={`${button} ${TONES[choice.tone]}`}>
                {choice.label}
              </button>
            ) : (
              <button key={choice.status} type="submit" name="status" value={choice.status} disabled={pending} className={`${button} ${TONES[choice.tone]}`}>
                {pending ? 'Saving…' : choice.label}
              </button>
            ),
          )}
        </div>
      )}
      {state.error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}
