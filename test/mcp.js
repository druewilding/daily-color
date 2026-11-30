import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { getDailyPalette } from "../index.js";

// Sends messages to the MCP server, one per line, and gives back its replies
function mcp(...messages) {
  const input = messages.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join("\n") + "\n";
  const { stdout } = spawnSync("node", ["bin/daily-color-mcp.js"], { input, encoding: "utf8" });
  return stdout.trim().split("\n").filter(Boolean).map(JSON.parse);
}

const request = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const call = (args) => mcp(request(1, "tools/call", { name: "get_daily_colors", arguments: args }))[0].result;
const today = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

test("the MCP server introduces itself and agrees a protocol version", () => {
  const [reply] = mcp(request(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {} }));
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(reply.id, 1);
  assert.equal(reply.result.protocolVersion, "2025-06-18");
  assert.deepEqual(reply.result.capabilities, { tools: {} });
  assert.deepEqual(reply.result.serverInfo, { name: "daily-color", title: "Daily color", version });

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
  for (const args of [{ date: "2027-02-30" }, { date: "tomorrow" }, { days: 0 }, { days: 32 }, { colour: "red" }]) {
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
    request(2, "resources/list"),
    request(3, "tools/call", { name: "get_weather" })
  );
  assert.deepEqual(replies[0], { jsonrpc: "2.0", id: 1, result: {} });
  assert.equal(replies[1].error.code, -32700);
  assert.equal(replies[2].error.code, -32601);
  assert.equal(replies[3].error.code, -32602);
  assert.equal(replies.length, 4);
});
