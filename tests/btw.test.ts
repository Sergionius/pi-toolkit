import assert from "node:assert/strict";
import test from "node:test";
import btw from "../extensions/btw/index.ts";
import { BtwDialogStore, MAX_DIALOGS, MAX_MEMORY_CHARS } from "../extensions/btw/index.ts";
import { BtwOverlay, type BtwOverlayAction } from "../extensions/btw/overlay.ts";
import { createTestPi, asCommandContext, testModel, assistantMessage } from "./helpers/pi.ts";
import type { ExtensionCommandContext, RegisteredCommand } from "@earendil-works/pi-coding-agent";
import { customUI, tui, theme } from "./helpers/ui.ts";

test("btw store keeps at most 20 dialogs and cancels in-flight controllers", () => {
  const store = new BtwDialogStore();
  for (let i = 0; i < MAX_DIALOGS + 3; i++) store.create(`question ${i}`);
  assert.equal(store.list().length, MAX_DIALOGS);
  const first = store.list()[0];
  assert.ok(first);
  const dialog = store.get(first.id);
  assert.ok(dialog);
  const controller = new AbortController();
  dialog.controller = controller;
  store.clear();
  assert.equal(controller.signal.aborted, true);
  assert.equal(store.list().length, 0);
  assert.ok(MAX_MEMORY_CHARS > 0);
});

test("btw overlay wraps content and maps Esc, cancel, transfer, and follow-up actions", () => {
  const actions: BtwOverlayAction[] = [];
  const dialog = { id: 1, turns: [{ question: "Why?", answer: "A long answer\nwith lines", state: "done" as const }] };
  const overlay = new BtwOverlay(tui, theme, { dialog, history: [], onAction: (action) => actions.push(action) });
  assert.ok(overlay.render(40).some((line) => line.includes("Why?")));
  overlay.handleInput("x");
  overlay.handleInput("\r");
  assert.deepEqual(actions.at(-1), { type: "followup", question: "x" });
  overlay.handleInput("\x03");
  assert.deepEqual(actions.at(-1), { type: "cancel" });
  overlay.handleInput("\x19");
  assert.deepEqual(actions.at(-1), { type: "transfer" });
  overlay.handleInput("\x1b");
  assert.deepEqual(actions.at(-1), { type: "close" });
});

test("btw command uses completeSideRequest without waitForIdle or main-agent delivery", async () => {
  const pi = createTestPi();
  const commands = pi.commandDefinitions;
  await btw(pi.api);
  let completions = 0;
  const sent: string[] = [];
  const ctx = asCommandContext({
    mode: "tui",
    model: testModel(),
    modelRegistry: {
      find: testModel,
      complete: async () => {
        completions++;
        return assistantMessage("side answer");
      },
    },
    sessionManager: {
      getEntries: () => [], getLeafId: () => null, buildContextEntries: () => [],
    },
    getSystemPrompt: () => "main system",
    ui: {
      notify() {}, pasteToEditor(value: string) { sent.push(value); },
      custom: customUI(async (component) => {
        assert.ok(component.handleInput);
        component.handleInput("h");
        component.handleInput("i");
        component.handleInput("\r");
        await new Promise((resolve) => setTimeout(resolve, 0));
        component.handleInput("\x1b");
      }),
    },
  });
  const command = commands.get("btw");
  assert.ok(command);
  await command.handler("hello", ctx);
  assert.equal(completions, 2, "the initial question and follow-up use independent requests");
  assert.deepEqual(sent, []);
});
