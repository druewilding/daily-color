import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";

import { getDailyPalette } from "../index.js";

// The servers' clock is set to midday on a fixed day, so "today" is the same
// for every server and every test, even when the tests run over midnight
const NOW = "2026-06-15T12:00:00"; // local time
const today = () => new Date(2026, 5, 15);

// Sends messages to the MCP server, one per line, and gives back its replies
function mcp(...messages) {
  const input = messages.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join("\n") + "\n";
  const env = { ...process.env, DAILY_COLOR_MCP_NOW: NOW };
  const { stdout } = spawnSync("node", ["bin/daily-color-mcp.js"], { input, encoding: "utf8", env });
  return stdout.trim().split("\n").filter(Boolean).map(JSON.parse);
}

const request = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const call = (args) => mcp(request(1, "tools/call", { name: "get_daily_colors", arguments: args }))[0].result;

test("the MCP server introduces itself and agrees a protocol version", () => {
  const [reply] = mcp(request(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {} }));
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(reply.id, 1);
  assert.equal(reply.result.protocolVersion, "2025-06-18");
  assert.deepEqual(reply.result.capabilities, {
    tools: {},
    resources: { subscribe: true },
    prompts: {},
    completions: {},
  });
  const { icons, ...info } = reply.result.serverInfo;
  assert.deepEqual(info, { name: "daily-color", title: "Daily color", version });

  // Its icon is a dot of today's color
  assert.equal(icons.length, 1);
  assert.equal(icons[0].mimeType, "image/svg+xml");
  const svg = Buffer.from(icons[0].src.replace("data:image/svg+xml;base64,", ""), "base64").toString();
  assert.match(svg, new RegExp(`<circle [^>]*fill="${getDailyPalette(today()).color}"`));

  const [future] = mcp(request(1, "initialize", { protocolVersion: "2099-01-01" }));
  assert.match(future.result.protocolVersion, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(future.result.protocolVersion, "2099-01-01");
});

test("the MCP server lists its tool", () => {
  const [reply] = mcp(request(1, "tools/list"));
  assert.deepEqual(
    reply.result.tools.map((t) => t.name),
    ["get_daily_colors"]
  );
});

test("the MCP tool gives a day's color and the colors that go with it", () => {
  const result = call({ date: "2024-11-09" });
  const expected = { days: [{ date: "2024-11-09", ...getDailyPalette(new Date(2024, 10, 9)) }] };
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(JSON.parse(result.content[0].text), expected);
  assert.equal(result.isError, undefined);
});

test("the MCP tool gives today's colors when there's no date", () => {
  assert.equal(call({}).structuredContent.days[0].color, getDailyPalette(today()).color);
  assert.equal(call(undefined).structuredContent.days[0].color, getDailyPalette(today()).color);
});

test("the MCP tool gives several days in a row, across months", () => {
  const { days } = call({ date: "2026-12-30", days: 4 }).structuredContent;
  assert.deepEqual(
    days.map((d) => d.date),
    ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]
  );
  assert.equal(days[2].color, getDailyPalette(new Date(2027, 0, 1)).color);
});

