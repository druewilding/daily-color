#!/usr/bin/env node

// Makes og-image.png, the picture that shows when someone shares the page:
// the day's color, with "daily-color" and its hex code in the contrast color.
//
// Link previews don't run JavaScript, so this has to be a real image. The
// "Deploy please" workflow makes a new one every day.
//
//   node scripts/og-image.js           today's image, where you are
//   node scripts/og-image.js --stamp   also point the pages at today's image
//   node scripts/og-image.js --date 2027-01-01   another day's, to see how it looks
//   TZ=UTC node scripts/og-image.js    today in another time zone
//
// It draws the image with headless Chrome. Set CHROME to use another browser.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { getDailyPalette } from "../index.js";

const WIDTH = 1200;
const HEIGHT = 630;
const root = new URL("..", import.meta.url);
const out = new URL("og-image.png", root);

const dateArg = process.argv[process.argv.indexOf("--date") + 1];
const m = process.argv.includes("--date") && /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateArg ?? "");
if (process.argv.includes("--date") && !m) throw new Error(`"${dateArg}" isn't a date like 2027-01-01`);
const now = new Date();
const today = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
const pad = (n) => String(n).padStart(2, "0");
const date = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
const { color, contrast } = getDailyPalette(today);

const page = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <link
      rel="stylesheet"
      href="https://fonts.googleapis.com/css2?family=Inter:wght@600&family=JetBrains+Mono:wght@600&display=block"
    />
    <style>
      html, body { margin: 0; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; }
      body {
        display: grid;
        place-content: center;
        justify-items: center;
        gap: 36px;
        background: ${color};
        color: ${contrast};
        font-family: "JetBrains Mono", monospace;
        font-weight: 600;
      }
      p { margin: 0; line-height: 1; }
      .name { font-family: Inter, sans-serif; font-size: 48px; }
      .hex { font-size: 190px; letter-spacing: -0.02em; }
    </style>
  </head>
  <body>
    <p class="name">daily-color</p>
    <p class="hex">${color}</p>
  </body>
</html>`;

function findChrome() {
  const candidates = [
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const chrome = candidates.find((path) => path && existsSync(path));
  if (!chrome) throw new Error("Couldn't find Chrome. Set CHROME to where it is.");
  return chrome;
}

const dir = mkdtempSync(join(tmpdir(), "og-image-"));
try {
  const html = join(dir, "og-image.html");
  writeFileSync(html, page);
  execFileSync(
    findChrome(),
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--window-size=${WIDTH},${HEIGHT}`,
      // Gives the font time to arrive before the picture is taken
      "--virtual-time-budget=10000",
      `--user-data-dir=${join(dir, "profile")}`,
      `--screenshot=${out.pathname}`,
      pathToFileURL(html).href,
    ],
    { stdio: "ignore" }
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`og-image.png: ${color} for ${date}`);

// Link previews remember images for a long time, so the deployed page asks
// for the image with the date on, which makes a new address every day
if (process.argv.includes("--stamp")) {
  for (const name of ["index.html", "month.html"]) {
    const file = new URL(name, root);
    const html = readFileSync(file, "utf8")
      .replace(/og-image\.png(\?[^"]*)?"/g, `og-image.png?${date}"`)
      .replace(/(<meta property="og:image:alt" content=")[^"]*"/, `$1${color}, the color for ${date}"`);
    writeFileSync(file, html);
    console.log(`${name}: points at the image for ${date}`);
  }
}
