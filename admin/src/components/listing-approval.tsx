import { Chips, Detail } from '@/components/ui';
import { formatDateTime } from '@/lib/format';

export const LISTING_BY = [
  { value: '', label: 'Everyone' },
  { value: 'me', label: 'Approved by me' },
  { value: 'others', label: 'Other team members' },
  { value: 'direct', label: 'Went live directly' },
];

/** "Approved by" chips for the Live tab of Listings. */
export function ListingByChips({ current }: { current: string }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <span className="text-xs text-ink-faint">Approved by</span>
      <Chips base="/companies" name="by" current={current} options={LISTING_BY} keep={{ status: 'published' }} />
    </div>
  );
}

/** Who put a live listing live, from the activity log. */
export function ListingApproval({ approvedBy, approvedAt, me }: { approvedBy: string | null; approvedAt: string | null; me: string }) {
  const direct = !approvedBy && !approvedAt;
  return (
    <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border border-dashed border-accent/30 bg-accent-tint/40 px-4 py-3 sm:grid-cols-2">
      <Detail label="Approved by">
        <span className="font-medium">
          {direct ? 'No admin approval: went live directly (invite profile or import)' : approvedBy ? (approvedBy === me ? `Me (${approvedBy})` : approvedBy) : 'Not recorded'}
        </span>
      </Detail>
      {!direct && (
        <Detail label="Approved on">
          <span className="font-medium">{approvedAt ? formatDateTime(approvedAt) : 'Not recorded'}</span>
        </Detail>
      )}
    </dl>
  );
}
