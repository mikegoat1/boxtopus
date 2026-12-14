-- A customer belongs to exactly ONE store for its whole life.
--
-- The orders trigger (orders_customer_same_store_trg) checks an order's customer when the ORDER is written.
-- It cannot see this case: a customer that already has orders is moved to another store by UPDATING THE
-- CUSTOMER. That would silently leave those orders pointing at another tenant's customer. Rather than
-- chase every order, forbid the change outright: nothing in the product ever needs to move a customer.
--
-- Hand-written (Prisma does not model triggers; it ignores them when diffing, so this survives migrate dev).
-- WHEN (...) lets an UPDATE that sets store_id to its CURRENT value through: that is not a change.
CREATE FUNCTION "customers_store_id_immutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'customers.store_id is immutable (customer %)', OLD."id"
    USING ERRCODE = '23514'; -- check_violation
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "customers_store_id_immutable_trg"
  BEFORE UPDATE OF "store_id" ON "customers"
  FOR EACH ROW
  WHEN (OLD."store_id" IS DISTINCT FROM NEW."store_id")
  EXECUTE FUNCTION "customers_store_id_immutable"();
