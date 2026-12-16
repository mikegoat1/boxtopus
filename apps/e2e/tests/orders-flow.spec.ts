import { expect, test } from "@playwright/test";

// The public local-dev password every seeded user has (packages/db/src/dev-credentials.ts). Not a secret.
const EMAIL = "owner1@boxtopus.test";
const PASSWORD = "boxtopus-local-dev";

test("sign in, filter the orders, export the CSV", async ({ page }) => {
  // Signed out, a protected page sends you to the login page.
  await page.goto("/stores");
  await expect(page).toHaveURL(/\/login\?next=%2Fstores/);

  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();

  // The signed-in owner sees their stores and opens the first one's orders.
  await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
  await page.getByRole("link", { name: "View orders" }).first().click();
  const list = page.getByRole("list").filter({ has: page.getByRole("link", { name: /On hold|Pending|Processing|Shipped|Completed|Cancelled|Refunded|Failed/ }) });
  await expect(list.first()).toBeVisible();

  // Filter to one small status, so the export is short. The filters sit in a collapsed panel.
  await page.getByText("Filters", { exact: true }).click();
  await page.getByLabel("On hold").check();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/status=ON_HOLD/);
  const rows = page.getByRole("main").locator("ul > li > a");
  await expect(rows.first()).toBeVisible();
  const texts = await rows.allTextContents();
  expect(texts.length).toBeGreaterThan(0);
  for (const t of texts) expect(t).toContain("On hold"); // every visible order has the same status

  // Opening a row shows its detail beside the list, and keeps the filter in the URL.
  await rows.first().click();
  await expect(page.getByRole("heading", { name: /^Order / })).toBeVisible();
  await expect(page).toHaveURL(/status=ON_HOLD.*order=/);

  // The export honours the same filter: header row, then only ON_HOLD orders.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const text = (await (await import("node:fs/promises")).readFile(await file.path(), "utf8")).replace(/^﻿/, "");
  const [header, ...lines] = text.split("\r\n").filter(Boolean);
  expect(header).toBe("number,placed_at,status,customer_name,customer_email,currency,subtotal,discount,shipping,tax,total,shipped_at");
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line.split(",")[2]).toBe("ON_HOLD");
});

test("a signed-out visitor cannot read orders or export", async ({ request }) => {
  const res = await request.get("http://localhost:4000/stores/00000000-0000-7000-8000-000000000000/orders/export.csv");
  expect(res.status()).toBe(401);
});
