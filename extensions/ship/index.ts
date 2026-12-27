import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { commitAllChanges } from "../commit";
import { fleetRoot, listLocks } from "../lib/fleet-core";
import { discoverShipPipelines, cdtPreview, describeShipPipeline, runShipCdt, type ShipCdtRequest } from "./cdt";
import { hasCdtConfig } from "../lib/cdt-preflight";
import { inspectRepository, makeDeliveryLink, selectRemote, snapshotKey, targetBranch, formatChanges, pushBranch, type RepositoryInfo } from "./git";
import type { CdtPipelineAnalysis, CdtRunner } from "../lib/cdt-preflight";
import { recordCommandUsage } from "../lib/usage-events.ts";

export type ShipMode = "push" | "pr";
type ShipChoice = { mode: ShipMode; test: boolean; deliver: boolean; ids: string[]; pipeline?: string };
type ShipContext = ExtensionCommandContext & {
  ui: ExtensionCommandContext["ui"] & { select?: (title: string, options: string[]) => Promise<string | undefined>; confirm?: (title: string, message: string) => Promise<boolean>; input?: (title: string, placeholder?: string) => Promise<string | undefined> };
};

function commandExec(pi: ExtensionAPI) {
  return (command: string, args: string[], options?: { cwd?: string; timeout?: number }) => pi.exec(command, args, options);
}

function cdtExec(pi: ExtensionAPI): CdtRunner {
  return async ({ command, args, cwd, timeoutMs }) => {
    const result = await pi.exec(command, args, { cwd, timeout: timeoutMs });
    return { ...result, code: result.code ?? 1, assistantText: result.stdout.trim() };
  };
}

function parseShipArgs(raw: string): ShipChoice | "menu" | "invalid" {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return "menu";
  const first = tokens.shift()?.toLowerCase();
  const mode: ShipMode | undefined = first === "push" || first === "pr" ? first : undefined;
  const test = first === "test" || (mode === "pr" && tokens.includes("--test"));
  if (!mode && !test) return "invalid";
  const ids: string[] = [];
  let pipeline: string | undefined;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "--test") continue;
    if (token === "--pipeline") {
      pipeline = tokens[++i];
      if (!pipeline) return "invalid";
      continue;
    }
    if (token.startsWith("--pipeline=")) {
      pipeline = token.slice("--pipeline=".length);
      if (!pipeline) return "invalid";
      continue;
    }
    if (token.startsWith("--")) return "invalid";
    ids.push(token);
  }
  if (test) return { mode: mode ?? "pr", test: true, deliver: first === "pr", ids, pipeline };
  if (ids.length || pipeline || !mode) return "invalid";
  return { mode, test: false, deliver: false, ids: [], pipeline: undefined };
}

async function chooseMode(ctx: ShipContext): Promise<ShipChoice | undefined> {
  if (!ctx.ui.select) return undefined;
  const options = ["Push current branch", "Prepare PR/MR link"];
  if (await hasCdtConfig(ctx.cwd)) options.push("Run CDT test build", "Run CDT test build and prepare PR/MR link");
  options.push("Cancel");
  const selected = await ctx.ui.select("/ship — choose a delivery scenario", options);
  if (selected === "Push current branch") return { mode: "push", test: false, deliver: false, ids: [] };
  if (selected === "Prepare PR/MR link") return { mode: "pr", test: false, deliver: false, ids: [] };
  if (selected === "Run CDT test build") return { mode: "pr", test: true, deliver: false, ids: [] };
  if (selected === "Run CDT test build and prepare PR/MR link") return { mode: "pr", test: true, deliver: true, ids: [] };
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
  return [`Planned /ship ${mode}: ${action}.`, formatChanges(info.changes), `Current branch: ${info.branch}${info.upstream ? ` (upstream ${info.upstream})` : ""}`, target ? `Target branch: ${target}` : "Target branch: will use the remote's default branch when available", warning ? `WARNING: ${warning}` : undefined, "No force push, merge, history rewrite, or automatic PR/MR creation will be performed."].filter(Boolean).join("\n");
}

async function choosePipeline(ctx: ShipContext, requested: string | undefined, runner: CdtRunner): Promise<CdtPipelineAnalysis | undefined> {
  const analyses = await discoverShipPipelines(ctx.cwd, runner);
  if (!analyses.length) throw new Error("No safe non-production CDT test pipeline is available");
  if (requested) {
    const selected = analyses.find((analysis) => analysis.pipeline === requested);
    if (!selected) throw new Error(`CDT pipeline '${requested}' is unavailable, production-like, or ambiguous`);
    return selected;
  }
  if (analyses.length === 1) return analyses[0];
  if (!ctx.ui.select) throw new Error("Several safe CDT test pipelines are available; interactive selection is required");
  const selected = await ctx.ui.select("/ship — choose a CDT test pipeline", [...analyses.map(describeShipPipeline), "Cancel"]);
  if (!selected || selected === "Cancel") return undefined;
  return analyses[analyses.findIndex((analysis) => describeShipPipeline(analysis) === selected)];
}

