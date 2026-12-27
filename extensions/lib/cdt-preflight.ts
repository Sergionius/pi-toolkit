import { access } from "node:fs/promises";
import { join } from "node:path";
import { runCommand, type ProcessResult } from "../ralphex/process";

export type CdtRunner = (options: {
  command: string;
  args: string[];
  cwd: string;
  stdin?: string;
  timeoutMs?: number;
}) => Promise<ProcessResult>;

export type CdtGitActions = {
  kind: "none" | "known" | "unknown";
  actions: string[];
  evidence: string[];
};

export type CdtRiskAnalysis = {
  declaredRisk?: string;
  productionLike: boolean;
  ambiguous: boolean;
  reasons: string[];
};

export type CdtPipelineAnalysis = {
  cwd: string;
  pipeline: string;
  pipelines: string[];
  inspect: unknown;
  plan: unknown;
  preflight: unknown;
  risk: CdtRiskAnalysis;
  platforms: string[];
  versionChange: string | undefined;
  artifactUpload: string[];
  gitActions: CdtGitActions;
};

export type CdtPreflightOptions = {
  cwd: string;
  pipeline: string;
  runner?: CdtRunner;
  onProgress?: (message: string) => void;
  runPreflight?: boolean;
};

type JsonObject = Record<string, unknown>;

