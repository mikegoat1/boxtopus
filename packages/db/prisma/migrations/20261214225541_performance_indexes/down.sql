-- Rollback for 20261214225541_performance_indexes. Prisma has no down migrations: run this by hand, then
-- `prisma migrate resolve --rolled-back 20261214225541_performance_indexes` (or delete its _prisma_migrations row).
DROP INDEX IF EXISTS "orders_billing_email_trgm_idx";
DROP INDEX IF EXISTS "orders_billing_name_trgm_idx";
DROP INDEX IF EXISTS "orders_number_trgm_idx";
DROP INDEX IF EXISTS "webhook_events_status_received_idx";
DROP INDEX IF EXISTS "stores_owner_id_idx";
DROP INDEX IF EXISTS "store_members_store_id_idx";
DROP INDEX IF EXISTS "orders_customer_id_idx";
DROP INDEX IF EXISTS "orders_store_status_placed_idx";
DROP INDEX IF EXISTS "orders_store_placed_idx";
DROP INDEX IF EXISTS "order_items_store_order_idx";
-- pg_trgm stays installed on purpose: dropping an extension is not a rollback of this change.
