import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { HttpError, notFound } from '../../lib/errors.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import type { CategoryService } from '../categories/category.service.js';
import { CompanyModel } from '../companies/company.model.js';
import type { PortfolioItemBody } from '../companies/company.schemas.js';

/**
 * Lets a company owner change a portfolio item they already added.
 * Same rules as adding one: no approval step, the change shows on the public profile right away.
 */
export class PortfolioEditService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly website: WebsiteNotifier,
  ) {}

  async update(ownerId: string, itemId: string, item: PortfolioItemBody): Promise<void> {
    if (!Types.ObjectId.isValid(itemId)) throw notFound('Portfolio item not found');
    if (item.serviceSlug && !(await this.categories.exists(item.serviceSlug))) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');
    }
    const company = await CompanyModel.findOneAndUpdate(
      { ownerId, status: { $ne: 'rejected' }, 'portfolio._id': new Types.ObjectId(itemId) },
      {
        $set: {
          'portfolio.$.title': item.title,
          'portfolio.$.description': item.description,
          'portfolio.$.imageUrl': item.imageUrl,
          'portfolio.$.url': item.url,
          'portfolio.$.serviceSlug': item.serviceSlug,
        },
      },
      { projection: { slug: 1 }, returnDocument: 'after' },
    ).lean<{ slug: string }>();
    if (!company) throw notFound('Portfolio item not found');
    this.website.revalidate(['companies', 'reviews', `company:${company.slug}`]);
    await Promise.all([this.cache.del(`companies:profile:${company.slug}`, 'companies:stats'), this.cache.bump('companies')]);
  }
}
