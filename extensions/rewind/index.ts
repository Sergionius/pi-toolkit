import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { recordCommandUsage } from "../lib/usage-events.ts";
import { clearCheckpoints, listCheckpoints, storageFor } from "./checkpoints.ts";
import { buildRestorePlan, restorePlan } from "./restore.ts";
import { formatPreview, previewRestore } from "./preview.ts";
import { RewindTracker } from "./tracking.ts";

export { RewindTracker, findUserMessageId, messageText, toolPath } from "./tracking.ts";
export * from "./checkpoints.ts";
export * from "./storage.ts";

function trackerOptions(ctx: ExtensionContext) {
  return { repositoryRoot: ctx.cwd, worktreeRoot: ctx.cwd };
}

export default function (pi: ExtensionAPI) {
  let tracker: RewindTracker | undefined;
  let activeContext: ExtensionContext | undefined;
  const getTracker = (ctx: ExtensionContext) => {
    if (!tracker || !activeContext || activeContext.sessionManager.getSessionId() !== ctx.sessionManager.getSessionId()) {
      tracker = new RewindTracker(trackerOptions(ctx), (message) => { if (ctx.hasUI) ctx.ui.notify(`[rewind] ${message}`, "warning"); });
    }
    activeContext = ctx;
    return tracker;
  };

  pi.registerCommand("rewind", {
    description: "Manage automatic local file checkpoints for Pi tasks",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "rewind");
      const action = args.trim().toLowerCase();
      const current = getTracker(ctx);
      if (action === "on") { current.setEnabled(true); ctx.ui.notify("Rewind checkpoints are on.", "info"); return; }
      if (action === "off") { current.setEnabled(false); await current.reset(); ctx.ui.notify("Rewind checkpoints are off.", "info"); return; }
      const paths = storageFor(trackerOptions(ctx));
      if (action === "clear") { await clearCheckpoints(paths); ctx.ui.notify("Saved rewind checkpoints were cleared.", "info"); return; }
      const checkpoints = await listCheckpoints(paths);
      if (action === "list") {
        ctx.ui.notify(checkpoints.length ? checkpoints.map((point) => `${point.id} ${point.outcome ?? "active"} ${Object.keys(point.files).length} file(s)`).join("\n") : "No rewind checkpoints are saved.", "info");
        return;
      }
      const point = current.current;
      const [command, id] = action.split(/\s+/, 2);
      if (command === "preview" || command === "restore" || command === "undo") {
        const selected = id ? checkpoints.find((candidate) => candidate.id === id) : command === "undo" ? checkpoints.at(-1) : point;
        if (!selected) { ctx.ui.notify("A checkpoint id is required (use /rewind list).", "warning"); return; }
        const preview = await previewRestore({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, selected, checkpoints);
        if (command === "preview") { ctx.ui.notify(formatPreview(preview), "info"); return; }
        if (!preview.complete) { ctx.ui.notify(formatPreview(preview), "warning"); return; }
        if (!ctx.hasUI || !(await ctx.ui.confirm("Rewind files", `Restore ${preview.files.length} file(s) from ${selected.id}?`))) {
          ctx.ui.notify("Rewind cancelled.", "info"); return;
        }
        try {
          const result = await restorePlan({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, await buildRestorePlan({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, selected, checkpoints));
          ctx.ui.notify(result.problems.length ? `Rewind stopped after ${result.restored.length} file(s): ${result.problems.join("; ")}` : `Rewound ${result.restored.length} file(s). Undo checkpoint: ${result.undo.id}`, result.problems.length ? "warning" : "info");
        } catch (error) { ctx.ui.notify(`Rewind was not performed: ${error instanceof Error ? error.message : String(error)}`, "warning"); }
        return;
      }
      ctx.ui.notify(`Rewind is ${current.isEnabled ? "on" : "off"}. ${point ? `Current checkpoint ${point.id}; ${point.complete ? "complete" : "incomplete"}.` : `${checkpoints.length} saved checkpoint(s).`} Use /rewind preview <id> before restoring files.`, "info");
    },
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (event.messageType !== "user") return;
    await getTracker(ctx).begin(ctx, event.prompt);
  });
  pi.on("message_end", async (event, ctx) => {
    if (event.message.role !== "user") return;
    await getTracker(ctx).bindUserMessage(ctx);
  });
  pi.on("tool_execution_start", async (event, ctx) => {
    await getTracker(ctx).beforeTool(ctx, { toolCallId: event.toolCallId, toolName: event.toolName, args: event.args });
  });
  pi.on("tool_execution_end", async (event, ctx) => {
    await getTracker(ctx).afterTool(ctx, { toolCallId: event.toolCallId, toolName: event.toolName, isError: event.isError });
  });
  pi.on("agent_settled", async (event, ctx) => {
    await getTracker(ctx).settle(event.aborted ? "aborted" : "completed");
  });
  pi.on("session_before_switch", async (_event, ctx) => { if (tracker) await tracker.reset(); activeContext = undefined; tracker = undefined; });
  pi.on("session_before_fork", async (_event, ctx) => { if (tracker) await tracker.reset(); activeContext = undefined; tracker = undefined; });
  pi.on("session_tree", async (_event, ctx) => { if (tracker) await tracker.reset(); activeContext = ctx; tracker = undefined; });
  pi.on("session_start", (_event, ctx) => { activeContext = ctx; tracker = undefined; });
  pi.on("session_shutdown", async () => { if (tracker) await tracker.reset(); tracker = undefined; activeContext = undefined; });
}
