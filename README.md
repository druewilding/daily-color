# daily-color

Provides a unique hex code each day

## Install

Install from [npmjs.com/package/daily-color](https://www.npmjs.com/package/daily-color):

```bash
npm install daily-color
```

## Use

In a JavaScript/TypeScript project, using NPM:

```javascript
import { getDailyColor } from "daily-color";

console.log("Today's color is:", getDailyColor());
console.log("Another day's color is:", getDailyColor(new Date("2024-11-09")));
```

Colors that go with the day's color, worked out in OKLCH so they keep its lightness and strength (on gray days they get a little extra strength, so there's always some color):

```javascript
import { getDailyPalette, getPalette } from "daily-color";

const palette = getDailyPalette(); // or getDailyPalette(new Date("2024-11-09"))
palette.color; // the day's color, e.g. "#7ad2f9"
palette.contrast; // "#000000" or "#ffffff", whichever reads better on it
palette.complementary; // "#ffb086"
palette.splitComplementary; // ["#ffabac", "#ecbc6f"]
palette.analogous; // ["#5edbdf", "#a2c7ff"]
palette.triadic; // ["#fba8d1", "#cbcb74"]
palette.tetradic; // ["#e4aef3", "#ffb086", "#a1d691"]

getPalette("#3fa2c1"); // the same, for any color
```

Black or white text, whichever is easier to read on a color:

```javascript
import { contrastColor } from "daily-color";

contrastColor("#7ad2f9"); // "#000000"
contrastColor("#1935a4"); // "#ffffff"
```

Directly loading the bundled JavaScript, for static projects not using NPM:

```html
<script type="module">
  import { getDailyColor } from "https://www.druewilding.com/daily-color/dist/daily-color.js";

  console.log("Today's color is:", getDailyColor());
  console.log("Another day's color is:", getDailyColor(new Date("2024-11-09")));
</script>
```

Or as a plain script, which sets `window.DailyColor`. Plain scripts in `<head>` run before the page is drawn, so the color is there from the very first frame. Pin a version from jsDelivr so it never changes under you:

```html
<script src="https://cdn.jsdelivr.net/npm/daily-color@3/dist/daily-color.umd.js"></script>
<script>
  document.documentElement.style.setProperty("--day", DailyColor.getDailyColor());
</script>
```

### Building your own colors

The color tools behind the palette are there too, for making a whole theme from the day's color:

```javascript
import { contrastRatio, getDailyColor, oklch, readableOn, toOklch } from "daily-color";

const { l, c, h } = toOklch(getDailyColor()); // lightness 0–1, chroma 0–0.37, hue 0–360°
const pale = oklch(0.97, 0.02, h); // a background faintly tinted with the day's hue
const link = readableOn(getDailyColor(), pale); // darker or lighter until it reads at 4.5:1
contrastRatio(link, pale); // 4.5 or more

readableOn(getDailyColor(), "#ffffff", 7); // ask for more contrast
readableOn({ l: 0.9, c: 0.25, h }, "#ffffff"); // keep chroma that only fits once it's darker
```

`oklch()` brings the chroma down when a color doesn't fit in sRGB, so its lightness and hue stay true. `readableOn()` keeps the hue and chroma and only moves the lightness: darker on a light background, lighter on a dark one.

Using the CLI:

```bash
dailycolor                        # today's color
dailycolor complementary          # the color opposite it
dailycolor triadic analogous      # several, labeled
dailycolor --date tomorrow        # tomorrow's color (or today, or yesterday)
dailycolor all --date 2027-01-01  # everything, for another day
dailycolor --help                 # all the options
dailycolor --version
```

### For your AI

daily-color comes with an [MCP](https://modelcontextprotocol.io) server, so an AI assistant can look up the color of any day and the colors that go with it. It has:

- A tool, `get_daily_colors`, which the AI uses when it wants colors. It takes an optional `date` (like `2027-01-01`, or `today`, `tomorrow` or `yesterday`; today if left out) and `days` (up to 31 days in a row).
- Resources, which you can attach to a conversation yourself: `daily-color://today`, or any day, like `daily-color://2027-01-01`. Apps that subscribe to `daily-color://today` hear when it changes at midnight.
- A prompt, `theme_from_daily_color`, which asks for a website color theme made from a day's colors. It takes an optional `date`, and `mode` (`light` or `dark`, or leave it out for both). In Claude Code it's the `/mcp__daily-color__theme_from_daily_color` command, like `/mcp__daily-color__theme_from_daily_color tomorrow dark`.

Apps that support it can suggest dates and modes as you type them.

In Claude Code:

```bash
claude mcp add daily-color -- npx -y -p daily-color daily-color-mcp
```

In Claude Desktop (Settings → Developer → Edit Config) or Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "daily-color": {
      "command": "npx",
      "args": ["-y", "-p", "daily-color", "daily-color-mcp"]
    }
  }
}
```

In VS Code (`.vscode/mcp.json`):

```json
{
  "servers": {
    "daily-color": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "-p", "daily-color", "daily-color-mcp"]
    }
  }
}
```

Then ask something like "What's today's color, and what goes with it?" or "Give me the colors for next week".

To try the server out by hand, open it in the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node bin/daily-color-mcp.js
```

Just want to see today's color?

There is a demo on [www.druewilding.com/daily-color](https://www.druewilding.com/daily-color/)

Want to see a particular date? No problem, just add a `date` parameter, for example [www.druewilding.com/daily-color/?date=2025-01-29](https://www.druewilding.com/daily-color/?date=2025-01-29). It also knows `?date=today`, `?date=tomorrow` and `?date=yesterday`, and `?date=random` picks any day this century. So does the wallpaper below.

And if you want to see the coming colors for the next month you can see them on [www.druewilding.com/daily-color/month](https://www.druewilding.com/daily-color/month)

There's also a wallpaper for your computer, in the day's color and the colors that go with it, on [www.druewilding.com/daily-color/wallpaper](https://www.druewilding.com/daily-color/wallpaper). It's different every day. Add `?plain` to the address to leave the label off. To have it change by itself, open it in an app that shows a web page as your desktop, like [Plash](https://sindresorhus.com/plash) on a Mac. Left open, it turns over at midnight.

On a Mac, `npm run wallpaper` makes it into a picture for each of your screens and sets it as your wallpaper, which also puts it on the lock screen. `npm run wallpaper -- --install` does that every night just after midnight, and `npm run wallpaper -- --uninstall` stops it. The pictures are kept in `~/Pictures/Daily Color` for 30 days.

## Development

Install dependencies:

```bash
npm install
```

See the demo page at [localhost:6766](http://localhost:6766):

```bash
npm run dev
```

Make the pictures in the day's color: the one that shows when someone shares the page, and the home screen icons for phones. It needs Chrome, and the site makes new ones every day when it deploys:

```bash
npm run images                        # today's
npm run images -- --date 2027-01-01   # another day's
```

Run tests:

```bash
npm run test
```

Compile the dist code, for projects without NPM:

```bash
npm run webpack
```

The project uses ESLint and Prettier to ensure consistent coding standards.

```bash
npm run lint
npm run format
npm run package:lint
```

- `lint` will check for errors and fix formatting in `.ts` and `.js` files.
- `format` will apply format rules to all possible files.
- `package:lint` will warn of any inconsistencies in the `package.json` file.
