import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as cdt from "../extensions/lib/cdt-preflight.ts";
import type { CdtRunner } from "../extensions/lib/cdt-preflight.ts";
import type { ProcessResult } from "../extensions/ralphex/process.ts";

const response = (payload: unknown, code = 0): ProcessResult => ({ code, stdout: typeof payload === "string" ? payload : JSON.stringify(payload), stderr: "", assistantText: "" });

function fakeRunner(calls: string[], data: Record<string, unknown> = {}): CdtRunner {
  return async ({ args }) => {
    calls.push(args.join(" "));
    const command = args.join(" ");
    if (command === "pipeline list") return response(data.list ?? "test\nrelease\n");
    if (command.includes("pipeline inspect")) return response(data.inspect ?? { declared_risk: "standard", platforms: ["android"], steps: [] });
    if (command.includes("pipeline plan")) return response(data.plan ?? { overall_risk: "upload", artifacts: ["build/app.aab"], version_change: "patch" });
    if (command.includes("pipeline preflight")) return response(data.preflight ?? { status: "ok", errors: [] });
    throw new Error(`unexpected command ${command}`);
  };
}

test("inspectCdtPipeline returns a structured, factual pipeline description", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "cdt-preflight-"));
  try {
    await writeFile(join(cwd, "cdt.yaml"), "pipelines: {}\n");
    const calls: string[] = [];
    const analysis = await cdt.inspectCdtPipeline({ cwd, pipeline: "test", runner: fakeRunner(calls) });
    assert.deepEqual(calls, ["pipeline list", "pipeline inspect test --json", "pipeline plan test --json", "pipeline preflight test --json"]);
    assert.equal(analysis.pipeline, "test");
    assert.deepEqual(analysis.platforms, ["android"]);
    assert.equal(analysis.versionChange, "patch");
    assert.deepEqual(analysis.artifactUpload, ["build/app.aab"]);
    assert.equal(analysis.risk.productionLike, false);
    assert.equal(analysis.gitActions.kind, "none");
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("preflight distinguishes explicit Git actions from script uncertainty", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "cdt-risk-"));
  try {
    await writeFile(join(cwd, "cdt.yaml"), "pipelines: {}\n");
    const known = await cdt.inspectCdtPipeline({
      cwd, pipeline: "test", runner: fakeRunner([], { plan: { steps: [{ command: "git commit -am release" }] } }),
    });
    assert.equal(known.gitActions.kind, "known");
    const unknown = await cdt.inspectCdtPipeline({
      cwd, pipeline: "test", runner: fakeRunner([], { plan: { steps: [{ script: "./release.sh" }] } }),
    });
    assert.equal(unknown.gitActions.kind, "unknown");
    assert.equal(unknown.risk.ambiguous, true);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("preflight reports missing config, missing pipeline, malformed JSON, and preflight errors", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "cdt-errors-"));
  try {
    await assert.rejects(() => cdt.inspectCdtPipeline({ cwd, pipeline: "test", runner: fakeRunner([]) }), /cdt\.yaml not found/);
    await writeFile(join(cwd, "cdt.yaml"), "pipelines: {}\n");
    await assert.rejects(() => cdt.inspectCdtPipeline({ cwd, pipeline: "missing", runner: fakeRunner([]) }), /pipeline 'missing' not found/);
    await assert.rejects(() => cdt.inspectCdtPipeline({ cwd, pipeline: "test", runner: fakeRunner([], { inspect: "not-json" }) }), /invalid JSON/);
    await assert.rejects(() => cdt.inspectCdtPipeline({ cwd, pipeline: "test", runner: fakeRunner([], { preflight: { status: "failed", errors: ["unavailable"] } }) }), /unavailable/);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
