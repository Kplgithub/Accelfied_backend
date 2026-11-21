'use client';

import { ArrowDown, ArrowUp, BadgeCheck, ImagePlus, Plus, X } from 'lucide-react';
import { useRef, useState, useTransition } from 'react';
import { saveHomeShowcase, uploadClientLogo } from '@/app/home-showcase-actions';
import { CompanyPicker } from './company-picker';
import { ActionForm, buttonClass, Field, inputClass, SaveBar, Submit } from './form';
import { Card } from './ui';

const MAX_CATEGORIES = 8;
const MAX_PER_CATEGORY = 6;
const MAX_LOGOS = 24;

export interface HomeShowcaseSettings {
  topRated: { enabled: boolean; heading: string; categories: Array<{ service: string; label: string; companies: string[] }> };
  clientLogos: { enabled: boolean; heading: string; logos: Array<{ name: string; imageUrl: string; href: string }> };
}

export interface ShowcaseCompany {
  slug: string;
  name: string;
  status?: string;
  verified?: boolean;
}

interface ServiceOption {
  slug: string;
  name: string;
  group: string;
}

function move<T>(list: T[], index: number, by: number): T[] {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item!);
  return next;
}

const iconButton = 'rounded-lg p-1.5 text-ink-soft hover:bg-paper disabled:opacity-30';

