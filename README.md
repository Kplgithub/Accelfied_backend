# Accelfied API

Backend for the Accelfied directory: service categories, company listings, client reviews and quote requests.

Stack: Node.js 22, TypeScript, Fastify 5, MongoDB (Mongoose 9), optional Redis.

## Run locally

```bash
cp .env.example .env          # then edit values
npm install
npm run seed:categories       # loads the starting service taxonomy (safe to re-run)
npm run dev                   # http://localhost:4000
```

`npm test` runs the API tests against a real MongoDB. Set `MONGO_URI_TEST` to a disposable database (it is dropped on every run); the default is `mongodb://127.0.0.1:27017/accelfied_test`.

## API (v1)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness and MongoDB status |
| GET | `/v1/categories` | All services, grouped |
| GET | `/v1/categories/:slug` | One service |
| GET | `/v1/companies` | Directory search. Filters: `service`, `country`, `city`, `budget`, `hourlyRate`, `teamSize`, `industry`, `minRating`, `verified`, `q`, `sort`, `page`, `limit` |
| GET | `/v1/companies/facets/countries` | Countries with listed companies, optional `service` |
| GET | `/v1/companies/sitemap` | Published profile slugs for the website sitemap |
| GET | `/v1/companies/:slug` | Public company profile |
| GET | `/v1/companies/:slug/reviews` | Published reviews: `rating`, `service`, `sort`, `page`, `limit` |
| GET | `/v1/stats` | Count of published companies and reviews |
| GET | `/v1/reviews/recent` | Latest published reviews across companies, `limit` up to 12 |
| GET | `/v1/seo/sitemap/companies` | Published profile slugs for the website sitemap, 40,000 per `page` (from 0), with `total` |
| GET | `/v1/seo/places` | Every service offered per country and per city by published companies, with company count, review count and review-weighted rating. Feeds the website's location landing pages and sitemap |
| POST | `/v1/companies/applications` | Signed in. A company asks to be listed (starts as `pending`) |
| POST | `/v1/reviews` | Signed in. A client reviews a company (starts as `pending`) |
| POST | `/v1/leads` | Signed in. A client asks for a quote |

`sort=recommended` lists Verified companies first, then by Bayesian rating. Admin approval (`PATCH /v1/admin/companies/:id {status: "published"}`) puts a listing live; the Verified badge is set separately (`verified: true`), for companies on the paid Verified plan.

### Accounts

