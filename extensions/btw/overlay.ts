import type { Component, TUI } from "@earendil-works/pi-tui";
import { Container, ScrollView, Text, decodePrintableKey, matchesKey, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";

export type BtwTurn = { question: string; answer?: string; state: "queued" | "running" | "done" | "cancelled" | "error"; error?: string };
export type BtwDialogView = { id: number; turns: BtwTurn[]; selected?: boolean };
export type BtwOverlayAction =
  | { type: "close" }
  | { type: "new"; question: string }
  | { type: "followup"; question: string }
  | { type: "cancel" }
  | { type: "transfer" }
  | { type: "open"; id: number };

export type BtwOverlayOptions = {
  dialog?: BtwDialogView;
  history: BtwDialogView[];
  onAction: (action: BtwOverlayAction) => void;
};

/** A small, dependency-light overlay used by /btw. It deliberately owns no model state. */
export class BtwOverlay implements Component {
  private readonly content = new Text();
  private readonly scroll: ScrollView;
  private readonly container = new Container();
  private historyIndex = 0;
  private input = "";
  private inputMode = false;
  private status = "ready";
  private width = 72;
  private readonly theme: Theme;
  private readonly options: BtwOverlayOptions;
  private readonly tui: TUI;

  constructor(tui: TUI, theme: Theme, options: BtwOverlayOptions) {
    this.tui = tui;
    this.theme = theme;
    this.options = options;
    this.scroll = new ScrollView(this.content, { scrollbar: "auto", follow: "end", primary: true });
    this.container.addChild(this.scroll);
  }

  setStatus(status: string): void {
    this.status = status;
    this.tui.requestRender();
  }

  setDialog(dialog: BtwDialogView | undefined): void {
    this.options.dialog = dialog;
    this.tui.requestRender();
  }

  private currentDialog(): BtwDialogView | undefined {
    return this.options.dialog ?? this.options.history[this.historyIndex];
  }

  private prompt(): void {
    const question = this.input.trim();
    if (!question) return;
    this.input = "";
    this.inputMode = false;
    this.options.onAction({ type: this.options.dialog ? "followup" : "new", question });
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape")) {
      this.options.onAction({ type: "close" });
      return;
    }
    if (matchesKey(data, "pageup")) { this.scroll.scrollBy(-Math.max(4, this.scroll.viewportHeight - 2)); return; }
    if (matchesKey(data, "pagedown")) { this.scroll.scrollBy(Math.max(4, this.scroll.viewportHeight - 2)); return; }
    if (matchesKey(data, "up")) {
      if (this.options.dialog) { this.scroll.scrollBy(-1); return; }
      this.historyIndex = Math.max(0, this.historyIndex - 1);
      return;
    }
    if (matchesKey(data, "down")) {
      if (this.options.dialog) { this.scroll.scrollBy(1); return; }
      this.historyIndex = Math.min(Math.max(0, this.options.history.length - 1), this.historyIndex + 1);
      return;
    }
    if (matchesKey(data, "return")) {
      if (!this.options.dialog && this.options.history.length) {
        const selected = this.options.history[this.historyIndex];
        if (selected) this.options.onAction({ type: "open", id: selected.id });
      } else this.prompt();
      return;
    }
    if (this.options.dialog && matchesKey(data, "ctrl+c")) { this.options.onAction({ type: "cancel" }); return; }
    if (this.options.dialog && matchesKey(data, "ctrl+y")) { this.options.onAction({ type: "transfer" }); return; }
    if (!this.options.dialog && matchesKey(data, "n")) { this.inputMode = true; return; }
    if (matchesKey(data, "backspace")) { this.input = this.input.slice(0, -1); this.inputMode = true; return; }
    const printable = decodePrintableKey(data) ?? (data.length === 1 && data.charCodeAt(0) >= 32 ? data : undefined);
    if (printable !== undefined) { this.input += printable; this.inputMode = true; }
  }

  render(width: number): readonly string[] {
    this.width = Math.max(36, Math.min(96, width));
    const inner = this.width - 4;
    const dialog = this.currentDialog();
    const lines: string[] = [];
    const title = dialog ? ` /btw #${dialog.id} ` : " /btw previous dialogs ";
    lines.push(this.theme.fg("border", `╭${"─".repeat(this.width - 2)}╮`));
    lines.push(this.theme.fg("border", "│") + this.theme.fg("accent", title.padEnd(this.width - 2)) + this.theme.fg("border", "│"));
    lines.push(this.theme.fg("border", `├${"─".repeat(this.width - 2)}┤`));

    if (dialog) {
      const body = dialog.turns.flatMap((turn) => [
        `You: ${turn.question}`,
        turn.state === "running" ? "Side request: running…" : turn.state === "queued" ? "Side request: queued…" :
          turn.state === "cancelled" ? "Side request: cancelled" : turn.state === "error" ? `Side request: ${turn.error ?? "failed"}` : `Answer:\n${turn.answer ?? ""}`,
        "",
      ]).join("\n");
      this.content.setText(body || "No messages yet.");
      const rendered = this.scroll.render(inner);
      for (const line of rendered) lines.push(this.row(line, inner));
      const prompt = this.inputMode ? `> ${this.input}` : `Status: ${this.status}`;
      lines.push(this.row(prompt, inner));
      lines.push(this.row("Ctrl+C cancel request • Ctrl+Y transfer • type + Enter follow up • Esc close", inner));
    } else {
      const history = this.options.history;
      if (!history.length) lines.push(this.row("No side dialogs yet. Type a question and press Enter.", inner));
      history.forEach((item, index) => {
        const marker = index === this.historyIndex ? "▶ " : "  ";
        lines.push(this.row(`${marker}#${item.id} ${item.turns[0]?.question ?? "(empty)"}`, inner));
      });
      lines.push(this.row(this.inputMode ? `> ${this.input}` : "Type a question, N for new, ↑↓ select, Enter open", inner));
      lines.push(this.row("Esc close", inner));
    }
    lines.push(this.theme.fg("border", `╰${"─".repeat(this.width - 2)}╯`));
    return lines;
  }

  private row(value: string, width: number): string {
    const wrapped = wrapTextWithAnsi(value, width);
    const line = wrapped[0] ?? "";
    return this.theme.fg("border", "│") + line + " ".repeat(Math.max(0, width - visibleWidth(line))) + this.theme.fg("border", "│");
  }

  invalidate(): void { this.content.invalidate(); }
  dispose(): void { this.content.invalidate(); }
}