export function parseCdtJson(result: ProcessResult, label: string): JsonObject {
  if (result.code !== 0) throw new Error(`${label} failed: ${result.stderr.trim() || result.stdout.trim()}`);
  try {
    const value: unknown = JSON.parse(result.stdout);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected a JSON object");
    return value as JsonObject;
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function cdtJsonErrors(payload: JsonObject): string[] {
  return Array.isArray(payload.errors) ? payload.errors.map((error: unknown) => String(error)) : [];
}

function lowerJson(value: unknown): string {
  try { return JSON.stringify(value).toLowerCase(); } catch { return String(value).toLowerCase(); }
}

function stringsMatching(value: unknown, pattern: RegExp): string[] {
  const found: string[] = [];
  const visit = (item: unknown, path: string) => {
    if (typeof item === "string") {
      if (pattern.test(item)) found.push(`${path}: ${item}`);
      return;
    }
    if (!item || typeof item !== "object") return;
    for (const [key, child] of Object.entries(item)) visit(child, path ? `${path}.${key}` : key);
  };
  visit(value, "");
  return found;
}

function collectValues(value: unknown, keys: Set<string>): string[] {
  const result: string[] = [];
  const visit = (item: unknown) => {
    if (!item || typeof item !== "object") return;
    for (const [key, child] of Object.entries(item)) {
      if (keys.has(key.toLowerCase())) {
        if (Array.isArray(child)) result.push(...child.map(String));
        else if (child !== null && typeof child !== "object") result.push(String(child));
      }
      visit(child);
    }
  };
  visit(value);
  return [...new Set(result.filter(Boolean))];
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value ? value[key as keyof typeof value] : undefined;
}

function productionLike(pipeline: string, inspect: JsonObject, plan: JsonObject): { value: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const name = pipeline.toLowerCase();
  if (/^(prod|production|release|deploy)$/.test(name) || /(^|[-_])(prod|production)([-_]|$)/.test(name)) {
    reasons.push("pipeline name is production-like");
  }
  for (const [label, value] of [["inspection", inspect], ["plan", plan]] as const) {
    const risk = String(field(value, "declared_risk") ?? field(value, "overall_risk") ?? "").toLowerCase();
    if (risk === "production" || risk === "prod") reasons.push(`${label} declares production risk`);
  }
  const json = `${lowerJson(field(inspect, "steps"))} ${lowerJson(field(plan, "steps"))}`;
  if (/("(?:profile|environment|env)"\s*:\s*"(?:prod|production)")/.test(json)) reasons.push("selected steps target production");
  return { value: reasons.length > 0, reasons };
}

function analyzeGitActions(inspect: JsonObject, plan: JsonObject): CdtGitActions {
  const combined = { inspect, plan };
  const known = stringsMatching(combined, /\b(git\s+(?:add|commit|push|tag|checkout|merge|reset)|(?:commit|push|tag|checkout|merge|reset)[-_ ]?(?:changes|version|release)?)\b/i);
  const scriptEvidence = stringsMatching(combined, /(?:script|hook|command|custom|shell|bash|powershell|exec|run)/i);
  const scriptKeys = /"(?:script|hook|command|custom|shell|bash|powershell|exec|run)"\s*:/i.test(lowerJson(combined));
  const scriptEvidenceWithKeys = scriptKeys && !scriptEvidence.length ? ["pipeline contains a user-defined script or command"] : scriptEvidence;
  const explicitNoGit = stringsMatching(combined, /(?:git[_ -]?actions?|vcs[_ -]?actions?)\s*[:=]?\s*(?:none|false|\[\s*\])/i);
  if (known.length) return { kind: "known", actions: [...new Set(known)], evidence: known };
  if (scriptEvidenceWithKeys.length && !explicitNoGit.length) {
    return { kind: "unknown", actions: [], evidence: scriptEvidenceWithKeys };
  }
  return { kind: "none", actions: [], evidence: explicitNoGit };
}

function analysisFromData(cwd: string, pipeline: string, pipelines: string[], inspect: JsonObject, plan: JsonObject, preflight: unknown): CdtPipelineAnalysis {
  const production = productionLike(pipeline, inspect, plan);
  const declaredRisk = [field(inspect, "declared_risk"), field(plan, "declared_risk"), field(plan, "overall_risk")]
    .find((value) => typeof value === "string");
  const platforms = collectValues({ inspect, plan }, new Set(["platform", "platforms", "target_platform", "target_platforms"]))
    .map((value) => value.toLowerCase());
  const artifactUpload = collectValues({ inspect, plan }, new Set(["artifact", "artifacts", "upload", "uploads", "destination", "destinations"]));
  const version = collectValues({ inspect, plan }, new Set(["version_change", "new_version", "version", "bump"])).at(0);
  const riskUnknown = !declaredRisk && !production.value;
  const gitActions = analyzeGitActions(inspect, plan);
  return {
    cwd, pipeline, pipelines, inspect, plan, preflight,
    risk: {
      declaredRisk: typeof declaredRisk === "string" ? declaredRisk : undefined,
      productionLike: production.value,
      ambiguous: riskUnknown || gitActions.kind === "unknown",
      reasons: [...production.reasons, ...(riskUnknown ? ["CDT did not declare a risk"] : [])],
    },
    platforms: [...new Set(platforms)],
    versionChange: version,
    artifactUpload: [...new Set(artifactUpload)],
    gitActions,
  };
}

export async function hasCdtConfig(cwd: string): Promise<boolean> {
  try { await access(join(cwd, "cdt.yaml")); return true; } catch { return false; }
}

export async function listCdtPipelines(cwd: string, runner: CdtRunner = runCommand): Promise<string[]> {
  const result = await runner({ command: "cdt", args: ["pipeline", "list"], cwd });
  if (result.code !== 0) throw new Error(`cdt pipeline list failed: ${result.stderr.trim() || result.stdout.trim()}`);
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    if (typeof parsed === "object" && parsed !== null && "pipelines" in parsed && Array.isArray(parsed.pipelines)) {
      return parsed.pipelines.map(String).filter(Boolean);
    }
  } catch { /* CDT versions may return one pipeline per line. */ }
  return result.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
}

export async function inspectCdtPipeline(options: CdtPreflightOptions): Promise<CdtPipelineAnalysis> {
  const runner = options.runner ?? runCommand;
  if (!(await hasCdtConfig(options.cwd))) throw new Error("cdt.yaml not found");
  options.onProgress?.(`CDT preflight · ${options.pipeline}`);
  const pipelines = await listCdtPipelines(options.cwd, runner);
  if (!pipelines.includes(options.pipeline)) throw new Error(`pipeline '${options.pipeline}' not found in cdt.yaml`);
  const inspect = parseCdtJson(await runner({ command: "cdt", args: ["pipeline", "inspect", options.pipeline, "--json"], cwd: options.cwd }), "cdt pipeline inspect");
  const plan = parseCdtJson(await runner({ command: "cdt", args: ["pipeline", "plan", options.pipeline, "--json"], cwd: options.cwd }), "cdt pipeline plan");
  const errors = [...cdtJsonErrors(inspect), ...cdtJsonErrors(plan)];
  if (errors.length) throw new Error(errors.join("; "));
  const preflight = options.runPreflight === false
    ? undefined
    : await runCdtPipelinePreflight({ ...options, runner });
  return analysisFromData(options.cwd, options.pipeline, pipelines, inspect, plan, preflight);
}

export async function runCdtPipelinePreflight(options: CdtPreflightOptions): Promise<unknown> {
  const runner = options.runner ?? runCommand;
  const preflight = parseCdtJson(await runner({ command: "cdt", args: ["pipeline", "preflight", options.pipeline, "--json"], cwd: options.cwd }), "cdt pipeline preflight");
  const preflightErrors = cdtJsonErrors(preflight);
  if (preflight.status !== "ok" || preflightErrors.length) throw new Error(preflightErrors.join("; ") || "CDT preflight is not ready");
  return preflight;
}

export function pipelineIsForbiddenForShip(analysis: CdtPipelineAnalysis): boolean {
  return analysis.risk.productionLike || analysis.risk.ambiguous;
}
