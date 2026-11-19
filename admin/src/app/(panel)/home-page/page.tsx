import type { Metadata } from 'next';
import { HomeShowcaseEditor, type HomeShowcaseSettings, type ShowcaseCompany } from '@/components/home-showcase-editor';
import { PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import type { Category } from '@/lib/types';

export const metadata: Metadata = { title: 'Home page sections' };

export default async function HomePageSections() {
  await requirePermission('settings');
  const [{ settings, companies }, { items }] = await Promise.all([
    adminGet<{ settings: HomeShowcaseSettings; companies: ShowcaseCompany[] }>('/home-showcase'),
    adminGet<{ items: Category[] }>('/categories'),
  ]);
  const services = items.filter((item) => item.active).map(({ slug, name, group }) => ({ slug, name, group }));
  return (
    <>
      <PageHeader
        title="Home page sections"
        intro="Choose the categories and companies in “Top rated by category”, and the client logos in the “Trusted by” strip. Star ratings and review counts always come from approved reviews."
      />
      <HomeShowcaseEditor initial={settings} companies={companies} services={services} />
    </>
  );
}
