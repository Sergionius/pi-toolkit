import assert from "node:assert/strict";
import test from "node:test";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const jiti = createJiti(import.meta.url);
const imported = await jiti.import(join(root, "extensions/focus.ts"));

function fakePi() {
  const commands = new Map();
  const handlers = [];
  const widgets = [];
  const toolStates = [];
  const notifications = [];
  const pi = {
    on(event, handler) { handlers.push({ event, handler }); },
    registerCommand(name, definition) { commands.set(name, definition); },
  };
  const ctx = {
    hasUI: true,
    ui: {
      getToolsExpanded: () => true,
      setToolsExpanded: (value) => toolStates.push(value),
      setWidget: (...args) => widgets.push(args),
      setStatus() {},
      notify: (message, level) => notifications.push({ message, level }),
    },
  };
  return { pi, ctx, commands, handlers, widgets, toolStates, notifications };
}

function handlerFor(handlers, event) {
  return handlers.find((entry) => entry.event === event).handler;
}

test("focus parses commands and tracks files and reliable line deltas", () => {
  assert.equal(imported.parseFocusArgs(""), "toggle");
  assert.equal(imported.parseFocusArgs("status"), "status");
  const tracker = new imported.FocusTracker();
  tracker.start(1000);
  tracker.toolStart({ toolCallId: "1", toolName: "read", args: { path: "a.ts" } });
  tracker.toolEnd({ toolCallId: "1", toolName: "read", args: { path: "a.ts" }, result: {}, isError: false });
  tracker.toolStart({ toolCallId: "2", toolName: "edit", args: { path: "a.ts" } });
  tracker.toolEnd({
    toolCallId: "2",
    toolName: "edit",
    args: { path: "a.ts" },
    result: { details: { linesAdded: 3, linesRemoved: 1 } },
    isError: false,
  });
  assert.deepEqual(tracker.snapshot(3250), {
    readFiles: 1,
    changedFiles: 1,
    activeTools: [],
    elapsedMs: 2250,
    linesAdded: 3,
    linesRemoved: 1,
  });
});

test("focus collapses tools, updates the widget, and restores state on disable", async () => {
  const state = fakePi();
  imported.default(state.pi);
  const command = state.commands.get("focus");

  await command.handler("on", state.ctx);
  assert.deepEqual(state.toolStates, [false]);
  assert.equal(state.widgets.at(-1)[0], "pi-toolkit-focus");
  assert.ok(Array.isArray(state.widgets.at(-1)[1]));

  await handlerFor(state.handlers, "agent_start")({}, state.ctx);
  await handlerFor(state.handlers, "tool_execution_start")({ toolCallId: "1", toolName: "read", args: { path: "x.ts" } }, state.ctx);
  await handlerFor(state.handlers, "tool_execution_end")({ toolCallId: "1", toolName: "read", args: { path: "x.ts" }, result: {}, isError: false }, state.ctx);
  const widget = state.widgets.at(-1)[1];
  assert.match(widget[1], /1 read/);

  await command.handler("off", state.ctx);
  assert.deepEqual(state.toolStates, [false, true]);
  assert.deepEqual(state.widgets.at(-1), ["pi-toolkit-focus", undefined]);
  assert.equal(state.notifications.at(-1).message, "Focus is now off.");
});

test("focus session shutdown restores the interface", async () => {
  const state = fakePi();
  imported.default(state.pi);
  await state.commands.get("focus").handler("on", state.ctx);
  await handlerFor(state.handlers, "session_shutdown")({}, state.ctx);
  assert.deepEqual(state.toolStates, [false, true]);
  assert.deepEqual(state.widgets.at(-1), ["pi-toolkit-focus", undefined]);
});
