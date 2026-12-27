import { runCommand, type ProcessResult } from "./process";
import {
  cdtJsonErrors,
  inspectCdtPipeline,
  runCdtPipelinePreflight,
  type CdtPipelineAnalysis,
  type CdtRunner,
} from "../lib/cdt-preflight";

export type ReleaseRequest = {
  pipeline: string;
  ids: string[];
};

export type CdtReleaseResult = {
  status: "success" | "failed" | "running";
  pipeline: string;
  ids: string[];
  runId?: string;
  version?: string;
  artifacts: string[];
  log?: string;
  reason?: string;
  analysis?: CdtPipelineAnalysis;
};

export type Runner = CdtRunner;

function artifactStrings(payload: Record<string, unknown>): string[] {
  if (!Array.isArray(payload.artifacts)) return [];
  return payload.artifacts.map((artifact: unknown) => {
    if (typeof artifact === "string") return artifact;
    if (artifact && typeof artifact === "object") {
      const value = artifact as Record<string, unknown>;
      return String(value.path ?? value.url ?? value.name ?? JSON.stringify(value));
    }
    return String(artifact);
  });
}

export async function runCdtRelease(options: {
  cwd: string;
  request: ReleaseRequest;
  runner?: Runner;
  onProgress?: (message: string) => void;
}): Promise<CdtReleaseResult> {
  const runner = options.runner ?? runCommand;
  const { pipeline, ids } = options.request;
  let startedRunId: string | undefined;
  let analysis: CdtPipelineAnalysis | undefined;
  try {
    analysis = await inspectCdtPipeline({ cwd: options.cwd, pipeline, runner, onProgress: options.onProgress, runPreflight: false });
    if (analysis.risk.productionLike) throw new Error(`production pipeline '${pipeline}' is forbidden`);
    if (analysis.risk.ambiguous) throw new Error(`pipeline '${pipeline}' has ambiguous risk or side effects`);

    // Keep the preflight immediately before the first changing CDT operation.
    analysis = { ...analysis, preflight: await runCdtPipelinePreflight({ cwd: options.cwd, pipeline, runner }) };
    const startArgs = ["agent-release", "start", pipeline];
    for (const id of ids) startArgs.push("--id", id);
    startArgs.push("--json");
    options.onProgress?.(`Starting CDT release · ${pipeline}`);
    const started = parseJson(await runner({ command: "cdt", args: startArgs, cwd: options.cwd }), "cdt agent-release start");
    startedRunId = typeof started.run_id === "string" ? started.run_id : undefined;
    if (!startedRunId) throw new Error("CDT did not return run_id");

    options.onProgress?.(`CDT release ${startedRunId} · waiting up to 90m`);
    const status = parseJson(await runner({
      command: "cdt",
      args: ["agent-release", "status", "--run", startedRunId, "--wait", "--timeout", "90m", "--json"],
      cwd: options.cwd,
      timeoutMs: 91 * 60 * 1000,
    }), "cdt agent-release status");
    const common = {
      pipeline, ids, runId: startedRunId, analysis,
      version: typeof status.new_version === "string" ? status.new_version : undefined,
      artifacts: artifactStrings(status),
      log: typeof status.log === "string" ? status.log : undefined,
    };
    if (status.status === "success") return { status: "success", ...common };
    if (status.wait_status === "timeout" || (typeof status.status === "string" && ["running", "queued"].includes(status.status))) {
      return { status: "running", ...common, reason: "release is still running after 90m" };
    }
    return { status: "failed", ...common, reason: String(status.error ?? status.failed_step ?? `CDT status: ${status.status ?? "unknown"}`) };
  } catch (error) {
    return {
      status: "failed", pipeline, ids, artifacts: [], runId: startedRunId, analysis,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function parseJson(result: ProcessResult, label: string): Record<string, unknown> {
  if (result.code !== 0) throw new Error(`${label} failed: ${result.stderr.trim() || result.stdout.trim()}`);
  try {
    const value: unknown = JSON.parse(result.stdout);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected a JSON object");
    return value as Record<string, unknown>;
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export { cdtJsonErrors };
