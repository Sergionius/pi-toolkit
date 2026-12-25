import type { ExtensionAPI, ExtensionCommandContext, SlashCommandInfo } from "@earendil-works/pi-coding-agent";
import { recordCommandUsage } from "./lib/usage-events.ts";
import { getCodexAccountsSummary } from "./lib/codex-auth";
import { buildAvailableCatalog, type ToolkitCommand } from "./lib/toolkit-catalog.ts";
import { showToolkitPalette } from "./lib/toolkit-palette.ts";

export async function getDoctorReport(): Promise<{ lines: string[]; healthy: boolean }> {
  const lines: string[] = [];
  let healthy = true;

  try {
    const accounts = await getCodexAccountsSummary();
    const match = accounts.currentProfile
      ? `current auth matches '${accounts.currentProfile}'`
      : "current auth is untracked or logged out";
    lines.push(`Codex profiles: ${accounts.count} (${match})`);
  } catch (error) {
    healthy = false;
    lines.push(`Codex profiles: FAILED (${error instanceof Error ? error.message : String(error)})`);
  }

  lines.push(`FIGMA_TOKEN: ${process.env.FIGMA_TOKEN ? "set" : "not set (Figma tool unavailable)"}`);
  return { lines, healthy };
}

/** True when the syntax documents arguments after the command name, e.g. "/btw [question]". */
function syntaxTakesArguments(command: ToolkitCommand): boolean {
  const withoutSlash = command.entry.syntax.trim().slice(1);
  const baseName = withoutSlash.split(/\s+/)[0] ?? "";
  return withoutSlash.slice(baseName.length).trim().length > 0;
}

/** Editor text for a selection: the real invocation name, plus room to type arguments. */
function editorInsertion(command: ToolkitCommand): string {
  return `/${command.name}${syntaxTakesArguments(command) ? " " : ""}`;
}

/** Compact non-interactive fallback listing the currently available commands. */
function catalogSummary(catalog: readonly ToolkitCommand[]): string {
  const names = catalog.map((command) => `/${command.name}`);
  const shown = names.slice(0, 20);
  const hidden = names.length - shown.length;
  const list = `${shown.join(", ")}${hidden > 0 ? ` … (+${hidden} more)` : ""}`;
  return `pi-toolkit commands: ${list}. Start an interactive Pi session and run /toolkit for the searchable help.`;
}

function openToolkitHelp(getCommands: () => readonly SlashCommandInfo[]) {
  return async (args: string, ctx: ExtensionCommandContext): Promise<void> => {
    // Record only the fact that help was opened: neither the search query nor
    // the editor content is ever stored.
    recordCommandUsage(ctx, "toolkit");
    // Rebuild the catalog on every opening so /reload and selective installs
    // are always reflected; nothing is cached between sessions.
    const catalog = buildAvailableCatalog(getCommands());
    const interactive = ctx.mode === "tui" && ctx.hasUI;
    if (!interactive) {
      // RPC, print, and JSON modes cannot host the interactive palette: report
      // through the available notification channel, or exit quietly.
      const message = catalog.length > 0
        ? catalogSummary(catalog)
        : "pi-toolkit: no commands are currently available.";
      if (typeof ctx.ui?.notify === "function") ctx.ui.notify(message, "info");
      return;
    }
    if (catalog.length === 0) {
      ctx.ui.notify("pi-toolkit: no commands are currently available.", "warning");
      return;
    }
    const initialQuery = args.trim();
    const outcome = await showToolkitPalette(ctx, catalog, initialQuery || undefined);
    if (!outcome) return; // Cancelled: the editor keeps its exact previous state.
    const insertion = editorInsertion(outcome.command);
    const draft = typeof ctx.ui.getEditorText === "function" ? ctx.ui.getEditorText() : "";
    if (!draft.trim()) {
      ctx.ui.setEditorText(insertion);
      return;
    }
    // Never destroy an existing draft without the user's explicit consent.
    const consent = typeof ctx.ui.confirm === "function"
      ? await ctx.ui.confirm("pi-toolkit", `Replace the current draft with ${insertion.trim()}?`)
      : false;
    if (consent) ctx.ui.setEditorText(insertion);
  };
}

export default function (pi: ExtensionAPI) {
  const helpHandler = openToolkitHelp(() => pi.getCommands());
  pi.registerCommand("toolkit", {
    description: "Search pi-toolkit commands interactively",
    handler: helpHandler,
  });
  pi.registerCommand("help", {
    description: "Show pi-toolkit command help (alias of /toolkit)",
    handler: helpHandler,
  });
  pi.registerCommand("pi-toolkit-doctor", {
    description: "Check pi-toolkit integrations",
    handler: async (_args, ctx) => {
      recordCommandUsage(ctx, "pi-toolkit-doctor");
      try {
        const report = await getDoctorReport();
        ctx.ui.notify(report.lines.join("\n"), report.healthy ? "info" : "warning");
      } catch (error) {
        ctx.ui.notify(`pi-toolkit doctor failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });
}
