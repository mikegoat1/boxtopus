# WooCommerce sync

How orders get from a WooCommerce shop into Boxtopus, how it recovers when something goes wrong, and what is and is not verified.

## Connect a shop (store owner)

Open a store, then **WooCommerce sync** (link on the orders page).

1. **In WooCommerce:** Settings, Advanced, Webhooks, Add webhook. Add two: topic `Order created` and topic `Order updated`. Delivery URL is your Boxtopus API address plus the path shown on the page (`/webhooks/woocommerce/<store id>`). Choose a secret and keep it.
2. **In WooCommerce:** Settings, Advanced, REST API, Add key, with **Read** permission. This lets Boxtopus catch up on orders a webhook missed.
3. **In Boxtopus:** enter the shop address (https), the webhook secret, and the REST consumer key and secret, then Save. Secrets are stored encrypted and are never shown again; leave a field blank to keep its saved value.

The page then shows when the last webhook arrived, when the last full sync ran, and how many events need a retry. **Sync now** pulls from the shop immediately; **Retry failed events** re-applies anything that failed. Only the owner can change the connection or run these; staff can see the status.

## How it works

```
WooCommerce --webhook--> POST /webhooks/woocommerce/:storeId --store--> webhook_events --apply--> orders, items, customers
WooCommerce <--REST----- reconcile job (every WOO_SYNC_INTERVAL_MINUTES) --store--^
```

- **Signature:** every webhook is verified over the exact raw body (base64 HMAC-SHA256 with that store's secret) before anything else. Bad or missing signature: 401. The store always comes from the URL, never from the payload.
- **Idempotency:** each delivery is stored once under `storeId + sha256(topic:body)`. Woo generates a new delivery id for every attempt, so that id is useless as a key.
- **Applying an event** is one transaction: lock the event, write the order, items and customer, mark it PROCESSED. On any error it rolls back completely and the event is marked FAILED, never left half-applied or stuck "processing".
- **Stale guard:** an older payload never overwrites a newer one (an equal timestamp still applies, because Woo timestamps have one-second resolution). Events for the same order are serialized with a database lock, and two events creating the same new customer at once are handled with a retry.
- **We answer 200 once an event is stored, even if applying it fails.** Woo never retries and silently disables a webhook after repeated failures, so a transient error must not count against the shop. The failure stays visible and replayable.

## Why there is also a REST sync

Verified against WooCommerce's own source (trunk, 11.3.2):

- Woo merges rapid updates to one order into a single delivery, so a webhook alone can miss intermediate states.
- Woo does not retry a failed delivery, and disables a webhook after repeated consecutive failures **without telling anyone**.

So every `WOO_SYNC_INTERVAL_MINUTES` (default 15, `0` turns it off) the API pulls recently modified orders from each connected shop and retries failed or stranded events. Pulled orders are recorded with the topic `order.synced`, so they never count as "a webhook arrived": the page's webhook warning stays honest. If no real webhook has arrived for a day it says so, because that may mean Woo disabled it.

## Security notes

- Secrets (webhook secret, REST key and secret) are encrypted with AES-256-GCM using `SECRETS_ENCRYPTION_KEY` and bound to their store and column. **Back that key up: losing it makes the saved secrets unreadable** (owners re-enter them). Rotating it needs a re-encryption step that does not exist yet.
- The server calls the shop URL an owner types in, so it is guarded against SSRF: public hosts only (by name, IP and DNS answer), https required in production, no redirects, a timeout and a size cap. Known gap: DNS is resolved once for the check and again when connecting (DNS rebinding); pinning the connection is planned before this serves untrusted shops at scale.
- Signatures and secrets are never logged.

## What is and is not verified

- **Verified from Woo's source:** the signature scheme, that the delivery id changes every attempt, no retries, silent auto-disable, the creation ping, success codes, payload shape, REST pagination and the GMT-date parameters.
- **Not verified:** Action Scheduler's own retry behavior, whether webhooks created through the REST API send the ping, and **real payloads**: every test fixture (`apps/api/test/fixtures/woo-order.ts`) is hand-written from Woo's REST schema, and the fake shop in tests (`test/helpers/fake-woo.ts`) is a stand-in, not a real Woo.
- **Not yet done against a real shop.** To close that gap: run a throwaway WooCommerce site, create a test order, copy the body Woo POSTs, and use it to replace the fixture (the tests will tell you what differs).

## Limits worth knowing

- Reconcile reads about 2,000 new orders per run (20 pages of 100); a large first import continues over several runs, or press Sync now repeatedly. Pages that only re-read the 5-minute overlap do not use that budget (otherwise a bulk import, with thousands of orders modified within minutes of each other, would stall the sync), and one run never reads more than 200 pages. The saved sync time only ever moves forward.
- The "sync already running" guard is per API process. Two API instances could overlap; that is safe (everything is idempotent) but wasteful.
- `order.deleted` is recorded and skipped: Boxtopus keeps its copy of a deleted order.
