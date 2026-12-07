import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import mongoose from 'mongoose';
import type { Env } from './config/env.js';
import { isTrustedBuildRead } from './lib/build-key.js';
import { Cache } from './lib/cache.js';
import { HttpError } from './lib/errors.js';
import { LogMailer, type Mailer } from './lib/mailer.js';
import { MemoryStorage, type FileStorage } from './lib/storage.js';
import { WebsiteNotifier } from './lib/website.js';
import { accountRoutes } from './modules/account/account.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { OAuthService, type OAuthClient, type OAuthProvider } from './modules/auth/oauth.service.js';
import { billingRoutes, razorpayWebhookRoutes } from './modules/billing/billing.routes.js';
import { BillingService, type Seller } from './modules/billing/billing.service.js';
import { RazorpayClient, type RazorpayConfig } from './modules/billing/razorpay.js';
import { claimRoutes } from './modules/claims/claim.routes.js';
import { testOtpRoutes } from './modules/test-otp/test-otp.routes.js';
import { TestOtpService } from './modules/test-otp/test-otp.service.js';
import { ClaimService } from './modules/claims/claim.service.js';
import { adminApi } from './modules/admin/admin.plugin.js';
import { blogRoutes } from './modules/blog/blog.routes.js';
import { BlogService } from './modules/blog/blog.service.js';
import { blogReadRoutes } from './modules/blog-stats/blog-stats.routes.js';
import { BlogStatsService } from './modules/blog-stats/blog-stats.service.js';
import { BlogImageService } from './modules/blog-images/blog-image.service.js';
import { blogImageRoutes } from './modules/blog-images/blog-image.routes.js';
import { companyPostRoutes } from './modules/company-posts/company-post.routes.js';
import { CompanyPostService } from './modules/company-posts/company-post.service.js';
import { RazorpayOrders } from './modules/company-posts/razorpay-orders.js';
import { TeamService } from './modules/team/team.service.js';
import { ReviewReportService } from './modules/reviews/review-report.service.js';
import { seoRoutes } from './modules/seo/seo.routes.js';
import { SeoService } from './modules/seo/seo.service.js';
import { awardRoutes } from './modules/awards/award.routes.js';
import { AwardService } from './modules/awards/award.service.js';
import { seoStatesRoutes } from './modules/seo-states/seo-states.routes.js';
import { SeoStatesService } from './modules/seo-states/seo-states.service.js';
import { siteRoutes } from './modules/site/site.routes.js';
import { SiteService } from './modules/site/site.service.js';
import { categoryRoutes } from './modules/categories/category.routes.js';
import { CategoryService } from './modules/categories/category.service.js';
import { adminCompanyInviteRoutes, companyInviteRoutes } from './modules/company-invites/company-invite.routes.js';
import { personalLinkRoutes } from './modules/personal-links/personal-link.routes.js';
import { CompanyInviteService } from './modules/company-invites/company-invite.service.js';
import { InviteProfileService } from './modules/company-invites/invite-profile.js';
import { InviteReplyService } from './modules/company-invites/invite-replies.js';
import { adminInviteReplyRoutes, inviteReplyWebhookRoutes } from './modules/company-invites/invite-replies.routes.js';
import { CompanyImportService } from './modules/company-import/company-import.service.js';
import { companyRoutes } from './modules/companies/company.routes.js';
import { CompanyService } from './modules/companies/company.service.js';
import { leadRoutes } from './modules/leads/lead.routes.js';
import { LeadService } from './modules/leads/lead.service.js';
import { reviewRoutes } from './modules/reviews/review.routes.js';
import { ReviewService } from './modules/reviews/review.service.js';
import { NotificationService } from './modules/notifications/notification.service.js';
import { messageRoutes } from './modules/messages/message.routes.js';
import { MessageService } from './modules/messages/message.service.js';
import { shortlistRoutes } from './modules/shortlist/shortlist.routes.js';
import { ShortlistService } from './modules/shortlist/shortlist.service.js';
import { uploadRoutes } from './modules/uploads/upload.routes.js';
import { UploadService } from './modules/uploads/upload.service.js';
import { companyAnalyticsRoutes, trackRoutes } from './modules/company-stats/company-stats.routes.js';
import { CompanyStatsService } from './modules/company-stats/company-stats.service.js';
import { JourneyService } from './modules/journey/journey.service.js';
import { reviewInviteRoutes } from './modules/review-invites/review-invite.routes.js';
import { ReviewInviteService } from './modules/review-invites/review-invite.service.js';
import { contactRoutes } from './modules/contact/contact.routes.js';
import { sponsoredRoutes, sponsorshipRoutes } from './modules/sponsorships/sponsorship.routes.js';
import { SponsorshipService } from './modules/sponsorships/sponsorship.service.js';
import { companyDetailsRoutes, publicCompanyDetailsRoutes } from './modules/company-details/company-details.routes.js';
import { CompanyDetailsService } from './modules/company-details/company-details.service.js';
import { portfolioEditRoutes } from './modules/portfolio-edit/portfolio-edit.routes.js';
import { PortfolioEditService } from './modules/portfolio-edit/portfolio-edit.service.js';
import { projectBriefRoutes } from './modules/project-briefs/project-brief.routes.js';
import { ProjectBriefService } from './modules/project-briefs/project-brief.service.js';
import { reviewDraftRoutes } from './modules/review-drafts/review-draft.routes.js';
import { companySearchRoutes } from './modules/company-search/company-search.routes.js';
import { homeShowcaseRoutes } from './modules/home-showcase/home-showcase.routes.js';
import { cardInsightsRoutes } from './modules/card-insights/card-insights.routes.js';
import { relatedPostsRoutes } from './modules/related-posts/related-posts.routes.js';
import { RelatedPostsService } from './modules/related-posts/related-posts.service.js';
import { CardInsightsService } from './modules/card-insights/card-insights.service.js';
import { HomeCategoriesService } from './modules/home-categories/home-categories.service.js';
import { homeCategoriesRoutes } from './modules/home-categories/home-categories.routes.js';
import { HomeShowcaseService } from './modules/home-showcase/home-showcase.service.js';
import { CompanySearchService } from './modules/company-search/company-search.service.js';
import { projectMatchRoutes } from './modules/project-match/project-match.routes.js';
import { ProjectMatchService } from './modules/project-match/project-match.service.js';
import { emailCodeRoutes } from './modules/email-code/email-code.routes.js';
import { EmailCodeService } from './modules/email-code/email-code.service.js';
import type { Refiner } from './modules/website-autofill/refine.js';
import { createSafeFetcher, type PageFetcher } from './modules/website-autofill/safe-fetch.js';
import { websiteAutofillRoutes } from './modules/website-autofill/website-autofill.routes.js';
import { WebsiteAutofillService } from './modules/website-autofill/website-autofill.service.js';
import { publicVendorToolsRoutes, vendorToolsRoutes } from './modules/vendor-tools/vendor-tools.routes.js';
import { VendorToolsService } from './modules/vendor-tools/vendor-tools.service.js';
import { briefAccessRoutes } from './modules/brief-access/brief-access.routes.js';
import { BriefAccessService } from './modules/brief-access/brief-access.service.js';
import { BillingEmails } from './modules/billing-emails/billing-emails.js';
import { checkoutReminderRoutes } from './modules/checkout-reminders/checkout-reminder.routes.js';
import { CheckoutReminderService } from './modules/checkout-reminders/checkout-reminder.service.js';
import { PaymentActivityService } from './modules/payment-activity/payment-activity.service.js';
import { paymentActivityRoutes } from './modules/payment-activity/payment-activity.routes.js';
import { companyJourneyRoutes } from './modules/company-journeys/company-journey.routes.js';