Signed-in requests send `Authorization: Bearer <token>`. The token comes from register or login; only its SHA-256 hash is stored.

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/v1/auth/register` | `firstName`, `lastName`, `email`, `password`, `accountType` (`client` hires, `provider` gets listed) |
| POST | `/v1/auth/login` | `email`, `password`, `remember` (30 day session instead of 1 day) |
| POST | `/v1/auth/logout` | Ends the current session |
| GET, PATCH | `/v1/auth/me` | The signed-in account; PATCH changes the name |
| POST | `/v1/auth/change-password` | Ends every other session |
| POST | `/v1/auth/forgot-password` | Emails a reset link valid for one hour. Always returns 204 |
| POST | `/v1/auth/reset-password` | `token`, `password`. Ends every session |
| GET | `/v1/auth/oauth/providers` | Which of Google and LinkedIn sign-in are set up |
| GET | `/v1/auth/oauth/:provider/start` | `redirectUri`, `accountType`, `next`. Returns the provider's sign-in URL |
| POST | `/v1/auth/oauth/:provider/finish` | `code`, `state` from the provider. Signs in, linking by confirmed email or creating the account |
| POST | `/v1/companies/:slug/claims` | The real owner asks to manage a listed company. The work email must be on the company's website domain |
| GET | `/v1/me/claims` | This account's claims and their status |
| GET, PATCH | `/v1/me/company` | The listing this account manages |
| POST, DELETE | `/v1/me/company/portfolio[/:id]` | Portfolio items on that listing |
| GET | `/v1/me/company/reviews`, `/v1/me/company/leads` | Reviews and quote requests the listing received |
| GET | `/v1/me/reviews`, `/v1/me/leads` | Reviews and quote requests this account sent |

Passwords are hashed with scrypt. After 10 failed logins an email is paused for 15 minutes. Emails are sent through SMTP when `MAIL_DRIVER=smtp`; otherwise they are written to the log (`src/lib/mailer.ts`).

Admin moderation (header `x-admin-key`): `GET /v1/admin/companies|reviews|leads|claims?status=` and `PATCH /v1/admin/companies/:id` (publish, verify), `PATCH /v1/admin/reviews/:id`, `PATCH /v1/admin/claims/:id` (`approved` moves the listing to the claimant).

### Email, messages and company tools

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/v1/auth/verify-email` | `token` from the confirmation email sent on sign up |
| POST | `/v1/auth/resend-verification` | Signed in. Sends a new confirmation link (once a minute) |
| POST | `/v1/claims/confirm` | `token` from the email sent to the claimant's work email. Moves the claim to our team |
| GET | `/v1/me/conversations?as=client\|company` | Inbox for either side |
| GET | `/v1/me/conversations/unread` | Unread counts per side |
| POST | `/v1/me/conversations` | Client writes to a company (`companySlug`, `body`). Reuses their conversation |
| GET | `/v1/me/conversations/:id` | Messages, newest 50 (`before` pages back). Marks them read |
| POST | `/v1/me/conversations/:id/messages` | Reply (`body`) |
| GET, PUT, DELETE | `/v1/me/shortlist[/:slug]`, `/v1/me/shortlist/slugs` | Saved companies |
| POST, DELETE | `/v1/me/company/team[/:id]` | Team members on the profile. `PATCH /v1/me/company` also takes `socials` |
| POST | `/v1/me/uploads?kind=logo\|portfolio\|team` | Multipart `file`. Re-encoded to WebP and resized. Returns `url` |
| POST | `/v1/track` | Public. Browser events: list `impressions` (with position), profile `view`, `website` click |
| GET | `/v1/me/company/analytics?days=7\|30\|90` | Totals, IST daily series and per page position for the owner's company |
| GET, POST | `/v1/me/company/review-invites` | Company emails past clients a review link (30 a day; reminder after 7 days, 3 emails at most) |
| GET | `/v1/review-invites/:token` | Public. Who an invite link is for |
| POST | `/v1/contact` | Public contact form. Admin: `GET/PATCH /v1/admin/contact-messages` |

Emails (password reset, email confirmation, claim confirmation, listing approved or rejected, review published, new review, new brief, new message, review invite, contact form) go through a background queue with three tries. `MAIL_DRIVER=smtp` turns real sending on; see `.env.example`.

### Verified plan (Razorpay)

