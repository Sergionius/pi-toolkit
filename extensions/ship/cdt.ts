import { hasCdtConfig, inspectCdtPipeline, listCdtPipelines, pipelineIsForbiddenForShip, type CdtPipelineAnalysis, type CdtRunner } from "../lib/cdt-preflight";
import { runCdtRelease, type CdtReleaseResult } from "../ralphex/cdt";

export type ShipCdtRequest = { pipeline?: string; ids: string[] };

export async function discoverShipPipelines(cwd: string, runner?: CdtRunner): Promise<CdtPipelineAnalysis[]> {
  if (!(await hasCdtConfig(cwd))) return [];
  const pipelines = await listCdtPipelines(cwd, runner);
  const analyses: CdtPipelineAnalysis[] = [];
  for (const pipeline of pipelines) {
    const analysis = await inspectCdtPipeline({ cwd, pipeline, runner, runPreflight: false });
    if (!pipelineIsForbiddenForShip(analysis)) analyses.push(analysis);
  }
  return analyses;
}

export function describeShipPipeline(analysis: CdtPipelineAnalysis): string {
  const platforms = analysis.platforms.length ? analysis.platforms.join(", ") : "platform unknown";
  const actions = analysis.gitActions.kind === "none"
    ? "no known Git actions"
    : `${analysis.gitActions.kind} Git actions${analysis.gitActions.actions.length ? `: ${analysis.gitActions.actions.join(", ")}` : ""}`;
  return `${analysis.pipeline} · ${platforms} · ${actions}`;
}

export function cdtPreview(analysis: CdtPipelineAnalysis, ids: string[]): string {
  return [
    `CDT test pipeline: ${analysis.pipeline}`,
    `Task IDs: ${ids.length ? ids.join(", ") : "none"}`,
    `Platforms: ${analysis.platforms.length ? analysis.platforms.join(", ") : "unknown"}`,
    `Version change: ${analysis.versionChange ?? "not declared"}`,
    `Artifact destinations: ${analysis.artifactUpload.length ? analysis.artifactUpload.join(", ") : "not declared"}`,
    `Git operations: ${analysis.gitActions.kind === "none" ? "none detected" : analysis.gitActions.kind}`,
    ...analysis.gitActions.evidence.map((evidence) => `- ${evidence}`),
  ].join("\n");
}

export async function runShipCdt(options: {
  cwd: string;
  request: ShipCdtRequest;
  runner?: CdtRunner;
  onProgress?: (message: string) => void;
}): Promise<CdtReleaseResult> {
  if (!(await hasCdtConfig(options.cwd))) {
    return { status: "failed", pipeline: options.request.pipeline ?? "", ids: options.request.ids, artifacts: [], reason: "cdt.yaml not found" };
  }
  if (!options.request.pipeline) {
    return { status: "failed", pipeline: "", ids: options.request.ids, artifacts: [], reason: "A CDT test pipeline must be selected" };
  }
  return runCdtRelease({ cwd: options.cwd, request: { pipeline: options.request.pipeline, ids: options.request.ids }, runner: options.runner, onProgress: options.onProgress });
}
