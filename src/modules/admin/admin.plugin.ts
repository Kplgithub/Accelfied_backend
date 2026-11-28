import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { unauthorized } from '../../lib/errors.js';
import type { AuthService } from '../auth/auth.service.js';
import type { BillingService } from '../billing/billing.service.js';
import type { BlogService } from '../blog/blog.service.js';
import { adminBlogStatsRoutes } from '../blog-stats/blog-stats.routes.js';
import type { BlogStatsService } from '../blog-stats/blog-stats.service.js';
import { adminBlogImageRoutes } from '../blog-images/blog-image.routes.js';
import type { BlogImageService } from '../blog-images/blog-image.service.js';
import { adminCompanyPostRoutes } from '../company-posts/company-post.routes.js';
import type { CompanyPostService } from '../company-posts/company-post.service.js';
import type { ClaimService } from '../claims/claim.service.js';
import { adminCompanyInviteRoutes } from '../company-invites/company-invite.routes.js';
import type { InviteReplyService } from '../company-invites/invite-replies.js';
import { adminInviteReplyRoutes } from '../company-invites/invite-replies.routes.js';
import type { CompanyInviteService } from '../company-invites/company-invite.service.js';
import { adminPersonalLinkRoutes } from '../personal-links/personal-link.routes.js';
import { adminCompanyImportRoutes } from '../company-import/company-import.routes.js';
import type { CompanyImportService } from '../company-import/company-import.service.js';
import { adminHomeShowcaseRoutes } from '../home-showcase/home-showcase.routes.js';
import type { HomeShowcaseService } from '../home-showcase/home-showcase.service.js';
import type { JourneyService } from '../journey/journey.service.js';
import type { CompanyService } from '../companies/company.service.js';
import type { LeadService } from '../leads/lead.service.js';
import type { ReviewService } from '../reviews/review.service.js';
import type { TeamService } from '../team/team.service.js';
import type { CategoryService } from '../categories/category.service.js';
import type { ReviewReportService } from '../reviews/review-report.service.js';
import type { SiteService } from '../site/site.service.js';
import type { SponsorshipService } from '../sponsorships/sponsorship.service.js';
import { AdminConsoleService } from './admin-console.service.js';
import { adminConsoleRoutes } from './admin-console.routes.js';
import { adminRoutes } from './admin.routes.js';
import { adminContactRoutes } from '../contact/contact.routes.js';
import { adminSeenRoutes } from '../admin-seen/admin-seen.routes.js';
import { adminLeadGroupRoutes } from '../lead-groups/lead-groups.routes.js';
import { adminPaymentActivityRoutes } from '../payment-activity/payment-activity.routes.js';
import type { PaymentActivityService } from '../payment-activity/payment-activity.service.js';
import { adminCompanyJourneyRoutes } from '../company-journeys/company-journey.routes.js';
import { adminCurrencyPreviewRoutes } from '../billing/currency-preview.js';
import { adminVerifiedApprovalsRoutes } from '../verified-approvals/verified-approvals.routes.js';
import { VerifiedApprovalsService } from '../verified-approvals/verified-approvals.service.js';

interface AdminApiDeps {
  apiKey: string;
  auth: AuthService;
  companies: CompanyService;
  reviews: ReviewService;
  leads: LeadService;
  claims: ClaimService;
  billing: BillingService;
  sponsorships: SponsorshipService;
  blog: BlogService;
  blogStats: BlogStatsService;
  blogImages: BlogImageService;
  companyPosts: CompanyPostService;
  team: TeamService;
  reports: ReviewReportService;
  site: SiteService;
  categories: CategoryService;
  companyImports: CompanyImportService;
  companyInvites: CompanyInviteService;
  inviteReplies: InviteReplyService;
  homeShowcase: HomeShowcaseService;
  journey?: JourneyService;
  paymentActivity: PaymentActivityService;
  /** Signs "see the site as a visitor from this country" links (WEBSITE_REVALIDATE_SECRET). */
  previewSecret?: string;
  websiteUrl?: string;
}

/**
 * Everything under /v1/admin. Only the admin panel's server calls it, with the
 * shared key in `x-admin-key` and the signed-in admin's email in `x-admin-actor`.
 * Every successful change is written to the activity log.
 */
export const adminApi: FastifyPluginAsync<AdminApiDeps> = async (app, deps) => {
  const expected = Buffer.from(deps.apiKey);

  app.addHook('onRequest', async (request) => {
    const provided = Buffer.from(String(request.headers['x-admin-key'] ?? ''));
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) throw unauthorized();
  });

  app.addHook('onResponse', async (request, reply) => {
    if (request.method === 'GET' || reply.statusCode >= 400) return;
    // Routes that only note something for the panel itself (such as "admin opened this page").
    if ((request.routeOptions.config as { activityLog?: boolean } | undefined)?.activityLog === false) return;
    const params = (request.params ?? {}) as Record<string, string>;
    await deps.team.record({
      actor: String(request.headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase(),
      method: request.method,
      route: request.routeOptions.url ?? request.url,
      targetId: params.id ?? '',
      body: request.body,
      statusCode: reply.statusCode,
    });
  });

  // Pass dependencies one by one: `deps` also carries this plugin's own prefix.
  const { companies, reviews, leads, claims, billing, team, blog, auth, reports, site, categories } = deps;
  await app.register(adminRoutes, { companies, reviews, leads, claims, billing });
  await app.register(adminConsoleRoutes, { console: new AdminConsoleService(), team, blog, auth, reports, site, categories, billing, journey: deps.journey });
  await app.register(adminBlogStatsRoutes, { stats: deps.blogStats });
  await app.register(adminBlogImageRoutes, { images: deps.blogImages });
  await app.register(adminCompanyPostRoutes, { posts: deps.companyPosts });
  await app.register(adminContactRoutes);
  await app.register(adminCompanyImportRoutes, { imports: deps.companyImports });
  await app.register(adminCompanyInviteRoutes, { invites: deps.companyInvites });
  await app.register(adminInviteReplyRoutes, { replies: deps.inviteReplies });
  await app.register(adminPersonalLinkRoutes);
  await app.register(adminHomeShowcaseRoutes, { showcase: deps.homeShowcase });
  await app.register(adminSeenRoutes);
  await app.register(adminLeadGroupRoutes);
  await app.register(adminPaymentActivityRoutes, { activity: deps.paymentActivity });
  await app.register(adminVerifiedApprovalsRoutes, { approvals: new VerifiedApprovalsService() });
  await app.register(adminCompanyJourneyRoutes);
  await app.register(adminCurrencyPreviewRoutes, { secret: deps.previewSecret, websiteUrl: deps.websiteUrl ?? 'http://localhost:3000' });
  // Paid places at the top of directory pages, for the plan settings page.
  app.get('/sponsorships', async () => ({ items: await deps.sponsorships.listActive() }));
};
