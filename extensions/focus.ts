import { asRecord } from "./lib/guards.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { recordCommandUsage } from "./lib/usage-events.ts";

type ToolEvent = {
  toolCallId: string;
  toolName: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
};

type LineDelta = { added: number; removed: number } | undefined;

export type FocusSnapshot = {
  readFiles: number;
  changedFiles: number;
  activeTools: string[];
  elapsedMs: number;
  linesAdded?: number;
  linesRemoved?: number;
};

export function parseFocusArgs(raw: string): "toggle" | "on" | "off" | "status" {
  const value = raw.trim().toLowerCase();
  if (value === "on" || value === "off" || value === "status") return value;
  return "toggle";
}

export function extractPath(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const value = asRecord(args)?.path;
  return typeof value === "string" && value.trim() ? value : undefined;
}

function numberField(value: unknown, keys: string[]): number | undefined {
  if (!value || typeof value !== "object") return undefined;
  for (const key of keys) {
    const candidate = asRecord(value)?.[key];
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) return candidate;
  }
  return undefined;
}

export function extractLineDelta(result: unknown): LineDelta {
  const containers = [result, asRecord(result)?.details];
  for (const container of containers) {
    const added = numberField(container, ["linesAdded", "addedLines", "insertions"]);
    const removed = numberField(container, ["linesRemoved", "removedLines", "deletions"]);
    if (added !== undefined || removed !== undefined) return { added: added ?? 0, removed: removed ?? 0 };
  }
  return undefined;
}

export class FocusTracker {
  private startedAt?: number;
  private read = new Set<string>();
  private changed = new Set<string>();
  private tools = new Map<string, { name: string; path?: string }>();
  private additions?: number;
  private removals?: number;

  start(now = Date.now()): void {
    this.startedAt = now;
    this.read.clear();
    this.changed.clear();
    this.tools.clear();
    this.additions = undefined;
    this.removals = undefined;
  }

  toolStart(event: ToolEvent): void {
    this.tools.set(event.toolCallId, { name: event.toolName, path: extractPath(event.args) });
  }

  toolEnd(event: ToolEvent): void {
    const started = this.tools.get(event.toolCallId);
    this.tools.delete(event.toolCallId);
    if (event.isError) return;
    const path = started?.path ?? extractPath(event.args);
    if (event.toolName === "read" && path) this.read.add(path);
    if ((event.toolName === "write" || event.toolName === "edit") && path) this.changed.add(path);
    const delta = extractLineDelta(event.result);
    if (delta) {
      this.additions = (this.additions ?? 0) + delta.added;
      this.removals = (this.removals ?? 0) + delta.removed;
    }
  }

  snapshot(now = Date.now()): FocusSnapshot {
    return {
      readFiles: this.read.size,
      changedFiles: this.changed.size,
      activeTools: Array.from(this.tools.values(), (tool) => tool.name),
      elapsedMs: this.startedAt === undefined ? 0 : Math.max(0, now - this.startedAt),
      ...(this.additions === undefined ? {} : { linesAdded: this.additions }),
      ...(this.removals === undefined ? {} : { linesRemoved: this.removals }),
    };
  }
}

function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function renderWidget(snapshot: FocusSnapshot, active: boolean): string[] {
  const tool = snapshot.activeTools.length ? snapshot.activeTools.join(", ") : "idle";
  const lines = [
    `Focus ${active ? "on" : "off"} · ${tool} · ${formatElapsed(snapshot.elapsedMs)}`,
    `Files: ${snapshot.readFiles} read · ${snapshot.changedFiles} changed`,
  ];
  if (snapshot.linesAdded !== undefined || snapshot.linesRemoved !== undefined) {
    lines.push(`Lines: +${snapshot.linesAdded ?? 0} / -${snapshot.linesRemoved ?? 0}`);
  }
  return lines;
}

export default function (pi: ExtensionAPI) {
  const tracker = new FocusTracker();
  let enabled = false;
  let originalToolsExpanded: boolean | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastContext: ExtensionContext | undefined;

  const render = (ctx: ExtensionContext) => {
    lastContext = ctx;
    if (!ctx.hasUI || typeof ctx.ui.setWidget !== "function") return;
    ctx.ui.setWidget("pi-toolkit-focus", enabled ? renderWidget(tracker.snapshot(), true) : undefined);
  };

  const stopTimer = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };

  const disable = (ctx: ExtensionContext) => {
    stopTimer();
    if (enabled && originalToolsExpanded !== undefined && ctx.hasUI) ctx.ui.setToolsExpanded(originalToolsExpanded);
    enabled = false;
    originalToolsExpanded = undefined;
    if (ctx.hasUI) {
      ctx.ui.setWidget("pi-toolkit-focus", undefined);
      ctx.ui.setStatus("pi-toolkit-focus", undefined);
    }
  };

  const enable = (ctx: ExtensionContext) => {
    if (enabled) return;
    lastContext = ctx;
    enabled = true;
    originalToolsExpanded = ctx.hasUI ? ctx.ui.getToolsExpanded() : undefined;
    if (ctx.hasUI) ctx.ui.setToolsExpanded(false);
    tracker.start();
    render(ctx);
    stopTimer();
    timer = setInterval(() => {
      if (enabled && lastContext) render(lastContext);
    }, 1000);
  };

  pi.registerCommand("focus", {
    description: "Toggle compact tool output and show current work statistics",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "focus");
      const action = parseFocusArgs(args);
      if (action === "status") {
        ctx.ui.notify(`Focus is ${enabled ? "on" : "off"}.`, "info");
        return;
      }
      if (action === "on") enable(ctx);
      else if (action === "off") disable(ctx);
      else if (enabled) disable(ctx);
      else enable(ctx);
      ctx.ui.notify(`Focus is now ${enabled ? "on" : "off"}.`, "info");
    },
  });

  pi.on("agent_start", (_event, ctx) => {
    if (!enabled) return;
    tracker.start();
    render(ctx);
  });
  pi.on("tool_execution_start", (event, ctx) => {
    if (!enabled) return;
    tracker.toolStart(event);
    render(ctx);
  });
  pi.on("tool_execution_end", (event, ctx) => {
    if (!enabled) return;
    tracker.toolEnd(event);
    render(ctx);
  });
  pi.on("agent_settled", (_event, ctx) => {
    if (!enabled) return;
    render(ctx);
  });
  pi.on("session_before_switch", (_event, ctx) => disable(ctx));
  pi.on("session_before_fork", (_event, ctx) => disable(ctx));
  pi.on("session_shutdown", (_event, ctx) => disable(ctx));
}
