# Deploying the demo: Google Cloud Run + Neon (about $0)

A cheap way to put Boxtopus online as a **portfolio demo** (a few visitors, fake data). Chosen from the scout in
`docs/plans/` (local only) on 2026-12-15. **Nothing here has been run against real Google Cloud or Neon.** The deploy script
is tested against a fake `gcloud` only. Expect to fix small things the first time, and read the "Risks" section before
sending a link to anyone.

Cost: Cloud Run's free tier (needs a card on a billing account) and Neon Free (1 GB storage, 100 compute-hours a month, suspends
after 5 idle minutes). The seeded database is about 77 MB. Check both providers' pricing pages the day you deploy; free tiers
changed several times in 2026.

## What runs where

```mermaid
flowchart LR
  V[Visitor] --> W["Cloud Run: boxtopus-web (Next.js)"]
  W -->|"/api/* forwarded"| A["Cloud Run: boxtopus-api (Express)"]
  A --> N[(Neon Postgres)]
```

Both services are limited to **one instance** (`--max-instances 1`): the API's rate limiter lives in memory, and it is also your
spending cap. Stripe, Resend, AI and WooCommerce sync are left **off** (their settings are simply not set).

## One-time setup (you, in a browser or terminal)

1. **Google Cloud:** create a project, attach a billing account, install the `gcloud` CLI and run `gcloud auth login`.
   Use one of the free-tier regions: `us-central1`, `us-east1` or `us-west1`. In Billing, add a budget alert (it only warns;
   `--max-instances 1` is the real cap).
2. **Neon:** create a project and a database named exactly **`boxtopus`** (the seed refuses any other name). Copy the **direct
   (unpooled)** connection string, which ends in `?sslmode=require`. Avoid the pooled one (`-pooler`) until you have tested
   Prisma with it.
3. **Secrets** (values never go in the script or in git). Replace the angle-bracket parts:

   ```bash
   printf '%s' '<the Neon direct connection string>' | gcloud secrets create boxtopus-database-url --data-file=- --project <PROJECT_ID>
   openssl rand -base64 48 | tr -d '\n' | gcloud secrets create boxtopus-jwt-secret --data-file=- --project <PROJECT_ID>
   openssl rand -base64 32 | tr -d '\n' | gcloud secrets create boxtopus-secrets-key --data-file=- --project <PROJECT_ID>
   ```

   Those two `openssl` commands generate fresh random values; do not reuse the placeholders from `.env.example` (production refuses them).

## Deploy

Always look first. The script prints what it would do and changes nothing:

```bash
PROJECT_ID=<PROJECT_ID> deploy/cloud-run/deploy.sh
```

When the plan looks right, run it for real:

```bash
PROJECT_ID=<PROJECT_ID> deploy/cloud-run/deploy.sh --apply
```

It enables the APIs, builds the images in Cloud Build (so they are `linux/amd64` even from an Apple Silicon Mac), runs the
migrations as a one-shot job that must succeed, deploys the API, **checks Cloud Run gave the address it predicted**, then builds
and deploys the web app with that API address baked in. It stops with a message if the secrets are missing or an address differs.
`.env` is git-ignored, so Cloud Build never receives it.

## Seed the demo data (from your laptop, on purpose)

The script never seeds. The seed is destructive, so it only runs when you set the guard variable **in your own shell** (never on
a host) and point it at Neon:

```bash
DATABASE_URL='<the Neon direct connection string>' ALLOW_DESTRUCTIVE_SEED=1 pnpm db:seed
```

The seed creates fictional accounts. The public demo only permits the Tidepool Tees staff session.
The demo deploy sets DEMO_LOGIN=1 on both services. Use only with a separate seeded database. The API accepts demo sessions for the single Tidepool Tees staff account and blocks operational routes and CSV export. Set DEMO_LOGIN=0 on both services for normal sign-in with a separate unseeded database.
**Anyone who has the link can sign in as those users.** That is fine for fake data, and useful for a client click-through, but
do not point real WooCommerce credentials at the demo.

## Smoke test

```bash
curl -s https://<api-address>/health/ready      # {"ok":true,"db":"up"}  (the first call may take a few seconds: cold start)
curl -s https://<web-address>/api/health/ready  # the same, through the web app
```

Then open `<web-address>/login`, sign in, filter the orders and download the CSV. The script prints both addresses.

## Monitoring (all free, all optional)

- **Logs:** the API runs with `LOG_FORMAT=gcp`, so Cloud Logging shows the right severity and message. Useful filter:
  `resource.type="cloud_run_revision" severity>=WARNING`. Every request line has a request id (also returned to the caller as
  `X-Request-Id`); passwords, cookies and auth headers are redacted.
- **Uptime check:** in Cloud Monitoring, add an uptime check on `https://<api-address>/health/live` every 5 minutes. Note this
  wakes the API, and each wake can wake Neon when the API next queries it. For a demo, leave it off unless you want alerts.
- **Alert:** an alert policy on Cloud Run request count with 5xx responses above 0 for 5 minutes, sent to your email.
- `/health/live` never touches the database; `/health/ready` does and answers 503 while shutting down or if the database is down.

## Rolling back

- **A bad release:** Cloud Run keeps old revisions. List them with `gcloud run revisions list --service boxtopus-api --region <REGION>`,
  then send all traffic back: `gcloud run services update-traffic boxtopus-api --to-revisions <OLD_REVISION>=100 --region <REGION>`.
  The web app is the same with `boxtopus-web`.
- **A bad migration:** Prisma has no automatic down step. Roll the code back first, then write the reverse SQL by hand and test it
  on a copy (Neon can branch the database for that).
- **Take it all down:** `gcloud run services delete boxtopus-web --region <REGION>`, the same for `boxtopus-api`, and delete the Neon
  project. Deleting the project stops all charges.

## Risks to check before sending anyone the link

- **Cold starts:** a visit after a quiet period waits for Cloud Run to start the container and Neon to wake. I did not measure the
  Next.js cold start. If it is too slow for a client, the paid always-on options (Fly.io about $4 to $6 a month, or a 2 GB Hetzner
  server) are in the scout report.
- **Rate limits and client IPs:** `TRUST_PROXY_HOPS` is `0` by default, so the API may see Google's address instead of the visitor's.
  Failed-login throttling is per IP and email, so a shared address could lock the demo logins for everyone after a few failures.
  Test it (several wrong passwords, then check the API log lines) before relying on the value. The script reads `TRUST_PROXY_HOPS`
  from your shell if you need to change it.
- **Cookies:** production cookies are `Secure` and `__Host-` prefixed, so login only works over https. Cloud Run is https, but
  test signing in from a fresh browser.
- **Public API address:** the API is reachable by anyone who finds it. Authentication and tenant checks are what protect it.
- **Neon and Prisma:** the direct connection string is recommended; the pooled one is untested here.
- **Free-tier terms:** re-check Cloud Run's free-tier regions and Neon's limits the day before you share the link.
