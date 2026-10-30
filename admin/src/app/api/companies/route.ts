import { adminGet } from '@/lib/api';
import { can, getAdmin } from '@/lib/auth';
import type { CompanyRow, Page } from '@/lib/types';

/** Live companies for pickers in the blog editor and featured list. */
export async function GET(request: Request): Promise<Response> {
  const admin = await getAdmin();
  if (!admin || !(can(admin, 'blog') || can(admin, 'settings'))) return Response.json({ message: 'Not allowed' }, { status: 403 });
  const q = new URL(request.url).searchParams.get('q')?.trim().slice(0, 100) ?? '';
  if (q.length < 2) return Response.json({ items: [] });
  const data = await adminGet<Page<CompanyRow>>('/companies/search', { q, status: 'published', limit: 8 });
  return Response.json(
    { items: data.items.map((company) => ({ slug: company.slug, name: company.name, verified: company.verified, city: company.headquarters.city, country: company.headquarters.country })) },
    { headers: { 'cache-control': 'private, no-store' } },
  );
}
