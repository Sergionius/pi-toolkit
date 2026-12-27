import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { recordCommandUsage } from "../lib/usage-events.ts";
import { clearCheckpoints, listCheckpoints, storageFor } from "./checkpoints.ts";
import { buildRestorePlan, restorePlan } from "./restore.ts";
import { formatPreview, previewRestore } from "./preview.ts";
import { actionLabels, dialogTarget, formatTask, parseAction, taskRows, type RewindAction, type RewindTask } from "./menu.ts";
import { RewindTracker } from "./tracking.ts";

export { RewindTracker, findUserMessageId, messageText, toolPath } from "./tracking.ts";
export * from "./checkpoints.ts";
export * from "./storage.ts";
export * from "./menu.ts";

function trackerOptions(ctx: ExtensionContext) {
  return { repositoryRoot: ctx.cwd, worktreeRoot: ctx.cwd };
}

function unavailable(ctx: ExtensionContext, compacting: boolean): string | undefined {
  if (compacting) return "Rewind is unavailable while Pi is compacting the conversation.";
  if (!ctx.isIdle() || ctx.signal || ctx.hasPendingMessages()) return "Rewind is unavailable while Pi has an active or queued agent operation.";
  return undefined;
}

async function navigateToTask(ctx: ExtensionCommandContext, task: RewindTask): Promise<{ cancelled: boolean; previousLeaf: string | null }> {
  const target = dialogTarget(task);
  if (!target) throw new Error("The selected task has no earlier conversation state available");
  const previousLeaf = ctx.sessionManager.getLeafId();
  try {
    const result = await ctx.navigateTree(target);
    return { ...result, previousLeaf };
  } catch (error) {
    if (previousLeaf) await ctx.navigateTree(previousLeaf).catch(() => undefined);
    throw error;
  }
}

