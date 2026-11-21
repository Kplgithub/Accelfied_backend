'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { runImport, type ImportLine, type ImportState } from '@/app/import-actions';
import { buttonClass, inputClass } from './form';
import { Card } from './ui';

const RESULT: Record<ImportLine['result'], { label: string; className: string }> = {
  ready: { label: 'Will be added', className: 'bg-accent-tint text-accent-strong' },
  created: { label: 'Added', className: 'bg-accent-tint text-accent-strong' },
  duplicate: { label: 'Already listed', className: 'bg-paper-deep text-ink-soft' },
  invalid: { label: 'Needs a fix', className: 'bg-danger-tint text-danger' },
};

export const ESTIMATE_LABEL: Record<string, string> = {
  teamSize: 'Team size',
  hourlyRate: 'Hourly rate',
  minProjectSize: 'Min project',
  foundedYear: 'Founded year',
  industries: 'Industries',
  contactEmail: 'Contact email',
};

function Button({ mode, children, pendingText, tone }: { mode: 'preview' | 'import'; children: string; pendingText: string; tone: 'go' | 'plain' }) {
  const { pending, data } = useFormStatus();
  const mine = pending && data?.get('mode') === mode;
  return (
    <button type="submit" name="mode" value={mode} disabled={pending} className={buttonClass(tone)}>
      {mine ? pendingText : children}
    </button>
  );
}

/** Upload a researched list, check it, then add it. The check saves nothing. */
export function CompanyImportForm({ profileBase }: { profileBase: string }) {
  const [state, action] = useActionState<ImportState, FormData>(runImport, {});
  const checked = state.mode === 'preview' && !state.error;
  const done = state.mode === 'import' && !state.error;

  return (
    <>
      <Card>
        <form action={action} className="space-y-4">
          <div>
            <label htmlFor="import-file" className="text-sm font-medium text-ink">
              Import file (.json)
            </label>
            <input id="import-file" name="file" type="file" accept=".json,application/json" className={`${inputClass} cursor-pointer`} />
            <p className="mt-1 text-xs text-ink-faint">Up to 200 companies per file. Or paste the file&apos;s text below.</p>
          </div>
          <div>
            <label htmlFor="import-text" className="text-sm font-medium text-ink">
              Or paste the list
            </label>
            <textarea
              id="import-text"
              name="text"
              rows={5}
              key={state.text ? 'checked' : 'empty'}
              defaultValue={state.text ?? ''}
              placeholder='{ "companies": [ ... ] }'
              className={`${inputClass} font-mono text-xs`}
            />
          </div>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input type="checkbox" name="publish" defaultChecked className="mt-0.5 size-4 accent-[var(--color-accent)]" />
            <span>
              Publish right away
              <span className="block text-xs text-ink-faint">Untick to keep them in Listings for a second look before they go live.</span>
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button mode="preview" tone="plain" pendingText="Checking…">
              Check file
            </Button>
            {checked && (state.created ?? 0) > 0 && (
              <Button mode="import" tone="go" pendingText="Adding…">
                {`Add ${state.created} ${state.created === 1 ? 'company' : 'companies'}`}
              </Button>
            )}
          </div>
          {state.error && (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger-tint px-3 py-2 text-sm font-medium text-danger">
              {state.error}
            </p>
          )}
        </form>
      </Card>

      {state.lines && !state.error && (
        <div className="mt-6">
          <p role="status" className="mb-3 text-sm text-ink">
            {done ? (
              <>
                <strong>{state.created}</strong> added, {state.skipped} skipped.{' '}
                {state.id && (
                  <Link href={`/company-import/${state.id}`} className="font-medium text-accent hover:underline">
                    Open this import
                  </Link>
                )}
              </>
            ) : (
              <>
                <strong>{state.created}</strong> of {state.total} can be added. Nothing is saved until you press Add.
              </>
            )}
          </p>
          <ImportLines lines={state.lines} profileBase={profileBase} />
        </div>
      )}
    </>
  );
}

export function ImportLines({ lines, profileBase }: { lines: Array<ImportLine & { sources?: string[] }>; profileBase: string }) {
  return (
    <Card flush>
      <div className="overflow-x-auto">
        <table className="table-cards w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
            <tr>
              <th className="px-5 py-3 font-medium">#</th>
              <th className="px-5 py-3 font-medium">Company</th>
              <th className="px-5 py-3 font-medium">Result</th>
              <th className="px-5 py-3 font-medium">Estimated, please check</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {lines.map((line) => (
              <tr key={line.line} className="align-top">
                <td data-label="#" className="px-5 py-3 text-ink-faint tabular-nums">{line.line}</td>
                <td data-label="Company" className="px-5 py-3">
                  {line.result === 'created' && line.slug ? (
                    <a href={`${profileBase}/${line.slug}`} target="_blank" rel="noreferrer" className="font-medium text-ink hover:text-accent hover:underline">
                      {line.name || 'Unnamed'}
                    </a>
                  ) : (
                    <span className="font-medium text-ink">{line.name || 'Unnamed'}</span>
                  )}
                  <p className="text-xs text-ink-faint">{line.website.replace(/^https?:\/\//, '')}</p>
                  {line.sources && line.sources.length > 0 && (
                    <p className="mt-1 text-xs text-ink-faint">
                      Source:{' '}
                      {line.sources.map((source, index) => (
                        <a key={source} href={source} target="_blank" rel="noreferrer" className="hover:text-accent hover:underline">
                          {index > 0 ? ', ' : ''}
                          {source.replace(/^https?:\/\/(www\.)?/, '')}
                        </a>
                      ))}
                    </p>
                  )}
                </td>
                <td data-label="Result" className="px-5 py-3">
                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${RESULT[line.result].className}`}>{RESULT[line.result].label}</span>
                  {line.message && <p className="mt-1 max-w-sm text-xs text-ink-soft">{line.message}</p>}
                </td>
                <td data-label="Estimated, please check" className="px-5 py-3 text-xs text-ink-soft">{line.estimated.length ? line.estimated.map((key) => ESTIMATE_LABEL[key] ?? key).join(', ') : 'None'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
