# Accelfied Admin

The admin panel for Accelfied. It is a separate Next.js app that lives in this repository and talks to the API from its own server.

Admins approve listings and reviews, hand listings to their real owners, check Verified plan details (GSTIN, PAN, registration), and see client briefs and Razorpay payments. All dates are shown in IST.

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
| `ADMIN_EMAILS` | Comma separated emails allowed in. Each person signs in with their normal Accelfied account |
| `WEBSITE_URL` | Public website, for "View on site" links |

## How sign-in works

An admin logs in with their Accelfied email and password. The panel accepts only emails in `ADMIN_EMAILS`, keeps the API session in an httpOnly, same-site cookie, and checks the account and the allow list again on every page. Logging out ends the API session too.

## Pages

| Page | What the admin does |
| --- | --- |
| Overview | Counts of everything waiting, Verified plan revenue this month, live totals |
| Listings | Approve (goes live without the badge), reject, pause, put live again |
| Reviews | Publish, reject, take down. Ratings use published reviews only |
| Ownership claims | Approve to move the listing to the claimant, or reject with a reason they see |
| Verified checks | Check GSTIN, PAN and address of paying companies; approving shows the badge while the plan is paid |
| Client briefs | Briefs and quote requests from clients |
| Payments | Every Razorpay payment with its GST invoice number |
