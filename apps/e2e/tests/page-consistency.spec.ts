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

// ---- Follow-ups from the UI review of the restyle ----

const TAP = 44; // the usual minimum touch target, in CSS pixels

async function heightOf(locator: ReturnType<Page["locator"]>): Promise<number> {
  const box = await locator.boundingBox();
  return box ? box.height : 0;
}

test.describe("on a phone, controls are comfortable to tap", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("buttons, inputs and the nav links are at least 44px tall", async ({ page }) => {
    await page.goto("/login");
    expect(await heightOf(page.getByLabel("Email")), "Email input").toBeGreaterThanOrEqual(TAP - 0.5);
    expect(await heightOf(page.getByRole("button", { name: "Sign in" })), "Sign in").toBeGreaterThanOrEqual(TAP - 0.5);

    const storeId = await signIn(page);
    for (const path of ["/stores", "/billing", `/stores/${storeId}/woo`]) {
      await page.goto(path);
      expect(await heightOf(page.getByRole("button", { name: "Sign out" })), `${path}: Sign out`).toBeGreaterThanOrEqual(TAP - 0.5);
      const links = page.getByRole("banner").getByRole("navigation").getByRole("link");
      for (let i = 0; i < (await links.count()); i++) {
        expect(await heightOf(links.nth(i)), `${path}: nav link ${i}`).toBeGreaterThanOrEqual(TAP - 0.5);
      }
    }
  });

  test("inputs are 16px, so iOS does not zoom the page, including the Orders filters", async ({ page }) => {
    const storeId = await signIn(page);
    await page.goto(`/stores/${storeId}/orders`);
    await page.getByText("Filters", { exact: true }).click();
    const size = (el: Element) => getComputedStyle(el).fontSize;
    expect(await page.locator("#q").evaluate(size)).toBe("16px");
    await page.goto(`/stores/${storeId}/assistant`);
    expect(await page.getByLabel("Order number").evaluate(size)).toBe("16px");
  });

  test("keyboard focus on a phone nav link is not clipped by the scrolling nav", async ({ page }) => {
    await signIn(page);
    await page.goto("/billing");
    const nav = page.getByRole("banner").getByRole("navigation");
    const link = nav.getByRole("link", { name: "Admin" });
    await page.keyboard.press("Tab");
    for (let i = 0; i < 6 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    // An outline drawn outside a link is cut off by the nav's overflow; drawn inside it always shows.
    expect(await link.evaluate((el) => parseFloat(getComputedStyle(el).outlineOffset))).toBeLessThanOrEqual(0);
  });
});

test("a disabled button says why, in text that touch and keyboard users can reach", async ({ page }) => {
  const storeId = await signIn(page);

  await page.goto(`/stores/${storeId}/woo`);
  const sync = page.getByRole("button", { name: "Sync now" });
  await expect(sync).toBeDisabled(); // the demo store has no REST key saved
  const syncHint = await sync.getAttribute("aria-describedby");
  expect(syncHint).toBeTruthy();
  await expect(page.locator(`#${syncHint}`)).toBeVisible();
  await expect(page.locator(`#${syncHint}`)).toContainText("REST");

  await page.goto(`/stores/${storeId}/assistant`);
  const draft = page.getByRole("button", { name: "Draft a reply" });
  await expect(draft).toBeDisabled();
  const draftHint = await draft.getAttribute("aria-describedby");
  expect(draftHint).toBeTruthy();
  await expect(page.locator(`#${draftHint}`)).toBeVisible();
  await page.getByLabel("Order number").fill("1001");
  await page.getByLabel("What the shopper wrote").fill("Where is my order?");
  await expect(draft).toBeEnabled();
  await expect(page.locator(`#${draftHint}`)).toBeHidden(); // nothing to explain once it works
});

test("the sign-in form shows an error line only when there is an error", async ({ page }) => {
  await page.goto("/login");
  const formAlert = page.locator("form").getByRole("alert"); // Next adds its own route announcer outside the form
  await expect(formAlert).toHaveCount(0);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(formAlert).toContainText("don't match");
});

test("a status banner's heading is just its title, not 'INFO' plus the title", async ({ page }) => {
  const storeId = await signIn(page);
  await page.goto(`/stores/${storeId}/woo`);
  await expect(page.getByRole("heading", { name: "Webhook not connected", exact: true })).toBeVisible();
  await page.goto("/billing");
  await expect(page.getByRole("heading", { name: "Subscribed", exact: true })).toBeVisible();
});

test("small polish: placeholders are readable, the browser knows about dark mode, pages share one top padding", async ({ page }) => {
  const storeId = await signIn(page);
  await page.goto(`/stores/${storeId}/assistant`);
  // --muted (#5c6066) is 6:1 on the field; the browser's default placeholder grey is about 3:1.
  expect(await page.getByLabel("Order number").evaluate((el) => getComputedStyle(el, "::placeholder").color)).toBe("rgb(92, 96, 102)");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toContain("dark");

  const top = async (path: string) => {
    await page.goto(path);
    return page.getByRole("main").evaluate((el) => getComputedStyle(el).paddingTop);
  };
  const paddings = [await top("/stores"), await top("/billing"), await top("/admin"), await top(`/stores/${storeId}/woo`), await top(`/stores/${storeId}/assistant`)];
  expect(new Set(paddings).size, `main top padding differs: ${paddings.join(", ")}`).toBe(1);
});
