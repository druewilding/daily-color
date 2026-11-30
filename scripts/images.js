#!/usr/bin/env node

// Makes the day's pictures for the site, all in the day's color:
//
//   og-image.png           what shows when someone shares the page, with
//                          "daily-color" and the hex code in the contrast color
//   apple-touch-icon.png   the icon on an iPhone or iPad home screen
//   icon-192.png           Android's icons, from manifest.webmanifest: a dot,
//   icon-512.png             and a full square that Android can cut into
//   icon-maskable-512.png    whatever shape the phone uses
//
// Link previews and home screens don't run JavaScript, so these have to be
// real images. The "Deploy please" workflow makes new ones every day.
//
//   node scripts/images.js                     today's, where you are
//   node scripts/images.js --date 2027-01-01   another day's, to see how they look
//   node scripts/images.js --stamp             also put today's color in the pages,
//                                              favicon.svg and manifest.webmanifest
//   TZ=UTC node scripts/images.js              today in another time zone
//
// It draws them with headless Chrome. Set CHROME to use another browser.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The same build the pages use, so the pictures always match what they show
import { getDailyPalette } from "../dist/daily-color.js";

const root = new URL("..", import.meta.url);

const dateArg = process.argv[process.argv.indexOf("--date") + 1];
const m = process.argv.includes("--date") && /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateArg ?? "");
const now = new Date();
const today = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
// A day that doesn't exist rolls over into the next month, and Date reads
// years 0 to 99 as 1900 to 1999, so the day has to come back as it went in
if (
  process.argv.includes("--date") &&
  (!m || today.getFullYear() !== +m[1] || today.getMonth() !== +m[2] - 1 || today.getDate() !== +m[3])
) {
  throw new Error(`"${dateArg}" isn't a date like 2027-01-01`);
}
const pad = (n) => String(n).padStart(2, "0");
const date = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
const { color, contrast } = getDailyPalette(today);

// A faint ring in the contrast color, so a pale dot still shows on white
const ring = `stroke="${contrast}" stroke-opacity="0.35"`;

// A dot on nothing, for places that show the icon as it is
const dot = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <circle cx="50" cy="50" r="46" fill="${color}" ${ring} stroke-width="3" />
</svg>`;

// A dot on a full square of the color shaded towards the contrast color, for
// places that cut the icon into their own shape. The dot stays inside the
// middle 80%, which Android promises never to cut into.
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="${color}" />
  <rect width="100" height="100" fill="${contrast}" fill-opacity="0.22" />
  <circle cx="50" cy="50" r="34" fill="${color}" />
</svg>`;

const og = `
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Inter:wght@600&family=JetBrains+Mono:wght@600&display=block"
  />
  <style>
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
  <p class="name">daily-color</p>
  <p class="hex">${color}</p>`;

const IMAGES = [
  { file: "og-image.png", width: 1200, height: 630, body: og },
  { file: "apple-touch-icon.png", width: 180, height: 180, body: tile },
  { file: "icon-192.png", width: 192, height: 192, body: dot },
  { file: "icon-512.png", width: 512, height: 512, body: dot },
  { file: "icon-maskable-512.png", width: 512, height: 512, body: tile },
];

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

const chrome = findChrome();
const dir = mkdtempSync(join(tmpdir(), "daily-color-images-"));
try {
  for (const { file, width, height, body } of IMAGES) {
    const html = join(dir, file.replace(".png", ".html"));
    const png = fileURLToPath(new URL(file, root));
    rmSync(png, { force: true }); // so yesterday's can't pass for today's
    writeFileSync(
      html,
      `<!doctype html><meta charset="utf-8" />
      <style>
        html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
        body > svg { display: block; width: 100%; height: 100%; }
      </style>
      ${body}`
    );
    const run = spawnSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--default-background-color=00000000", // so the dot's corners are see-through
        `--window-size=${width},${height}`,
        // Gives fonts time to arrive before the picture is taken
        "--virtual-time-budget=10000",
        `--user-data-dir=${join(dir, "profile")}`,
        `--screenshot=${png}`,
        pathToFileURL(html).href,
      ],
      { encoding: "utf8" }
    );
    // Chrome can finish happily without taking the picture, and the site
    // shouldn't deploy without it. Its output is mostly noise, so it's only
    // shown when something went wrong.
    if (run.error || !existsSync(png)) {
      throw new Error(`Chrome didn't make ${file}\n${run.error ?? ""}${run.stderr ?? ""}`);
    }
    console.log(`${file}: ${color} for ${date}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function rewrite(name, change) {
  const file = new URL(name, root);
  writeFileSync(file, change(readFileSync(file, "utf8")));
}

if (process.argv.includes("--stamp")) {
  // Link previews remember images for a long time, so the deployed pages ask
  // for the image with the date on, which makes a new address every day
  for (const name of ["index.html", "month.html", "wallpaper.html"]) {
    rewrite(name, (html) =>
      html
        .replace(/og-image\.png(\?[^"]*)?"/g, `og-image.png?${date}"`)
        .replace(/(<meta property="og:image:alt" content=")[^"]*"/, `$1${color}, the color for ${date}"`)
    );
    console.log(`${name}: points at the image for ${date}`);
  }

  // Browsers color the tab's dot themselves, but anything that only fetches
  // the icon gets this one
  rewrite("favicon.svg", (svg) =>
    svg.replace(/fill="#[0-9a-f]{6}"/, `fill="${color}"`).replace(/stroke="#[0-9a-f]{6}"/, `stroke="${contrast}"`)
  );
  console.log(`favicon.svg: ${color}`);

  // The color of the bar and splash screen when the site is on a home screen
  rewrite(
    "manifest.webmanifest",
    (json) => JSON.stringify({ ...JSON.parse(json), theme_color: color, background_color: color }, null, 2) + "\n"
  );
  console.log(`manifest.webmanifest: ${color}`);
}
