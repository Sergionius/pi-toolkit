import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as cdt from "../extensions/ship/cdt.ts";
import type { CdtRunner } from "../extensions/lib/cdt-preflight.ts";

function runnerFor(payloads: Record<string, unknown>): { calls: Array<{ command: string; args: string[] }>; runner: CdtRunner } {
  const calls: Array<{ command: string; args: string[] }> = [];
  return { calls, runner: async (request) => {
    calls.push(request);
    const key = request.args.slice(0, 3).join(" ");
    const value = payloads[key] ?? {};
    const stdout = typeof value === "string" ? value : JSON.stringify(value);
    return { code: 0, stdout, stderr: "", assistantText: stdout };
  } };
}

async function project(withConfig = true) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-toolkit-ship-cdt-"));
  if (withConfig) await writeFile(join(cwd, "cdt.yaml"), "pipelines: []\n");
  return cwd;
}

test("CDT scenarios disappear when cdt.yaml is absent", async () => {
  const cwd = await project(false);
  try { assert.deepEqual(await cdt.discoverShipPipelines(cwd), []); }
  finally { await rm(cwd, { recursive: true, force: true }); }
});

test("discovers safe pipelines and formats the preview from inspection data", async () => {
  const cwd = await project();
  try {
    const { runner, calls } = runnerFor({
      "pipeline list": { pipelines: ["android-test", "production"] },
      "pipeline inspect android-test": { declared_risk: "test", platforms: ["android"], version_change: "1.2.4", artifacts: ["internal"], git_actions: [] },
      "pipeline plan android-test": { destinations: ["internal"], git_actions: [] },
      "pipeline inspect production": { declared_risk: "production" },
      "pipeline plan production": { declared_risk: "production" },
    });
    const analyses = await cdt.discoverShipPipelines(cwd, runner);
    assert.equal(analyses.length, 1);
    assert.match(cdt.cdtPreview(analyses[0], ["TASK-1", "TASK-2"]), /android-test/);
    assert.match(cdt.cdtPreview(analyses[0], ["TASK-1"]), /TASK-1/);
    assert.ok(calls.some((call) => call.args.includes("pipeline")));
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("runShipCdt preserves runner injection and does not add Git commands", async () => {
  const cwd = await project();
  try {
    const { runner, calls } = runnerFor({
      "pipeline list": { pipelines: ["test"] },
      "pipeline inspect test": { declared_risk: "test" },
      "pipeline plan test": { declared_risk: "test" },
      "pipeline preflight test": { status: "ok" },
      "agent-release start test": { run_id: "run-1" },
      "agent-release status --run": { status: "success", new_version: "1.2.3", artifacts: ["build.apk"], log: "/tmp/cdt.log" },
    });
    const result = await cdt.runShipCdt({ cwd, request: { pipeline: "test", ids: ["TASK-1"] }, runner });
    assert.equal(result.status, "success", result.reason);
    assert.equal(result.runId, "run-1");
    assert.deepEqual(result.artifacts, ["build.apk"]);
    assert.equal(calls.some((call) => call.command === "git"), false);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("unknown Git effects are surfaced and rejected from combined delivery", async () => {
  const cwd = await project();
  try {
    const { runner } = runnerFor({
      "pipeline list": { pipelines: ["hooks"] },
      "pipeline inspect hooks": { declared_risk: "test", command: "custom hook" },
      "pipeline plan hooks": { declared_risk: "test" },
    });
    assert.deepEqual(await cdt.discoverShipPipelines(cwd, runner), []);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
