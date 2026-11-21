import type { Metadata } from 'next';
import { CopyButton, PersonalLinkDelete, PersonalLinkForm, WhatsAppButton } from '@/components/personal-link-forms';
import { StatTile } from '@/components/stat-tile';
import { Card, Chips, Empty, PageHeader, param, QueryPager, readPage, SearchBox, serial, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, WEBSITE_URL } from '@/lib/format';
import { personalMessage, whatsAppUrl } from '@/lib/personal-message';
import type { Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Personal links' };

interface PersonalLink {
  id: string;
  ref: string;
  companyName: string;
  note: string;
  phone: string;
  createdBy: string;
  clickCount: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
  createdAt: string;
}

const CLICKED = ['yes', 'no'] as const;
/** The tiles jump to the list, which sits below the form. */
const LIST = '#all-links';
type Clicked = (typeof CLICKED)[number];

export default async function PersonalLinksPage({ searchParams }: PageProps<'/personal-links'>) {
  await requirePermission('companies');
  const params = await searchParams;
  const clicked: Clicked | '' = CLICKED.find((value) => value === params.clicked) ?? '';
  const q = param(params, 'q');
  const page = readPage(params);
  const data = await adminGet<Page<PersonalLink> & { all: number; clicked: number }>('/personal-links', {
    clicked: clicked || undefined,
    q: q.length >= 2 ? q : undefined,
    page,
    limit: 25,
  });
  const clickRate = data.all > 0 ? Math.round((data.clicked / data.all) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Personal links"
        intro="Make a join link for a company you message yourself (WhatsApp, your own email). It opens accelfied.com/join, and you see here who opened it and when. Nothing is emailed from Accelfied."
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Links made" value={data.all} href={`/personal-links${LIST}`} active={!clicked} />
        <StatTile label="Opened" value={data.clicked} href={`/personal-links?clicked=yes${LIST}`} active={clicked === 'yes'} />
        <StatTile label="Not opened yet" value={Math.max(0, data.all - data.clicked)} href={`/personal-links?clicked=no${LIST}`} active={clicked === 'no'} />
        <StatTile label="Open rate" value={`${clickRate}%`} />
      </div>

      <Card>
        <h2 className="mb-4 font-display text-lg font-semibold text-ink">New link</h2>
        <PersonalLinkForm />
      </Card>

      <div className="mt-10 mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="all-links" className="scroll-mt-20 font-display text-xl font-semibold text-ink">
          {clicked === 'yes' ? 'Companies that opened their link' : clicked === 'no' ? 'Not opened yet' : 'All links'}
        </h2>
        <SearchBox action="/personal-links" defaultValue={q} placeholder="Search company, note or number" hidden={clicked ? { clicked } : {}} />
      </div>
      <div className="mb-4">
        <Chips
          base="/personal-links"
          name="clicked"
          current={clicked}
          options={[
            { value: '', label: `All (${data.all})` },
            { value: 'yes', label: `Opened (${data.clicked})` },
            { value: 'no', label: 'Not opened yet' },
          ]}
          keep={q ? { q } : {}}
        />
      </div>

      {data.items.length === 0 ? (
        <Empty>No links here yet.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[960px] text-left text-sm">
              <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
                <tr>
                  <SnoHead />
                  <th className="px-5 py-3 font-medium">Company</th>
                  <th className="px-5 py-3 font-medium">Link</th>
                  <th className="px-5 py-3 font-medium">Opened</th>
                  <th className="px-5 py-3 font-medium">Made</th>
                  <th className="px-5 py-3 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((link, index) => {
                  const url = `${WEBSITE_URL}/join?ref=${encodeURIComponent(link.ref)}`;
                  return (
                    <tr key={link.id} className="align-top hover:bg-paper/60">
                      <SnoCell n={serial(data.page, data.limit || 25, index)} />
                      <td data-label="Company" className="px-5 py-3">
                        <p className="font-medium text-ink">{link.companyName}</p>
                        {link.note && <p className="text-xs text-ink-faint">{link.note}</p>}
                        {link.phone && (
                          <a href={whatsAppUrl(link.phone, personalMessage(link.companyName, url))} target="_blank" rel="noreferrer" className="text-xs font-medium text-accent hover:underline">
                            +{link.phone}
                          </a>
                        )}
                      </td>
                      <td data-label="Link" className="px-5 py-3">
                        <p className="max-w-[320px] truncate font-mono text-xs text-ink-soft">{url}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <CopyButton value={url} label="Copy link" />
                          <CopyButton value={personalMessage(link.companyName, url)} label="Copy message" />
                          {link.phone && <WhatsAppButton phone={link.phone} message={personalMessage(link.companyName, url)} />}
                        </div>
                      </td>
                      <td data-label="Opened" className="px-5 py-3 text-xs">
                        {link.firstClickedAt ? (
                          <>
                            <span className="inline-flex rounded-full bg-accent-tint px-2.5 py-0.5 font-medium text-accent-strong">
                              Opened{link.clickCount > 1 ? ` ${link.clickCount} times` : ''}
                            </span>
                            <p className="mt-1 text-ink-soft">First {formatDateTime(link.firstClickedAt)}</p>
                            {link.lastClickedAt && link.lastClickedAt !== link.firstClickedAt && (
                              <p className="text-ink-faint">Last {formatDateTime(link.lastClickedAt)}</p>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-faint">Not yet</span>
                        )}
                      </td>
                      <td data-label="Made" className="px-5 py-3 text-xs text-ink-soft">
                        {formatDateTime(link.createdAt)}
                        {link.createdBy && <p className="text-ink-faint">{link.createdBy}</p>}
                      </td>
                      <td data-label="" className="px-5 py-3">
                        <PersonalLinkDelete id={link.id} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/personal-links" params={{ clicked: clicked || undefined, q: q || undefined }} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 25} />
    </>
  );
}
