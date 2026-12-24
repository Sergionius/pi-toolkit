import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { commitAllChanges } from "../commit";
import { fleetRoot, listLocks } from "../lib/fleet-core";
import { inspectRepository, makeDeliveryLink, selectRemote, snapshotKey, targetBranch, formatChanges, pushBranch, type RepositoryInfo } from "./git";

export type ShipMode = "push" | "pr";

type ShipContext = ExtensionCommandContext & {
  ui: ExtensionCommandContext["ui"] & { select?: (title: string, options: string[]) => Promise<string | undefined>; confirm?: (title: string, message: string) => Promise<boolean>; input?: (title: string, placeholder?: string) => Promise<string | undefined> };
};

function commandExec(pi: ExtensionAPI, ctx: ShipContext) {
  return (command: string, args: string[], options?: { cwd?: string; timeout?: number }) => pi.exec(command, args, options);
}

function modeFromArgs(raw: string): ShipMode | "menu" | "invalid" {
  const value = raw.trim().toLowerCase();
  if (!value) return "menu";
  if (value === "push" || value === "pr") return value;
  return "invalid";
}

async function chooseMode(ctx: ShipContext): Promise<ShipMode | undefined> {
  if (!ctx.ui.select) return undefined;
  const selected = await ctx.ui.select("/ship — choose a delivery scenario", ["Push current branch", "Prepare PR/MR link", "Cancel"]);
  if (selected === "Push current branch") return "push";
  if (selected === "Prepare PR/MR link") return "pr";
  return undefined;
}

async function chooseRemote(ctx: ShipContext, info: RepositoryInfo) {
  if (info.remote) return info.remote;
  if (info.remotes.length === 0) throw new Error("No Git remote is configured");
  if (!ctx.ui.select) throw new Error(`Multiple Git remotes are configured (${info.remotes.map((remote) => remote.name).join(", ")}); interactive selection is unavailable`);
  const selected = await ctx.ui.select("/ship — choose a remote", [...info.remotes.map((remote) => `${remote.name} (${remote.url})`), "Cancel"]);
  if (!selected || selected === "Cancel") return undefined;
  return selectRemote(info, selected.slice(0, selected.indexOf(" (")));
}

async function fleetWarning(info: RepositoryInfo, ctx: ShipContext): Promise<string | undefined> {
  const sessionId = ctx.sessionManager?.getSessionId?.();
  const locks = await listLocks(fleetRoot(info.root));
  const foreign = locks.filter((row) => row.state.kind === "held" && row.state.lock.ownerSessionId !== sessionId && info.changes.some((change) => change.path === row.absPath || row.absPath.endsWith(`/${change.path}`)));
  if (!foreign.length) return undefined;
  const owners = [...new Set(foreign.map((row) => row.state.kind === "held" ? row.state.lock.ownerSessionName : "another session"))];
  return `Fleet warning: ${foreign.length} changed file(s) are locked by another active session (${owners.join(", ")}). Review ownership before shipping.`;
}

function scenarioText(mode: ShipMode, info: RepositoryInfo, remote: { name: string; url: string }, target?: string, warning?: string): string {
  const action = mode === "push" ? `push ${info.branch} to ${remote.name}` : `push ${info.branch} to ${remote.name} and prepare a PR/MR link`;
  return [
    `Planned /ship ${mode}: ${action}.`,
    formatChanges(info.changes),
    `Current branch: ${info.branch}${info.upstream ? ` (upstream ${info.upstream})` : ""}`,
    target ? `Target branch: ${target}` : "Target branch: will use the remote's default branch when available",
    warning ? `WARNING: ${warning}` : undefined,
    "No force push, merge, history rewrite, or automatic PR/MR creation will be performed.",
  ].filter(Boolean).join("\n");
}

async function runShip(pi: ExtensionAPI, ctx: ShipContext, mode: ShipMode): Promise<void> {
  const exec = commandExec(pi, ctx);
  let info = await inspectRepository(ctx.cwd, exec);
  const remote = await chooseRemote(ctx, info);
  if (!remote) { ctx.ui.notify("/ship cancelled", "warning"); return; }
  let target = mode === "pr" ? await targetBranch(info, remote, exec) : undefined;
  if (mode === "pr" && !target) {
    if (!ctx.ui.input) throw new Error("The remote target branch is ambiguous and interactive input is unavailable");
    target = (await ctx.ui.input("/ship — target branch", "main"))?.trim() || undefined;
    if (!target) { ctx.ui.notify("/ship cancelled: target branch is required", "warning"); return; }
  }
  const fleet = await fleetWarning(info, ctx);
  const mainWarning = /^(main|master|trunk)$/.test(info.branch) ? `The current branch "${info.branch}" is a protected-looking primary branch.` : undefined;
  const warning = [mainWarning, fleet].filter(Boolean).join(" ") || undefined;
  const preview = scenarioText(mode, info, remote, target, warning);
  if (!ctx.ui.confirm) throw new Error("/ship requires an interactive confirmation before changing Git state");
  if (!await ctx.ui.confirm("Confirm /ship", preview)) { ctx.ui.notify("/ship cancelled; no Git changes were made", "warning"); return; }

  const before = snapshotKey(info);
  info = await inspectRepository(ctx.cwd, exec);
  if (snapshotKey(info) !== before) {
    ctx.ui.notify("/ship stopped: repository state changed after the preview; review it and run /ship again", "warning");
    return;
  }
  try {
    if (info.changes.length) {
      const commit = await commitAllChanges(ctx.cwd, exec);
      if (commit.committed) ctx.ui.notify(`Committed ${commit.hash}: ${commit.message}`, "info");
    }
    info = await inspectRepository(ctx.cwd, exec);
    const currentRemote = selectRemote(info, remote.name);
    await pushBranch(info, currentRemote, exec);
    if (mode === "push") {
      ctx.ui.notify(`Pushed ${info.branch} to ${currentRemote.name}`, "info");
      return;
    }
    const finalTarget = target ?? await targetBranch(info, currentRemote, exec);
    const link = finalTarget ? makeDeliveryLink(currentRemote, info.branch, finalTarget) : undefined;
    ctx.ui.notify(link
      ? `Pushed ${info.branch}. Generated PR/MR preparation link (no PR/MR was created or verified):\n${link}`
      : `Pushed ${info.branch} to ${currentRemote.name} (${currentRemote.host ?? "unknown host"}); platform ${currentRemote.platform} is not recognized, so no PR/MR link was invented.`, "info");
  } catch (error) {
    ctx.ui.notify(`/ship partially completed; no automatic retry was made: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

export { runShip };

export default function (pi: ExtensionAPI) {
  pi.registerCommand("ship", {
    description: "Safely commit and push the current branch, or prepare a PR/MR link without creating it",
    handler: async (args, ctx) => {
      await ctx.waitForIdle();
      try {
        const parsed = modeFromArgs(args);
        if (parsed === "invalid") { ctx.ui.notify("Usage: /ship [push|pr]", "warning"); return; }
        const mode = parsed === "menu" ? await chooseMode(ctx as ShipContext) : parsed;
        if (!mode) { ctx.ui.notify("/ship cancelled", "warning"); return; }
        await runShip(pi, ctx as ShipContext, mode);
      } catch (error) {
        ctx.ui.notify(`/ship failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });
}

export { inspectRepository, makeDeliveryLink, parsePorcelainStatus } from "./git";
