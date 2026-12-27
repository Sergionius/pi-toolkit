import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import test from "node:test";
import { join } from "node:path";
import * as collect from "../extensions/insights/collect.ts";
import * as aggregate from "../extensions/insights/aggregate.ts";
import * as events from "../extensions/lib/usage-events.ts";
import type { SessionInfo, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { UsageEvent } from "../extensions/lib/usage-events.ts";
const now = Date.parse("2026-01-08T12:00:00Z");
type SessionMessageEntry = Extract<SessionEntry, { type: "message" }>;
const entry = (id: string, timestamp: string, message: SessionMessageEntry["message"]): SessionEntry => ({ type: "message", id, parentId: null, timestamp, message });
const assistant = (id: string, timestamp: string, model = "m1", provider = "p1", cost = 0): SessionEntry => entry(id, timestamp, { role: "assistant", api: "test", model, provider, stopReason: "stop", usage: { input: 0, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { input: 0, output: cost, cacheRead: 0, cacheWrite: 0, total: cost } }, content: [], timestamp: Date.parse(timestamp) });
const user = (id: string, timestamp: string): SessionEntry => entry(id, timestamp, { role: "user", content: "hello", timestamp: Date.parse(timestamp) });
const tool = (id: string, timestamp: string, isError = false): SessionEntry => entry(id, timestamp, { role: "toolResult", toolCallId: id, toolName: "read", content: [], isError, timestamp: Date.parse(timestamp) });

function info(path: string, cwd: string, modified = now): SessionInfo { return { path, id: path, cwd, created: new Date(modified), modified: new Date(modified), messageCount: 3, firstMessage: "", allMessagesText: "" }; }

test("parseInsightsArgs supports defaults, periods, project, and all", () => {
  assert.deepEqual(collect.parseInsightsArgs("", "/project"), { days: 7, project: "/project", all: false, cwd: "/project" });
  assert.equal(collect.parseInsightsArgs("30d --all", "/project").days, 30);
  assert.equal(collect.parseInsightsArgs("--project /other 14d", "/project").project, "/other");
  assert.throws(() => collect.parseInsightsArgs("0d", "/project"), /whole number/);
});

test("collects sessions read-only and skips damaged files", async () => {
  const calls: string[] = [];
  const records = new Map([["ok", { info: info("ok", "/project"), entries: [user("u", new Date(now - 1000).toISOString()), assistant("a", new Date(now - 1000).toISOString())] }]]);
  const result = await collect.collectInsights({ days: 7, project: "/project", all: false, cwd: "/project", now }, {
    list: async () => [info("ok", "/project"), info("bad", "/project")],
    open: ((path: string) => { calls.push(path); if (path === "bad") throw new Error("corrupt"); return { buildContextEntries: () => records.get(path)?.entries ?? [] }; }) as typeof import("@earendil-works/pi-coding-agent").SessionManager.open,
  });
  assert.deepEqual(calls, ["ok", "bad"]);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.skippedSessions, 1);
});

test("aggregates messages, tools, errors, tokens, dimensions, and zero cost", () => {
  const data = { since: now - 86400000, until: now, sessions: [{ info: info("one", "/project"), entries: [user("u", new Date(now - 1000).toISOString()), assistant("a", new Date(now - 1000).toISOString()), tool("t", new Date(now - 1000).toISOString(), true), assistant("dup", new Date(now - 1000).toISOString())] }], usageEvents: [{ id: "e", timestamp: now - 1000, project: "/project", name: "commit", kind: "command" as const, outcome: "success" as const }], skippedSessions: 0, invalidUsageEvents: 0 };
  const summary = aggregate.aggregateInsights(data);
  assert.equal(summary.totals.messages, 3);
  assert.equal(summary.totals.toolCalls, 1);
  assert.equal(summary.totals.errors, 1);
  assert.equal(summary.totals.tokens, 20);
  assert.equal(summary.totals.cost, 0);
  assert.equal(summary.totals.costKnown, true);
  assert.equal(summary.commands.commit.count, 1);
});

test("deduplicates entry IDs and keeps command mentions out of usage", () => {
  const timestamp = new Date(now - 1000).toISOString();
  const data = { since: now - 86400000, until: now, sessions: [{ info: info("one", "/project"), entries: [assistant("same", timestamp), assistant("same", timestamp)] }], usageEvents: [], skippedSessions: 0, invalidUsageEvents: 0 };
  const summary = aggregate.aggregateInsights(data);
  assert.equal(summary.totals.tokens, 10);
  assert.deepEqual(summary.commands, {});
});

test("command usage records an anonymized project and no arguments", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-insights-command-"));
  process.env.PI_TOOLKIT_USAGE_EVENTS_FILE = join(dir, "events.jsonl");
  events.setUsageCollectionEnabled(true);
  await events.recordCommandUsage({ cwd: "/private/project" }, "commit", "success");
  const read = await events.readUsageEvents();
  assert.equal(read.events.length, 1);
  assert.equal(read.events[0].name, "commit");
  assert.match(read.events[0].project, /^[a-f0-9]{20}$/);
  assert.doesNotMatch(read.events[0].project, /private|project/);
  assert.equal("args" in read.events[0], false);
  await rm(dir, { recursive: true, force: true });
});

test("usage event storage is opt-in and strips untrusted payload fields", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-insights-"));
  process.env.PI_TOOLKIT_USAGE_EVENTS_FILE = join(dir, "events.jsonl");
  events.setUsageCollectionEnabled(false);
  const untrustedEvent = { project: "/p", name: "commit", kind: "command" as const, outcome: "success" as const, args: "secret" };
  await events.recordUsageEvent(untrustedEvent);
  assert.deepEqual((await events.readUsageEvents()).events, []);
  events.setUsageCollectionEnabled(true);
  await events.recordUsageEvent(untrustedEvent);
  const read = await events.readUsageEvents();
  assert.equal(read.events.length, 1);
  assert.equal("args" in read.events[0], false);
  await rm(dir, { recursive: true, force: true });
});
