import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import toolkit from "../extensions/toolkit.ts";
import { ToolkitPalette } from "../extensions/lib/toolkit-palette.ts";
import { createTestPi, asCommandContext } from "./helpers/pi.ts";
import type { ExtensionCommandContext, RegisteredCommand, SlashCommandInfo } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

const tui = { requestRender() {} } as TUI;
type TestTheme = { fg: (name: string, text: string) => string };
const theme: TestTheme = { fg: (_name: string, text: string) => text };
type RegisteredDefinition = Omit<RegisteredCommand, "name" | "sourceInfo">;
function selectedCommand(palette: ToolkitPalette) {
  assert.ok(palette.selectedCommand);
  return palette.selectedCommand;
}
const keybindings = new KeybindingsManager(TUI_KEYBINDINGS);
const ENTER = "\r";
const ESCAPE = "\x1b";

function slashCommand(name: string, kind: "extension" = "extension", source = "git:github.com/Sergionius/pi-toolkit"): SlashCommandInfo {
  return {
    name,
    description: `${name} description`,
    source: kind,
    sourceInfo: { path: "extensions/test.ts", source, scope: "user", origin: "package" },
  };
}

function defaultCommands(): SlashCommandInfo[] {
  return [
    slashCommand("toolkit"),
    slashCommand("help"),
    slashCommand("pi-toolkit-doctor"),
    slashCommand("btw"),
    slashCommand("ship"),
    slashCommand("commit"),
    slashCommand("rewind"),
    slashCommand("help", "extension", "npm:some-other-package"),
    slashCommand("commit", "extension", "npm:some-other-package"),
  ];
}

function fakePi(getCommands: SlashCommandInfo[] = []) {
  let getCommandsCalls = 0;
  const sent: Array<["custom" | "user", unknown]> = [];
  const pi = createTestPi({
    getCommands: () => { getCommandsCalls += 1; return getCommands; },
    onMessage: (message) => sent.push(["custom", message]),
    onUserMessage: (message) => sent.push(["user", message]),
  });
  const registered = {
    keys: () => pi.commandDefinitions.keys(),
    get: (name: string): RegisteredDefinition & { handler: NonNullable<RegisteredDefinition["handler"]>; description: string } => {
      const definition = pi.commandDefinitions.get(name);
      assert.ok(definition);
      assert.ok(definition.handler);
      assert.ok(definition.description);
      return definition as RegisteredDefinition & { handler: NonNullable<RegisteredDefinition["handler"]>; description: string };
    },
  };
  return { registered, sent, api: pi.api, getCommandsCalls: () => getCommandsCalls };
}

function fakeContext({ drive = (_component: Component) => {}, mode = "tui", hasUI = mode === "tui", editorText = "", confirmAnswer = false, notify }: {
  drive?: (component: ToolkitPalette) => void;
  mode?: "tui" | "print" | "rpc" | "json";
  hasUI?: boolean;
  editorText?: string;
  confirmAnswer?: boolean;
  notify?: ((message: string, level?: "info" | "warning" | "error") => void) | null;
} = {}) {
  const editor = { text: editorText, set: [] as string[] };
  const confirmations: Array<{ title: string; message: string }> = [];
  const notifications: Array<{ message: string; level?: string }> = [];
  const customCalls: unknown[] = [];
  let palette: ToolkitPalette | undefined;
  const ctx: {
    cwd: string;
    mode: "tui" | "print" | "rpc" | "json";
    hasUI: boolean;
    ui: {
      custom: (factory: (tui: TUI, theme: TestTheme, keybindings: KeybindingsManager, done: (value: unknown) => void) => Promise<Component> | Component, options: { overlay?: boolean }) => Promise<unknown>;
      getEditorText: () => string;
      setEditorText: (text: string) => void;
      confirm: (title: string, message: string) => Promise<boolean>;
      notify?: ((message: string, level?: "info" | "warning" | "error") => void) | null;
    };
  } = {
    cwd: root,
    mode,
    hasUI,
    ui: {
      custom: async (factory: (tui: TUI, theme: TestTheme, keybindings: KeybindingsManager, done: (value: unknown) => void) => Promise<Component> | Component, options: { overlay?: boolean }) => {
        customCalls.push(options);
        let result: unknown;
        const component = await factory(tui, theme, keybindings, (value: unknown) => { result = value; });
        palette = component as ToolkitPalette;
        assert.ok(component instanceof ToolkitPalette);
        drive(component);
        return result;
      },
      getEditorText: () => editor.text,
      setEditorText: (text: string) => { editor.set.push(text); editor.text = text; },
      confirm: async (title: string, message: string) => { confirmations.push({ title, message }); return confirmAnswer; },
      notify: notify === undefined ? (message: string, level?: "info" | "warning" | "error") => notifications.push({ message, level }) : notify,
    },
  };
  return { ctx: asCommandContext(ctx) as ExtensionCommandContext, editor, confirmations, notifications, customCalls, palette: () => {
    assert.ok(palette);
    return palette;
  } };
}

