#!/usr/bin/env node

// An MCP (Model Context Protocol) server that lets an AI look up daily colors.
//
// MCP is JSON-RPC 2.0. With the stdio transport, the AI app starts this file
// as a child process and the two talk over stdin and stdout, one JSON message
// per line. Anything else printed to stdout would break the conversation, so
// logs go to stderr.
//
// A session goes like this:
//   1. The client sends "initialize". We agree on a protocol version and say
//      what we can do (our "capabilities": here, just tools).
//   2. The client sends "notifications/initialized". Notifications have no
//      id and never get a reply.
//   3. The client asks "tools/list" to learn what tools there are, and shows
//      their names, descriptions and input schemas to the model.
//   4. When the model wants a tool, the client sends "tools/call".
//
// Tools are one of three things a server can offer:
//   - Tools are for the model: it decides when to call them.
//   - Resources are for the app: data it can read by URI and put in front of
//     the model, like attaching a file. Here, daily-color://2027-01-01.
//   - Prompts are for the user: ready-made requests they pick from a menu,
//     often as a slash command. Here, a theme made from the day's colors.

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { getDailyPalette } from "../index.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

// Newest first. We answer in the client's version when we know it, and
// otherwise offer our newest and let the client decide whether to carry on.
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const MAX_DAYS = 31;

// Standard JSON-RPC error codes
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const RESOURCE_NOT_FOUND = -32002; // MCP's own code, for resources/read

const HEX = { type: "string", pattern: "^#[0-9a-f]{6}$" };
const PAIR = { type: "array", items: HEX, minItems: 2, maxItems: 2 };

const DAY_SCHEMA = {
  type: "object",
  properties: {
    date: { type: "string", description: "The day, as YYYY-MM-DD" },
    color: { ...HEX, description: "The day's color" },
    contrast: { ...HEX, description: "Black or white, whichever is easier to read on the day's color" },
    complementary: { ...HEX, description: "Opposite the day's color on the color wheel" },
    splitComplementary: { ...PAIR, description: "Either side of the complementary color" },
    analogous: { ...PAIR, description: "Next to the day's color on the color wheel" },
    triadic: { ...PAIR, description: "A third of the way round the color wheel each way" },
    tetradic: {
      type: "array",
      items: HEX,
      minItems: 3,
      maxItems: 3,
      description: "With the day's color, a square round the color wheel",
    },
  },
  required: ["date", "color", "contrast", "complementary", "splitComplementary", "analogous", "triadic", "tetradic"],
};