export interface Services {
  cache: Cache;
  auth: AuthService;
  oauth: OAuthService;
  claims: ClaimService;
  billing: BillingService;
  categories: CategoryService;
  companies: CompanyService;
  reviews: ReviewService;
  leads: LeadService;
  blog: BlogService;
  blogStats: BlogStatsService;
  blogImages: BlogImageService;
  companyPosts: CompanyPostService;
  team: TeamService;
  reports: ReviewReportService;
  site: SiteService;
  seo: SeoService;
  seoStates: SeoStatesService;
  awards: AwardService;
  notify: NotificationService;
  messages: MessageService;
  shortlist: ShortlistService;
  uploads: UploadService;
  companyStats: CompanyStatsService;
  journey: JourneyService;
  invites: ReviewInviteService;
  sponsorships: SponsorshipService;
  testOtp: TestOtpService;
  emailCodes: EmailCodeService;
  autofill: WebsiteAutofillService;
  companyDetails: CompanyDetailsService;
  portfolioEdit: PortfolioEditService;
  briefs: ProjectBriefService;
  companyImports: CompanyImportService;
  companyInvites: CompanyInviteService;
  inviteReplies: InviteReplyService;
  companySearch: CompanySearchService;
  projectMatch: ProjectMatchService;
  homeShowcase: HomeShowcaseService;
  homeCategories: HomeCategoriesService;
  vendorTools: VendorToolsService;
  briefAccess: BriefAccessService;
  checkoutReminders: CheckoutReminderService;
  paymentActivity: PaymentActivityService;
  cardInsights: CardInsightsService;
  relatedPosts: RelatedPostsService;
}