function cdtResultText(result: Awaited<ReturnType<typeof runShipCdt>>, gitState?: string, link?: string): string {
  const lines = [`CDT ${result.status}: ${result.pipeline || "no pipeline"}`];
  if (result.runId) lines.push(`runId: ${result.runId}${result.status === "running" ? " (check with cdt agent-release status --run <runId> --json; do not restart)" : ""}`);
  if (result.version) lines.push(`Version: ${result.version}`);
  if (result.artifacts.length) lines.push(`Artifacts: ${result.artifacts.join(", ")}`);
  if (result.log) lines.push(`Log: ${result.log.includes("\n") ? "available (full build log omitted)" : result.log}`);
  if (gitState) lines.push(`Git: ${gitState}`);
  if (link) lines.push(`PR/MR preparation link (not created or verified): ${link}`);
  if (result.reason) lines.push(`Reason: ${result.reason}`);
  return lines.join("\n");
}

async function runGitContinuation(pi: ExtensionAPI, ctx: ShipContext, mode: ShipMode, analysis: CdtPipelineAnalysis, result: Awaited<ReturnType<typeof runShipCdt>>): Promise<string> {
  if (result.status !== "success") return "Git continuation not run";
  const exec = commandExec(pi);
  let info = await inspectRepository(ctx.cwd, exec);
  const remote = await chooseRemote(ctx, info);
  if (!remote) return "Git continuation cancelled";
  const target = mode === "pr" ? await targetBranch(info, remote, exec) : undefined;
  const known = analysis.gitActions.actions.concat(analysis.gitActions.evidence).join(" ").toLowerCase();
  const pipelineCommitted = /commit/.test(known);
  const pipelinePushed = /push/.test(known);
  if (pipelineCommitted && info.changes.length) return "Git continuation stopped: uncommitted changes remain after CDT; review them manually";
  if (!pipelinePushed) {
    const warnings = [await fleetWarning(info, ctx), /^(main|master|trunk)$/.test(info.branch) ? "Primary branch" : undefined].filter(Boolean).join(" ");
    const preview = scenarioText(mode, info, remote, target, warnings);
    if (!await ctx.ui.confirm?.("Confirm Git delivery after CDT", preview)) return "Git continuation cancelled";
    const before = snapshotKey(info);
    info = await inspectRepository(ctx.cwd, exec);
    if (snapshotKey(info) !== before) return "Git continuation stopped: repository state changed after confirmation";
  } else if (info.changes.length) return "Git continuation stopped: uncommitted changes remain after CDT push";
  if (!pipelineCommitted && info.changes.length) {
    const commit = await commitAllChanges(ctx.cwd, exec);
    if (commit.committed) ctx.ui.notify(`Committed ${commit.hash}: ${commit.message}`, "info");
  }
  info = await inspectRepository(ctx.cwd, exec);
  if (!pipelinePushed) await pushBranch(info, remote, exec);
  if (mode === "push") return `${pipelinePushed ? "pipeline pushed" : "pushed"} ${info.branch} to ${remote.name}; ${formatChanges(info.changes)}`;
  const finalTarget = target ?? await targetBranch(info, remote, exec);
  const link = finalTarget ? makeDeliveryLink(remote, info.branch, finalTarget) : undefined;
  return `${pipelinePushed ? "pipeline pushed" : "pushed"} ${info.branch} to ${remote.name}; ${link ? `link: ${link}` : "no platform link available"}`;
}

