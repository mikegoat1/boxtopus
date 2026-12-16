# Boxtopus brand assets

Two marks, both original drawings on a 96 x 96 grid with a 4 px round-cap stroke:

- **Emblem** is the logo: an isometric cube with eyes and curled arms inside a ring. Used in the app (top bar at 36 px with a 5 px stroke, login page at 72 px) as an inline SVG, so it follows light and dark mode.
- **Stamp** is the favicon and app tile: a solid cube with white face lines, eyes and three arms.

The accent is `#2451c8` on light and `#8db0ff` on dark (the `--accent` token in `src/app/globals.css`). Backgrounds for opaque tiles are `#fafaf9`.

## Sources (edit these)

| File | What it is |
| --- | --- |
| `emblem.svg` | The logo, light-mode colours. The in-app version is `src/components/brand/boxtopus-logo.tsx`, which swaps the colours for theme tokens. |
| `stamp.svg` | The favicon mark at full detail (32 px and up). |
| `stamp-small.svg` | A simplified 16 x 16 version of the Stamp: no arms, pixel-aligned centre line. At 16 px a 4 px stroke in a 96 box is under 1 px and smears, so the small size is drawn by hand, not scaled down. |

## What the app serves (`src/app/`, wired by Next.js file conventions)

| File | Size | Type | What it is for |
| --- | --- | --- | --- |
| `favicon.ico` | 16, 32, 48 (a PNG inside each) | ICO | Older browsers, and anything that asks for `/favicon.ico` directly. |
| `icon.svg` | scalable | SVG | Modern browsers. Next adds `<link rel="icon" type="image/svg+xml">`. It is `stamp.svg` plus a dark-mode block that swaps the blue for `#8db0ff` and the white for `#101113`, because `#2451c8` is only about 2.5:1 on a dark tab. Chrome and Firefox apply it; Safari ignores the media query and keeps the blue. It follows the operating system's theme, not the browser's, so a light browser on a dark OS can show the light-blue version on a light tab. |
| `apple-icon.png` | 180 x 180 | PNG, opaque | iOS home screen. Opaque on purpose: iOS fills transparent pixels with black. |

Not included, deliberately: the old Apple sizes (57 to 144), `browserconfig.xml` and Windows tiles (obsolete), a web app manifest with 192/512 icons (the dashboard is not installed as an app), and a social share image (it needs a `metadataBase` public URL setting that the web app does not have yet). `export/stamp-192.png`, `stamp-512.png` and `stamp-maskable-512.png` are ready for a manifest if that changes.

## Exports (`export/`, not served by the app)

For slides, a README, a portfolio page or a store listing. All PNG, transparent unless noted.

| Files | Sizes (px) |
| --- | --- |
| `emblem-{size}.png` | 128, 256, 512, 1024 |
| `stamp-{size}.png` | 16 (simplified glyph), 32, 48, 64, 128, 192, 256, 512 |
| `stamp-apple-180.png` | 180, opaque `#fafaf9` (the same file as `src/app/apple-icon.png`) |
| `stamp-maskable-512.png` | 512, opaque `#fafaf9`, the mark sits inside the central 80% circle (409.6 px) so Android can crop it to any shape |

## How the files were made

Rendered from the three SVGs with `sharp` (each SVG rasterised at 4x its size, then scaled, so thin strokes stay crisp). `favicon.ico` is packed by hand: a 6-byte header, one 16-byte directory entry per image, then the PNG data. The generation script is not part of the repo; change the SVGs and regenerate, or ask for the script to be added.

## Checks

`apps/e2e/tests/brand-assets.spec.ts` opens the login page, follows the icon links in its `<head>`, and checks each file's type and size (ICO holds 16, 32 and 48 as PNGs; the apple icon is 180 x 180 and has no alpha channel), and that the logo is in the login page and the top bar.