// What the model sees. The descriptions matter: they are how the model
// decides when to use the tool and what to pass it.
const TOOLS = [
  {
    name: "get_daily_colors",
    title: "Daily colors",
    description:
      "Get the daily color for a date, and the colors that go with it (complementary, split-complementary, " +
      "analogous, triadic and tetradic), as hex codes. Every date has its own color, the same for everyone. " +
      "The matching colors keep the day's color's lightness and strength. Use `days` to get several days in a row.",
    inputSchema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          description: "The day, as YYYY-MM-DD. Leave it out for today.",
        },
        days: {
          type: "integer",
          minimum: 1,
          maximum: MAX_DAYS,
          default: 1,
          description: "How many days to get, starting at `date`",
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { days: { type: "array", items: DAY_SCHEMA } },
      required: ["days"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

// Something wrong with what we were asked for, like a date that doesn't
// exist. Each kind of request reports it in its own way.
class ArgumentError extends Error {}

// One day's colors, the same for the tool, the resources and the prompt
function colorsFor(day) {
  return { date: formatDate(day), ...getDailyPalette(day) };
}

function getDailyColors({ date, days = 1, ...rest } = {}) {
  const unknown = Object.keys(rest);
  if (unknown.length) throw new ArgumentError(`Unknown argument: ${unknown.join(", ")}`);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    throw new ArgumentError(`"days" must be a whole number from 1 to ${MAX_DAYS}`);
  }

  const start = date === undefined ? today() : parseDate(date);
  const result = [];
  for (let i = 0; i < days; i++) {
    result.push(colorsFor(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
  }
  return { days: result };
}

// "Today" is the day where this server runs, which is where its user is
function today() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// A day where you are, not UTC midnight
function parseDate(value) {
  const m = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const day = m && new Date(+m[1], +m[2] - 1, +m[3]);
  if (!day || day.getMonth() !== +m[2] - 1) throw new ArgumentError(`"${value}" isn't a date like 2027-01-01`);
  return day;
}

function formatDate(day) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

function callTool({ name, arguments: args } = {}) {
  if (name !== "get_daily_colors") throw rpcError(INVALID_PARAMS, `Unknown tool: ${name}`);
  try {
    const structured = getDailyColors(args);
    return {
      // Clients that don't read structuredContent still get the same thing as text
      content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
      structuredContent: structured,
    };
  } catch (error) {
    // A tool's own failures are results with isError, not protocol errors,
    // so the model sees the message and can try again
    if (!(error instanceof ArgumentError)) throw error;
    return { content: [{ type: "text", text: error.message }], isError: true };
  }
}

// Resources. "today" is listed as it is; any other day comes from the
// template, which tells the app how to make a URI for itself.
const RESOURCES = [
  {
    uri: "daily-color://today",
    name: "today",
    title: "Today's colors",
    description: "Today's color and the colors that go with it",
    mimeType: "application/json",
  },
];

const RESOURCE_TEMPLATES = [
  {
    uriTemplate: "daily-color://{date}",
    name: "day",
    title: "A day's colors",
    description: "The color for a date (YYYY-MM-DD) and the colors that go with it",
    mimeType: "application/json",
  },
];

function readResource({ uri } = {}) {
  const m = /^daily-color:\/\/(.+)$/.exec(uri ?? "");
  try {
    if (!m) throw new ArgumentError(`There's no resource at ${uri}`);
    const colors = colorsFor(m[1] === "today" ? today() : parseDate(m[1]));
    return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(colors, null, 2) }] };
  } catch (error) {
    if (error instanceof ArgumentError) throw rpcError(RESOURCE_NOT_FOUND, error.message);
    throw error;
  }
}

// Prompts. Their arguments are always strings, filled in by the user.
const PROMPTS = [
  {
    name: "theme_from_daily_color",
    title: "Theme from the daily color",
    description:
      "Make a website color theme, as CSS custom properties, from a day's color and the colors that go with it",
    arguments: [
      { name: "date", description: "The day, as YYYY-MM-DD. Leave it out for today.", required: false },
      { name: "mode", description: '"light", "dark", or leave it out for both', required: false },
    ],
  },
];

const MODES = {
  light: "a light theme",
  dark: "a dark theme",
  both: "a light theme, and a dark one inside @media (prefers-color-scheme: dark)",
};

function getPrompt({ name, arguments: args = {} } = {}) {
  if (name !== "theme_from_daily_color") throw rpcError(INVALID_PARAMS, `Unknown prompt: ${name}`);
  const { date, mode = "both" } = args;
  if (!MODES[mode]) throw rpcError(INVALID_PARAMS, '"mode" must be "light" or "dark", or left out for both');

  let day;
  try {
    day = date ? parseDate(date) : today();
  } catch (error) {
    throw error instanceof ArgumentError ? rpcError(INVALID_PARAMS, error.message) : error;
  }
  const colors = colorsFor(day);
  const uri = `daily-color://${colors.date}`;

  return {
    description: `A theme from the color for ${colors.date}`,
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text:
            `Make a website color theme from the daily color for ${colors.date}, which is ${colors.color}. ` +
            "It and the colors that go with it are attached.\n\n" +
            `Write it as CSS custom properties on :root, for ${MODES[mode]}: background, surface, text, ` +
            "muted text, primary, accent and border. Keep the day's character, but tint the background " +
            "and surface only faintly with its hue rather than using colors at full strength. Text, muted " +
            "text and primary must each reach at least 4.5:1 contrast with the background (WCAG AA), so " +
            "make colors darker or lighter where they need it. Afterwards, say in a sentence or two which " +
            "of the day's colors went where.",
        },
      },
      {
        // An embedded resource: the data travels with the prompt, so the
        // model doesn't need to call a tool to see it
        role: "user",
        content: {
          type: "resource",
          resource: { uri, mimeType: "application/json", text: JSON.stringify(colors, null, 2) },
        },
      },
    ],
  };
}

const METHODS = {
  initialize: ({ protocolVersion } = {}) => ({
    protocolVersion: PROTOCOL_VERSIONS.includes(protocolVersion) ? protocolVersion : PROTOCOL_VERSIONS[0],
    capabilities: { tools: {}, resources: {}, prompts: {} },
    serverInfo: { name: "daily-color", title: "Daily color", version },
    instructions:
      "Look up the color of any day, and the colors that go with it, with get_daily_colors. " +
      "The same colors are resources at daily-color://YYYY-MM-DD and daily-color://today.",
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: TOOLS }),
  "tools/call": callTool,
  "resources/list": () => ({ resources: RESOURCES }),
  "resources/templates/list": () => ({ resourceTemplates: RESOURCE_TEMPLATES }),
  "resources/read": readResource,
  "prompts/list": () => ({ prompts: PROMPTS }),
  "prompts/get": getPrompt,
};

function rpcError(code, message) {
  return Object.assign(new Error(message), { code });
}

// Works out the reply to one message, or null for a notification
function handle(message) {
  if (message === null || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0") {
    return { jsonrpc: "2.0", id: null, error: { code: INVALID_REQUEST, message: "Not a JSON-RPC 2.0 message" } };
  }

  const { id, method, params } = message;
  const isNotification = id === undefined;

  // Replies to requests we never send, and notifications we don't need
  // (like notifications/initialized), are fine to ignore
  if (isNotification || method === undefined) return null;

  try {
    const run = METHODS[method];
    if (!run) throw rpcError(METHOD_NOT_FOUND, `Unknown method: ${method}`);
    return { jsonrpc: "2.0", id, result: run(params) };
  } catch (error) {
    const code = error.code ?? -32603; // Internal error
    if (code === -32603) console.error(error);
    return { jsonrpc: "2.0", id, error: { code, message: error.message } };
  }
}

function send(reply) {
  if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: "That wasn't valid JSON" } });
    return;
  }
  send(handle(message));
});
console.error(`daily-color MCP server ${version} is running on stdio`);