export interface ServiceOptions {
  website?: WebsiteNotifier;
  mailer?: Mailer;
  websiteUrl?: string;
  oauthClients?: Partial<Record<OAuthProvider, OAuthClient>>;
  /** Lets tests stand in for Google and LinkedIn. */
  oauthFetch?: typeof fetch;
  razorpay?: RazorpayConfig & { planId?: string };
  /** Lets tests stand in for Razorpay. */
  razorpayFetch?: typeof fetch;
  seller?: Seller;
  /** Our inbox for contact form messages. */
  supportEmail?: string;
  /** Where uploaded pictures are saved. Defaults to memory (tests). */
  storage?: FileStorage;
  /** Where background jobs report failures. */
  log?: (message: string, error: unknown) => void;
  /** Testing only: a 6-digit code accepted in place of emailed links (TEST_OTP). */
  testOtp?: string;
  /** Reads company websites for the get-listed autofill. Defaults to the safe public-internet fetcher. */
  autofillFetch?: PageFetcher;
  /** Optional Claude step that tidies the autofill draft. */
  autofillRefiner?: Refiner | null;
  /** Key Brevo sends with invite replies (derived from the admin key). Empty turns the webhook off. */
  inboundKey?: string;
  /** Lets tests stand in for the Brevo API and DNS. */
  brevoFetch?: typeof fetch;
  resolveMx?: (domain: string) => Promise<Array<{ exchange: string }>>;
}