test("/toolkit and /help share one handler and the doctor stays registered", async () => {
  const pi = fakePi();
  await toolkit(pi.api);
  assert.deepEqual([...pi.registered.keys()].sort(), ["help", "pi-toolkit-doctor", "toolkit"]);
  assert.equal(pi.registered.get("toolkit").handler, pi.registered.get("help").handler, "both commands must use one shared handler");
  assert.match(pi.registered.get("toolkit").description, /search pi-toolkit commands/i);
  assert.match(pi.registered.get("help").description, /alias of \/toolkit/i);
  for (const command of ["toolkit", "help"]) {
    const description = pi.registered.get(command).description;
    assert.match(description, /^[A-Z]/, "descriptions start with a capital English word");
    assert.doesNotMatch(description, /[А-Яа-яЁё]/, "descriptions are English-only");
  }
  assert.equal(pi.registered.get("pi-toolkit-doctor").description, "Check pi-toolkit integrations");
});

test("each opening rebuilds the catalog from pi.getCommands() and filters foreign resources", async () => {
  const pi = fakePi(defaultCommands());
  await toolkit(pi.api);
  const harness = fakeContext({ drive: (component) => component.handleInput(ESCAPE) });
  await pi.registered.get("toolkit").handler("", harness.ctx);
  assert.ok(pi.getCommandsCalls() >= 1, "the handler must consult pi.getCommands() when opening");
  const shown = harness.palette().filteredCommands.map((card) => card.name);
  assert.ok(shown.includes("toolkit") && shown.includes("ship") && shown.includes("rewind"));
  assert.equal(shown.filter((name) => name === "commit").length, 1, "the foreign /commit must not appear");
  assert.ok(!shown.includes("help"), "the foreign /help must not appear; our /help is an alias of the toolkit card");
  assert.deepEqual(harness.editor.set, [], "cancellation must not touch the editor");
});

test("arguments become the initial search query and exact matches are preselected", async () => {
  const pi = fakePi(defaultCommands());
  await toolkit(pi.api);
  const harness = fakeContext({ drive: (component) => component.handleInput(ESCAPE) });
  await pi.registered.get("toolkit").handler("rewind", harness.ctx);
  assert.equal(harness.palette().query, "rewind");
  assert.equal(selectedCommand(harness.palette()).entry.name, "rewind");
  const rendered = harness.palette().render(64).join("\n");
  assert.ok(rendered.includes("/rewind [on|off|list|clear]"), "details of the exact match are shown immediately");
  assert.ok(rendered.toLowerCase().includes("restore"), "the description stays visible");

  const slashed = fakeContext({ drive: (component) => component.handleInput(ESCAPE) });
  await pi.registered.get("help").handler("/ship", slashed.ctx);
  assert.equal(slashed.palette().query, "/ship");
  assert.equal(selectedCommand(slashed.palette()).entry.name, "ship");
});

test("Enter inserts the real invocation name into the editor without executing anything", async () => {
  const pi = fakePi(defaultCommands());
  await toolkit(pi.api);
  const harness = fakeContext({ drive: (component) => component.handleInput(ENTER) });
  await pi.registered.get("toolkit").handler("rewind", harness.ctx);
  assert.deepEqual(harness.editor.set, ["/rewind "], "argument-taking commands keep room for input");
  assert.deepEqual(pi.sent, [], "no message is sent and no command is invoked");

  const bare = fakeContext({ drive: (component) => component.handleInput(ENTER) });
  await pi.registered.get("help").handler("commit", bare.ctx);
  assert.deepEqual(bare.editor.set, ["/commit"], "argument-free commands get no trailing space");
  assert.deepEqual(pi.sent, []);
});

test("a conflict-resolved invocation name is inserted exactly as Pi assigned it", async () => {
  const commands = [slashCommand("toolkit"), slashCommand("help"), slashCommand("btw:2")];
  const pi = fakePi(commands);
  await toolkit(pi.api);
  const harness = fakeContext({ drive: (component) => component.handleInput(ENTER) });
  await pi.registered.get("toolkit").handler("btw", harness.ctx);
  assert.deepEqual(harness.editor.set, ["/btw:2 "]);
});

