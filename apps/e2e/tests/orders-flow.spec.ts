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
  await expect(page.getByRole("heading", { name: /^Order \d+$/ })).toBeVisible();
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

test("the order list is a short, day-grouped panel that scrolls on its own", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
  await page.getByRole("link", { name: "View orders" }).first().click();
  await expect(page.getByText("Filters", { exact: true })).toBeVisible(); // the orders page, not the stores list still on screen
  const rows = page.getByRole("main").locator("ul > li > a");
  await expect(rows.first()).toBeVisible();

  // One short page, not the API's default of 50.
  const count = await rows.count();
  expect(count).toBeGreaterThan(1);
  expect(count).toBeLessThanOrEqual(25);

  // Grouped by the store's day, newest first, with a count per day.
  const days = page.getByRole("main").locator("section[aria-label] > h3");
  await expect(days.first()).toBeVisible();
  const perDay = await days.locator("span:last-child").allTextContents();
  expect(perDay.map(Number).reduce((a, b) => a + b, 0)).toBe(count);

  // The page stays about one screen tall: the list is a panel with its own scrollbar, so the detail beside it stays in view.
  const { doc, view, panelScrolls } = await page.evaluate(() => {
    const panel = document.querySelector("main section[aria-label]")!.parentElement!;
    return {
      doc: document.documentElement.scrollHeight,
      view: window.innerHeight,
      panelScrolls: panel.scrollHeight > panel.clientHeight,
    };
  });
  expect(doc).toBeLessThanOrEqual(view * 1.5);
  expect(panelScrolls).toBe(true);

  // Scrolling the list does not scroll the page, and the pagination controls stay in view.
  await rows.last().scrollIntoViewIfNeeded();
  await expect(page.getByRole("navigation", { name: "Pagination" })).toBeInViewport();
  await expect(page.getByRole("banner")).toBeInViewport();
});

test("an opened order shows its line items, ship-to address and a breakdown that adds up", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
  await page.getByRole("link", { name: "View orders" }).first().click();
  await expect(page.getByText("Filters", { exact: true })).toBeVisible(); // the orders page, not the stores list still on screen
  await page.getByRole("main").locator("ul > li > a").first().click();

  const heading = page.getByRole("heading", { name: /^Order \d+$/ });
  await expect(heading).toBeVisible();
  const number = (await heading.textContent())!.replace("Order ", "").trim();

  // Line items: a real table, named after the order, with at least one item row.
  const items = page.getByRole("table", { name: `Items in order ${number}` });
  await expect(items).toBeVisible();
  const itemRows = items.locator("tbody tr");
  expect(await itemRows.count()).toBeGreaterThan(0);
  await expect(items.getByRole("columnheader", { name: "Qty" })).toBeVisible();

  // Ship to: a labelled address block with at least a street and a country line.
  const shipTo = page.getByRole("region", { name: "Ship to" });
  await expect(shipTo).toBeVisible();
  await expect(shipTo.locator("address span").first()).not.toHaveText("");

  // The breakdown adds up to the total shown in the header: subtotal - discount + shipping + tax = total.
  const totals = page.getByRole("region", { name: "Order totals" });
  const money = (text: string) => Math.round(Number(text.replace(/[^0-9.]/g, "")) * 100);
  const read = async (label: string) => {
    const row = totals.locator("div", { has: page.getByText(label, { exact: true }) }).last();
    return money((await row.locator("dd").textContent()) ?? "");
  };
  const subtotal = await read("Subtotal");
  const shipping = await read("Shipping");
  const tax = await read("Tax");
  const total = await read("Total");
  const discount = (await totals.getByText("Discount", { exact: true }).count()) ? await read("Discount") : 0;
  expect(subtotal - discount + shipping + tax).toBe(total);

  // And the item totals add up to the subtotal.
  const lineTotals = await itemRows.locator("td:last-child").allTextContents();
  expect(lineTotals.map(money).reduce((a, b) => a + b, 0)).toBe(subtotal);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the top bar fits, and an opened order replaces the list until you go back", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: /sign in|log in/i }).click();
    await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
    await page.getByRole("link", { name: "View orders" }).first().click();
    await expect(page.getByText("Filters", { exact: true })).toBeVisible();

    // The top bar: nothing is cut off or pushed past the right edge, and the page does not scroll sideways.
    const width = page.viewportSize()!.width;
    const bar = page.getByRole("banner");
    for (const name of ["Orders", "Sync", "Assistant", "Billing"]) {
      const box = await bar.getByRole("link", { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect(box!.x + box!.width, `${name} fits`).toBeLessThanOrEqual(width);
    }
    const sync = await bar.getByRole("link", { name: /Woo|Synced|sync|Waiting/i }).first().boundingBox();
    expect(sync!.x + sync!.width, "sync chip fits").toBeLessThanOrEqual(width);
    const signOut = await bar.getByRole("button", { name: "Sign out" }).boundingBox();
    expect(signOut!.x + signOut!.width, "sign out fits").toBeLessThanOrEqual(width);
    // One line of text in a 44px touch target. Wrapped onto two lines it would be about 60px.
    expect(signOut!.height, "sign out is one line").toBeLessThan(52);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // Opening an order shows its detail where you can see it, not above a list you are scrolled down in.
    const rows = page.getByRole("main").locator("ul > li > a");
    await rows.nth(5).scrollIntoViewIfNeeded();
    await rows.nth(5).click();
    const heading = page.getByRole("heading", { name: /^Order \d+$/ });
    await expect(heading).toBeVisible();
    await expect(heading).toBeInViewport();
    await expect(rows.first()).toBeHidden(); // the list steps aside on a phone

    // Back returns to the list with the filters kept.
    await page.getByRole("link", { name: "Back to orders" }).click();
    await expect(rows.first()).toBeVisible();
    await expect(heading).toBeHidden();
  });
});
