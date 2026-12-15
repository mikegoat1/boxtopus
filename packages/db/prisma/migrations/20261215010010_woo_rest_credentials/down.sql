-- Rollback for the woo_rest_credentials migration. Prisma has no down migrations: run by hand, then
-- `prisma migrate resolve --rolled-back <migration name>`. Drops stored (encrypted) Woo REST credentials.
ALTER TABLE "stores" DROP COLUMN IF EXISTS "woo_consumer_secret_enc";
ALTER TABLE "stores" DROP COLUMN IF EXISTS "woo_consumer_key_enc";
