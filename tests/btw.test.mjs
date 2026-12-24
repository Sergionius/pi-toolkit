import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const jiti = createJiti(import.meta.url);
const { BtwDialogStore, MAX_DIALOGS, MAX_MEMORY_CHARS } = await jiti.import(`${root}/extensions/btw/index.ts`);
const { BtwOverlay } = await jiti.import(`${root}/extensions/btw/overlay.ts`);

test("btw store keeps at most 20 dialogs and cancels in-flight controllers", () => {
  const store = new BtwDialogStore();
  for (let i = 0; i < MAX_DIALOGS + 3; i++) store.create(`question ${i}`);
  assert.equal(store.list().length, MAX_DIALOGS);
  const dialog = store.get(store.list()[0].id);
  const controller = new AbortController();
  dialog.controller = controller;
  store.clear();
  assert.equal(controller.signal.aborted, true);
  assert.equal(store.list().length, 0);
  assert.ok(MAX_MEMORY_CHARS > 0);
});

test("btw overlay wraps content and maps Esc, cancel, transfer, and follow-up actions", () => {
  const actions = [];
  const tui = { requestRender() {} };
  const theme = { fg: (_name, text) => text };
  const dialog = { id: 1, turns: [{ question: "Why?", answer: "A long answer\nwith lines", state: "done" }] };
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
  const imported = await jiti.import(`${root}/extensions/btw/index.ts`);
  const commands = new Map();
  const pi = {
    on() {},
    registerCommand(name, definition) { commands.set(name, definition); },
  };
  await imported.default(pi);
  let completions = 0;
  const sent = [];
  const ctx = {
    mode: "tui",
    model: { provider: "test", id: "current", contextWindow: 4096, maxTokens: 1024 },
    modelRegistry: {
      find: (provider, id) => ({ provider, id, contextWindow: 4096, maxTokens: 1024 }),
      complete: async () => {
        completions++;
        return { role: "assistant", content: [{ type: "text", text: "side answer" }], stopReason: "stop" };
      },
    },
    sessionManager: {
      getEntries: () => [], getLeafId: () => null, buildContextEntries: () => [],
    },
    getSystemPrompt: () => "main system",
    ui: {
      notify() {}, pasteToEditor(value) { sent.push(value); },
      custom: async (factory) => {
        const done = (value) => { result = value; };
        let result;
        const component = factory({ requestRender() {} }, { fg: (_n, text) => text }, {}, done);
        component.handleInput("h");
        component.handleInput("i");
        component.handleInput("\r");
        await new Promise((resolve) => setTimeout(resolve, 0));
        component.handleInput("\x1b");
        return result;
      },
    },
  };
  await commands.get("btw").handler("hello", ctx);
  assert.equal(completions, 2, "the initial question and follow-up use independent requests");
  assert.deepEqual(sent, []);
});
