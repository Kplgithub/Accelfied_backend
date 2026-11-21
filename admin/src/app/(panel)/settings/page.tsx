import type { Metadata } from 'next';
import { ActionForm, Field, inputClass, SaveBar, Submit, Toggle } from '@/components/form';
import { Card, PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import type { SiteSettings } from '@/lib/types';
import { saveSiteSettings } from '../../console-actions';

export const metadata: Metadata = { title: 'Site settings' };

const SEO_PAGES: Array<{ key: keyof SiteSettings['seo']; label: string; path: string }> = [
  { key: 'home', label: 'Home page', path: '/' },
  { key: 'services', label: 'All services', path: '/services' },
  { key: 'agencies', label: 'Company directory', path: '/agencies' },
  { key: 'blog', label: 'Blog', path: '/blog' },
  { key: 'getVerified', label: 'Get Verified', path: '/get-verified' },
];

const SECTIONS = [
  { id: 'announcement', label: 'Announcement bar' },
  { id: 'contact', label: 'Contact details' },
  { id: 'legal', label: 'Legal pages' },
  { id: 'seo', label: 'Search engine titles' },
];

export default async function SettingsPage() {
  await requirePermission('settings');
  const settings = await adminGet<SiteSettings>('/settings/site');
  const { announcement, contact, seo } = settings;
  const legal = settings.legal ?? { companyName: '', grievanceOfficer: '', grievanceEmail: '', jurisdictionCity: '', updatedOn: '' };

  return (
    <>
      <PageHeader title="Site settings" intro="Change these without a new release. The website updates within a minute of saving." />
      <ActionForm action={saveSiteSettings} className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="min-w-0 space-y-6">
          <div id="announcement" className="scroll-mt-24">
            <Card>
              <h2 className="font-display text-lg font-semibold">Announcement bar</h2>
              <p className="mt-1 text-sm text-ink-faint">A thin bar above the header on every page, for offers or news.</p>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Toggle name="announcementActive" label="Show the bar" defaultChecked={announcement.active} />
                </div>
                <Field label="Text" className="sm:col-span-2" hint="Up to 160 characters">
                  <input name="announcementText" defaultValue={announcement.text} maxLength={160} className={inputClass} />
                </Field>
                <Field label="Link text" hint="Optional, e.g. Get Verified">
                  <input name="announcementLabel" defaultValue={announcement.linkLabel} maxLength={40} className={inputClass} />
                </Field>
                <Field label="Link to" hint="A site path like /get-verified or a full https:// address">
                  <input name="announcementHref" defaultValue={announcement.href} maxLength={300} className={inputClass} />
                </Field>
              </div>
            </Card>
          </div>

          <div id="contact" className="scroll-mt-24">
            <Card>
              <h2 className="font-display text-lg font-semibold">Contact details</h2>
              <p className="mt-1 text-sm text-ink-faint">Shown in the website footer, on the contact page and in the privacy, terms and refund pages.</p>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Email">
                  <input name="contactEmail" type="email" defaultValue={contact.email} maxLength={200} className={inputClass} />
                </Field>
                <Field label="Phone">
                  <input name="contactPhone" defaultValue={contact.phone} maxLength={40} className={inputClass} />
                </Field>
                <Field label="Address" className="sm:col-span-2">
                  <textarea name="contactAddress" defaultValue={contact.address} rows={2} maxLength={300} className={inputClass} />
                </Field>
              </div>
            </Card>
          </div>

          <div id="legal" className="scroll-mt-24">
            <Card>
              <h2 className="font-display text-lg font-semibold">Legal pages</h2>
              <p className="mt-1 text-sm text-ink-faint">
                Business details printed on /privacy, /terms and /refund-policy. Indian IT rules ask for a named Grievance Officer with an email.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Registered business name" className="sm:col-span-2" hint="As on your GST or company registration">
                  <input name="legalCompanyName" defaultValue={legal.companyName} maxLength={160} className={inputClass} />
                </Field>
                <Field label="Grievance Officer name">
                  <input name="legalOfficer" defaultValue={legal.grievanceOfficer} maxLength={120} className={inputClass} />
                </Field>
                <Field label="Grievance Officer email">
                  <input name="legalOfficerEmail" type="email" defaultValue={legal.grievanceEmail} maxLength={200} className={inputClass} />
                </Field>
                <Field label="City for legal disputes" hint="For example: Jaipur, Rajasthan">
                  <input name="legalCity" defaultValue={legal.jurisdictionCity} maxLength={80} className={inputClass} />
                </Field>
                <Field label="Policies last updated">
                  <input name="legalUpdatedOn" type="date" defaultValue={legal.updatedOn} className={inputClass} />
                </Field>
              </div>
            </Card>
          </div>

          <div id="seo" className="scroll-mt-24">
            <Card>
              <h2 className="font-display text-lg font-semibold">Search engine titles</h2>
              <p className="mt-1 text-sm text-ink-faint">The title and description Google shows for main pages. Leave empty to keep the default.</p>
              <div className="mt-4 divide-y divide-line">
                {SEO_PAGES.map((page) => (
                  <div key={page.key} className="grid grid-cols-1 gap-4 py-4 first:pt-0 last:pb-0 sm:grid-cols-[10rem_minmax(0,1fr)]">
                    <div>
                      <p className="text-sm font-medium text-ink">{page.label}</p>
                      <p className="text-xs text-ink-faint">{page.path}</p>
                    </div>
                    <div className="grid gap-3">
                      <Field label="Title" hint="Up to 70 characters">
                        <input name={`seo.${page.key}.title`} defaultValue={seo[page.key].title} maxLength={70} className={inputClass} />
                      </Field>
                      <Field label="Description" hint="Up to 170 characters">
                        <textarea
                          name={`seo.${page.key}.description`}
                          defaultValue={seo[page.key].description}
                          rows={2}
                          maxLength={170}
                          className={inputClass}
                        />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
          <SaveBar note="The website updates within a minute of saving.">
            <Submit>Save settings</Submit>
          </SaveBar>
        </div>
        <aside className="hidden xl:block">
          <nav aria-label="Sections" className="sticky top-20 rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
            <p className="text-xs font-semibold tracking-[0.12em] text-ink-faint uppercase">On this page</p>
            <ul className="mt-2 space-y-0.5 text-sm">
              {SECTIONS.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="block rounded-lg px-2 py-1.5 text-ink-soft hover:bg-paper hover:text-ink">
                    {section.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
      </ActionForm>
    </>
  );
}
