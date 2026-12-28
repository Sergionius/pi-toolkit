import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionCommandContext, RegisteredCommand, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as menu from "../extensions/rewind/menu.ts";
import rewind from "../extensions/rewind/index.ts";
import * as checkpoints from "../extensions/rewind/checkpoints.ts";
import { asCommandContext, createTestPi } from "./helpers/pi.ts";

type MessageEntry = Extract<SessionEntry, { type: "message" }>;
function entry(id: string, parentId: string | null, text: string, timestamp = "2026-01-01T12:00:00.000Z"): MessageEntry {
  return { id, parentId, type: "message", timestamp, message: { role: "user", content: [{ type: "text", text }], timestamp: Date.parse(timestamp) } };
}
function checkpoint(userMessageId: string, complete: boolean, files: Record<string, checkpoints.Checkpoint["files"][string]>): checkpoints.Checkpoint {
  return { id: "cp", sessionId: "session", branchId: userMessageId, userMessageId, createdAt: Date.now(), repositoryRoot: "/tmp", worktreeRoot: "/tmp", files, expected: {}, complete, limitations: complete ? [] : ["bash"] };
}

type CommandDefinition = Omit<RegisteredCommand, "name" | "sourceInfo">;
type RewindHandler = NonNullable<CommandDefinition["handler"]>;
function piHarness() {
  const pi = createTestPi();
  const commands = new Map<string, NonNullable<CommandDefinition["handler"]>>();
  return {
    pi,
    commands,
    register(): void {
      const definition = pi.commandDefinitions.get("rewind");
      assert.ok(definition?.handler);
      commands.set("rewind", definition.handler);
    },
  };
}

function rewindCommand(harness: ReturnType<typeof piHarness>): RewindHandler {
  const handler = harness.commands.get("rewind");
  assert.ok(handler);
  return handler;
}

test("lists active user tasks with protection level and file statistics", () => {
  const point = checkpoint("u2", true, { "a.txt": { path: "a.txt", exists: true, kind: "file", supported: true } });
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
  const rows = menu.taskRows([entry("u1", "root", "unsafe")], [checkpoint("u1", false, { "a": { path: "a", exists: true, kind: "file", supported: true } })]);
  assert.equal(rows[0].protection, "partial");
  assert.deepEqual(menu.actionLabels(rows[0]), ["Restore dialog only", "Preview", "Cancel"]);
});

test("dialog-only rewind uses navigateTree before the selected task without touching Git", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-menu-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-menu-agent-"));
  process.env.PI_CODING_AGENT_DIR = agent;
  try {
    const harness = piHarness();
    rewind(harness.pi.api);
    harness.register();
    const navigated: string[] = [];
    const notifications: string[] = [];
    const state = { leaf: "u2", branch: [entry("u1", "root", "first task"), entry("u2", "u1", "second task")] };
    const ctx = {
      cwd: root, hasUI: true, mode: "tui" as const, signal: undefined,
      isIdle: () => true, hasPendingMessages: () => false,
      ui: { select: async (_title: string, options: string[]) => options.find((option) => option.includes("second task")) || "Restore dialog only", confirm: async () => true, notify: (message: string) => notifications.push(message) },
      sessionManager: {
        getSessionId: () => "session", getLeafId: () => state.leaf,
        getBranch: () => state.branch,
      },
      navigateTree: async (target: string) => { navigated.push(target); state.leaf = target; return { cancelled: false }; },
    };
    await rewindCommand(harness)("", asCommandContext(ctx));
    assert.deepEqual(navigated, ["u1"]);
    const lastNotification = notifications.at(-1);
    assert.ok(lastNotification); assert.match(lastNotification, /No message was submitted/);
    assert.equal(state.leaf, "u1");
  } finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]); }
});

test("explicit restore and undo refuse active agents", async () => {
  const harness = piHarness();
  rewind(harness.pi.api);
  harness.register();
  const messages: string[] = [];
  const ctx = { cwd: process.cwd(), isIdle: () => false, sessionManager: { getSessionId: () => "busy" }, ui: { notify: (message: string) => messages.push(message) } };
  for (const action of ["restore abc", "undo"]) await rewindCommand(harness)(action, asCommandContext(ctx));
  assert.equal(messages.length, 2);
  for (const message of messages) assert.match(message, /active or queued/);
});

test("menu cancellation does not navigate or mutate files", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-cancel-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-cancel-agent-"));
  process.env.PI_CODING_AGENT_DIR = agent;
  try {
    const harness = piHarness();
    rewind(harness.pi.api);
    harness.register();
    const selected: Array<string | undefined> = ["2026-01-01T12:00:00.000Z — dialog navigation only — no tracked files — second task", undefined];    let navigated = false;
    const ctx = {
      cwd: root, hasUI: true, mode: "tui" as const, signal: undefined,
      isIdle: () => true, hasPendingMessages: () => false,
      ui: { select: async () => selected.shift(), confirm: async () => true, notify: () => {} },
      sessionManager: { getSessionId: () => "session", getLeafId: () => "u2", getBranch: () => [entry("u2", "u1", "second task")] },
      navigateTree: async () => { navigated = true; return { cancelled: false }; },
    };
    await rewindCommand(harness)("", asCommandContext(ctx));
    assert.equal(navigated, false);  } finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]); }
});
