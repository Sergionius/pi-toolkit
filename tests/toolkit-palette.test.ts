import assert from "node:assert/strict";
import test from "node:test";
import type { Component, TUI } from "@earendil-works/pi-tui";
import type { ToolkitCategory, ToolkitCommand } from "../extensions/lib/toolkit-catalog.ts";
import { KeybindingsManager, TUI_KEYBINDINGS, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { asCommandContext } from "./helpers/pi.ts";
import {
  DEFAULT_PALETTE_MAX_VISIBLE,
  PALETTE_EMPTY_MESSAGE,
  PALETTE_HINTS,
  PALETTE_TITLE,
  ToolkitPalette,
  showToolkitPalette,
} from "../extensions/lib/toolkit-palette.ts";

const tui = { requestRender() {} } as TUI;
const theme: Theme = { fg: (_name: string, text: string) => text } as Theme;
const keybindings = new KeybindingsManager(TUI_KEYBINDINGS);
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const ENTER = "\r";
const ESCAPE = "\x1b";
const BACKSPACE = "\x7f";
const PAGE_DOWN = "\x1b[6~";
const PAGE_UP = "\x1b[5~";

let sequence = 0;
function card(name: string, category: ToolkitCategory, description: string, extra: { syntax?: string; examples?: string[]; synonyms?: string[]; notes?: string } = {}): ToolkitCommand {
  sequence += 1;
  return {
    name,
    entry: {
      name,
      resource: "extension",
      category,
      description,
      syntax: extra.syntax ?? `/${name} [arg]`,
      examples: extra.examples ?? [`/${name} demo`],
      synonyms: extra.synonyms ?? [name],
      notes: extra.notes,
    },
    aliases: [],
  };
}

function fixture(): ToolkitCommand[] {
  sequence = 0;
  return [
    card("btw", "Everyday", "Ask a side question", { examples: ["/btw explain this error", "/btw how does retry work?", "/btw what changed today"] }),
    card("later", "Everyday", "Run a command after a delay"),
    card("recap", "Everyday", "Summarize the session"),
    card("focus", "Everyday", "Toggle compact output"),
    card("ship", "Git & Delivery", "Safely deliver Git changes"),
    card("commit", "Git & Delivery", "Commit repository changes"),
    card("fleet", "Git & Delivery", "Coordinate a team of Pi agents"),
    card("rewind", "Context & Recovery", "Browse protected tasks and restore state", { notes: "Restore shows a preview before applying." }),
    card("context", "Context & Recovery", "Show context-window usage"),
    card("codex-status", "Accounts & Usage", "Show Codex usage status"),
    card("zai-usage", "Accounts & Usage", "Show Z.ai quota"),
    card("pi-toolkit-doctor", "Tools & Diagnostics", "Check pi-toolkit integrations"),
  ];
}

function createPalette(commands: ToolkitCommand[], { query, maxVisible }: { query?: string; maxVisible?: number } = {}) {
  const picked: ToolkitCommand[] = [];
  const cancelled: boolean[] = [];
  const palette = new ToolkitPalette(tui, theme, keybindings, { commands, initialQuery: query, maxVisible }, {
    onSelect: (command) => picked.push(command),
    onCancel: () => cancelled.push(true),
  });
  return { palette, picked, cancelled };
}

test("palette keeps catalog order without a query and renders groups, details, and hints", () => {
  const { palette } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  assert.equal(palette.selectedIndex, 0);
  assert.equal(palette.selectedCommand.name, "btw");
  const lines = palette.render(64);
  const text = lines.join("\n");
  assert.ok(text.includes(PALETTE_TITLE));
  assert.ok(text.includes("Everyday"));
  assert.ok(text.includes("Git & Delivery"));
  assert.ok(text.includes("Context & Recovery"));
  assert.equal(text.includes("Tools & Diagnostics"), false, "groups outside the scroll window stay hidden");
  assert.ok(lines.findIndex((line) => line.includes("Everyday")) < lines.findIndex((line) => line.includes("Git & Delivery")));
  // Details of the highlighted command: syntax, description, example, controls.
  assert.ok(text.includes("/btw [arg]"));
  assert.ok(text.includes("Ask a side question"));
  assert.ok(text.includes("Example: /btw explain this error"));
  assert.ok(text.includes(PALETTE_HINTS));
});

test("arrow keys move the selection, wrap at both ends, and highlight the row", () => {
  const { palette } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  assert.equal(palette.selectedCommand.name, "btw");
  palette.handleInput(DOWN);
  assert.equal(palette.selectedCommand.name, "later");
  palette.handleInput(DOWN);
  palette.handleInput(UP);
  assert.equal(palette.selectedCommand.name, "later");
  palette.handleInput(UP);
  palette.handleInput(UP);
  // Wraps from the top to the last entry.
  assert.equal(palette.selectedCommand.name, "pi-toolkit-doctor");
  palette.handleInput(DOWN);
  assert.equal(palette.selectedCommand.name, "btw");
  assert.ok(palette.render(64).some((line) => line.includes("› /btw")));
});

test("typing filters results immediately and backspace restores them", () => {
  const { palette } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  palette.handleInput("s");
  assert.ok(palette.filteredCommands.length > 1);
  palette.handleInput("h");
  // Purpose matches rank after the name-prefix match but still appear.
  assert.equal(palette.filteredCommands[0].name, "ship");
  assert.equal(palette.selectedCommand.name, "ship");
  palette.handleInput(BACKSPACE);
  assert.ok(palette.filteredCommands.length > 1);
  assert.ok(palette.render(64).join("\n").includes("No matching commands") === false);
});

test("Enter selects the highlighted command and passes it to the caller", () => {
  const { palette, picked, cancelled } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  palette.handleInput("s");
  palette.handleInput("h");
  palette.handleInput(ENTER);
  assert.equal(picked.length, 1);
  assert.ok(picked[0]);
  assert.equal(picked[0].name, "ship");
  assert.equal(picked[0].entry.category, "Git & Delivery");
  assert.equal(cancelled.length, 0);
});

test("Esc cancels and never selects", () => {
  const { palette, picked, cancelled } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  palette.handleInput("g");
  palette.handleInput(ESCAPE);
  assert.equal(cancelled.length, 1);
  assert.equal(picked.length, 0);
});

test("empty results show the empty state, Enter selects nothing, and typing still works", () => {
  const { palette, picked, cancelled } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  for (const char of "zzz") palette.handleInput(char);
  assert.equal(palette.filteredCommands.length, 0);
  const lines = palette.render(64).join("\n");
  assert.ok(lines.includes(PALETTE_EMPTY_MESSAGE));
  assert.ok(lines.includes("Keep typing"));
  palette.handleInput(ENTER);
  assert.equal(picked.length, 0);
  assert.equal(cancelled.length, 0);
  palette.handleInput(BACKSPACE);
  palette.handleInput(BACKSPACE);
  palette.handleInput(BACKSPACE);
  assert.equal(palette.filteredCommands.length, 12);
  assert.equal(palette.selectedCommand.name, "btw");
});

test("long lists scroll and keep the selection visible", () => {
  const { palette } = createPalette(fixture(), { maxVisible: 4 });
  assert.ok(palette.selectedCommand);
  assert.equal(palette.maxVisible, 4);
  for (let i = 0; i < 6; i += 1) palette.handleInput(DOWN);
  assert.equal(palette.selectedCommand.name, "fleet");
  const text = palette.render(64).join("\n");
  assert.ok(text.includes("› /fleet"));
  assert.ok(text.includes("(7/12)"));
  // Items outside the scroll window are not rendered.
  assert.equal(text.includes("/btw"), false);
  palette.handleInput(PAGE_UP);
  assert.equal(palette.selectedCommand.name, "recap");
  palette.handleInput(PAGE_DOWN);
  assert.equal(palette.selectedCommand.name, "fleet");
});

test("filtering after scrolling shows the first matching row", () => {
  const { palette } = createPalette(fixture(), { maxVisible: 4 });
  assert.ok(palette.selectedCommand);
  for (let i = 0; i < 8; i++) palette.handleInput(DOWN);
  for (const key of "ship") palette.handleInput(key);
  assert.ok(palette.render(64).some(line => line.includes("› /ship")));
});

test("narrow and wide terminals keep both borders aligned", () => {
  const { palette } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  for (const width of [200, 80, 64, 40, 30]) {
    const lines = palette.render(width);
    assert.ok(lines.length > 1, `width ${width}`);
    const expected = Math.min(width, 64);
    for (const line of lines) assert.equal(visibleWidth(line), expected, `width ${width}: ${visibleWidth(line)}`);
  }
  const wide = palette.render(200);
  assert.equal(visibleWidth(wide[0]), 64);
  const narrow = palette.render(30);
  assert.equal(visibleWidth(narrow[0]), 30);
});

test("initial query preselects the match and shows its details", () => {
  const { palette, picked } = createPalette(fixture(), { query: "/rewind" });
  assert.ok(palette.selectedCommand);
  assert.equal(palette.selectedCommand.name, "rewind");  const text = palette.render(64).join("\n");
  assert.ok(text.includes("/rewind [arg]"));
  assert.ok(text.includes("Browse protected tasks and restore state"));
  assert.ok(text.includes("Note: Restore shows a preview before applying."));
  palette.handleInput(ENTER);
  assert.ok(picked[0]);
  assert.equal(picked[0].name, "rewind");
});

test("details show at most two examples so cards stay compact", () => {
  const { palette } = createPalette(fixture().slice(0, 1));
  const text = palette.render(64).join("\n");
  assert.ok(text.includes("Example: /btw explain this error"));
  assert.ok(text.includes("Example: /btw how does retry work?"));
  assert.equal(text.includes("Example: /btw what changed today"), false);
});

test("showToolkitPalette resolves with the selection or null on cancel", async () => {
  assert.ok(DEFAULT_PALETTE_MAX_VISIBLE > 0);

  const makeContext = (drive: (component: ToolkitPalette) => void) => ({
    ui: {
      custom: async (factory: (tui: TUI, theme: Theme, keybindings: KeybindingsManager, done: (value: unknown) => void) => Promise<Component> | Component, options: { overlay?: boolean }) => {
        assert.equal(options.overlay, true);
        let result: unknown;
        const component = await factory(tui, theme, keybindings, (value: unknown) => { result = value; });
        assert.ok(component instanceof ToolkitPalette);
        drive(component);
        return result;
      },
    },
  });

  const selected = await showToolkitPalette(asCommandContext(makeContext((component) => {
    component.handleInput("s");
    component.handleInput("h");
    component.handleInput(ENTER);
  })), fixture());
  assert.ok(selected);
  assert.deepEqual({ name: selected.command.name, category: selected.command.entry.category }, { name: "ship", category: "Git & Delivery" });

  const cancelled = await showToolkitPalette(asCommandContext(makeContext((component) => {
    component.handleInput(ESCAPE);
  })), fixture());
  assert.equal(cancelled, null);
});

test("selection and cancellation fire only once per opened palette", () => {
  const { palette, picked, cancelled } = createPalette(fixture());
  assert.ok(palette.selectedCommand);
  palette.handleInput(ENTER);
  palette.handleInput(ENTER);
  palette.handleInput(ESCAPE);
  assert.equal(picked.length, 1);
  assert.equal(cancelled.length, 0);
});
