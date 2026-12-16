import { expect, test } from "@playwright/test";

// The public local-dev password every seeded user has (packages/db/src/dev-credentials.ts). Not a secret.
const EMAIL = "owner1@boxtopus.test";
const PASSWORD = "boxtopus-local-dev";

const PNG_SIGNATURE = "89504e470d0a1a0a";

/** Width, height and PNG colour type from the IHDR chunk. Colour type 2 is RGB (no alpha), 6 is RGBA. */
function png(bytes: Buffer): { width: number; height: number; colorType: number } {
  expect(bytes.subarray(0, 8).toString("hex"), "is a PNG").toBe(PNG_SIGNATURE);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes.readUInt8(25) };
}

/** The images packed inside an ICO file: [{ width, height, png? }]. A width or height of 0 in the directory means 256. */
function ico(bytes: Buffer): { width: number; height: number; isPng: boolean }[] {
  expect(bytes.readUInt16LE(0), "reserved").toBe(0);
  expect(bytes.readUInt16LE(2), "type 1 = icon").toBe(1);
  const count = bytes.readUInt16LE(4);
  return Array.from({ length: count }, (_, i) => {
    const at = 6 + i * 16;
    const size = bytes.readUInt32LE(at + 8);
    const offset = bytes.readUInt32LE(at + 12);
    return {
      width: bytes.readUInt8(at) || 256,
      height: bytes.readUInt8(at + 1) || 256,
      isPng: bytes.subarray(offset, offset + Math.min(size, 8)).toString("hex") === PNG_SIGNATURE,
    };
  });
}

test("the page head points at the brand icons, and each file is the right kind and size", async ({ page, request }) => {
  await page.goto("/login");
  const tags = await page.evaluate(() => ({
    icons: [...document.querySelectorAll('link[rel~="icon"]')].map((l) => ({ href: l.getAttribute("href") ?? "", type: l.getAttribute("type") })),
    apple: [...document.querySelectorAll('link[rel="apple-touch-icon"]')].map((l) => ({ href: l.getAttribute("href") ?? "", sizes: l.getAttribute("sizes") })),
  }));

  // The SVG icon: the solid Stamp, scalable, for modern browsers.
  const svgTag = tags.icons.find((t) => t.type === "image/svg+xml");
  expect(svgTag, "an SVG icon link").toBeDefined();
  const svg = await request.get(svgTag!.href);
  expect(svg.status()).toBe(200);
  expect(svg.headers()["content-type"]).toContain("image/svg+xml");
  const svgText = await svg.text();
  expect(svgText).toContain('viewBox="0 0 96 96"');
  expect(svgText).not.toMatch(/<script|onload=|<foreignObject/i); // a static drawing, nothing that can run
  expect(svgText).toContain("prefers-color-scheme: dark"); // a lighter blue on a dark tab, where #2451c8 is only about 2.5:1

  // The ICO: 16, 32 and 48 px, each a PNG inside, for older browsers and anything that only asks for /favicon.ico.
  const icoTag = tags.icons.find((t) => t.href.split("?")[0]!.endsWith("/favicon.ico"));
  expect(icoTag, "a favicon.ico link").toBeDefined();
  const icoRes = await request.get(icoTag!.href);
  expect(icoRes.status()).toBe(200);
  expect(icoRes.headers()["content-type"]).toMatch(/image\/(x-icon|vnd\.microsoft\.icon)/);
  const packed = ico(await icoRes.body());
  expect(packed.map((i) => `${i.width}x${i.height}`)).toEqual(["16x16", "32x32", "48x48"]);
  expect(packed.every((i) => i.isPng)).toBe(true);

  // The iOS home-screen icon: 180 px, and opaque, because iOS fills transparent pixels with black.
  expect(tags.apple).toHaveLength(1);
  expect(tags.apple[0]!.sizes).toBe("180x180");
  const apple = await request.get(tags.apple[0]!.href);
  expect(apple.status()).toBe(200);
  expect(apple.headers()["content-type"]).toContain("image/png");
  expect(png(await apple.body())).toEqual({ width: 180, height: 180, colorType: 2 });
});

test("the logo shows in the login page and in the signed-in top bar, and is not read out twice", async ({ page }) => {
  await page.goto("/login");
  const loginMark = page.locator("main svg[data-brand-mark]").first();
  await expect(loginMark).toBeVisible();
  await expect(loginMark).toHaveAttribute("aria-hidden", "true"); // the word "Boxtopus" beside it already names it

  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
  await page.getByRole("link", { name: "View orders" }).first().click();
  await expect(page.getByText("Filters", { exact: true })).toBeVisible();

  const brand = page.getByRole("banner").getByRole("link", { name: "Boxtopus", exact: true });
  await expect(brand.locator("svg[data-brand-mark]")).toBeVisible();
  await expect(brand).toHaveAttribute("href", "/stores");
  const box = await brand.locator("svg").boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(24); // big enough for the arms to read
});