test("Esc leaves the editor exactly as it was", async () => {
  const pi = fakePi(defaultCommands());
  await toolkit(pi.api);
  const harness = fakeContext({ editorText: "draft in progress", drive: (component) => component.handleInput(ESCAPE) });
  await pi.registered.get("toolkit").handler("", harness.ctx);
  assert.deepEqual(harness.editor.set, []);
  assert.equal(harness.editor.text, "draft in progress");
  assert.deepEqual(pi.sent, []);
});

test("an existing draft is only replaced after explicit consent", async () => {
  const pi = fakePi(defaultCommands());
  await toolkit(pi.api);

  const declined = fakeContext({ editorText: "keep me", confirmAnswer: false, drive: (component) => component.handleInput(ENTER) });
  await pi.registered.get("toolkit").handler("commit", declined.ctx);
  assert.equal(declined.confirmations.length, 1);
  assert.match(declined.confirmations[0].message, /\/commit/);
  assert.deepEqual(declined.editor.set, [], "a declined replacement must not overwrite the draft");
  assert.equal(declined.editor.text, "keep me");

  const approved = fakeContext({ editorText: "keep me", confirmAnswer: true, drive: (component) => component.handleInput(ENTER) });
  await pi.registered.get("toolkit").handler("commit", approved.ctx);
  assert.deepEqual(approved.editor.set, ["/commit"]);
});

test("outside TUI the handler reports through notifications instead of opening the palette", async () => {
  const pi = fakePi(defaultCommands());
  await toolkit(pi.api);
  for (const [mode, hasUI] of [["print", false], ["rpc", true], ["json", false]] as const) {
    const harness = fakeContext({ mode, hasUI });
    await pi.registered.get("help").handler("git", harness.ctx);
    assert.equal(harness.customCalls.length, 0, `${mode} must not open the interactive palette`);
    assert.equal(harness.notifications.length, 1, `${mode} must report through the notification channel`);
    assert.match(harness.notifications[0].message, /pi-toolkit commands:/);
    assert.match(harness.notifications[0].message, /interactive/);
    assert.doesNotMatch(harness.notifications[0].message, /git/, "the query must not be echoed anywhere");
    assert.deepEqual(harness.editor.set, []);
  }
});

test("without any notification channel the handler still completes outside TUI", async () => {
  const pi = fakePi([]);
  await toolkit(pi.api);
  const harness = fakeContext({ mode: "json", hasUI: false, notify: null });
  await pi.registered.get("toolkit").handler("", harness.ctx);
  assert.equal(harness.customCalls.length, 0);
  assert.deepEqual(harness.editor.set, []);
});

test("an empty catalog warns instead of opening an unusable palette", async () => {
  const pi = fakePi([]);
  await toolkit(pi.api);
  const harness = fakeContext();
  await pi.registered.get("toolkit").handler("", harness.ctx);
  assert.equal(harness.customCalls.length, 0);
  assert.match(harness.notifications[0].message, /no commands are currently available/i);
});

test("opening help records a usage event without the query or editor draft", async () => {
  const agentDir = await mkdtemp(join(tmpdir(), "pi-toolkit-usage-"));
  const eventsFile = join(agentDir, "usage-events.jsonl");
  process.env.PI_TOOLKIT_USAGE_EVENTS_FILE = eventsFile;
  const usage = await import("../extensions/lib/usage-events.ts");
  const previousEnabled = usage.isUsageCollectionEnabled();
  usage.setUsageCollectionEnabled(true);
  try {
    const pi = fakePi(defaultCommands());
    await toolkit(pi.api);
    const harness = fakeContext({ editorText: "confidential draft", drive: (component) => component.handleInput(ESCAPE) });
    await pi.registered.get("help").handler("confidential query", harness.ctx);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    const raw = await readFile(eventsFile, "utf8");
    const events: Array<Record<string, unknown>> = raw.trim().split("\n").map((line) => {
      const parsed: unknown = JSON.parse(line);
      assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed));
      return parsed as Record<string, unknown>;
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].name, "toolkit");
    assert.equal(events[0].kind, "command");
    assert.equal(raw.includes("confidential query"), false, "the search query is never stored");
    assert.equal(raw.includes("confidential draft"), false, "editor content is never stored");
  } finally {
    usage.setUsageCollectionEnabled(previousEnabled);
    delete process.env.PI_TOOLKIT_USAGE_EVENTS_FILE;
    await rm(agentDir, { recursive: true, force: true });
  }
});
