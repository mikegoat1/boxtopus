# Query performance (Step 4)

How the orders list and search were measured, what was slow, and what changed. Numbers are from the local dev
database: Postgres 18, 50,000 orders across 3 stores (the biggest store has 25,000), run with
`EXPLAIN (ANALYZE, BUFFERS)` against the same SQL the API sends. Treat them as ratios, not promises: a warm local
cache and a small table flatter every query, and the gaps only widen as a store grows.

## Results

| Query (largest store, 25,000 orders)                 | Before            | After              | Plan before → after                     |
| ---------------------------------------------------- | ----------------- | ------------------ | --------------------------------------- |
| First page, newest first                             | 20.7 ms           | 0.18 ms            | Seq Scan + sort → index scan            |
| Status filter + date range                           | 5.9 ms            | 0.10 ms            | Seq Scan + sort → index scan            |
| Deep page (keyset cursor at row 10,000)              | 4.7 ms, 10,118 buffers | 0.24 ms, 55 buffers | filter walks 10,001 rows → index seek |
| Order number prefix (`number LIKE '10%'`)           | 4.9 ms            | 0.65 ms            | Seq Scan → ordered index scan           |
| Search, rare term (a customer's email)               | 52.8 ms           | 4.1 to 4.8 ms      | Seq Scan → trigram bitmap scan          |
| Search, common term (`smith`)                        | 28.4 ms           | 13 to 14 ms        | Seq Scan → ordered scan with filter     |

Paging through all 300 pages of the largest store through `listOrders` (real Prisma queries): the last pages took
**6.6 ms before** the keyset fix and **1.0 ms after**, and before the fix the time grew with every page.

## What was wrong

1. **No index matched the sort.** The list is `WHERE store_id = ? ORDER BY placed_at DESC, id DESC LIMIT 51`. The
   only indexes were the primary key and two UNIQUEs, so every page read the whole store and sorted it. An index on
   `(store_id, placed_at DESC, id DESC)` lets Postgres read the first 51 entries and stop.
2. **The keyset condition was a filter, not an index condition.** Prisma emits
   `placed_at < $t OR (placed_at = $t AND id < $i)`. Postgres cannot use an `OR` to position inside an index, so it
   started at the newest order and threw away everything before the cursor: cost grew with page depth, which is the
   exact thing keyset pagination exists to avoid. Adding the redundant `placed_at <= $t` turns it into an index
   condition (the `OR` then only trims rows tied at the same instant). This is the same plan as the SQL row-value form
   `(placed_at, id) < ($t, $i)`, but Prisma cannot write row comparisons, so we keep the typed query and add the bound.
   `listOrders` is still one `findMany`.
3. **Search had nothing to use.** `ILIKE '%term%'` cannot use a btree. Trigram GIN indexes (`pg_trgm`) can.

## What changed

Migration `20261214225541_performance_indexes` (hand-written rollback in `down.sql` beside it):

| Index                                         | Serves                                                      |
| --------------------------------------------- | ----------------------------------------------------------- |
| `orders (store_id, placed_at DESC, id DESC)`  | list, paging, date ranges                                   |
| `orders (store_id, status, placed_at DESC, id DESC)` | the same with a status filter                        |
| `orders` GIN trigram on `number`, `billing_name`, `billing_email` | search                                  |
| `orders (customer_id)`                        | `ON DELETE SET NULL` from customers (was a full scan)        |
| `order_items (store_id, order_id)`            | the composite FK to orders (cascade deletes, joins)          |
| `store_members (store_id)`                    | "who belongs to this store"; the unique key leads with user  |
| `stores (owner_id)`                           | the owner FK (`ON DELETE RESTRICT` checks)                   |
| `webhook_events (status, received_at)`        | the worker's "oldest unprocessed events" poll (Step 5)        |

All of them are declared in `schema.prisma`, so `prisma migrate dev` sees no drift. The migration only adds one line
by hand: `CREATE EXTENSION IF NOT EXISTS pg_trgm` (a trusted extension, so the database owner may create it).

Cost: the indexes add roughly 19 MB on top of an 18 MB table (billing email trigram 4.7 MB, the two ordered indexes
about 3 MB each). Writes touch all of them, which is fine for an order feed that is read far more than written, and
worth revisiting if bulk imports get slow.

## Things worth knowing

- **Why not `text_pattern_ops` for the order-number prefix?** It is the textbook index for `LIKE 'abc%'`, but Prisma
  cannot read btree operator classes back, so it saw the index as drift on every `migrate dev` and kept generating a
  migration that drops and recreates it. A trigram index on `number` serves the same query (prefix included) and
  round-trips cleanly. Trade-off: trigram needs at least 3 characters to help, so a 1 or 2 character prefix falls back
  to the ordered index (still fast, because the `LIMIT` stops it early when matches are common).
- **Common search terms are only 2x faster.** When most rows match, the planner correctly walks the ordered index and
  stops after 51 hits; a term that matches 1 order in 25,000 uses the trigram indexes instead. Both paths are index
  driven; neither reads the whole table for typical use. A term that matches a few hundred rows scattered through the
  store is the awkward middle, and the one to watch.
- **Trigram indexes are not scoped by store.** They span every tenant; the store filter is applied after the index
  narrows candidates. Fine for a few stores. For thousands of tenants with common terms, consider `btree_gin` so
  `store_id` is part of the index, or partitioning by store.
- **The seed has only 3 stores**, so `store_id` alone is barely selective here. In production with many small stores
  it is much more selective, which makes these indexes better, not worse.
- **CSV export** is unchanged: it streams one keyset page at a time through the same query, so it benefits from the same
  indexes and the deep-page fix (a full export no longer slows down toward the end). It still has no row cap; that is a
  deliberate follow-up.

## Reproducing

```sh
# in the dev database, after pnpm db:reset (50,000 orders)
docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, number, status, placed_at FROM orders
WHERE store_id = '<big store id>'
ORDER BY placed_at DESC, id DESC LIMIT 51;
```

Run `ANALYZE orders;` first so the planner has fresh statistics, and compare "Seq Scan" against "Index Scan" and the
`Buffers: shared hit` line (pages touched), which is steadier than wall-clock time.
