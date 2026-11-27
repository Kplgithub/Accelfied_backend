'use client';

import { Building2, ChevronLeft, ChevronRight, Mail, Phone } from 'lucide-react';
import { useState } from 'react';
import { budgetLabel, formatDateTime, slugLabel } from '@/lib/format';
import type { AdminLeadClient } from '@/lib/types';
import { ExpandableText } from './expandable-text';
import { Card, CompanyLink, Detail, Pill, SerialNo } from './ui';

const STATUS_LABEL: Record<string, string> = { new: 'New', contacted: 'Replied', closed: 'Closed', spam: 'Spam' };
const START: Record<string, string> = { asap: 'As soon as possible', '1-3-months': 'In 1–3 months', '3-6-months': 'In 3–6 months', '6-months-plus': 'In 6+ months', flexible: 'Flexible' };
const PAGE_BUTTON = 'inline-flex h-8 items-center gap-1 rounded-lg px-3 text-sm font-medium ring-1 ring-line transition-colors';

/** One client: who they are, then one of their briefs at a time with Previous / Next. */
export function ClientBriefCard({ client, n }: { client: AdminLeadClient; n: number }) {
  const [index, setIndex] = useState(0);
  const total = client.briefs.length;
  const brief = client.briefs[Math.min(index, total - 1)];
  if (!brief) return null;
  const companies = brief.sentTo.filter((sent) => sent.company || sent.removed);
  return (
    <Card>
      {/* Who sent it */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <SerialNo n={n} />
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="font-display text-xl font-semibold">{client.name}</h2>
            {client.companyName && <span className="text-sm text-ink-soft">from {client.companyName}</span>}
            <span className="rounded-full bg-paper-deep px-2.5 py-0.5 text-xs font-medium text-ink-soft">
              {client.briefCount} {client.briefCount === 1 ? 'brief' : 'briefs'}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <a href={`mailto:${client.email}`} className="inline-flex items-center gap-1.5 text-accent hover:underline">
              <Mail className="size-3.5 shrink-0" aria-hidden="true" />
              {client.email}
            </a>
            {client.phone && (
              <a href={`tel:${client.phone}`} className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-soft hover:text-accent">
                <Phone className="size-3.5 shrink-0" aria-hidden="true" />
                {client.phone}
              </a>
            )}
          </div>
        </div>
      </div>

      {/* The brief on show */}
      <div key={brief.id} className="mt-5 rounded-xl border border-line p-4 animate-rise sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{brief.serviceName || slugLabel(brief.serviceSlug)}</h3>
            <Pill tone={brief.status}>{STATUS_LABEL[brief.status] ?? brief.status}</Pill>
          </div>
          <p className="text-sm text-ink-faint">{formatDateTime(brief.lastSentAt)}</p>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-paper px-4 py-3 sm:grid-cols-3">
          <Detail label="Budget">{budgetLabel(brief.budget)}</Detail>
          <Detail label="Start">{START[brief.timeline] ?? slugLabel(brief.timeline)}</Detail>
          <Detail label="Location">{brief.preferredLocation || 'Any'}</Detail>
        </dl>
        <div className="mt-4">
          <ExpandableText text={brief.description} />
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-ink-faint">
            <Building2 className="size-3.5" aria-hidden="true" />
            {companies.length === 0 ? 'Open brief, no company chosen' : `Sent to ${companies.length} ${companies.length === 1 ? 'company' : 'companies'}`}
          </p>
          {companies.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {companies.map((sent) => (
                <li key={sent.leadId} className="rounded-full border border-line bg-surface px-3 py-1 text-sm" title={`Sent ${formatDateTime(sent.sentAt)}`}>
                  <CompanyLink company={sent.company} className="text-ink" />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Paging through this client's briefs */}
      {total > 1 && (
        <nav aria-label={`Briefs from ${client.name}`} className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-faint">
            Brief <span className="font-medium text-ink tabular-nums">{index + 1}</span> of <span className="font-medium text-ink tabular-nums">{total}</span>
            {client.briefCount > total ? ` (latest ${total} of ${client.briefCount})` : ''}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIndex(index - 1)}
              disabled={index === 0}
              className={`${PAGE_BUTTON} cursor-pointer text-ink hover:ring-line-strong disabled:cursor-default disabled:text-ink-faint/60`}
            >
              <ChevronLeft className="size-4" aria-hidden="true" /> Previous
            </button>
            <button
              type="button"
              onClick={() => setIndex(index + 1)}
              disabled={index >= total - 1}
              className={`${PAGE_BUTTON} cursor-pointer text-ink hover:ring-line-strong disabled:cursor-default disabled:text-ink-faint/60`}
            >
              Next <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </nav>
      )}
    </Card>
  );
}