$6 a month or $59 a year, GST included, charged in US dollars by a Razorpay subscription (cards; needs International Payments on in Razorpay). The Verified badge turns on only while the subscription is paid **and** an admin has approved the company's verification details, and turns off when payments stop (`halted`, `cancelled`, `completed`, `expired`).

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/v1/me/billing` | Plan, price, subscription, verification and invoices for the signed-in owner's company |
| POST | `/v1/me/billing/subscribe` | Starts (or reuses an unpaid) subscription. Returns the `subscriptionId` and `keyId` for Razorpay Checkout |
| POST | `/v1/me/billing/confirm` | `razorpay_payment_id`, `razorpay_subscription_id`, `razorpay_signature` from Checkout. Checks the signature and records the first invoice |
| POST | `/v1/me/billing/cancel` | Stops renewal at the end of the paid month |
| POST | `/v1/me/billing/verification` | `legalName`, `gstin` (optional), `registrationNumber`, `pan`, `address`. Only while paying |
| GET | `/v1/me/billing/invoices/:id` | One GST invoice with seller details |
| POST | `/v1/webhooks/razorpay` | Razorpay webhook, signed with `RAZORPAY_WEBHOOK_SECRET` |

Admin: `GET /v1/admin/verifications?status=pending` and `PATCH /v1/admin/verifications/:id` (`status: approved|rejected`, `note`).

Invoices are numbered per Indian financial year (`AF/2026-27/00001`). GST is CGST + SGST at 9% each when the buyer's GSTIN is in the seller's state, otherwise IGST at 18%. In the Razorpay dashboard, point a webhook at `<API_URL>/v1/webhooks/razorpay` with the `subscription.*` events.

### Admin panel

The admin panel is a separate Next.js app in [`admin/`](admin/README.md). It calls the `/v1/admin` routes from its server with `ADMIN_API_KEY`, and lets in only the Accelfied accounts listed in its `ADMIN_EMAILS`. `GET /v1/admin/overview` gives queue sizes and this month's revenue; `GET /v1/admin/payments` lists every payment.

## Data rules

- Ratings shown anywhere come only from **published** reviews. A company's `rating` and `rankScore` are recomputed from its reviews every time a review is published or rejected; nothing writes them by hand.
- New companies and reviews are hidden until a moderator approves them.
- Reviewer email, IP hash, company contact and applicant details are never returned by public endpoints.
- All timestamps are stored in UTC. The website shows them in IST.

## Built to scale

- **Stateless API.** Any number of instances can run behind a load balancer. Rate limits and caches move to Redis when `REDIS_URL` is set, so limits hold across instances.
- **Indexes match queries.** Service and country both live in arrays, which MongoDB cannot combine in one compound index, so each company stores `searchKeys` (`s:<service>`, `c:<country>`, `sc:<service>:<country>`). Every directory query is `status + searchKeys + sort`, which is served by one index with no in-memory sort.
- **Caching.** Lists, profiles, facets and stats are cached in Redis with short TTLs. Writes bump a version key, which invalidates every cached list at once without scanning keys. Responses also send `Cache-Control` so a CDN can absorb read traffic.
- **Bounded work per request.** Page size is capped at 50 and pages at 100. Bodies are capped at 256 KB, and requests time out after 15 seconds.
- **Path to sharding.** Reviews are always read by `companyId`, so `{ companyId: "hashed" }` is a natural shard key; companies can shard on `_id` and use the same indexes.
- **Indexes are not built on boot in production.** Run `npm run db:indexes` during deploys.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Start with reload |
| `npm run build` / `npm start` | Compile to `dist/` and run |
| `npm run typecheck` | Type check |
| `npm test` | API tests |
| `npm run seed:categories` | Insert missing services |
| `npm run db:indexes` | Create or update MongoDB indexes |

#### Admin console API

All under `/v1/admin` with `x-admin-key`. Changes carry `x-admin-actor` (the admin's email) and are written to the audit log.

- Team: `GET|POST /team`, `PATCH|DELETE /team/:id`, `GET /team/lookup?email=`, `GET /activity?actor=&target=`
- People and companies: `GET /users?q=&type=&status=`, `GET|PATCH /users/:id`, `GET /companies/search?q=&status=&verified=`, `GET /companies/:id`
- Charts and reports: `GET /analytics?days=` (IST days, months beyond 90 days), `GET /export/:type?from=&to=&after=&limit=`
- Content: `GET|POST /blog`, `GET|PATCH|DELETE /blog/:id`, `GET|POST /categories`, `PATCH /categories/:slug`, `GET|PUT /featured`, `GET|PUT /settings/site`, `GET /settings/billing`
- Review reports: `GET /review-reports?status=`, `PATCH /review-reports/:id` (`upheld` takes the review down)

Public: `GET /v1/blog`, `/v1/blog/:slug`, `/v1/blog/sitemap`, `GET /v1/site`, `GET /v1/companies/featured`, `POST /v1/reviews/:id/report` (signed in).