export function createServices(cache: Cache, options: ServiceOptions = {}): Services {
  const website = options.website ?? new WebsiteNotifier(undefined, undefined);
  const testOtp = new TestOtpService(cache, options.testOtp);
  const mailer = options.mailer ?? new LogMailer();
  const notify = new NotificationService(mailer, options.websiteUrl ?? 'http://localhost:3000', options.supportEmail, testOtp.enabled);
  const emailCodes = new EmailCodeService(cache, mailer, options.websiteUrl ?? 'http://localhost:3000', options.testOtp);
  const auth = new AuthService(cache, notify, emailCodes);
  const categories = new CategoryService(cache, website);
  const companies = new CompanyService(cache, categories, website, notify);
  const invites = new ReviewInviteService(notify);
  const reviews = new ReviewService(cache, companies, categories, notify, invites);
  const briefAccess = new BriefAccessService();
  const messages = new MessageService(companies, notify, briefAccess);
  const leads = new LeadService(companies, categories, messages, notify, briefAccess);
  const oauth = new OAuthService(options.oauthClients ?? {}, options.oauthFetch);
  const claims = new ClaimService(companies, notify);
  const razorpay = options.razorpay ? new RazorpayClient(options.razorpay, options.razorpayFetch) : null;
  const billing = new BillingService(companies, razorpay, options.seller ?? { legalName: 'Accelfied', gstin: '', address: '' }, options.razorpay?.planId);
  const billingEmails = new BillingEmails(mailer, options.websiteUrl ?? 'http://localhost:3000', companies);
  billing.onEvent((event) => billingEmails.handle(event));
  const paymentActivity = new PaymentActivityService(billing, companies, options.log);
  const checkoutReminders = new CheckoutReminderService(mailer, options.websiteUrl ?? 'http://localhost:3000', billing, briefAccess, options.log, options.supportEmail, paymentActivity);
  const blog = new BlogService(cache, website);
  const blogStats = new BlogStatsService(options.log);
  const blogImages = new BlogImageService(options.websiteUrl ?? 'http://localhost:3000');
  const companyPosts = new CompanyPostService(
    blog,
    companies,
    options.razorpay ? new RazorpayOrders(options.razorpay, options.razorpayFetch) : null,
    options.seller ?? { legalName: 'Accelfied', gstin: '', address: '' },
    billing.prices,
  );
  const team = new TeamService();
  const reports = new ReviewReportService(reviews);
  const site = new SiteService(cache, website);
  const seo = new SeoService(cache);
  const seoStates = new SeoStatesService(cache);
  const awards = new AwardService(cache);
  const shortlist = new ShortlistService();
  const uploads = new UploadService(options.storage ?? new MemoryStorage());
  const companyStats = new CompanyStatsService(options.log);
  const journey = new JourneyService();
  const sponsorships = new SponsorshipService(cache, billing, website);
  const companyDetails = new CompanyDetailsService(cache, categories, website);
  const briefs = new ProjectBriefService(categories, leads);
  const companyImports = new CompanyImportService(cache, categories, website);
  const autofill = new WebsiteAutofillService(
    cache,
    categories,
    uploads,
    options.autofillFetch ?? createSafeFetcher(),
    options.autofillRefiner ?? null,
    options.log,
  );
  const inviteReplies = new InviteReplyService(
    mailer,
    options.inboundKey ?? '',
    options.websiteUrl ?? 'http://localhost:3000',
    options.supportEmail,
    options.brevoFetch,
    options.resolveMx,
  );
  const companyInvites = new CompanyInviteService(
    mailer,
    options.websiteUrl ?? 'http://localhost:3000',
    options.log,
    new InviteProfileService(autofill, categories, cache, website),
    inviteReplies,
  );
  // When the invited company opens its prepared account, its invite emails stop.
  auth.onAccountOpened = (userId) => companyInvites.activateUser(userId);
  const vendorTools = new VendorToolsService(cache, companies, website);
  const companySearch = new CompanySearchService(cache);
  const projectMatch = new ProjectMatchService(cache, categories);
  const homeShowcase = new HomeShowcaseService(cache, categories, uploads, website);
  return {
    companyPosts,
    cache, auth, oauth, claims, billing, categories, companies, reviews, leads, blog, blogStats, blogImages, team, reports, site, seo,
    notify, messages, shortlist, uploads, companyStats, journey, invites, seoStates, awards, sponsorships, testOtp,
    companyDetails, portfolioEdit: new PortfolioEditService(cache, categories, website), briefs, companyImports, companyInvites, inviteReplies, emailCodes, autofill, companySearch, projectMatch, vendorTools, homeShowcase,
    homeCategories: new HomeCategoriesService(cache, categories, homeShowcase),
    briefAccess, checkoutReminders, paymentActivity, cardInsights: new CardInsightsService(cache), relatedPosts: new RelatedPostsService(cache),
  };
}

export interface BuildOptions {
  /** Disable only in tests that send many requests from one address. */
  rateLimit?: boolean;
  /** Serves uploaded pictures from this folder under /uploads (local disk storage). */
  uploadsDir?: string;
}

