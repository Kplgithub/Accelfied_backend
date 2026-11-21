# Daily company invites

Each file `YYYY-MM-DD.csv` is one day's list of India IT companies to invite to Accelfied.
Columns: `company,website,city,service` (city is used for the prepared profile when the website names none; service is only for our records).

Adding a new list file on `main` or a `claude/*` branch runs `.github/workflows/send-invites.yml`:

1. The runner visits each company's own website (home page, then contact and about pages) and picks
   a public inbox such as info@ or sales@ (`scripts/invite-emails.mjs`). Companies without a
   public email are left out.
2. On the server, `scripts/send-invites.mjs` skips companies that already manage a listing,
   companies invited before (by website or email) and emails that have an account, then adds up to
   100 invites. New invites plus follow-ups due in the next 24 hours stay within the daily email
   budget (repository variable `INVITE_DAILY_BUDGET`, default 250 for the Brevo free plan of 300/day).
3. The server's invite worker sends the first email within 5 minutes, and follow-ups after 3 and 7
   more days. Follow-ups stop when the company signs up, claims its listing or unsubscribes.
4. Prepared profiles (on unless the repository variable `INVITE_PREPARE_PROFILES` is `false`): before
   the first email the server reads the company's website and makes a hidden draft profile plus an
   account with no password. Each email carries a set-password link (30 days). The draft is never
   public and is not in the admin review queue. When the company sets its password (or signs in with
   Google or LinkedIn with that email) it goes to the review queue as pending, and an admin approves it
   as usual. On unsubscribe, an admin Stop, or no password within 30 days of the last email, the draft
   and the account are deleted. Companies that already have a listing get the normal claim email.

Lists hold only public company names and websites. Never commit email addresses here: the
repository is public. Files are used once; editing an old list does not send anything.
Put about 180 companies in a list: in the Jaipur list only 514 of 818 company sites showed a public email.
