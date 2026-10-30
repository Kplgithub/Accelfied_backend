import type { Metadata } from 'next';
import { FeaturedEditor } from '@/components/featured-editor';
import { Card, PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import type { FeaturedCompany } from '@/lib/types';

export const metadata: Metadata = { title: 'Featured companies' };

export default async function FeaturedPage() {
  await requirePermission('settings');
  const { items } = await adminGet<{ items: FeaturedCompany[] }>('/featured');
  return (
    <>
      <PageHeader title="Featured companies" intro="Companies our team picks for the home page, in this order. Only live companies can be featured." />
      <Card className="max-w-3xl">
        <FeaturedEditor initial={items} />
      </Card>
    </>
  );
}
