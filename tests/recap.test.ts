import assert from "node:assert/strict";
import test from "node:test";
import recap, { RecapCache, parseRecapArgs } from "../extensions/recap.ts";
import { createTestPi, asCommandContext, testModel, assistantMessage, handlerFor } from "./helpers/pi.ts";
import type { SessionMessageEntry, RegisteredCommand } from "@earendil-works/pi-coding-agent";

type RecapEntry = SessionMessageEntry;
function context({ entries = [{ type: "message", id: "u1", parentId: null, timestamp: new Date().toISOString(), message: { role: "user", content: "Implement the feature", timestamp: Date.now() } }], leaf = entries.at(-1)?.id ?? null }: { entries?: RecapEntry[]; leaf?: string | null } = {}) {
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
    model: { ...testModel(), contextWindow: 8192 },
    modelRegistry: {
      find: (provider, id) => ({ ...testModel(provider, id), contextWindow: 8192 }),
      complete: async (model: unknown, request: unknown) => {
        calls.push({ model, request });
        return assistantMessage("Task\nImplemented the requested feature.\n\nCompleted\nNone recorded\n\nRemaining\nNone recorded\n\nBlockers\nNone recorded");
      },
    },
    sessionManager: manager,
    getSystemPrompt: () => "system",
    ui: { notify: (message: string, type?: "info" | "warning" | "error") => notices.push({ message, type }) },
  });
  const testPi = createTestPi();
  const pi = testPi.api;
  return { ctx, pi, calls, notices, handlers: testPi.handlers, commands: testPi.commandDefinitions };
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

  const changed = context({ entries: [{ type: "message", id: "u2", parentId: null, timestamp: new Date().toISOString(), message: { role: "user", content: "A different task", timestamp: Date.now() } }] });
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
  const state = context({ entries: [{ type: "message", id: "old", parentId: null, timestamp: new Date(old).toISOString(), message: { role: "user", content: "old task", timestamp: old } }] });
  recap(state.pi);
  const start = handlerFor(state.handlers, "session_start");
  const input = handlerFor(state.handlers, "input");
  await commandFor(state)("auto on", state.ctx);
  await start({ type: "session_start", reason: "resume" }, state.ctx);
  await input({ type: "input", source: "interactive", text: "resume" }, state.ctx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(state.calls.length, 1);
});