async function runCdtScenario(pi: ExtensionAPI, ctx: ShipContext, choice: ShipChoice): Promise<void> {
  const runner = cdtExec(pi);
  const analysis = await choosePipeline(ctx, choice.pipeline, runner);
  if (!analysis) { ctx.ui.notify("/ship cancelled; no CDT build was started", "warning"); return; }
  if (choice.deliver) {
    const actions = analysis.gitActions.kind === "none" ? "no known Git actions" : `${analysis.gitActions.kind} Git actions detected`;
    if (analysis.gitActions.kind === "unknown") throw new Error("Combined /ship pr --test is blocked because custom scripts have unknown Git side effects; run the CDT test and Git delivery separately.");
    if (!ctx.ui.confirm || !await ctx.ui.confirm("Confirm CDT Git actions", `${actions}. Confirm that the CDT pipeline is allowed to perform its declared Git operations before starting it.`)) { ctx.ui.notify("/ship cancelled; no CDT build was started", "warning"); return; }
  }
  let preview = cdtPreview(analysis, choice.ids);
  if (choice.deliver) {
    const gitInfo = await inspectRepository(ctx.cwd, commandExec(pi));
    preview += `\nGit delivery state:\n${formatChanges(gitInfo.changes)}\nCurrent branch: ${gitInfo.branch}`;
  }
  if (!ctx.ui.confirm || !await ctx.ui.confirm("Confirm /ship CDT test build", preview)) { ctx.ui.notify("/ship cancelled; no CDT build was started", "warning"); return; }
  const result = await runShipCdt({ cwd: ctx.cwd, request: { pipeline: analysis.pipeline, ids: choice.ids } as ShipCdtRequest, runner, onProgress: (message) => ctx.ui.notify(message, "info") });
  if (result.status !== "success") { ctx.ui.notify(cdtResultText(result), result.status === "running" ? "warning" : "error"); return; }
  let gitState: string | undefined;
  let link: string | undefined;
  if (choice.deliver) {
    gitState = await runGitContinuation(pi, ctx, choice.mode, analysis, result);
    const match = gitState.match(/link: (\S+)/);
    link = match?.[1];
  }
  ctx.ui.notify(cdtResultText(result, gitState, link), "info");
}

async function runShip(pi: ExtensionAPI, ctx: ShipContext, mode: ShipMode): Promise<void> {
  const exec = commandExec(pi);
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
  if (!ctx.ui.confirm) throw new Error("/ship requires an interactive confirmation before changing Git state");
  if (!await ctx.ui.confirm("Confirm /ship", scenarioText(mode, info, remote, target, warning))) { ctx.ui.notify("/ship cancelled; no Git changes were made", "warning"); return; }
  const before = snapshotKey(info);
  info = await inspectRepository(ctx.cwd, exec);
  if (snapshotKey(info) !== before) { ctx.ui.notify("/ship stopped: repository state changed after the preview; review it and run /ship again", "warning"); return; }
  try {
    if (info.changes.length) {
      const commit = await commitAllChanges(ctx.cwd, exec);
      if (commit.committed) ctx.ui.notify(`Committed ${commit.hash}: ${commit.message}`, "info");
    }
    info = await inspectRepository(ctx.cwd, exec);
    const currentRemote = selectRemote(info, remote.name);
    await pushBranch(info, currentRemote, exec);
    if (mode === "push") { ctx.ui.notify(`Pushed ${info.branch} to ${currentRemote.name}`, "info"); return; }
    const finalTarget = target ?? await targetBranch(info, currentRemote, exec);
    const link = finalTarget ? makeDeliveryLink(currentRemote, info.branch, finalTarget) : undefined;
    ctx.ui.notify(link ? `Pushed ${info.branch}. Generated PR/MR preparation link (no PR/MR was created or verified):\n${link}` : `Pushed ${info.branch} to ${currentRemote.name} (${currentRemote.host ?? "unknown host"}); platform ${currentRemote.platform} is not recognized, so no PR/MR link was invented.`, "info");
  } catch (error) { ctx.ui.notify(`/ship partially completed; no automatic retry was made: ${error instanceof Error ? error.message : String(error)}`, "error"); }
}

export { runShip, runGitContinuation };

export default function (pi: ExtensionAPI) {
  pi.registerCommand("ship", {
    description: "Safely deliver Git changes and optionally run a CDT test build",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "ship");
      await ctx.waitForIdle();
      try {
        const parsed = parseShipArgs(args);
        if (parsed === "invalid") { ctx.ui.notify("Usage: /ship [push|pr [--test] [ids...] [--pipeline name]|test [ids...] [--pipeline name]]", "warning"); return; }
        const choice = parsed === "menu" ? await chooseMode(ctx as ShipContext) : parsed;
        if (!choice) { ctx.ui.notify("/ship cancelled", "warning"); return; }
        if (choice.test) await runCdtScenario(pi, ctx as ShipContext, choice);
        else await runShip(pi, ctx as ShipContext, choice.mode);
      } catch (error) { ctx.ui.notify(`/ship failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    },
  });
}

export { inspectRepository, makeDeliveryLink, parsePorcelainStatus } from "./git";
export { discoverShipPipelines, cdtPreview, describeShipPipeline, runShipCdt } from "./cdt";
