# CSV export: change note and rollback

**What shipped (Step 3, PR #3):** `GET /stores/:storeId/orders/export.csv` and an **Export CSV** link on the orders page.
It downloads exactly what the current filters select, streamed in pages of 1,000 rows. It needs a signed-in member of
the store (OWNER or STAFF); anyone else gets the same 401/404 as every other store route.

**Files:** `apps/api/src/modules/orders/orders.csv.ts` (formatting and streaming), the `export.csv` route in
`orders.routes.ts`, the link in `apps/web/src/app/stores/[storeId]/orders/orders-content.tsx`, tests in
`apps/api/test/orders-csv.test.ts` (and the Playwright flow in `apps/e2e`).

## What is and is not affected by rolling it back

- **No database migration belongs to the export.** The indexes added in Step 4 (`20261214225541_performance_indexes`)
  speed up the orders list and search too, so they stay whichever way you roll back.
- No data is written by the export. Rolling it back only removes the download.

## Rollback options (smallest first)

1. **Hide the button only.** Remove the `<a href={exportHref} ...>Export CSV</a>` link in `orders-content.tsx`. The API
   route stays reachable by URL for signed-in members, so use this only if the problem is the page, not the data.
2. **Turn the endpoint off.** Delete the `router.get("/stores/:storeId/orders/export.csv", ...)` handler (and the link
   above). Nothing else depends on it.
3. **Revert the whole feature.** `git revert -m 1 <merge commit of PR #3>`. This also removes the orders list and
   dashboard from that PR, so prefer option 2 unless that is what you want. Check the merge commit first with
   `git log --merges --oneline`.

After any option: `pnpm typecheck`, `pnpm test` and `pnpm test:e2e`. The Playwright test downloads the CSV, so it
will fail until you also remove or adjust that part of `apps/e2e/tests/orders-flow.spec.ts`.

## If the export is misbehaving but you want to keep it

- **Slow or memory heavy:** it reads 1,000 rows at a time and stops when the browser disconnects. Check the request
  log (`csv export failed mid-stream` / `client disconnected`). The page size is `CSV_PAGE_SIZE` in `orders.csv.ts`.
- **A cell opens as a formula in Excel:** cells starting with `=`, `+`, `-`, `@`, tab or carriage return are prefixed
  with an apostrophe on purpose. Report a counter-example with the exact cell text.
- **Accents look wrong:** the file starts with a UTF-8 byte order mark so Excel reads it correctly; in other tools
  choose UTF-8 when importing.