export default function (pi: ExtensionAPI) {
  let tracker: RewindTracker | undefined;
  let activeContext: ExtensionContext | undefined;
  let recovering = false;
  let compacting = false;
  const getTracker = (ctx: ExtensionContext) => {
    if (!tracker || !activeContext || activeContext.sessionManager.getSessionId() !== ctx.sessionManager.getSessionId()) {
      tracker = new RewindTracker(trackerOptions(ctx), (message) => { if (ctx.hasUI) ctx.ui.notify(`[rewind] ${message}`, "warning"); });
    }
    activeContext = ctx;
    return tracker;
  };

  const showMenu = async (ctx: ExtensionCommandContext, checkpoints: Awaited<ReturnType<typeof listCheckpoints>>): Promise<{ task?: RewindTask; action?: RewindAction }> => {
    const tasks = taskRows(ctx.sessionManager.getBranch(), checkpoints);
    if (!tasks.length) { ctx.ui.notify("No user tasks are available on the active branch.", "info"); return {}; }
    if (!ctx.ui.select) { ctx.ui.notify(tasks.map(formatTask).join("\n"), "info"); return {}; }
    const selectedLabel = await ctx.ui.select("/rewind — choose a user task", tasks.map((task: RewindTask) => formatTask(task)));
    const task = tasks.find((candidate) => formatTask(candidate) === selectedLabel);
    if (!task || !selectedLabel) return {};
    const actionLabel = await ctx.ui.select(`/rewind — ${task.description}`, actionLabels(task));
    return { task, action: actionLabel ? parseAction(actionLabel) : "cancel" };
  };

  const previewTask = async (ctx: ExtensionCommandContext, task: RewindTask, checkpoints: Awaited<ReturnType<typeof listCheckpoints>>) => {
    if (!task.checkpoint) { ctx.ui.notify("This task has no file checkpoint; only dialog navigation is available.", "info"); return undefined; }
    const preview = await previewRestore({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, task.checkpoint, checkpoints);
    ctx.ui.notify(formatPreview(preview), preview.complete ? "info" : "warning");
    return preview;
  };

  const restoreFiles = async (ctx: ExtensionCommandContext, task: RewindTask, checkpoints: Awaited<ReturnType<typeof listCheckpoints>>) => {
    if (!task.checkpoint) throw new Error("This task has no file checkpoint");
    const preview = await previewRestore({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, task.checkpoint, checkpoints);
    if (!preview.complete) throw new Error(formatPreview(preview));
    const plan = await buildRestorePlan({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, task.checkpoint, checkpoints);
    return restorePlan({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, plan);
  };

  pi.registerCommand("rewind", {
    description: "Browse protected tasks and restore files or conversation state",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "rewind");
      const action = args.trim().toLowerCase();
      const current = getTracker(ctx);
      if (action === "on") { current.setEnabled(true); ctx.ui.notify("Rewind checkpoints are on.", "info"); return; }
      if (action === "off") { current.setEnabled(false); await current.reset(); ctx.ui.notify("Rewind checkpoints are off.", "info"); return; }
      const blockedReason = () => unavailable(ctx, compacting) || (recovering ? "Another rewind operation is already in progress." : undefined);
      if (!action || /^(restore|undo)(\s|$)/.test(action)) {
        const reason = blockedReason();
        if (reason) { ctx.ui.notify(reason, "warning"); return; }
      }
      const paths = storageFor(trackerOptions(ctx));
      if (action === "clear") { await clearCheckpoints(paths); ctx.ui.notify("Saved rewind checkpoints were cleared.", "info"); return; }
      const checkpoints = await listCheckpoints(paths);
      if (action === "list") {
        ctx.ui.notify(checkpoints.length ? checkpoints.map((point) => `${point.id} ${point.outcome ?? "active"} ${Object.keys(point.files).length} file(s)`).join("\n") : "No rewind checkpoints are saved.", "info");
        return;
      }
      if (!action) {
        const selection = await showMenu(ctx, checkpoints);
        if (!selection.task || !selection.action || selection.action === "cancel") return;
        if (selection.action === "preview") { await previewTask(ctx, selection.task, checkpoints); return; }
        const task = selection.task;
        const needsCode = selection.action === "code" || selection.action === "code-dialog";
        const needsDialog = selection.action === "dialog" || selection.action === "code-dialog";
        if (needsCode && (!task.checkpoint || task.protection !== "protected")) {
          ctx.ui.notify("The selected checkpoint is incomplete; automatic code restoration is unavailable.", "warning"); return;
        }
        if (needsDialog && !dialogTarget(task)) {
          ctx.ui.notify("The selected task has no earlier conversation state available.", "warning"); return;
        }
        // Combined restoration is preflighted as one operation before either side changes.
        let preview: Awaited<ReturnType<typeof previewRestore>> | undefined;
        if (needsCode) {
          const checkpoint = task.checkpoint;
          if (!checkpoint) { ctx.ui.notify("The selected task has no checkpoint available.", "warning"); return; }
          preview = await previewRestore({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, checkpoint, checkpoints);
          if (!preview.complete) { ctx.ui.notify(formatPreview(preview), "warning"); return; }
        }
        const previewFiles = preview?.files.length ?? 0;
        if (!ctx.ui.confirm || !(await ctx.ui.confirm("Confirm /rewind", needsCode && needsDialog ? "Restore the selected files and navigate before the task?" : needsCode ? `Restore ${previewFiles} file(s)?` : "Navigate to the conversation state before this task?"))) {
          ctx.ui.notify("Rewind cancelled; no files or conversation history changed.", "info"); return;
        }
        const reason = blockedReason();
        if (reason) { ctx.ui.notify(reason, "warning"); return; }
        recovering = true;
        try {
          let result: Awaited<ReturnType<typeof restorePlan>> | undefined;
          if (needsCode) {
            result = await restoreFiles(ctx, task, checkpoints);
            if (result.problems.length) {
              ctx.ui.notify(`Rewind stopped; conversation unchanged: ${result.problems.join("; ")}`, "error");
              return;
            }
            ctx.ui.notify(`Restored ${result.restored?.length ?? 0} file(s).`, "info");
          }
          if (needsDialog) {
            try {
              const navigation = await navigateToTask(ctx, task);
              if (navigation.cancelled) {
                ctx.ui.notify(needsCode ? `Dialog navigation cancelled. Files remain restored; use /rewind undo or checkpoint ${result?.undo?.id ?? "the undo checkpoint"} to compensate.` : "Rewind cancelled; no conversation position changed.", needsCode ? "warning" : "info");
                return;
              }
              ctx.ui.notify("Conversation restored to the state before the selected task. No message was submitted.", "info");
            } catch (error) {
              if (needsCode && ctx.sessionManager.getLeafId() !== undefined && ctx.sessionManager.getLeafId() !== null) {
                ctx.ui.notify(`Conversation navigation failed after file restoration. Use /rewind undo (${result?.undo?.id ?? "the undo checkpoint"}) to compensate: ${error instanceof Error ? error.message : String(error)}`, "warning");
              } else {
                ctx.ui.notify(`Conversation navigation failed: ${error instanceof Error ? error.message : String(error)}`, "warning");
              }
            }
          }
        } catch (error) {
          ctx.ui.notify(`Rewind was not performed: ${error instanceof Error ? error.message : String(error)}`, "warning");
        } finally { recovering = false; }
        return;
      }
      const [command, id] = action.split(/\s+/, 2);
      const point = current.current;
      if (command === "preview" || command === "restore" || command === "undo") {
        let undoCheckpoint: typeof checkpoints[number] | undefined;
        if (command === "undo") {
          for (let index = checkpoints.length - 1; index >= 0; index -= 1) {
            const candidate = checkpoints[index];
            if (candidate?.undoOf && candidate.sessionId === ctx.sessionManager.getSessionId() && (!id || candidate.id === id)) {
              undoCheckpoint = candidate;
              break;
            }
          }
        }
        const selected = command === "undo" ? undoCheckpoint : id ? checkpoints.find(candidate => candidate.id === id) : point;
        if (command === "undo" && !selected) { ctx.ui.notify("No matching undo checkpoint for this session.", "warning"); return; }
        if (!selected) { ctx.ui.notify("A checkpoint id is required (use /rewind list).", "warning"); return; }
        const preview = await previewRestore({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, selected, checkpoints);
        if (command === "preview") { ctx.ui.notify(formatPreview(preview), "info"); return; }
        if (!preview.complete) { ctx.ui.notify(formatPreview(preview), "warning"); return; }
        if (!ctx.hasUI || !(await ctx.ui.confirm("Rewind files", `Restore ${preview.files.length} file(s) from ${selected.id}?`))) { ctx.ui.notify("Rewind cancelled.", "info"); return; }
        const reason = blockedReason();
        if (reason) { ctx.ui.notify(reason, "warning"); return; }
        recovering = true;
        try {
          const result = await restorePlan({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, await buildRestorePlan({ cwd: ctx.cwd, sessionManager: ctx.sessionManager }, selected, checkpoints));
          ctx.ui.notify(result.problems.length ? `Rewind stopped after ${result.restored.length} file(s): ${result.problems.join("; ")}` : `Rewound ${result.restored.length} file(s). Undo checkpoint: ${result.undo.id}`, result.problems.length ? "warning" : "info");
        } catch (error) { ctx.ui.notify(`Rewind was not performed: ${error instanceof Error ? error.message : String(error)}`, "warning"); }
        finally { recovering = false; }
        return;
      }
      ctx.ui.notify(`Rewind is ${current.isEnabled ? "on" : "off"}. ${point ? `Current checkpoint ${point.id}; ${point.complete ? "complete" : "incomplete"}.` : `${checkpoints.length} saved checkpoint(s).`} Use /rewind without arguments to browse tasks.`, "info");
    },
  });

  pi.on("before_agent_start", async (event, ctx) => { if (event.messageType === "user") await getTracker(ctx).begin(ctx, event.prompt); });
  pi.on("message_end", async (event, ctx) => { if (event.message.role === "user") await getTracker(ctx).bindUserMessage(ctx); });
  pi.on("tool_execution_start", async (event, ctx) => {
    const args = typeof event.args === "object" && event.args !== null ? event.args as { path?: unknown; command?: unknown } : undefined;
    await getTracker(ctx).beforeTool(ctx, { toolCallId: event.toolCallId, toolName: event.toolName, args });
  });
  pi.on("tool_execution_end", async (event, ctx) => { await getTracker(ctx).afterTool(ctx, { toolCallId: event.toolCallId, toolName: event.toolName, isError: event.isError }); });
  pi.on("agent_settled", async (event, ctx) => { await getTracker(ctx).settle(event.aborted ? "aborted" : "completed"); });
  pi.on("session_before_switch", async () => { if (tracker) await tracker.reset(); activeContext = undefined; tracker = undefined; });
  pi.on("session_before_fork", async () => { if (tracker) await tracker.reset(); activeContext = undefined; tracker = undefined; });
  pi.on("session_tree", async (_event, ctx) => { if (tracker) await tracker.reset(); activeContext = ctx; tracker = undefined; });
  pi.on("session_before_compact", () => { compacting = true; });
  pi.on("session_compact", () => { compacting = false; });
  pi.on("session_compact_failed", () => { compacting = false; });
  pi.on("session_start", (_event, ctx) => { activeContext = ctx; tracker = undefined; compacting = false; });
  pi.on("session_shutdown", async () => { if (tracker) await tracker.reset(); tracker = undefined; activeContext = undefined; });
}
