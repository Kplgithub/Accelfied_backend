import { Plus } from 'lucide-react';
import type { Metadata } from 'next';
import { ActionForm, Field, inputClass, Submit, Toggle } from '@/components/form';
import { Card, PageHeader, Pill } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import type { Category } from '@/lib/types';
import { saveCategory } from '../../console-actions';

export const metadata: Metadata = { title: 'Services' };

export default async function ServicesPage() {
  await requirePermission('settings');
  const { items } = await adminGet<{ items: Category[] }>('/categories');
  const groups = [...new Map(items.map((item) => [item.groupSlug, item.group])).entries()];

  return (
    <>
      <PageHeader title="Services" intro="The services companies list under and clients search by. Hiding one removes it from menus and search; companies keep it on their profile." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          {groups.map(([groupSlug, group]) => (
            <Card key={groupSlug} flush>
              <h2 className="border-b border-line px-5 py-3 font-display text-lg font-semibold">{group}</h2>
              <ul className="divide-y divide-line">
                {items
                  .filter((item) => item.groupSlug === groupSlug)
                  .map((item) => (
                    <li key={item.slug} className="px-5 py-3">
                      <details>
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                          <span className="min-w-0">
                            <span className="font-medium text-ink">{item.name}</span>
                            <span className="ml-2 text-xs text-ink-faint">/{item.slug}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            {item.popular && <Pill tone="approved">Popular</Pill>}
                            {!item.active && <Pill tone="suspended">Hidden</Pill>}
                            <span className="text-sm font-medium text-accent">Edit</span>
                          </span>
                        </summary>
                        <ServiceForm item={item} />
                      </details>
                    </li>
                  ))}
              </ul>
            </Card>
          ))}
        </div>
        <Card className="h-fit xl:sticky xl:top-24">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <Plus className="size-4.5 text-accent" aria-hidden="true" /> Add a service
          </h2>
          <ServiceForm groups={groups.map(([, group]) => group)} />
        </Card>
      </div>
    </>
  );
}

function ServiceForm({ item, groups = [] }: { item?: Category; groups?: string[] }) {
  return (
    <ActionForm action={saveCategory} reset={!item} savedText={item ? 'Saved' : 'Added'} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
      {item && <input type="hidden" name="existing" value={item.slug} />}
      <Field label="Name">
        <input name="name" defaultValue={item?.name} required minLength={2} maxLength={80} className={inputClass} />
      </Field>
      {item ? (
        <Field label="Group">
          <input name="group" defaultValue={item.group} required minLength={2} maxLength={60} className={inputClass} />
          <input type="hidden" name="groupSlug" value={item.groupSlug} />
        </Field>
      ) : (
        <Field label="Group" hint="Pick one or type a new group">
          <input name="group" list="service-groups" required minLength={2} maxLength={60} className={inputClass} />
          <datalist id="service-groups">
            {groups.map((group) => (
              <option key={group} value={group} />
            ))}
          </datalist>
        </Field>
      )}
      {!item && (
        <Field label="Address" hint="Made from the name if left empty, e.g. mobile-app-development" className="sm:col-span-2">
          <input name="slug" maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" className={inputClass} />
        </Field>
      )}
      <Field label="Short description" className="sm:col-span-2">
        <textarea name="description" defaultValue={item?.description} rows={2} maxLength={300} className={inputClass} />
      </Field>
      <Field label="Order in its group" hint="Lower comes first">
        <input name="order" type="number" min={0} max={999} defaultValue={item?.order ?? 0} className={inputClass} />
      </Field>
      <div className="flex flex-col justify-end gap-2">
        <Toggle name="popular" label="Show as popular" defaultChecked={item?.popular} />
        <Toggle name="active" label="Shown on the site" defaultChecked={item?.active ?? true} />
      </div>
      <div className="sm:col-span-2">
        <Submit>{item ? 'Save service' : 'Add service'}</Submit>
      </div>
    </ActionForm>
  );
}
