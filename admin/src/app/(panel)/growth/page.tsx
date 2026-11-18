import type { Metadata } from 'next';
import { Markdown } from '@/components/markdown';
import { Card, PageHeader } from '@/components/ui';
import { requirePermission } from '@/lib/auth';
import { GROWTH_PLAN } from '@/lib/growth-plan';

export const metadata: Metadata = { title: 'Growth plan' };

export default async function GrowthPage() {
  await requirePermission('analytics');
  return (
    <>
      <PageHeader title="Growth plan" intro="Accelfied ko agencies aur employers tak kaise pahunchana hai: har step kya hai, kaise kaam karta hai aur kis order mein karna hai." />
      <Card className="max-w-4xl">
        <Markdown source={GROWTH_PLAN} className="prose-post [&>h2:first-child]:mt-0!" />
      </Card>
    </>
  );
}
