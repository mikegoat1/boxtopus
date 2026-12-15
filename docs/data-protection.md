# Personal data and redaction (GDPR-style requests)

Boxtopus stores shoppers' personal data on behalf of each store (the store is the controller; this app is a
processor). This is a **note and a runbook, not a feature**: there is no redaction endpoint or button yet, and no
retention job. Nothing here has been reviewed by a lawyer.

## What is stored, and where

| Data | Where |
|---|---|
| Name, email, phone | `customers` (`first_name`, `last_name`, `email`, `phone`) |
| Billing name and email, shipping address (JSON) | `orders` (`billing_name`, `billing_email`, `shipping_address`) |
| Raw platform payload kept for replay | `webhook_events` (the WooCommerce / Stripe event body) |
| "Your order shipped" email decisions | `notifications` (status and a safe error text, **never the address**) |
| Staff and owner accounts | `users` (email, password hash, Stripe customer id) |

Not stored: card numbers (Stripe holds them). Logs record request paths only, never the query string, and redact
cookies, authorization headers and passwords. **Check:** the AI assistant sends the model the customer's first name
and order details, never the email address (see the README's AI section).

## How to erase or anonymise one shopper (manual, per store)

Always run this as the database owner on a **copy first**, inside a transaction, and check the row counts before
committing. Replace `:store` and `:email`.

```sql
BEGIN;
-- Pick the shopper first: once the email is blanked they can no longer be found.
CREATE TEMP TABLE erase_ids ON COMMIT DROP AS
  SELECT id FROM customers WHERE store_id = :store AND email = lower(:email);

-- 1. the copies on their orders (totals and dates are kept: the store may need them for accounting).
--    Guest orders have no customer row, so also match on the billing email.
UPDATE orders
   SET billing_name = NULL, billing_email = NULL, shipping_address = NULL
 WHERE store_id = :store
   AND (customer_id IN (SELECT id FROM erase_ids) OR lower(billing_email) = lower(:email));

-- 2. the customer row
UPDATE customers
   SET first_name = NULL, last_name = NULL, email = NULL, phone = NULL, external_id = NULL
 WHERE store_id = :store AND id IN (SELECT id FROM erase_ids);

-- 3. webhook_events.payload keeps the original WooCommerce body. Look at it, then null it for this store's events
--    (payload is NOT NULL, so set it to '{}'::jsonb rather than NULL).
-- SELECT count(*) FROM webhook_events WHERE store_id = :store AND payload::text ILIKE '%' || :email || '%';

COMMIT;  -- only after the row counts look right; otherwise ROLLBACK;
```

**Known gaps (decide before relying on this):**
- Step 3 (the stored webhook bodies) is only a check, not an automated change: decide per case.
- WooCommerce still holds the original; erase there too, or the next sync re-imports it.
- Backups keep old copies until they expire.
- The SQL was only checked to parse and run (against an empty match, inside a transaction that was rolled back); it has not been run on real data, and there is no automated test for this runbook. A real deployment should turn it into a tested, store-owner-only API
  action and add a retention period.
