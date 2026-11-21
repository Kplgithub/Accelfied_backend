import { redirect } from 'next/navigation';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import type { CompanyRow, Page } from '@/lib/types';

/**
 * Opens a company's admin page from its slug. Many lists only carry the slug,
 * so their company names link here and land on /directory/<id>.
 */
export default async function CompanyBySlug({ params }: PageProps<'/directory/by-slug/[slug]'>) {
  await requirePermission('companies');
  const slug = decodeURIComponent((await params).slug).toLowerCase();
  if (!/^[a-z0-9-]{1,100}$/.test(slug)) redirect('/directory');
  const { items } = await adminGet<Page<CompanyRow>>('/companies/search', { q: slug, limit: 25 });
  const match = items.find((company) => company.slug === slug);
  redirect(match ? `/directory/${match._id}` : `/directory?q=${encodeURIComponent(slug)}`);
}
