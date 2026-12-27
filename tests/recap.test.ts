import assert from "node:assert/strict";
import test from "node:test";
import recap, { RecapCache, parseRecapArgs } from "../extensions/recap.ts";
import { createTestPi, asCommandContext } from "./helpers/pi.ts";
import type { ExtensionCommandContext, ExtensionEvent, RegisteredCommand } from "@earendil-works/pi-coding-agent";

type RecapEntry = { type: string; id: string; parentId: string | null; timestamp: number; message: { role: string; content: string; timestamp: number } };
function context({ entries = [{ type: "message", id: "u1", parentId: null, timestamp: Date.now(), message: { role: "user", content: "Implement the feature", timestamp: Date.now() } }], leaf = entries.at(-1)?.id ?? null }: { entries?: RecapEntry[]; leaf?: string | null } = {}) {
  const calls: Array<{ model: unknown; request: unknown }> = [];
  const notices: Array<{ message: string; type?: string }> = [];
  const manager = {
    getEntries: () => entries,
    getBranch: () => entries,
    getLeafId: () => leaf,
    getSessionId: () => "session-1",
    buildContextEntries: () => entries,
  };
  const ctx = asCommandContext({
    mode: "tui",
    model: { provider: "test", id: "current", contextWindow: 8192, maxTokens: 1024 },
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id, contextWindow: 8192, maxTokens: 1024 }),
      complete: async (model: unknown, request: unknown) => {
        calls.push({ model, request });
        return { role: "assistant", content: [{ type: "text", text: "Task\nImplemented the requested feature.\n\nCompleted\nNone recorded\n\nRemaining\nNone recorded\n\nBlockers\nNone recorded" }], stopReason: "stop" };
      },
    },
    sessionManager: manager,
    getSystemPrompt: () => "system",
    ui: { notify: (message: string, type?: "info" | "warning" | "error") => notices.push({ message, type }) },
  });
  const testPi = createTestPi();
  const pi = testPi.api;
  return { ctx: ctx as ExtensionCommandContext, pi, calls, notices, handlers: testPi.handlers, commands: testPi.commandDefinitions };
}

function commandFor(state: ReturnType<typeof context>): RegisteredCommand["handler"] {
  const command = state.commands.get("recap");
  assert.ok(command);
  return command.handler;
}

test("parses recap controls and keeps cache keys exact", () => {
  assert.deepEqual(parseRecapArgs(""), { action: "show" });
  assert.deepEqual(parseRecapArgs("refresh"), { action: "refresh" });
  assert.deepEqual(parseRecapArgs("auto on"), { action: "auto", enabled: true });
  assert.deepEqual(parseRecapArgs("auto off"), { action: "auto", enabled: false });
  assert.deepEqual(parseRecapArgs("status"), { action: "status" });
  const cache = new RecapCache();
  cache.set({ key: "a", text: "x", incompleteContext: false });
  const cached = cache.get("a");
  assert.ok(cached);
  assert.equal(cached.text, "x");
  assert.equal(cache.get("b"), undefined);
});

test("reuses recap cache and refreshes or invalidates it when context changes", async () => {
  const first = context();
  recap(first.pi);
  await commandFor(first)("", first.ctx);
  await commandFor(first)("", first.ctx);
  assert.equal(first.calls.length, 1);
  await commandFor(first)("refresh", first.ctx);
  assert.equal(first.calls.length, 2);

  const changed = context({ entries: [{ type: "message", id: "u2", parentId: null, timestamp: Date.now(), message: { role: "user", content: "A different task", timestamp: Date.now() } }] });
  recap(changed.pi);
  await commandFor(changed)("", changed.ctx);
  assert.equal(changed.calls.length, 1);
});

test("does not request a model for empty history and auto is off by default", async () => {
  const empty = context({ entries: [] });
  recap(empty.pi);
  await commandFor(empty)("", empty.ctx);
  assert.equal(empty.calls.length, 0);
  await commandFor(empty)("status", empty.ctx);
  const notice = empty.notices.at(-1);
  assert.ok(notice);
  assert.match(notice.message, /off/);
});

test("automatic recap is advisory after resume and a long inactivity gap", async () => {
  const old = Date.now() - 31 * 60 * 1000;
  const state = context({ entries: [{ type: "message", id: "old", parentId: null, timestamp: old, message: { role: "user", content: "old task", timestamp: old } }] });
  recap(state.pi);
  const startEntry = state.handlers.find((item) => item.event === "session_start");
  const inputEntry = state.handlers.find((item) => item.event === "input");
  assert.ok(startEntry);
  assert.ok(inputEntry);
  const start = startEntry.handler;
  const input = inputEntry.handler;
  await commandFor(state)("auto on", state.ctx);
  start({ reason: "resume" }, state.ctx);
  input({}, state.ctx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(state.calls.length, 1);
});
