import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const menu = await jiti.import(new URL("../extensions/rewind/menu.ts", import.meta.url).pathname);
const rewind = await jiti.import(new URL("../extensions/rewind/index.ts", import.meta.url).pathname);
const checkpoints = await jiti.import(new URL("../extensions/rewind/checkpoints.ts", import.meta.url).pathname);

function entry(id, parentId, text, timestamp = "2026-01-01T12:00:00.000Z") {
  return { id, parentId, type: "message", timestamp, message: { role: "user", content: [{ type: "text", text }] } };
}

function piHarness() {
  const commands = new Map();
  const events = [];
  return {
    commands,
    on(name, handler) { events.push([name, handler]); },
    registerCommand(name, options) { commands.set(name, options.handler); },
  };
}

test("lists active user tasks with protection level and file statistics", () => {
  const point = { id: "cp", userMessageId: "u2", complete: true, files: { "a.txt": {} }, expected: {}, limitations: [] };
  const rows = menu.taskRows([
    entry("u1", "root", "first task"),
    entry("u2", "u1", "second task"),
    entry("u3", "u2", "third task"),
  ], [point]);
  assert.deepEqual(rows.map((row) => row.protection), ["dialog", "protected", "dialog"]);
  assert.equal(rows[1].files, 1);
  assert.match(menu.formatTask(rows[1]), /protected/);
  assert.equal(menu.dialogTarget(rows[1]), "u1");
});

test("classifies incomplete checkpoints as partial protection", () => {
  const rows = menu.taskRows([entry("u1", "root", "unsafe")], [{ id: "cp", userMessageId: "u1", complete: false, files: { "a": {} }, expected: {}, limitations: ["bash"] }]);
  assert.equal(rows[0].protection, "partial");
  assert.deepEqual(menu.actionLabels(rows[0]), ["Restore dialog only", "Preview", "Cancel"]);
});

test("dialog-only rewind uses navigateTree before the selected task without touching Git", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-menu-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-menu-agent-"));
  process.env.PI_CODING_AGENT_DIR = agent;
  try {
    const harness = piHarness();
    rewind.default(harness);
    const navigated = [];
    const notifications = [];
    const state = { leaf: "u2", branch: [entry("u1", "root", "first task"), entry("u2", "u1", "second task")] };
    const ctx = {
      cwd: root, hasUI: true, mode: "tui", signal: undefined,
      isIdle: () => true, hasPendingMessages: () => false,
      ui: { select: async (_title, options) => options.find((option) => option.includes("second task")) || "Restore dialog only", confirm: async () => true, notify: (message) => notifications.push(message) },
      sessionManager: {
        getSessionId: () => "session", getLeafId: () => state.leaf,
        getBranch: () => state.branch,
      },
      navigateTree: async (target) => { navigated.push(target); state.leaf = target; return { cancelled: false }; },
    };
    await harness.commands.get("rewind")("", ctx);
    assert.deepEqual(navigated, ["u1"]);
    assert.match(notifications.at(-1), /No message was submitted/);
    assert.equal(state.leaf, "u1");
  } finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]); }
});

test("explicit restore and undo refuse active agents", async () => {
  const harness = piHarness();
  rewind.default(harness);
  const messages = [];
  const ctx = { cwd: process.cwd(), isIdle: () => false, sessionManager: { getSessionId: () => "busy" }, ui: { notify: message => messages.push(message) } };
  for (const action of ["restore abc", "undo"]) await harness.commands.get("rewind")(action, ctx);
  assert.equal(messages.length, 2);
  for (const message of messages) assert.match(message, /active or queued/);
});

test("menu cancellation does not navigate or mutate files", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-cancel-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-cancel-agent-"));
  process.env.PI_CODING_AGENT_DIR = agent;
  try {
    const harness = piHarness();
    rewind.default(harness);
    const selected = ["2026-01-01T12:00:00.000Z — dialog navigation only — no tracked files — second task", undefined];
    let navigated = false;
    const ctx = {
      cwd: root, hasUI: true, mode: "tui", signal: undefined,
      isIdle: () => true, hasPendingMessages: () => false,
      ui: { select: async () => selected.shift(), confirm: async () => true, notify: () => {} },
      sessionManager: { getSessionId: () => "session", getLeafId: () => "u2", getBranch: () => [entry("u2", "u1", "second task")] },
      navigateTree: async () => { navigated = true; return { cancelled: false }; },
    };
    await harness.commands.get("rewind")("", ctx);
    assert.equal(navigated, false);
  } finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]); }
});
