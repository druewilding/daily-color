#!/usr/bin/env node

// Makes today's wallpaper.html into a picture for each of your screens, and
// sets it as your Mac's wallpaper. The lock screen shows the wallpaper too,
// which an app like Plash can't change.
//
//   node scripts/wallpaper.js              today's wallpaper, now
//   node scripts/wallpaper.js --plain      without the label
//   node scripts/wallpaper.js --install    every night just after midnight,
//                                          and when you log in
//   node scripts/wallpaper.js --uninstall  stop doing that
//
// It draws them with headless Chrome. Set CHROME to use another browser. The
// pictures go in ~/Pictures/Daily Color, and the last 30 days are kept.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LABEL = "com.druewilding.daily-color.wallpaper";
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = join(homedir(), "Library", "Logs", "daily-color-wallpaper.log");
const FOLDER = join(homedir(), "Pictures", "Daily Color");
const KEEP = 30;

if (process.platform !== "darwin") throw new Error("This sets the wallpaper on a Mac, so it only works on one.");

if (process.argv.includes("--install")) install();
else if (process.argv.includes("--uninstall")) uninstall();
else setWallpaper();

function setWallpaper() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const page = pathToFileURL(fileURLToPath(new URL("../wallpaper.html", import.meta.url)));
  page.searchParams.set("date", date);
  if (process.argv.includes("--plain")) page.search += "&plain";

  mkdirSync(FOLDER, { recursive: true });
  const chrome = findChrome();
  const profile = mkdtempSync(join(tmpdir(), "daily-color-wallpaper-"));
  const screens = jxa(`
    ObjC.import("AppKit");
    const screens = $.NSScreen.screens;
    const out = [];
    for (let i = 0; i < screens.count; i++) {
      const s = screens.objectAtIndex(i);
      out.push({ width: s.frame.size.width, height: s.frame.size.height, scale: s.backingScaleFactor });
    }
    JSON.stringify(out);
  `);

  try {
    // One picture for each size of screen, named by the date, so macOS sees
    // a new file and doesn't keep showing yesterday's from its cache
    const files = JSON.parse(screens).map(({ width, height, scale }) => {
      const pixels = `${Math.round(width * scale)}x${Math.round(height * scale)}`;
      const file = join(FOLDER, `daily-color-${date}-${pixels}.png`);
      if (!existsSync(file)) {
        const run = spawnSync(
          chrome,
          [
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            `--force-device-scale-factor=${scale}`,
            `--window-size=${Math.round(width)},${Math.round(height)}`,
            // Gives the label's fonts time to arrive before the picture is taken
            "--virtual-time-budget=10000",
            "--allow-file-access-from-files",
            `--user-data-dir=${profile}`,
            `--screenshot=${file}`,
            page.href,
          ],
          { encoding: "utf8" }
        );
        if (run.error || !existsSync(file)) {
          throw new Error(`Chrome didn't make ${file}\n${run.error ?? ""}${run.stderr ?? ""}`);
        }
      }
      return file;
    });

    jxa(`
      ObjC.import("AppKit");
      const files = ${JSON.stringify(files)};
      const screens = $.NSScreen.screens;
      for (let i = 0; i < screens.count; i++) {
        const url = $.NSURL.fileURLWithPath(files[i]);
        const ok = $.NSWorkspace.sharedWorkspace.setDesktopImageURLForScreenOptionsError(
          url, screens.objectAtIndex(i), $({}), null);
        if (!ok) throw new Error("Couldn't set the wallpaper to " + files[i]);
      }
    `);
    for (const file of new Set(files)) console.log(`${new Date().toISOString()} wallpaper: ${file}`);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }

  // Keep the last month's, so the folder doesn't grow forever
  const days = [...new Set(readdirSync(FOLDER).map((f) => /^daily-color-(\d{4}-\d{2}-\d{2})-/.exec(f)?.[1]))]
    .filter(Boolean)
    .sort();
  for (const old of days.slice(0, -KEEP)) {
    for (const f of readdirSync(FOLDER)) if (f.startsWith(`daily-color-${old}-`)) rmSync(join(FOLDER, f));
  }
}

// Runs a bit of JavaScript for Automation, which can reach macOS's own
// wallpaper and screen settings without asking to control another app
function jxa(script) {
  return execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { encoding: "utf8" }).trim();
}

function findChrome() {
  const candidates = [
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  const chrome = candidates.find((path) => path && existsSync(path));
  if (!chrome) throw new Error("Couldn't find Chrome. Set CHROME to where it is.");
  return chrome;
}

// A launchd job, which is how macOS runs things on a schedule. It runs just
// after midnight, and when you log in in case the Mac was off at midnight.
// A Mac that was asleep at midnight runs it when it wakes up.
function install() {
  const node = realpathSync(process.execPath);
  const script = fileURLToPath(import.meta.url);
  const args = [node, script, ...(process.argv.includes("--plain") ? ["--plain"] : [])];
  const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  writeFileSync(
    PLIST,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${xml(a)}</string>`).join("\n")}
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>0</integer>
    <key>Minute</key>
    <integer>1</integer>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(LOG)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(LOG)}</string>
</dict>
</plist>
`
  );
  const domain = `gui/${process.getuid()}`;
  spawnSync("/bin/launchctl", ["bootout", `${domain}/${LABEL}`]); // in case it's there already
  execFileSync("/bin/launchctl", ["bootstrap", domain, PLIST]);
  console.log(`Installed. It runs now, every night just after midnight, and when you log in.
It uses Node at ${node}. If you remove that version, run --install again.
What it did is in ${LOG}`);
}

function uninstall() {
  spawnSync("/bin/launchctl", ["bootout", `gui/${process.getuid()}/${LABEL}`]);
  rmSync(PLIST, { force: true });
  console.log(`Uninstalled. The pictures are still in ${FOLDER}`);
}
