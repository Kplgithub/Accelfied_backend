import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import mongoose from 'mongoose';
import type { Env } from './config/env.js';
import { Cache } from './lib/cache.js';
import { HttpError } from './lib/errors.js';
import { LogMailer, type Mailer } from './lib/mailer.js';
import { WebsiteNotifier } from './lib/website.js';
import { accountRoutes } from './modules/account/account.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { OAuthService, type OAuthClient, type OAuthProvider } from './modules/auth/oauth.service.js';
import { billingRoutes, razorpayWebhookRoutes } from './modules/billing/billing.routes.js';
import { BillingService, type Seller } from './modules/billing/billing.service.js';
import { RazorpayClient, type RazorpayConfig } from './modules/billing/razorpay.js';
import { claimRoutes } from './modules/claims/claim.routes.js';
import { ClaimService } from './modules/claims/claim.service.js';
import { adminApi } from './modules/admin/admin.plugin.js';
import { blogRoutes } from './modules/blog/blog.routes.js';
import { BlogService } from './modules/blog/blog.service.js';
import { blogReadRoutes } from './modules/blog-stats/blog-stats.routes.js';
import { BlogStatsService } from './modules/blog-stats/blog-stats.service.js';
import { BlogImageService } from './modules/blog-images/blog-image.service.js';
import { blogImageRoutes } from './modules/blog-images/blog-image.routes.js';
import { TeamService } from './modules/team/team.service.js';
import { ReviewReportService } from './modules/reviews/review-report.service.js';
import { seoRoutes } from './modules/seo/seo.routes.js';
import { SeoService } from './modules/seo/seo.service.js';
import { siteRoutes } from './modules/site/site.routes.js';
import { SiteService } from './modules/site/site.service.js';
import { categoryRoutes } from './modules/categories/category.routes.js';
import { CategoryService } from './modules/categories/category.service.js';
import { companyRoutes } from './modules/companies/company.routes.js';
import { CompanyService } from './modules/companies/company.service.js';
import { leadRoutes } from './modules/leads/lead.routes.js';
import { LeadService } from './modules/leads/lead.service.js';
import { reviewRoutes } from './modules/reviews/review.routes.js';
import { ReviewService } from './modules/reviews/review.service.js';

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
  team: TeamService;
  reports: ReviewReportService;
  site: SiteService;
  seo: SeoService;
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
  /** Where background jobs report failures. */
  log?: (message: string, error: unknown) => void;
}

export function createServices(cache: Cache, options: ServiceOptions = {}): Services {
  const website = options.website ?? new WebsiteNotifier(undefined, undefined);
  const auth = new AuthService(cache, options.mailer ?? new LogMailer(), options.websiteUrl ?? 'http://localhost:3000');
  const categories = new CategoryService(cache, website);
  const companies = new CompanyService(cache, categories, website);
  const reviews = new ReviewService(cache, companies, categories);
  const leads = new LeadService(companies, categories);
  const oauth = new OAuthService(options.oauthClients ?? {}, options.oauthFetch);
  const claims = new ClaimService(companies);
  const razorpay = options.razorpay ? new RazorpayClient(options.razorpay, options.razorpayFetch) : null;
  const billing = new BillingService(companies, razorpay, options.seller ?? { legalName: 'Accelfied', gstin: '', address: '' }, options.razorpay?.planId);
  const blog = new BlogService(cache, website);
  const blogStats = new BlogStatsService(options.log);
  const blogImages = new BlogImageService(options.websiteUrl ?? 'http://localhost:3000');
  const team = new TeamService();
  const reports = new ReviewReportService(reviews);
  const site = new SiteService(cache, website);
  const seo = new SeoService(cache);
  return { cache, auth, oauth, claims, billing, categories, companies, reviews, leads, blog, blogStats, blogImages, team, reports, site, seo };
}

export interface BuildOptions {
  /** Disable only in tests that send many requests from one address. */
  rateLimit?: boolean;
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
  await app.register(cors, { origin: env.CORS_ORIGINS, methods: ['GET', 'POST', 'PATCH', 'DELETE'] });
  if (options.rateLimit !== false) {
    await app.register(rateLimit, {
      global: true,
      max: 300,
      timeWindow: '1 minute',
      // A Redis outage must not take the API down with it.
      skipOnError: true,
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

  // Write buffered blog read counts before the process exits.
  app.addHook('onClose', async () => services.blogStats.close());

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'NOT_FOUND', message: 'Route not found' }));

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
      await v1.register(billingRoutes, { billing: services.billing, auth: services.auth });
      await v1.register(razorpayWebhookRoutes, { billing: services.billing });
      await v1.register(accountRoutes, {
        auth: services.auth,
        companies: services.companies,
        reviews: services.reviews,
        leads: services.leads,
      });
      await v1.register(companyRoutes, { companies: services.companies, auth: services.auth });
      await v1.register(reviewRoutes, { reviews: services.reviews, reports: services.reports, auth: services.auth, ipSalt: env.IP_HASH_SALT });
      await v1.register(leadRoutes, { leads: services.leads, auth: services.auth, ipSalt: env.IP_HASH_SALT });
      await v1.register(blogRoutes, { blog: services.blog });
      await v1.register(blogReadRoutes, { stats: services.blogStats });
      await v1.register(blogImageRoutes, { images: services.blogImages });
      await v1.register(siteRoutes, { site: services.site });
      await v1.register(seoRoutes, { seo: services.seo });
      await v1.register(adminApi, {
        prefix: '/admin',
        apiKey: env.ADMIN_API_KEY,
        auth: services.auth,
        companies: services.companies,
        reviews: services.reviews,
        leads: services.leads,
        claims: services.claims,
        billing: services.billing,
        blog: services.blog,
        blogStats: services.blogStats,
        blogImages: services.blogImages,
        team: services.team,
        reports: services.reports,
        site: services.site,
        categories: services.categories,
      });
    },
    { prefix: '/v1' },
  );

  return app;
}
