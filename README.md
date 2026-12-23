# Boxtopus

Order-operations dashboard for small online stores: WooCommerce sync, search/filter/CSV export, Stripe subscriptions, "your order shipped" emails, and an AI assistant for daily summaries and reply drafts. Several stores, each with owners and staff, share one database and are kept apart by the API.

**[Open the live demo](https://boxtopus-web-598244505740.us-central1.run.app/login)** and choose **Open the demo**, or sign in with `owner1@boxtopus.test` / `boxtopus-local-dev`. The data is fake. The first load can take a few seconds while the server wakes up.

![The orders page filtered to On hold: orders grouped by day on the left, the selected order on the right, with its items, ship-to address and totals](docs/images/orders-filtered.png)

**Status (2026-12-23):** deployed as a demo on Google Cloud Run and Neon. Built and tested locally: auth and tenant isolation, the orders dashboard with CSV export, WooCommerce sync, Stripe subscriptions and the shipped-order email, the AI assistant, tests with coverage floors and CI, and Docker images. **Not done:** nothing has been run against real Stripe, Resend, Anthropic, Bedrock or a real WooCommerce shop. Texting (Twilio) was dropped from scope; shipping notices are email only. See [docs/CHANGELOG.md](docs/CHANGELOG.md).

## How it fits together

```mermaid
flowchart LR
  B[Browser] -->|pages| W[Next.js web app]
  W -->|"/api/* forwarded"| A[Express API]
  Woo[WooCommerce shop] -->|order webhooks| A
  Stripe -->|subscription webhooks| A
  A -->|reconcile / pull| Woo
  A -->|only process with DATABASE_URL| D[(Postgres 18)]
  A -->|"shipped emails"| R[Resend]
  A -->|"summaries and reply drafts"| M[Anthropic or Bedrock]
  A -->|checkout and portal| Stripe
```

The web app never touches the database: every read and write goes through the API, which checks the session and the store membership on each request. Orders reach the database from WooCommerce by webhook, and a background job (plus a **Sync now** button) catches anything a webhook missed.

## Prerequisites

- [nvm](https://github.com/nvm-sh/nvm) (the repo pins Node 26 in `.nvmrc`)
- [Docker](https://www.docker.com/) with Compose v2
- pnpm 12 (`npm i -g pnpm@12.28.0` under Node 26). The root `package.json` pins the version.

## Quick start

```bash
nvm use                    # Node 26
cp .env.example .env       # local config (git-ignored). Edit the password if you like.
pnpm install
pnpm db:up                 # Postgres 18 in Docker, waits until healthy
pnpm db:migrate            # applies the migrations and builds the Prisma client
pnpm db:seed               # 50,000 fake orders (about 30 seconds), then verifies them
```

Then run the two apps (separate terminals):

```bash
pnpm --filter @boxtopus/api dev    # http://localhost:4000/health/ready
pnpm --filter @boxtopus/web dev    # http://localhost:3000
```

The web app forwards `/api/*` to the API, so `http://localhost:3000/api/health/ready` also works.

Open `http://localhost:3000/login` and sign in with a seeded user (see [Local logins](#local-logins)). `/admin` is the owners-only area: it redirects to the login page when you are signed out and tells STAFF it is for owners. Access is always decided by the API; the web app's `proxy.ts` only does a quick redirect when there is no cookie at all.

## Repository layout

```
apps/api         Express 5 API. The ONLY process that talks to the database.
apps/web         Next.js frontend. Talks to the API over HTTP; never imports the db package.
packages/db      Prisma schema, migrations, generated client, seed.
docker-compose.yml   Postgres 18 (volume mounted at /var/lib/postgresql, as Postgres 18+ requires).
```

## Useful commands

| Command | What it does |
|---|---|
| `pnpm db:up` / `pnpm db:down` | Start / stop Postgres (data is kept) |
| `pnpm db:nuke` | Stop Postgres **and delete its data volume** |
| `pnpm db:migrate` | Apply migrations (`prisma migrate dev`) and rebuild the client |
| `pnpm db:seed` | Wipe and re-seed the database. Guarded: see below |
| `pnpm db:reset` | Drop everything, re-apply migrations, re-seed. Guarded |
| `pnpm typecheck` / `pnpm build` | Typecheck / build every package |
| `pnpm --filter @boxtopus/web lint` | Lint the web app |
| `pnpm --filter @boxtopus/api test` | API tests against a real Postgres (`boxtopus_test`, created automatically) |
| `pnpm --filter @boxtopus/web test` | Web unit tests |

## API security at a glance

- **Sessions:** a short-lived (15 minute) JWT in an `HttpOnly`, `SameSite=Lax` cookie; `__Host-` prefixed and `Secure` in production. Logout revokes it server-side (`users.token_version`).
- **Passwords:** argon2id via Node's built-in `crypto.argon2` (19 MiB, 2 passes). Unknown emails cost the same time as wrong passwords.
- **Tenancy:** the store always comes from `/stores/:storeId` plus a membership check; roles are read from the database on every request. A store you don't belong to looks exactly like one that doesn't exist (404).
- **CSRF and CORS:** state-changing requests from a foreign `Origin` are rejected; CORS allows only `ALLOWED_ORIGINS`.
- **Rate limits:** failed logins per IP and email, all logins per IP, and a general per-IP ceiling. Counters are in memory, so they are per API process.
- **Logs:** JSON (pino) with a request id (also returned as `X-Request-Id`); cookies, authorization headers and passwords are redacted.
- **Production refuses to boot** with the placeholder `JWT_SECRET`, without `ALLOWED_ORIGINS`, or with localhost origins. See `.env.example` for every setting.

Tests run against a separate `boxtopus_test` database: `pnpm --filter @boxtopus/api test`.

## Orders dashboard

After signing in, `/stores` lists your stores and `/stores/<id>/orders` shows that store's orders, newest first. Both OWNER and STAFF can use it.

<p>
  <img src="docs/images/orders-split-view.png" alt="Orders in light mode: the list grouped by day beside the selected order's items, ship-to address and totals" width="49%">
  <img src="docs/images/orders-split-view-dark.png" alt="The same screen in dark mode" width="49%">
</p>
<p>
  <img src="docs/images/orders-phone-list.png" alt="The orders list on a phone, with the top bar and the sync status" width="24%">
  <img src="docs/images/orders-phone-detail.png" alt="An opened order on a phone, with a Back to orders button, then its items, ship-to address and totals" width="24%">
</p>

*Screenshots are the seeded demo data (fake customers) on a local build. The top bar shows the WooCommerce sync status; it reads "Woo not connected" here because the demo store has no live shop.*

- **Top bars:** pages of one store (Orders, Sync, Assistant) share a bar with the store's tabs and the WooCommerce sync status. Your stores, Billing and Admin share a plainer account bar. Both have the logo and Sign out, and on a phone the tabs move to a second row with 44px tap targets.
- **Layout:** a split view. The list is grouped by the store's own calendar day ("Today", "Yesterday", "Sun, Nov 29"), 25 orders to a page, and on a wide screen it scrolls inside its own panel so the page stays one screen tall. The selected order sits beside it, and is kept in the URL (`?order=`), so a view can be linked. On a phone an opened order replaces the list, with a "Back to orders" button that keeps your filters and page.
- **Filters** live in the URL (so a view can be bookmarked or shared): search (`q`: order number *prefix*, or a customer name or email *containing* the text, case-insensitive), status (one or more), and a date range. Dates are whole days **in the store's own timezone**, so "Nov 1" for a Los Angeles store means Nov 1 in Los Angeles, including the 25-hour day when daylight saving ends.
- **Paging** is keyset (`nextCursor`), not page numbers (the web app asks for 25 at a time; the API's own default is 50), so it stays fast and never skips or repeats an order, even when many orders share a timestamp.
- **Export CSV** downloads exactly what the filters select, streamed in pages of 1,000 so memory stays flat however large the store is, and it stops reading from the database if you close the tab. The file is UTF-8 with a BOM (Excel reads accents correctly), money is exact decimal text from integer cents, and any cell that could be run as a spreadsheet formula (a customer typing `=HYPERLINK(...)` as their name) is neutralized with a leading apostrophe.
- API: `GET /stores/:storeId/orders`, `/orders/export.csv`, `/orders/:orderId`. The store always comes from the URL plus a membership check; another store's order id is a 404 identical to a missing one.
- Request logs record the path only, never the query string, because the search box can hold a customer's name or email.

Indexes were added after measuring: see [docs/performance.md](docs/performance.md) for the before/after numbers. The order detail pane shows the line items, the ship-to address and a subtotal-to-total breakdown (the address is shop-supplied JSON, read defensively and shown as plain text). Not built yet: write-back to WooCommerce.

## WooCommerce sync

Each store can be connected to a WooCommerce shop: orders arrive by webhook as they happen, and a background job (plus a **Sync now** button) catches up on anything a webhook missed. The store owner sets it up from the **WooCommerce sync** page; see [docs/woocommerce.md](docs/woocommerce.md) for the setup steps, how recovery works, and what has not been verified against a real shop yet.

- Needs `SECRETS_ENCRYPTION_KEY` in `.env` (32 bytes, base64; `.env.example` has a dev-only placeholder that production refuses). `WOO_SYNC_INTERVAL_MINUTES` controls the background job (default 15, `0` = off).

- API: `GET/PUT /stores/:storeId/woo` (status / connection), `POST /stores/:storeId/woo/reconcile` and `/woo/replay` (owner only), and the inbound `POST /webhooks/woocommerce/:storeId`.

### Stripe billing and the shipped notifier (Step 6)
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_PRICE_ID` in `.env` turn on `POST /webhooks/stripe` and the `/billing` routes (set all three or none; test keys are refused in production). Without them the routes do not exist. `APP_BASE_URL` (optional, defaults to the first `ALLOWED_ORIGINS` entry) is where Stripe sends owners back.
- Point a Stripe webhook endpoint at `/webhooks/stripe` for `customer.subscription.created`, `.updated`, `.deleted` and `checkout.session.completed`. Each event is signature-checked over the raw body, stored once, and then the subscription is re-fetched from Stripe and saved under a per-owner lock, so out-of-order and duplicate events converge on Stripe's current state. A failed event answers 5xx so Stripe retries it.
- `POST /billing/checkout` (store owners only) creates the Stripe customer if needed, saves it, then returns the hosted Checkout address; it answers 409 when the owner already has access. `POST /billing/portal` returns the hosted billing portal address. The portal needs a one-time setup in the Stripe Dashboard (Settings > Billing > Customer portal); until then it answers 502. The price, customer and return addresses always come from the server and the session, never from the request.
- The web app's **Billing** page (`/billing`, linked from the top bar) is where Stripe returns people after checkout or the portal. It shows the owner's status, a Subscribe or Manage billing button (owners only; the API supplies the Stripe address and the page only follows it if it is https on Stripe), and says "confirming" right after checkout because the subscription arrives by webhook a moment later.
- Paid features are gated on the STORE OWNER's subscription (`requireSubscription`, after `requireStoreMember`): staff ride on the owner's plan, `active`/`trialing`/`past_due` have access (past due shows a warning), anything else, including an unknown status, answers 402. With billing switched off no subscriptions exist, so paid features stay locked. `GET /stores/:storeId/billing` tells any member whether paid features are on, any warning, and whether they can manage billing.
- **Shipped notifier (paid feature).** When an order that was in another status becomes `SHIPPED`, the customer gets one "your order has shipped" email at the order's billing email. The decision is written to a `notifications` table in the same transaction as the order change (one row per order, ever, so replayed or repeated events cannot send twice), and a dispatcher sends from it: right after a webhook is answered, and every minute to retry. A send is claimed atomically, carries the provider idempotency key `shipped/<orderId>`, and a failed send is retried up to 5 times with only a safe error saved (never the address).
  - It deliberately does **not** email for: an order that is already `SHIPPED` the first time we see it (first sync, backfill), a shipment first seen more than 7 days after it happened, an owner without access (decided when it happens, so subscribing later does not replay old shipments, and checked again at send time), an order with no billing email, or an order that is no longer shipped when the send comes up. Each is stored as a skipped row with its reason.
  - `SHIPPED` only comes from a WooCommerce status named `shipped` (a common custom status, not a Woo default). Shops that only use `completed` never trigger it. `shipped_at` is set from the same transition.
  - `RESEND_API_KEY` and `NOTIFY_FROM` (an address on a domain verified in Resend) turn on real sending; set both or neither. With neither, development prints the email to the console, and production sends nothing and keeps the notifications queued (never marked sent), so adding the keys later delivers them.

### AI assistant (Step 7)
A paid feature (the store owner's subscription, like the shipped notifier) that helps staff; it never acts on its own.
- `POST /stores/:storeId/ai/daily-summary` (optional `{ "date": "YYYY-MM-DD" }`, default today in the store's timezone) writes a short summary from that day's **aggregate** numbers only (orders, revenue, orders by status). No customer names or emails go to the model.
- `POST /stores/:storeId/ai/draft-reply` (`{ orderId, message }`) drafts a reply to a shopper's message about one order. The model sees the order number, status, dates, total, item names and the customer's first name, never the email address. The response says `requiresApproval: true`: it is a **draft** shown on the **Assistant** page (linked from Orders) for staff to read, edit and copy. There is no send route.
- **Tenant safety:** the store always comes from the signed-in session and URL, never from the request body or the model, and each prompt is built only from queries that include that store's id. The shopper's message is the one piece of outside text: it goes in a fenced `<shopper_message>` block (any copy of the tag inside it is removed), is never put in the system prompt, and the system prompt tells the model it is data, not instructions. Tests capture the exact prompts with a mock provider and assert no other store's data appears.
- **Providers:** `AI_PROVIDER` = `mock` (development and tests, refused in production), `anthropic` (Messages API) or `bedrock` (Converse API with a Bedrock API key); see `.env.example`. Unset, the routes do not exist. Model failures answer 502 `ai_unavailable` with no vendor detail; a store is limited to 20 AI calls a minute (in memory, per process).
- Not verified against the real vendors yet: the Anthropic and Bedrock calls follow their documented HTTP shapes and are tested with fake responses only. The Anthropic adapter sends `anthropic-version: 2023-06-01` (configurable in code).

## Container images (deploy preparation)
Host-neutral images, built from the repo root. Nothing here is tied to a hosting provider yet (that choice is Step 9's open decision).
- `Dockerfile.api`: the API (Node 26, runs as the non-root `node` user, `/health/live` healthcheck). `--target migrate` builds a separate one-shot image that runs `prisma migrate deploy`; run it as the release step before the new API starts, so the API image never carries the Prisma CLI.
- `Dockerfile.web`: the Next.js app. `API_URL` is a **build argument** because Next compiles the `/api/*` rewrite into the build: `docker build -f Dockerfile.web --build-arg API_URL=https://api.example.com -t boxtopus-web .`. Changing the API address means rebuilding this image.
- Configuration is environment variables only (see `.env.example`). With `NODE_ENV=production` the API refuses to start on placeholder secrets, a missing `ALLOWED_ORIGINS`, local-address origins, test-mode Stripe keys or the mock AI provider.
- **A cheap demo deployment (Google Cloud Run + Neon, about $0)** is written up in [docs/deploy-cloud-run.md](docs/deploy-cloud-run.md), with a script that is a dry run unless you pass `--apply` (`deploy/cloud-run/deploy.sh`). The live demo runs this way. Set `LOG_FORMAT=gcp` to get Cloud Logging's field names.
- Run one API instance for now: the AI rate limiter is in memory, and the Woo and notification background jobs would otherwise run once per instance (the database claims make that safe, just wasteful).
- Checked locally on 2026-12-15: both images build; the API refuses placeholder secrets, then reports `/health/ready` OK against the local Postgres; the web image serves `/login` and proxies `/api/*` to the API container; the migrate image reports "No pending migrations" on the test database. The first real deploy was on 2026-12-22.

## Tests and CI
- `pnpm test` runs the API tests (real Postgres, needs `pnpm db:up`) and the web unit tests. `pnpm test:coverage` adds a coverage report and fails if coverage drops below the floors in each `vitest.config.ts` (set just under the 2026-12-15 baseline: API 92% statements / 86% branches, web lib 83%). `pnpm lint` and `pnpm typecheck` cover every package.
- `pnpm test:e2e` runs one Playwright flow in a real browser (sign in, filter the orders, export the CSV, and a signed-out request is refused). It needs the database seeded (`pnpm db:seed`) and starts the API and web app itself (or reuses ones you already run). Locally it drives your installed Chrome; set nothing else.
- `.github/workflows/ci.yml` runs on every pull request and push to `main`: Postgres 18 service, install with the frozen lockfile, migrations, typecheck, lint, all tests with coverage (including the tenant-isolation and AI prompt leak tests), build, seed, then the browser test. A failed browser run uploads its report.

## The seed

`pnpm db:seed` truncates every table, then inserts 5 users, 3 stores, 10,000 customers, **50,000 orders** and about 104,000 items. It is deterministic (fixed faker seed and reference date): every run produces the same data, and it ends by checking its own invariants.

Because it is destructive, it refuses to run unless **all** of these hold: `ALLOW_DESTRUCTIVE_SEED=1` is set (only in your local `.env`), the database name is `boxtopus` or `boxtopus_test`, `NODE_ENV` is not `production`, and every user in the database has an `@boxtopus.test` email. Never set `ALLOW_DESTRUCTIVE_SEED` on a host.

### Local logins

Every seeded user can log in with the password `boxtopus-local-dev`. This is public on purpose: the accounts exist only in seeded databases of fake data (your local one and the live demo). Never connect a real shop to a database seeded this way. The login page shows the `owner1` login when the web app runs with `DEMO_LOGIN=1`.

| Email | Role |
|---|---|
| `owner1@boxtopus.test` | OWNER of Tidepool Tees and Inkwell Supply |
| `owner2@boxtopus.test` | OWNER of Coral Kitchen |
| `staff.a@boxtopus.test` / `staff.b@boxtopus.test` / `staff.c@boxtopus.test` | STAFF of Tidepool Tees / Inkwell Supply / Coral Kitchen |

## Notes

- **Prisma is pinned to 7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, all exact). npm's `latest` tag for `prisma` currently points at an 8.0 release candidate; do not `pnpm add prisma` without a version.
- **TypeScript is 6.0.3**, not 7: `typescript-eslint` (and `eslint-config-next`) do not support TypeScript 7 yet. Typecheck and build work on 7; linting does not.
- pnpm blocks dependency install scripts by default. Approved builds live in `pnpm-workspace.yaml` (`allowBuilds`).
- **`API_PORT` / `API_URL` are read from the repo-root `.env` by the web app too** (only those two keys; the web app never sees `DATABASE_URL` or the JWT secret), so changing the API port in one place keeps the `/api` proxy working. A real environment variable still wins over the file.
- The database is the single source of tenant data: every tenant table carries a `store_id`, and the API (not the web app) is responsible for scoping every query to a store.