export async function buildApp(env: Env, services: Services, options: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'development'
        ? { level: env.LOG_LEVEL, transport: { target: 'pino-pretty' } }
        : { level: env.LOG_LEVEL, redact: ['req.headers["x-admin-key"]', 'req.headers.authorization'] },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 256 * 1024,
    requestTimeout: 15_000,
  });

  app.decorateRequest('auth', null);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, { origin: env.CORS_ORIGINS, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] });
  if (options.rateLimit !== false) {
    await app.register(rateLimit, {
      global: true,
      max: 300,
      timeWindow: '1 minute',
      // A Redis outage must not take the API down with it.
      skipOnError: true,
      // The website's own build reads (sent with the shared revalidate secret) are not counted.
      allowList: (request) => isTrustedBuildRead(env.WEBSITE_REVALIDATE_SECRET, request),
      ...(services.cache.client ? { redis: services.cache.client, nameSpace: 'rl:' } : {}),
    });
  }

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Some fields need attention',
        issues: error.validation.map((issue) => ({
          path: issue.instancePath.replace(/^\//, '').replace(/\//g, '.'),
          message: issue.message,
        })),
      });
    }
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ error: error.code, message: error.message });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.code ?? 'BAD_REQUEST', message: error.message });
    }
    request.log.error({ err: error }, 'Unhandled error');
    return reply.code(500).send({ error: 'INTERNAL', message: 'Something went wrong' });
  });

  // Write buffered blog read and company counts before the process exits.
  app.addHook('onClose', async () => {
    await Promise.all([services.blogStats.close(), services.companyStats.close(), services.companyInvites.close(), services.checkoutReminders.close()]);
  });

  // Sends company invites and their follow-ups in the background (not in tests, which call it directly).
  if (env.NODE_ENV !== 'test') app.addHook('onReady', async () => services.companyInvites.start());
  // Verified plan reminders for companies that opened checkout and did not pay.
  if (env.NODE_ENV !== 'test') app.addHook('onReady', async () => services.checkoutReminders.start());

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'NOT_FOUND', message: 'Route not found' }));

  if (options.uploadsDir) {
    // File names are random and never reused, so browsers may keep them for a year.
    await app.register(fastifyStatic, {
      root: options.uploadsDir,
      prefix: '/uploads/',
      index: false,
      list: false,
      dotfiles: 'deny',
      immutable: true,
      maxAge: '365d',
      setHeaders: (res) => {
        res.header('x-content-type-options', 'nosniff');
        // Logos and photos are shown on vendor., my. and other sites (badges, emails), not only on www.
        res.header('cross-origin-resource-policy', 'cross-site');
      },
    });
  }

  app.get('/health', { config: { rateLimit: false } }, async (_request, reply) => {
    const mongoReady = mongoose.connection.readyState === 1;
    return reply.code(mongoReady ? 200 : 503).send({ status: mongoReady ? 'ok' : 'degraded', mongo: mongoReady });
  });

  await app.register(
    async (v1) => {
      await v1.register(categoryRoutes, { categories: services.categories });
      await v1.register(authRoutes, {
        auth: services.auth,
        oauth: services.oauth,
        ipSalt: env.IP_HASH_SALT,
        allowedOrigins: [...new Set([...env.CORS_ORIGINS, new URL(env.WEBSITE_URL).origin])],
      });
      await v1.register(claimRoutes, { claims: services.claims, auth: services.auth });
      await v1.register(testOtpRoutes, { otp: services.testOtp, auth: services.auth });
      await v1.register(emailCodeRoutes, { codes: services.emailCodes, auth: services.auth });
      await v1.register(websiteAutofillRoutes, { autofill: services.autofill, auth: services.auth });
      await v1.register(billingRoutes, { billing: services.billing, auth: services.auth });
      await v1.register(razorpayWebhookRoutes, { billing: services.billing });
      await v1.register(accountRoutes, {
        auth: services.auth,
        companies: services.companies,
        reviews: services.reviews,
        leads: services.leads,
      });
      await v1.register(companyRoutes, { companies: services.companies, auth: services.auth });
      await v1.register(companySearchRoutes, { search: services.companySearch });
      await v1.register(projectMatchRoutes, { match: services.projectMatch });
      await v1.register(cardInsightsRoutes, { insights: services.cardInsights });
      await v1.register(relatedPostsRoutes, { related: services.relatedPosts });
      await v1.register(homeShowcaseRoutes, { showcase: services.homeShowcase });
      await v1.register(homeCategoriesRoutes, { categories: services.homeCategories });
      await v1.register(reviewRoutes, { reviews: services.reviews, reports: services.reports, auth: services.auth, ipSalt: env.IP_HASH_SALT });
      await v1.register(checkoutReminderRoutes, { reminders: services.checkoutReminders });
      await v1.register(paymentActivityRoutes, { activity: services.paymentActivity, auth: services.auth });
      await v1.register(companyJourneyRoutes, { auth: services.auth });
      await v1.register(briefAccessRoutes, { access: services.briefAccess, companies: services.companies, auth: services.auth });
      await v1.register(leadRoutes, { leads: services.leads, auth: services.auth, ipSalt: env.IP_HASH_SALT });
      await v1.register(blogRoutes, { blog: services.blog });
      await v1.register(blogReadRoutes, { stats: services.blogStats });
      await v1.register(blogImageRoutes, { images: services.blogImages });
      await v1.register(companyPostRoutes, { posts: services.companyPosts, auth: services.auth });
      await v1.register(siteRoutes, { site: services.site });
      await v1.register(seoRoutes, { seo: services.seo });
      await v1.register(seoStatesRoutes, { states: services.seoStates });
      await v1.register(awardRoutes, { awards: services.awards });
      await v1.register(messageRoutes, { messages: services.messages, auth: services.auth });
      await v1.register(shortlistRoutes, { shortlist: services.shortlist, auth: services.auth });
      await v1.register(uploadRoutes, { uploads: services.uploads, auth: services.auth });
      await v1.register(trackRoutes, { stats: services.companyStats, journey: services.journey });
      await v1.register(companyAnalyticsRoutes, { stats: services.companyStats, companies: services.companies, auth: services.auth });
      await v1.register(companyInviteRoutes, { invites: services.companyInvites });
      await v1.register(inviteReplyWebhookRoutes, { replies: services.inviteReplies });
      await v1.register(personalLinkRoutes);
      await v1.register(reviewInviteRoutes, { invites: services.invites, companies: services.companies, auth: services.auth });
      await v1.register(contactRoutes, { notify: services.notify, ipSalt: env.IP_HASH_SALT });
      await v1.register(sponsoredRoutes, { sponsorships: services.sponsorships });
      await v1.register(sponsorshipRoutes, { sponsorships: services.sponsorships, auth: services.auth });
      await v1.register(publicCompanyDetailsRoutes, { details: services.companyDetails });
      await v1.register(companyDetailsRoutes, { details: services.companyDetails, companies: services.companies, auth: services.auth });
      await v1.register(portfolioEditRoutes, { portfolioEdit: services.portfolioEdit, companies: services.companies, auth: services.auth });
      await v1.register(projectBriefRoutes, { briefs: services.briefs, auth: services.auth, ipSalt: env.IP_HASH_SALT });
      await v1.register(reviewDraftRoutes, { auth: services.auth });
      await v1.register(publicVendorToolsRoutes, { tools: services.vendorTools });
      await v1.register(vendorToolsRoutes, { tools: services.vendorTools, auth: services.auth });
      await v1.register(adminApi, {
        prefix: '/admin',
        apiKey: env.ADMIN_API_KEY,
        previewSecret: env.WEBSITE_REVALIDATE_SECRET,
        websiteUrl: env.WEBSITE_URL,
        auth: services.auth,
        companies: services.companies,
        reviews: services.reviews,
        leads: services.leads,
        claims: services.claims,
        billing: services.billing,
        sponsorships: services.sponsorships,
        blog: services.blog,
        blogStats: services.blogStats,
        blogImages: services.blogImages,
        companyPosts: services.companyPosts,
        team: services.team,
        reports: services.reports,
        site: services.site,
        categories: services.categories,
        companyImports: services.companyImports,
        companyInvites: services.companyInvites,
        inviteReplies: services.inviteReplies,
        homeShowcase: services.homeShowcase,
        journey: services.journey,
        paymentActivity: services.paymentActivity,
      });
    },
    { prefix: '/v1' },
  );

  return app;
}
