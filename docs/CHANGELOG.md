# Change log

Newest first. Each step shipped as one pull request and can be undone with `git revert -m 1 <merge commit>` (find it with
`git log --merges --oneline`). Database migrations have no automatic down step: see "Rolling back a migration" below.

## Step 9, part 2: Cloud Run + Neon deploy script, runbook and log format
`deploy/cloud-run/deploy.sh` (dry run unless `--apply`; tested against a fake `gcloud` only), two Cloud Build configs,
[deploy-cloud-run.md](deploy-cloud-run.md), and `LOG_FORMAT=gcp` so Cloud Logging shows severity and message. Not run against
real Google Cloud or Neon. Migration: none.

## Step 10: docs (PR #11)
README rewritten (status, architecture diagram, screenshots), this change log, [CSV export rollback](csv-export-rollback.md),
[personal data note](data-protection.md), `DB_POOL_MAX` added to `.env.example`. No code or schema change.

## Step 9, part 1: container images (PR #10)
`Dockerfile.api` (also builds a separate one-shot migration image with `--target migrate`) and `Dockerfile.web`. Host-neutral.
Deploy config and monitoring are **not** done: they wait on the choice of host.

## Step 8: tests, coverage, browser test, CI (PR #9)
Coverage reports with floors just under the measured baseline, new tests for the error handler, background jobs and AI config,
a Playwright flow (sign in, filter, export), and a GitHub Actions workflow running all of it.

## Step 7: AI assistant (PR #8)
Daily summary and order-reply drafts for staff, behind the store owner's subscription. Drafts are never sent automatically.
Migration: none.

## Step 6: Stripe and the shipped-order email (PR #7)
Subscriptions via Stripe Checkout and the customer portal, webhook handling, owner-based gating, a `notifications` outbox and
a Resend sender. Migrations: `20261215120000_subscription_cancel_at`, `20261215140000_notifications_outbox`.

## Step 5: WooCommerce sync (PR #6)
Webhooks plus a background reconcile job and a Sync now button; per-store encrypted credentials.
Migration: `20261215010010_woo_rest_credentials`.

## Step 4: query performance (PR #5)
Indexes for the orders list, search and foreign keys, and a keyset-pagination fix. Numbers in [performance.md](performance.md).
Migration: `20261214225541_performance_indexes`.

## Step 3: orders dashboard and CSV export (PR #3)
Orders list with filters (search, status, date range in the store's timezone), keyset paging and a streamed CSV export.
Rollback notes: [csv-export-rollback.md](csv-export-rollback.md). Migration: none.

## Step 2: auth and tenant isolation (PR #4)
Login with an HttpOnly cookie session, OWNER and STAFF roles, per-store membership checks, rate limits, CORS and Origin checks.
Migrations: `20261214180933_add_token_version`, `20261214224359_customer_store_id_immutable`.

## Step 1: foundation (PR #1)
pnpm monorepo, Postgres 18 schema, a deterministic 50,000-order seed with safety guards, API skeleton, web placeholder.
Migration: `20261212015646_init`.

## Rolling back a migration
Prisma does not generate down migrations. For local data, `pnpm db:nuke` then `pnpm db:migrate` and `pnpm db:seed` rebuilds
everything. For a database you cannot wipe, write the reverse SQL by hand, test it on a copy first, and record it as a new
migration rather than editing an applied one.
