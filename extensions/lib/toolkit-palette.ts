import type { Component, KeybindingsManager, TUI } from "@earendil-works/pi-tui";
import { Input, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { ExtensionCommandContext, Theme } from "@earendil-works/pi-coding-agent";
import { searchCatalog, type ToolkitCommand } from "./toolkit-catalog.ts";

/**
 * Interactive command palette for the /toolkit and /help commands. The component only
 * renders and selects: it returns the highlighted command (or a cancellation marker) to
 * the calling handler, which decides what to do with the editor. It never executes
 * commands and never touches the editor itself.
 */

export const PALETTE_TITLE = "pi-toolkit";
export const PALETTE_PLACEHOLDER = "Search commands...";
export const PALETTE_EMPTY_MESSAGE = "No matching commands";
export const PALETTE_EMPTY_HINT = "Keep typing — results update as you search.";
export const PALETTE_HINTS = "↑↓ Navigate   Enter Insert   Esc Close";
export const DEFAULT_PALETTE_MAX_VISIBLE = 9;
const MIN_PALETTE_WIDTH = 32;
const MAX_PALETTE_WIDTH = 64;
const MAX_NAME_COLUMN_WIDTH = 24;
const MAX_EXAMPLES = 2;

export type PaletteOutcome = { command: ToolkitCommand } | null;

export interface ToolkitPaletteOptions {
  commands: readonly ToolkitCommand[];
  /** Initial search query, e.g. command arguments like "git" or "/rewind". */
  initialQuery?: string;
  /** Number of command rows kept visible; the list scrolls around the selection. */
  maxVisible?: number;
}

export interface ToolkitPaletteCallbacks {
  onSelect: (command: ToolkitCommand) => void;
  onCancel: () => void;
}

type PaletteRow = { kind: "header"; title: string } | { kind: "item"; command: ToolkitCommand; index: number };

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const singleLine = (text: string): string => text.replace(/[\r\n]+/g, " ").trim();

export class ToolkitPalette implements Component {
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly options: ToolkitPaletteOptions;
  private readonly callbacks: ToolkitPaletteCallbacks;
  private readonly search: Input;
  private filtered: ToolkitCommand[] = [];
  private selected = 0;
  private windowStart = 0;
  private closed = false;
  private width = MAX_PALETTE_WIDTH;

  constructor(tui: TUI, theme: Theme, keybindings: KeybindingsManager, options: ToolkitPaletteOptions, callbacks: ToolkitPaletteCallbacks) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.options = { maxVisible: DEFAULT_PALETTE_MAX_VISIBLE, ...options };
    this.callbacks = callbacks;
    this.search = new Input({ placeholder: PALETTE_PLACEHOLDER });
    this.search.onSubmit = () => this.confirm();
    this.search.onEscape = () => this.cancel();
    this.search.setValue(this.options.initialQuery ?? "");
    this.refresh();
  }

  get focused(): boolean { return this.search.focused; }
  set focused(value: boolean) { this.search.focused = value; }

  get query(): string { return this.search.getValue(); }
  get filteredCommands(): readonly ToolkitCommand[] { return this.filtered; }
  get selectedIndex(): number { return this.selected; }
  get maxVisible(): number { return this.options.maxVisible ?? DEFAULT_PALETTE_MAX_VISIBLE; }
  get selectedCommand(): ToolkitCommand | undefined { return this.filtered[this.selected]; }

  handleInput(data: string): void {
    if (this.closed) return;
    // Navigation and confirmation use the Pi-provided keybindings manager; everything
    // else edits the search field and refreshes the results immediately.
    if (this.keybindings.matches(data, "tui.select.up")) { this.move(-1); return; }
    if (this.keybindings.matches(data, "tui.select.down")) { this.move(1); return; }
    if (this.keybindings.matches(data, "tui.select.pageUp")) { this.move(-this.maxVisible); return; }
    if (this.keybindings.matches(data, "tui.select.pageDown")) { this.move(this.maxVisible); return; }
    if (this.keybindings.matches(data, "tui.select.confirm")) { this.confirm(); return; }
    if (this.keybindings.matches(data, "tui.select.cancel")) { this.cancel(); return; }
    const previousQuery = this.query;
    this.search.handleInput(data);
    if (this.query !== previousQuery) this.refresh();
    else this.tui.requestRender();
  }

  invalidate(): void { this.search.invalidate(); }
  dispose(): void { this.search.invalidate(); }

  private refresh(): void {
    this.filtered = searchCatalog(this.options.commands, this.search.getValue());
    this.selected = 0;
    this.windowStart = 0;
    this.tui.requestRender();
  }

  private move(delta: number): void {
    if (this.filtered.length === 0 || delta === 0) return;
    const count = this.filtered.length;
    this.selected = ((this.selected + delta) % count + count) % count;
    if (this.selected < this.windowStart) this.windowStart = this.selected;
    if (this.selected >= this.windowStart + this.maxVisible) this.windowStart = this.selected - this.maxVisible + 1;
    this.windowStart = clamp(this.windowStart, 0, Math.max(0, count - this.maxVisible));
    this.tui.requestRender();
  }

  private confirm(): void {
    if (this.closed) return;
    const command = this.selectedCommand;
    if (!command) return; // Enter on an empty result never returns a command.
    this.closed = true;
    this.callbacks.onSelect(command);
  }

  private cancel(): void {
    if (this.closed) return;
    this.closed = true;
    this.callbacks.onCancel();
  }

  private rows(): PaletteRow[] {
    const rows: PaletteRow[] = [];
    let lastCategory: string | undefined;
    this.filtered.forEach((command, index) => {
      if (command.entry.category !== lastCategory) {
        rows.push({ kind: "header", title: command.entry.category });
        lastCategory = command.entry.category;
      }
      rows.push({ kind: "item", command, index });
    });
    return rows;
  }

  render(width: number): readonly string[] {
    this.width = clamp(width, Math.min(MIN_PALETTE_WIDTH, width), MAX_PALETTE_WIDTH);
    const inner = this.width - 4;
    const lines: string[] = [];
    const title = `─ ${PALETTE_TITLE} `;
    lines.push(this.theme.fg("border", `╭${title}${"─".repeat(Math.max(0, this.width - 2 - visibleWidth(title)))}╮`));
    for (const line of this.search.render(inner)) lines.push(this.row(line, inner));
    lines.push(this.row("", inner));

    if (this.filtered.length === 0) {
      lines.push(this.row(this.theme.fg("dim", PALETTE_EMPTY_MESSAGE), inner));
      lines.push(this.row(this.theme.fg("dim", PALETTE_EMPTY_HINT), inner));
    } else {
      this.pushList(lines, inner);
      lines.push(this.row("", inner));
      this.pushDetails(lines, inner);
      if (this.filtered.length > this.maxVisible) {
        lines.push(this.row(this.theme.fg("dim", `(${this.selected + 1}/${this.filtered.length})`), inner));
      }
    }
    lines.push(this.row(this.theme.fg("dim", PALETTE_HINTS), inner));
    lines.push(this.theme.fg("border", `╰${"─".repeat(this.width - 2)}╯`));
    return lines;
  }

  private pushList(lines: string[], inner: number): void {
    const nameWidth = Math.min(
      MAX_NAME_COLUMN_WIDTH,
      Math.max(8, ...this.filtered.map((command) => visibleWidth(`/${command.name}`))),
    );
    const windowEnd = this.windowStart + this.maxVisible;
    let pendingHeader: string | undefined;
    for (const row of this.rows()) {
      if (row.kind === "header") {
        pendingHeader = row.title;
        continue;
      }
      if (row.index < this.windowStart || row.index >= windowEnd) continue;
      if (pendingHeader !== undefined) {
        lines.push(this.row(this.theme.fg("accent", pendingHeader), inner));
        pendingHeader = undefined;
      }
      const name = `/${row.command.name}`.slice(0, MAX_NAME_COLUMN_WIDTH);
      const marker = row.index === this.selected ? this.theme.fg("accent", "› ") : "  ";
      const entry = row.index === this.selected ? this.theme.fg("accent", name.padEnd(nameWidth)) : name.padEnd(nameWidth);
      const description = this.theme.fg("dim", truncateToWidth(singleLine(row.command.entry.description), Math.max(0, inner - nameWidth - 4)));
      lines.push(this.row(marker + entry + "  " + description, inner));
    }
  }

  private pushDetails(lines: string[], inner: number): void {
    const command = this.selectedCommand;
    if (!command) return;
    lines.push(this.row(this.theme.fg("accent", truncateToWidth(command.entry.syntax, inner)), inner));
    for (const line of wrapTextWithAnsi(singleLine(command.entry.description), inner)) lines.push(this.row(line, inner));
    for (const example of command.entry.examples.slice(0, MAX_EXAMPLES)) {
      for (const line of wrapTextWithAnsi(this.theme.fg("dim", `Example: ${example}`), inner)) lines.push(this.row(line, inner));
    }
    if (command.entry.notes) {
      for (const line of wrapTextWithAnsi(this.theme.fg("dim", `Note: ${singleLine(command.entry.notes)}`), inner)) lines.push(this.row(line, inner));
    }
  }

  private row(content: string, inner: number): string {
    const line = truncateToWidth(content, inner);
    return this.theme.fg("border", "│ ") + line + " ".repeat(Math.max(0, inner - visibleWidth(line))) + this.theme.fg("border", " │");
  }
}

/**
 * Open the palette through ctx.ui.custom and resolve with the selected command card, or
 * null when the user cancels. Substituting the command into the editor stays the
 * caller's job (Task 3 handler), so the component never executes or submits anything.
 */
export async function showToolkitPalette(
  ctx: ExtensionCommandContext,
  commands: readonly ToolkitCommand[],
  initialQuery?: string,
): Promise<PaletteOutcome> {
  return ctx.ui.custom<PaletteOutcome>((tui, theme, keybindings, done) => {
    return new ToolkitPalette(tui, theme, keybindings, { commands, initialQuery }, {
      onSelect: (command) => done({ command }),
      onCancel: () => done(null),
    });
  }, { overlay: true, blocked: { kind: "question", message: PALETTE_TITLE } });
}
