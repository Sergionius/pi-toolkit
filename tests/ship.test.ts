import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import * as ship from "../extensions/ship/index.ts";
import type { CdtPipelineAnalysis } from "../extensions/lib/cdt-preflight.ts";
import type { CdtReleaseResult } from "../extensions/ralphex/cdt.ts";
import { asCommandContext, createTestPi } from "./helpers/pi.ts";
import { createTempRepository, git, removeTempRepository, runGitCommand } from "./helpers/git.ts";

function context(cwd: string, confirm = true) {
  const notifications: Array<{ message: string; level: string }> = [];
  const ctx = asCommandContext({
    cwd,
    ui: { confirm: async () => confirm, notify: (message: string, level: string) => notifications.push({ message, level }) },
    waitForIdle: async () => {},
    sessionManager: { getSessionId: () => "test-session" },
  });
  return { ctx, notifications };
}

test("ship push previews and pushes a clean branch without creating an empty commit", async () => {
  const repo = await createTempRepository("pi-toolkit-ship-");
  const remote = await createTempRepository("pi-toolkit-ship-remote-", { bare: true });
  try {
    await git(repo, "config", "user.name", "Pi Toolkit Test");
    await git(repo, "config", "user.email", "pi-toolkit@example.invalid");
    await writeFile(join(repo, "tracked.txt"), "content\n");
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "chore: initial commit");
    await git(repo, "remote", "add", "origin", remote);
    const branch = await git(repo, "branch", "--show-current");
    const original = await git(repo, "rev-parse", "HEAD");
    const { ctx, notifications } = context(repo);
    const pi = createTestPi().api;
    pi.exec = (command, args, options) => runGitCommand(command, args, options);
    await ship.runShip(pi, ctx, "push");
    assert.match(notifications.at(-1)?.message ?? "", /Pushed/);
    assert.equal(await git(repo, "status", "--porcelain"), "");
    assert.equal(await git(repo, "rev-parse", "HEAD"), original);
    assert.equal(await git(remote, "rev-parse", "--verify", `refs/heads/${branch}`), original);
  } finally { await removeTempRepository(repo); await removeTempRepository(remote); }
});

test("both Git flows reject changed contents with unchanged porcelain status", async () => {
  const repo = await createTempRepository("ship-change-", { branch: "feature" });
  try {
    await git(repo, "remote", "add", "origin", join(repo, "unused.git"));
    const file = join(repo, "new.txt");
    const { ctx, notifications } = context(repo);
    let confirmations = 0;
    ctx.ui.confirm = async () => { confirmations++; await writeFile(file, "third"); return true; };
    const pi = createTestPi().api;
    pi.exec = (command, args) => {
      assert.ok(!["add", "commit", "push"].includes(args[0] ?? ""));
      return runGitCommand(command, args, repo);
    };
    await writeFile(file, "first");
    await ship.runShip(pi, ctx, "push");
    assert.match(notifications.at(-1)?.message ?? "", /state changed/);
    await writeFile(file, "other");
    const analysis: CdtPipelineAnalysis = {
      cwd: repo, pipeline: "test", pipelines: ["test"], inspect: {}, plan: {}, preflight: undefined,
      risk: { productionLike: false, ambiguous: false, reasons: [] }, platforms: [], versionChange: undefined,
      artifactUpload: [], gitActions: { kind: "none", actions: [], evidence: [] },
    };
    const result = await ship.runGitContinuation(pi, ctx, "pr", analysis, {
      status: "success", pipeline: "test", ids: [], artifacts: [], analysis,
    } satisfies CdtReleaseResult);
    assert.match(result, /state changed/);
    assert.equal(confirmations, 2);
  } finally { await removeTempRepository(repo); }
});

test("ship cancellation performs no push", async () => {
  const repo = await createTempRepository("pi-toolkit-ship-cancel-");
  try {
    await git(repo, "config", "user.name", "Pi Toolkit Test");
    await git(repo, "config", "user.email", "pi-toolkit@example.invalid");
    await writeFile(join(repo, "tracked.txt"), "content\\n");
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "chore: initial commit");
    await git(repo, "remote", "add", "origin", repo);
    const calls: string[][] = [];
    const { ctx, notifications } = context(repo, false);
    const pi = createTestPi().api;
    pi.exec = async (command, args, options) => { calls.push([command, ...args]); return runGitCommand(command, args, options); };
    await ship.runShip(pi, ctx, "push");
    assert.equal(calls.some((call) => call.includes("push")), false);
    assert.match(notifications.at(-1)?.message ?? "", /cancelled|failed/);
  } finally { await removeTempRepository(repo); }
});
