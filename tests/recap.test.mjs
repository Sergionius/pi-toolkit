import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const jiti = createJiti(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const { default: recap, RecapCache, parseRecapArgs } = await jiti.import(join(root, "extensions/recap.ts"));

function context({ entries = [{ type: "message", id: "u1", parentId: null, timestamp: Date.now(), message: { role: "user", content: "Implement the feature", timestamp: Date.now() } }], leaf = entries.at(-1)?.id ?? null } = {}) {
  const calls = [];
  const notices = [];
  const handlers = [];
  const manager = {
    getEntries: () => entries,
    getBranch: () => entries,
    getLeafId: () => leaf,
    getSessionId: () => "session-1",
    buildContextEntries: () => entries,
  };
  const ctx = {
    mode: "tui",
    model: { provider: "test", id: "current", contextWindow: 8192, maxTokens: 1024 },
    modelRegistry: {
      find: (provider, id) => ({ provider, id, contextWindow: 8192, maxTokens: 1024 }),
      complete: async (model, request) => {
        calls.push({ model, request });
        return { role: "assistant", content: [{ type: "text", text: "Task\nImplemented the requested feature.\n\nCompleted\nNone recorded\n\nRemaining\nNone recorded\n\nBlockers\nNone recorded" }], stopReason: "stop" };
      },
    },
    sessionManager: manager,
    getSystemPrompt: () => "system",
    ui: { notify: (message, type) => notices.push({ message, type }) },
  };
  const pi = {
    on: (event, handler) => handlers.push({ event, handler }),
    registerCommand: (name, definition) => { pi.command = definition; pi.commandName = name; },
  };
  return { ctx, pi, calls, notices, handlers };
}

test("parses recap controls and keeps cache keys exact", () => {
  assert.deepEqual(parseRecapArgs(""), { action: "show" });
  assert.deepEqual(parseRecapArgs("refresh"), { action: "refresh" });
  assert.deepEqual(parseRecapArgs("auto on"), { action: "auto", enabled: true });
  assert.deepEqual(parseRecapArgs("auto off"), { action: "auto", enabled: false });
  assert.deepEqual(parseRecapArgs("status"), { action: "status" });
  const cache = new RecapCache();
  cache.set({ key: "a", text: "x", incompleteContext: false });
  assert.equal(cache.get("a").text, "x");
  assert.equal(cache.get("b"), undefined);
});

test("reuses recap cache and refreshes or invalidates it when context changes", async () => {
  const first = context();
  recap(first.pi);
  await first.pi.command.handler("", first.ctx);
  await first.pi.command.handler("", first.ctx);
  assert.equal(first.calls.length, 1);
  await first.pi.command.handler("refresh", first.ctx);
  assert.equal(first.calls.length, 2);

  const changed = context({ entries: [{ type: "message", id: "u2", parentId: null, timestamp: Date.now(), message: { role: "user", content: "A different task", timestamp: Date.now() } }] });
  recap(changed.pi);
  await changed.pi.command.handler("", changed.ctx);
  assert.equal(changed.calls.length, 1);
});

test("does not request a model for empty history and auto is off by default", async () => {
  const empty = context({ entries: [] });
  recap(empty.pi);
  await empty.pi.command.handler("", empty.ctx);
  assert.equal(empty.calls.length, 0);
  await empty.pi.command.handler("status", empty.ctx);
  assert.match(empty.notices.at(-1).message, /off/);
});

test("automatic recap is advisory after resume and a long inactivity gap", async () => {
  const old = Date.now() - 31 * 60 * 1000;
  const state = context({ entries: [{ type: "message", id: "old", parentId: null, timestamp: old, message: { role: "user", content: "old task", timestamp: old } }] });
  recap(state.pi);
  const start = state.handlers.find((item) => item.event === "session_start").handler;
  const input = state.handlers.find((item) => item.event === "input").handler;
  await state.pi.command.handler("auto on", state.ctx);
  start({ reason: "resume" }, state.ctx);
  input({}, state.ctx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(state.calls.length, 1);
});
