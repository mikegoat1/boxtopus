import { expect, test, type Page } from "@playwright/test";

// The public local-dev password every seeded user has (packages/db/src/dev-credentials.ts). Not a secret.
const EMAIL = "owner1@boxtopus.test";
const PASSWORD = "boxtopus-local-dev";

// --accent in light mode (#2451c8), as the browser reports a computed colour.
const ACCENT = "rgb(36, 81, 200)";

async function signIn(page: Page): Promise<string> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
  await page.getByRole("link", { name: "View orders" }).first().click();
  await expect(page.getByText("Filters", { exact: true })).toBeVisible(); // the orders page, not the stores list
  return page.url().match(/stores\/([^/]+)\/orders/)![1]!;
}

const background = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name }).evaluate((el) => getComputedStyle(el).backgroundColor);

test("the main actions are the accent colour on every page, not black", async ({ page }) => {
  await page.goto("/login");
  expect(await background(page, "Sign in")).toBe(ACCENT);

  const storeId = await signIn(page);
  await page.goto(`/stores/${storeId}/woo`);
  expect(await background(page, "Save connection")).toBe(ACCENT);

  await page.goto(`/stores/${storeId}/assistant`);
  await page.getByLabel("Order number").fill("1001");
  await page.getByLabel("What the shopper wrote").fill("Where is my order?");
  expect(await background(page, "Draft a reply")).toBe(ACCENT);
});

test("Your stores, Billing and Admin share the app top bar", async ({ page }) => {
  await signIn(page);
  for (const [path, current] of [
    ["/stores", "Your stores"],
    ["/billing", "Billing"],
    ["/admin", "Admin"],
  ] as const) {
    await page.goto(path);
    const bar = page.getByRole("banner");
    await expect(bar.locator("svg[data-brand-mark]")).toBeVisible();
    await expect(bar.getByRole("link", { name: current })).toHaveAttribute("aria-current", "page");
    for (const other of ["Your stores", "Billing", "Admin"]) await expect(bar.getByRole("link", { name: other })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(1); // one sign-out, in the bar
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("no page scrolls sideways, and the top bar controls stay on screen", async ({ page }) => {
    await page.goto("/login");
    const overflows = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(await overflows()).toBe(false);

    const storeId = await signIn(page);
    for (const path of ["/stores", "/billing", "/admin", `/stores/${storeId}/woo`, `/stores/${storeId}/assistant`]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
      expect(await overflows(), `${path} scrolls sideways`).toBe(false);
      const box = await page.getByRole("button", { name: "Sign out" }).boundingBox();
      expect(box!.x + box!.width, `${path}: Sign out is off screen`).toBeLessThanOrEqual(390);
    }
  });
});
