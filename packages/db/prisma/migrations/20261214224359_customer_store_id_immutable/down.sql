-- Hand-written DOWN for customer_store_id_immutable. Prisma Migrate has no down migrations, so this file
-- sits beside the migration. Run it by hand (psql) to undo, then remove the row from _prisma_migrations.
DROP TRIGGER IF EXISTS "customers_store_id_immutable_trg" ON "customers";
DROP FUNCTION IF EXISTS "customers_store_id_immutable"();