test("the MCP tool tells the model what was wrong with its arguments", () => {
  for (const args of [{ date: "2027-02-30" }, { date: "next week" }, { days: 0 }, { days: 32 }, { colour: "red" }]) {
    const result = call(args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.ok(result.content[0].text.length > 0);
  }
});

test("the MCP server answers ping, ignores notifications, and reports protocol errors", () => {
  const replies = mcp(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    request(1, "ping"),
    "not json",
    request(2, "sampling/createMessage"),
    request(3, "tools/call", { name: "get_weather" })
  );
  assert.deepEqual(replies[0], { jsonrpc: "2.0", id: 1, result: {} });
  assert.equal(replies[1].error.code, -32700);
  assert.equal(replies[2].error.code, -32601);
  assert.equal(replies[3].error.code, -32602);
  assert.equal(replies.length, 4);
});

const read = (uri) => mcp(request(1, "resources/read", { uri }))[0];

test("the MCP server lists today as a resource, and a template for any day", () => {
  const [resources, templates] = mcp(request(1, "resources/list"), request(2, "resources/templates/list"));
  assert.deepEqual(
    resources.result.resources.map((r) => r.uri),
    ["daily-color://today"]
  );
  assert.deepEqual(
    templates.result.resourceTemplates.map((t) => t.uriTemplate),
    ["daily-color://{date}"]
  );
});

test("the MCP resources hold a day's colors", () => {
  const { contents } = read("daily-color://2024-11-09").result;
  assert.equal(contents[0].uri, "daily-color://2024-11-09");
  assert.equal(contents[0].mimeType, "application/json");
  assert.deepEqual(JSON.parse(contents[0].text), { date: "2024-11-09", ...getDailyPalette(new Date(2024, 10, 9)) });

  const todays = JSON.parse(read("daily-color://today").result.contents[0].text);
  assert.equal(todays.color, getDailyPalette(today()).color);
});

test("the MCP server says when there's no such resource", () => {
  for (const uri of ["daily-color://2027-02-30", "daily-color://next-week", "https://example.com", undefined]) {
    assert.equal(read(uri).error.code, -32002, uri);
  }
});

test("the MCP server lists its prompt", () => {
  const [reply] = mcp(request(1, "prompts/list"));
  const [prompt] = reply.result.prompts;
  assert.equal(prompt.name, "theme_from_daily_color");
  assert.deepEqual(
    prompt.arguments.map((a) => [a.name, a.required]),
    [
      ["date", false],
      ["mode", false],
    ]
  );
});

test("the MCP prompt asks for a theme, with the day's colors attached", () => {
  const get = (args) => mcp(request(1, "prompts/get", { name: "theme_from_daily_color", arguments: args }))[0];

  const { messages } = get({ date: "2024-11-09", mode: "dark" }).result;
  assert.match(messages[0].content.text, /2024-11-09.*#7ad2f9/);
  assert.match(messages[0].content.text, /a dark theme/);
  assert.equal(messages[1].content.type, "resource");
  assert.equal(messages[1].content.resource.uri, "daily-color://2024-11-09");
  assert.equal(JSON.parse(messages[1].content.resource.text).complementary, "#ffb086");

  const todays = get(undefined).result.messages;
  assert.match(todays[0].content.text, new RegExp(getDailyPalette(today()).color));
  assert.match(todays[0].content.text, /prefers-color-scheme: dark/);

  assert.equal(get({ date: "2027-02-30" }).error.code, -32602);
  assert.equal(get({ mode: "sepia" }).error.code, -32602);
  assert.equal(mcp(request(1, "prompts/get", { name: "poem" }))[0].error.code, -32602);
});

const completeFor = (ref, name, value) => mcp(request(1, "completion/complete", { ref, argument: { name, value } }))[0];
const themePrompt = { type: "ref/prompt", name: "theme_from_daily_color" };
const dayTemplate = { type: "ref/resource", uri: "daily-color://{date}" };

test("the MCP server suggests prompt arguments as they're typed", () => {
  assert.deepEqual(completeFor(themePrompt, "mode", "").result.completion.values, ["light", "dark"]);
  assert.deepEqual(completeFor(themePrompt, "mode", "d").result.completion.values, ["dark"]);
  assert.deepEqual(completeFor(themePrompt, "mode", "x").result.completion.values, []);

  // Nothing typed: the named days, then the coming days from today
  const upcoming = completeFor(themePrompt, "date", "").result.completion;
  assert.deepEqual(upcoming.values.slice(0, 4), ["today", "tomorrow", "yesterday", "2026-06-15"]);
  assert.equal(upcoming.values.length, 100);
  assert.equal(upcoming.hasMore, true);
  assert.equal(upcoming.total, 3 + 365);
  assert.deepEqual(completeFor(themePrompt, "date", "tom").result.completion.values, ["tomorrow"]);

  // Any month of any year, once it's typed
  const february = completeFor(themePrompt, "date", "2031-02").result.completion;
  assert.equal(february.values.length, 28);
  assert.equal(february.values[0], "2031-02-01");
  assert.equal(february.hasMore, false);
});

test("the MCP server suggests days for the resource template", () => {
  assert.deepEqual(completeFor(dayTemplate, "date", "to").result.completion.values, ["today", "tomorrow"]);
  assert.deepEqual(completeFor(dayTemplate, "date", "2031-12-3").result.completion.values, [
    "2031-12-30",
    "2031-12-31",
  ]);
  assert.equal(completeFor({ type: "ref/prompt", name: "poem" }, "date", "").error.code, -32602);
});

test("the MCP server lets clients subscribe to resources that exist", () => {
  const replies = mcp(
    request(1, "resources/subscribe", { uri: "daily-color://today" }),
    request(2, "resources/subscribe", { uri: "daily-color://2027-01-01" }),
    request(3, "resources/subscribe", { uri: "daily-color://2027-02-30" }),
    request(4, "resources/unsubscribe", { uri: "daily-color://today" })
  );
  assert.deepEqual(replies[0].result, {});
  assert.deepEqual(replies[1].result, {});
  assert.equal(replies[2].error.code, -32002);
  assert.deepEqual(replies[3].result, {});
});

// Starts the server just before midnight on New Year's Eve, keeps it running,
// and gives back everything it sends in the next second and a half. The
// clock starts when the server does, so the wait starts when it says it's
// running, however long Node takes to get going.
function aroundMidnight(...messages) {
  const server = spawn("node", ["bin/daily-color-mcp.js"], {
    env: { ...process.env, DAILY_COLOR_MCP_NOW: "2026-12-31T23:59:59.500" }, // local time
  });
  const received = [];
  createInterface({ input: server.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    received.push(message);
    // Once the day changes, ask what today is now
    if (message.method === "notifications/resources/updated") {
      server.stdin.write(JSON.stringify(request(99, "resources/read", { uri: message.params.uri })) + "\n");
    }
  });
  for (const message of messages) server.stdin.write(JSON.stringify(message) + "\n");
  return new Promise((resolve) => {
    createInterface({ input: server.stderr }).on("line", (line) => {
      if (!line.includes("running on stdio")) return;
      setTimeout(() => {
        server.stdin.end();
        resolve(received);
      }, 1500);
    });
  });
}

test("the MCP server tells subscribers when today's colors change at midnight", async () => {
  const [subscribed, unsubscribed] = await Promise.all([
    aroundMidnight(
      request(1, "resources/subscribe", { uri: "daily-color://today" }),
      request(2, "resources/subscribe", { uri: "daily-color://tomorrow" }),
      request(3, "resources/subscribe", { uri: "daily-color://2027-01-01" })
    ),
    aroundMidnight(
      request(1, "resources/subscribe", { uri: "daily-color://today" }),
      request(2, "resources/unsubscribe", { uri: "daily-color://today" })
    ),
  ]);

  const updates = subscribed.filter((m) => m.method === "notifications/resources/updated");
  // Tomorrow moves on too, but a fixed date never changes
  assert.deepEqual(
    updates.map((m) => m.params.uri),
    ["daily-color://today", "daily-color://tomorrow"]
  );
  const newDay = JSON.parse(subscribed.find((m) => m.id === 99).result.contents[0].text);
  assert.equal(newDay.date, "2027-01-01");

  assert.equal(unsubscribed.filter((m) => m.method).length, 0);
});

test("the MCP server reads a blank prompt argument as left out", () => {
  const [reply] = mcp(request(1, "prompts/get", { name: "theme_from_daily_color", arguments: { date: "", mode: "" } }));
  assert.match(reply.result.messages[0].content.text, /2026-06-15/);
  assert.match(reply.result.messages[0].content.text, /prefers-color-scheme: dark/);
});

test("the MCP server doesn't mistake years 0 to 99 for 1900 to 1999", () => {
  assert.equal(call({ date: "0050-06-01" }).isError, true);
  assert.equal(read("daily-color://0050-06-01").error.code, -32002);
});

test("the MCP server says when params aren't an object", () => {
  for (const params of [null, "today", [1]]) {
    assert.equal(mcp({ jsonrpc: "2.0", id: 1, method: "resources/read", params })[0].error.code, -32602);
  }
  const result = mcp(request(1, "tools/call", { name: "get_daily_colors", arguments: null }))[0].result;
  assert.equal(result.structuredContent.days[0].date, "2026-06-15");
});

test("the MCP server knows today, tomorrow and yesterday", () => {
  const colorOn = (day) => getDailyPalette(day).color;

  const { days } = call({ date: "tomorrow", days: 2 }).structuredContent;
  assert.deepEqual(
    days.map((d) => [d.date, d.color]),
    [
      ["2026-06-16", colorOn(new Date(2026, 5, 16))],
      ["2026-06-17", colorOn(new Date(2026, 5, 17))],
    ]
  );
  assert.equal(call({ date: "Yesterday" }).structuredContent.days[0].date, "2026-06-14");
  assert.equal(call({ date: " today " }).structuredContent.days[0].date, "2026-06-15");
  assert.equal(call({ date: "constructor" }).isError, true);

  assert.equal(JSON.parse(read("daily-color://tomorrow").result.contents[0].text).date, "2026-06-16");

  const theme = (date) =>
    mcp(request(1, "prompts/get", { name: "theme_from_daily_color", arguments: { date } }))[0].result.messages;
  assert.match(theme("tomorrow")[0].content.text, /2026-06-16/);
  assert.match(theme("today")[0].content.text, /2026-06-15/);
});
