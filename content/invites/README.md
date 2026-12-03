# Daily company invites

Each file `YYYY-MM-DD.csv` is one day's list of India IT companies to invite to Accelfied.
Columns: `company,website,city,service` (city is used for the prepared profile when the website names none; service is only for our records).

Adding a new list file on `main` or a `claude/*` branch runs `.github/workflows/send-invites.yml`:

1. The runner visits each company's own website (home page, then contact and about pages) and picks
   a public inbox such as info@ or sales@ (`scripts/invite-emails.mjs`). Companies without a
   public email are left out.
2. On the server, `scripts/send-invites.mjs` skips companies that already manage a listing,
   companies invited before (by website or email) and emails that have an account, then adds up to
   300 invites. Today, and the days their follow-ups land on (day 3 and day 10), each stay within the
   daily email budget, counting the emails already planned for those days (repository variable
   `INVITE_DAILY_BUDGET`; default 420 when the Mailjet keys are in the server `.env`, for Brevo 300 +
   Mailjet 200 a day, else 250 for Brevo alone; the rest is kept for sign-in codes and other site mail).
3. The server's invite worker sends the first email within 5 minutes, and follow-ups after 3 and 7
   more days. Follow-ups stop when the company signs up, claims its listing or unsubscribes.
4. Ready profiles (on unless the repository variable `INVITE_PREPARE_PROFILES` is `false`): before the
   first email the server reads the company's website, publishes a profile right away (like a bulk
   import) and makes an account with no password as its owner. Each email carries a set-password link
   (30 days; "Forgot password" works after that). Setting the password, or signing in with Google or
   LinkedIn with that email, stops the emails. On unsubscribe or an admin Stop before that, the account
   is deleted and the profile stays as an unclaimed listing. Companies already listed get the claim email.

Lists hold only public company names and websites. Never commit email addresses here: the
repository is public. Files are used once; editing an old list does not send anything.
Put about 180 companies in a list: in the Jaipur list only 514 of 818 company sites showed a public email.
