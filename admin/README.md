# Accelfied Admin

The admin panel for Accelfied. It is a separate Next.js app that lives in this repository and talks to the API from its own server.

Admins moderate listings, reviews and review reports, hand listings to their real owners, check Verified plan details (GSTIN, PAN, registration), look up any company or person, write the blog, run the home page and site settings, see charts, download reports, and give team members their own logins with only the sections they need. All dates are shown in IST.

## Run locally

```bash
cd admin
cp .env.example .env.local   # fill in the values below
npm ci
npm run dev                  # http://localhost:3100
```

| Variable | What it is |
| --- | --- |
| `API_URL` | Address of the Accelfied API |
| `ADMIN_API_KEY` | Same value as the API's `ADMIN_API_KEY`. Used only on this server, never sent to the browser |
| `ADMIN_EMAILS` | Comma separated owner emails. Owners can do everything, including managing the team |
| `WEBSITE_URL` | Public website, for "View on site" links |

## Who can sign in

Everyone signs in with their normal Accelfied email and password.

- **Owners** are the emails in `ADMIN_EMAILS`.
- **Team members** are added by an owner on the Team page with a role (Admin, Moderator, Finance, Content editor, Support or Custom) and a set of sections. They see only those sections in the menu; any other page or download sends them back to the overview. Disabling a member stops their access on the next page they open.

The panel keeps the API session in an httpOnly, same-site cookie and checks the account and its access again on every page. Every change is sent to the API with the admin's email and written to the activity log (kept two years).

## Pages

| Section | Page | What it does |
| --- | --- | --- |
| Dashboard | Overview | Work waiting in each queue the admin can open, 30-day charts, revenue and live totals |
| | Charts | New accounts, listings, reviews, briefs and revenue over 7 days to 12 months, plus breakdowns by service, country, rating and account type |
| Moderation | Listings, Reviews, Ownership claims, Verified checks | Approve or reject, with reasons where the company sees them |
| | Review reports | Reports sent from the website. Taking a review down closes every open report on it |
| Directory | All companies | Search and filter; each company page shows owner, reviews, briefs, plan, invoices, claims, blog posts and admin history |
| | Users | Search by email or name; suspend or activate. Suspending signs the person out everywhere |
| | Client briefs | Briefs and quote requests from clients |
| Money | Payments | Every Razorpay payment with its GST invoice number |
| | Plan and Razorpay | Plan price with GST, whether keys and webhook are set (key masked), seller details on invoices |
| Content | Blog | Articles, company features and personal interviews, with a Markdown editor and preview. Company posts show on that company's profile |
| | Services | Add, rename, reorder, mark popular or hide services |
| | Featured companies | Pick and order up to 12 live companies for the home page |
| | Site settings | Announcement bar, footer contact details, search engine titles for main pages |
| Admin | Reports | Download any list as Excel, CSV or PDF for a date range in IST |
| | Team | Add people, set roles and sections, disable or remove them |
| | Activity log | Who changed what and when, filterable by admin |

## Reports

Reports page through `GET /v1/admin/export/:type` by id, 2,000 rows at a time, so large exports never skip through the collection. CSV is streamed (up to 500,000 rows) with a byte-order mark for Excel and formula-safe cells; Excel is written with a streaming workbook (up to 200,000 rows); PDF is a landscape table of the first 2,000 rows. Times in every file are IST.
