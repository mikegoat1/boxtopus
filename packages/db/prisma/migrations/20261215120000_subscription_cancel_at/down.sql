-- Rollback for the subscription_cancel_at migration. Prisma has no down migrations: run by hand, then
-- `prisma migrate resolve --rolled-back 20261215120000_subscription_cancel_at`. Drops the stored scheduled-cancel time.
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "cancel_at";