/** One form for both home page sections; the whole state is sent as JSON on save. */
export function HomeShowcaseEditor({ initial, companies, services }: { initial: HomeShowcaseSettings; companies: ShowcaseCompany[]; services: ServiceOption[] }) {
  const [data, setData] = useState(initial);
  const [known, setKnown] = useState(() => new Map(companies.map((company) => [company.slug, company])));
  const serviceName = new Map(services.map((service) => [service.slug, service.name]));
  const [newService, setNewService] = useState('');

  const top = data.topRated;
  const logos = data.clientLogos;
  const setTop = (patch: Partial<HomeShowcaseSettings['topRated']>) => setData((current) => ({ ...current, topRated: { ...current.topRated, ...patch } }));
  const setLogos = (patch: Partial<HomeShowcaseSettings['clientLogos']>) => setData((current) => ({ ...current, clientLogos: { ...current.clientLogos, ...patch } }));
  const setCategory = (index: number, patch: Partial<HomeShowcaseSettings['topRated']['categories'][number]>) =>
    setTop({ categories: top.categories.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)) });

  const unused = services.filter((service) => !top.categories.some((entry) => entry.service === service.slug));

  return (
    <ActionForm action={saveHomeShowcase} savedText="Saved. The home page updates within a minute." className="max-w-5xl space-y-6">
      <input type="hidden" name="payload" value={JSON.stringify(data)} />

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-semibold">Top rated by category</h2>
            <p className="mt-1 max-w-xl text-sm text-ink-soft">
              Each category is a tab on the home page. Leave a tab without companies to show the highest-ranked companies in that service that have
              approved reviews. If you add no categories, popular services with rated companies are shown.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={top.enabled} onChange={(event) => setTop({ enabled: event.target.checked })} className="size-4 accent-[var(--accent)]" />
            Show on home page
          </label>
        </div>

        <Field label="Heading (optional)" hint="Leave empty for the standard heading." className="mt-5">
          <input value={top.heading} maxLength={90} onChange={(event) => setTop({ heading: event.target.value })} className={inputClass} placeholder="Top rated companies in every category" />
        </Field>

        <ol className="mt-6 space-y-4">
          {top.categories.map((entry, index) => (
            <li key={entry.service} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="w-6 text-sm text-ink-faint tabular-nums">{index + 1}</span>
                <span className="min-w-0 flex-1 font-medium text-ink">{serviceName.get(entry.service) ?? entry.service}</span>
                <button type="button" onClick={() => setTop({ categories: move(top.categories, index, -1) })} disabled={index === 0} aria-label="Move up" className={iconButton}>
                  <ArrowUp className="size-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setTop({ categories: move(top.categories, index, 1) })} disabled={index === top.categories.length - 1} aria-label="Move down" className={iconButton}>
                  <ArrowDown className="size-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setTop({ categories: top.categories.filter((_, i) => i !== index) })} aria-label="Remove category" className="rounded-lg p-1.5 text-danger hover:bg-danger-tint">
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[220px_minmax(0,1fr)] sm:pl-9">
                <Field label="Tab text (optional)">
                  <input value={entry.label} maxLength={40} onChange={(event) => setCategory(index, { label: event.target.value })} className={inputClass} placeholder={serviceName.get(entry.service)} />
                </Field>
                <div className="text-sm">
                  <p className="font-medium text-ink">Companies</p>
                  {entry.companies.length === 0 ? (
                    <p className="mt-1 text-xs text-ink-faint">Automatic: the top {MAX_PER_CATEGORY} rated companies in this service.</p>
                  ) : (
                    <ol className="mt-1 divide-y divide-line rounded-xl border border-line">
                      {entry.companies.map((slug, position) => {
                        const company = known.get(slug);
                        return (
                          <li key={slug} className="flex items-center gap-2 px-3 py-2">
                            <span className="min-w-0 flex-1">
                              <span className="inline-flex items-center gap-1.5 text-ink">
                                {company?.name ?? slug}
                                {company?.verified && <BadgeCheck className="size-4 text-accent" aria-label="Verified" />}
                              </span>
                              {company?.status && company.status !== 'published' && <span className="block text-xs text-danger">Not live, so it is hidden. Remove it.</span>}
                            </span>
                            <button type="button" onClick={() => setCategory(index, { companies: move(entry.companies, position, -1) })} disabled={position === 0} aria-label="Move up" className={iconButton}>
                              <ArrowUp className="size-3.5" aria-hidden="true" />
                            </button>
                            <button type="button" onClick={() => setCategory(index, { companies: move(entry.companies, position, 1) })} disabled={position === entry.companies.length - 1} aria-label="Move down" className={iconButton}>
                              <ArrowDown className="size-3.5" aria-hidden="true" />
                            </button>
                            <button type="button" onClick={() => setCategory(index, { companies: entry.companies.filter((item) => item !== slug) })} aria-label={`Remove ${company?.name ?? slug}`} className="rounded-lg p-1.5 text-danger hover:bg-danger-tint">
                              <X className="size-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                  {entry.companies.length < MAX_PER_CATEGORY && (
                    <div className="mt-2">
                      <CompanyPicker
                        placeholder="Pin a live company (optional)"
                        exclude={entry.companies}
                        onPick={(company) => {
                          setKnown((current) => new Map(current).set(company.slug, { ...company, status: 'published' }));
                          setCategory(index, { companies: [...entry.companies, company.slug] });
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>

        {top.categories.length < MAX_CATEGORIES ? (
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <Field label="Add a category" className="min-w-64 flex-1">
              <select value={newService} onChange={(event) => setNewService(event.target.value)} className={inputClass}>
                <option value="">Choose a service</option>
                {unused.map((service) => (
                  <option key={service.slug} value={service.slug}>
                    {service.name} ({service.group})
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="button"
              disabled={!newService}
              onClick={() => {
                setTop({ categories: [...top.categories, { service: newService, label: '', companies: [] }] });
                setNewService('');
              }}
              className={buttonClass('plain')}
            >
              <Plus className="size-4" aria-hidden="true" /> Add
            </button>
          </div>
        ) : (
          <p className="mt-4 text-sm text-ink-faint">Up to {MAX_CATEGORIES} categories. Remove one to add another.</p>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-semibold">Client logos (“Trusted by” strip)</h2>
            <p className="mt-1 max-w-xl text-sm text-ink-soft">
              Logos of businesses that hire through Accelfied. Add only clients who agreed to be shown. The strip stays hidden while the list is empty.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={logos.enabled} onChange={(event) => setLogos({ enabled: event.target.checked })} className="size-4 accent-[var(--accent)]" />
            Show on home page
          </label>
        </div>

        <Field label="Heading (optional)" hint="Leave empty for the standard heading." className="mt-5">
          <input value={logos.heading} maxLength={90} onChange={(event) => setLogos({ heading: event.target.value })} className={inputClass} placeholder="Businesses hiring through Accelfied" />
        </Field>

        {logos.logos.length > 0 && (
          <ol className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {logos.logos.map((logo, index) => (
              <li key={logo.imageUrl} className="rounded-xl border border-line p-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-12 w-28 shrink-0 items-center justify-center rounded-lg bg-paper p-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element -- preview of an uploaded logo */}
                    <img src={logo.imageUrl} alt="" className="max-h-full max-w-full object-contain" />
                  </span>
                  <span className="flex-1" />
                  <button type="button" onClick={() => setLogos({ logos: move(logos.logos, index, -1) })} disabled={index === 0} aria-label="Move up" className={iconButton}>
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => setLogos({ logos: move(logos.logos, index, 1) })} disabled={index === logos.logos.length - 1} aria-label="Move down" className={iconButton}>
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => setLogos({ logos: logos.logos.filter((_, i) => i !== index) })} aria-label="Remove logo" className="rounded-lg p-1.5 text-danger hover:bg-danger-tint">
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <Field label="Client name" className="mt-3">
                  <input
                    required
                    value={logo.name}
                    maxLength={80}
                    onChange={(event) => setLogos({ logos: logos.logos.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })}
                    className={inputClass}
                  />
                </Field>
                <Field label="Link (optional)" className="mt-2">
                  <input
                    type="url"
                    value={logo.href}
                    maxLength={300}
                    placeholder="https://"
                    onChange={(event) => setLogos({ logos: logos.logos.map((item, i) => (i === index ? { ...item, href: event.target.value } : item)) })}
                    className={inputClass}
                  />
                </Field>
              </li>
            ))}
          </ol>
        )}

        {logos.logos.length < MAX_LOGOS ? (
          <LogoUpload onUploaded={(url, name) => setLogos({ logos: [...logos.logos, { name, imageUrl: url, href: '' }] })} />
        ) : (
          <p className="mt-4 text-sm text-ink-faint">Up to {MAX_LOGOS} logos.</p>
        )}
      </Card>

      <SaveBar note="The home page updates within a minute of saving.">
        <Submit>Save home page sections</Submit>
      </SaveBar>
    </ActionForm>
  );
}

/** Picks a file and uploads it straight away; the logo joins the list after a successful upload. */
function LogoUpload({ onUploaded }: { onUploaded: (url: string, name: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <div className="mt-5">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label="Logo file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setError('');
          start(async () => {
            const form = new FormData();
            form.set('file', file);
            const result = await uploadClientLogo(form);
            if (result.url) onUploaded(result.url, file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim().slice(0, 80) || 'Client');
            else setError(result.error ?? 'Upload failed. Please try again.');
          });
        }}
      />
      <button type="button" disabled={pending} onClick={() => input.current?.click()} className={buttonClass('plain')}>
        <ImagePlus className="size-4" aria-hidden="true" /> {pending ? 'Uploading…' : 'Upload a logo'}
      </button>
      <p className="mt-1.5 text-xs text-ink-faint">PNG with a transparent background works best. Under 2 MB. Save after adding.</p>
      {error && (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
