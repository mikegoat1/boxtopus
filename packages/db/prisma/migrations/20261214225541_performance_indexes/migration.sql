-- Hand-written: the trigram indexes below need pg_trgm. It is a trusted extension, so the database owner may create it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "order_items_store_order_idx" ON "order_items"("store_id", "order_id");

-- CreateIndex
CREATE INDEX "orders_store_placed_idx" ON "orders"("store_id", "placed_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "orders_store_status_placed_idx" ON "orders"("store_id", "status", "placed_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "orders_number_trgm_idx" ON "orders" USING GIN ("number" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "orders_billing_name_trgm_idx" ON "orders" USING GIN ("billing_name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "orders_billing_email_trgm_idx" ON "orders" USING GIN ("billing_email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");

-- CreateIndex
CREATE INDEX "store_members_store_id_idx" ON "store_members"("store_id");

-- CreateIndex
CREATE INDEX "stores_owner_id_idx" ON "stores"("owner_id");

-- CreateIndex
CREATE INDEX "webhook_events_status_received_idx" ON "webhook_events"("status", "received_at");
