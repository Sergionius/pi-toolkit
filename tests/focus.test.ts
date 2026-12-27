import assert from "node:assert/strict";
import test from "node:test";
import * as imported from "../extensions/focus.ts";
import { createTestPi, asCommandContext } from "./helpers/pi.ts";
import type { ExtensionCommandContext, ExtensionContext, ExtensionEvent, RegisteredCommand } from "@earendil-works/pi-coding-agent";

function fakePi() {
  const testPi = createTestPi();
  const commands = testPi.commandDefinitions;
  const handlers = testPi.handlers;
  const widgets: unknown[][] = [];
  const toolStates: boolean[] = [];
  const notifications: Array<{ message: string; level?: string }> = [];
  const pi = testPi.api;
  const ctx = {
    hasUI: true,
    ui: {
      getToolsExpanded: () => true,
      setToolsExpanded: (value: boolean) => toolStates.push(value),
      setWidget: (...args: unknown[]) => widgets.push(args),
      setStatus() {},
      notify: (message: string, level?: "info" | "warning" | "error") => notifications.push({ message, level }),
    },
  };
  return { pi, ctx: asCommandContext(ctx) as ExtensionCommandContext, commands, handlers, widgets, toolStates, notifications };
}

function handlerFor(handlers: Array<{ event: string; handler: (event: unknown, ctx: ExtensionContext) => unknown }>, event: string) {
  const entry = handlers.find((item) => item.event === event);
  assert.ok(entry);
  return entry.handler;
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

  assert.ok(command);
  await command.handler("on", state.ctx);
  assert.deepEqual(state.toolStates, [false]);
  const firstWidget = state.widgets.at(-1);
  assert.ok(firstWidget);
  assert.equal(firstWidget[0], "pi-toolkit-focus");
  assert.ok(Array.isArray(firstWidget[1]));

  await handlerFor(state.handlers, "agent_start")({}, state.ctx);
  await handlerFor(state.handlers, "tool_execution_start")({ toolCallId: "1", toolName: "read", args: { path: "x.ts" } }, state.ctx);
  await handlerFor(state.handlers, "tool_execution_end")({ toolCallId: "1", toolName: "read", args: { path: "x.ts" }, result: {}, isError: false }, state.ctx);
  const widgetArgs = state.widgets.at(-1);
  assert.ok(widgetArgs);
  const widget = widgetArgs[1];
  assert.ok(Array.isArray(widget));
  assert.equal(typeof widget[1], "string");
  const widgetLine: unknown = (widget as unknown[])[1];
  assert(typeof widgetLine === "string");
  assert.match(widgetLine, /1 read/);

  await command.handler("off", state.ctx);
  assert.deepEqual(state.toolStates, [false, true]);
  assert.deepEqual(state.widgets.at(-1), ["pi-toolkit-focus", undefined]);
  const notification = state.notifications.at(-1);
  assert.ok(notification);
  assert.equal(notification.message, "Focus is now off.");
});

test("focus session shutdown restores the interface", async () => {
  const state = fakePi();
  imported.default(state.pi);
  const command = state.commands.get("focus");
  assert.ok(command);
  await command.handler("on", state.ctx);
  await handlerFor(state.handlers, "session_shutdown")({}, state.ctx);
  assert.deepEqual(state.toolStates, [false, true]);
  assert.deepEqual(state.widgets.at(-1), ["pi-toolkit-focus", undefined]);
});
