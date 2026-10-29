import type { Cache } from '../../lib/cache.js';
import { notFound } from '../../lib/errors.js';
import { CategoryModel } from './category.model.js';
import { TAXONOMY } from './taxonomy.js';

export interface CategoryDto {
  slug: string;
  name: string;
  group: string;
  groupSlug: string;
  description: string;
  popular: boolean;
}

export interface CategoryGroupDto {
  slug: string;
  name: string;
  services: CategoryDto[];
}

const PROJECTION = { _id: 0, slug: 1, name: 1, group: 1, groupSlug: 1, description: 1, popular: 1 } as const;
const TTL_SECONDS = 600;

export class CategoryService {
  constructor(private readonly cache: Cache) {}

  async listGrouped(): Promise<CategoryGroupDto[]> {
    return this.cache.wrap('categories:grouped', TTL_SECONDS, async () => {
      const rows = await CategoryModel.find({ active: true }, PROJECTION)
        .sort({ groupSlug: 1, order: 1 })
        .lean<CategoryDto[]>();
      const order = new Map(TAXONOMY.map((group, index) => [group.slug, index]));
      const groups = new Map<string, CategoryGroupDto>();
      for (const row of rows) {
        const group = groups.get(row.groupSlug) ?? { slug: row.groupSlug, name: row.group, services: [] };
        group.services.push(row);
        groups.set(row.groupSlug, group);
      }
      return [...groups.values()].sort(
        (a, b) => (order.get(a.slug) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.slug) ?? Number.MAX_SAFE_INTEGER),
      );
    });
  }

  async get(slug: string): Promise<CategoryDto> {
    const category = await this.cache.wrap(`categories:${slug}`, TTL_SECONDS, () =>
      CategoryModel.findOne({ slug, active: true }, PROJECTION).lean<CategoryDto>(),
    );
    if (!category) throw notFound('Service not found');
    return category;
  }

  async exists(slug: string): Promise<boolean> {
    const groups = await this.listGrouped();
    return groups.some((group) => group.services.some((service) => service.slug === slug));
  }

  async nameOf(slug: string): Promise<string | undefined> {
    const groups = await this.listGrouped();
    for (const group of groups) {
      const match = group.services.find((service) => service.slug === slug);
      if (match) return match.name;
    }
    return undefined;
  }

  /** Idempotent upsert of the starting taxonomy. */
  async seed(): Promise<number> {
    const ops = TAXONOMY.flatMap((group) =>
      group.services.map((service, index) => ({
        updateOne: {
          filter: { slug: service.slug },
          update: {
            $setOnInsert: {
              slug: service.slug,
              name: service.name,
              group: group.name,
              groupSlug: group.slug,
              description: service.description,
              popular: service.popular ?? false,
              order: index,
              active: true,
            },
          },
          upsert: true,
        },
      })),
    );
    const result = await CategoryModel.bulkWrite(ops, { ordered: false });
    await this.cache.del('categories:grouped');
    return result.upsertedCount;
  }
}
