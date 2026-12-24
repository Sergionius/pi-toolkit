import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { createJiti } from "jiti";

const execFileAsync = promisify(execFile);
const jiti = createJiti(import.meta.url);
const ship = await jiti.import(new URL("../extensions/ship/index.ts", import.meta.url).pathname);

async function run(command, args, cwd) {
  try { const result = await execFileAsync(command, args, { cwd, encoding: "utf8" }); return { stdout: result.stdout, stderr: result.stderr, code: 0 }; }
  catch (error) { return { stdout: error.stdout ?? "", stderr: error.stderr ?? error.message, code: error.code ?? 1 }; }
}
async function git(cwd, ...args) { const result = await run("git", args, cwd); assert.equal(result.code, 0, result.stderr); return result.stdout.trim(); }
function context(cwd, confirm = true) {
  const notifications = [];
  return { ctx: { cwd, ui: { confirm: async () => confirm, notify: (message, level) => notifications.push({ message, level }) }, waitForIdle: async () => {}, sessionManager: { getSessionId: () => "test-session" } }, notifications };
}

test("ship push previews and pushes a clean branch without creating an empty commit", async () => {
  const repo = await mkdtemp(join(tmpdir(), "pi-toolkit-ship-"));
  const remote = await mkdtemp(join(tmpdir(), "pi-toolkit-ship-remote-"));
  try {
    await git(remote, "init", "--bare", "-q");
    await git(repo, "init", "-q");
    await git(repo, "config", "user.name", "Pi Toolkit Test");
    await git(repo, "config", "user.email", "pi-toolkit@example.invalid");
    await writeFile(join(repo, "tracked.txt"), "content\n");
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "chore: initial commit");
    await git(repo, "remote", "add", "origin", remote);
    const branch = await git(repo, "branch", "--show-current");
    const original = await git(repo, "rev-parse", "HEAD");
    const { ctx, notifications } = context(repo);
    await ship.runShip({ exec: (command, args, options) => run(command, args, options?.cwd ?? repo) }, ctx, "push");
    assert.match(notifications.at(-1).message, /Pushed/);
    assert.equal(await git(repo, "status", "--porcelain"), "");
    assert.equal(await git(repo, "rev-parse", "HEAD"), original);
    assert.equal(await git(remote, "rev-parse", "--verify", `refs/heads/${branch}`), original);
  } finally { await rm(repo, { recursive: true, force: true }); await rm(remote, { recursive: true, force: true }); }
});

test("both Git flows reject changed contents with unchanged porcelain status", async () => {
  const repo = await mkdtemp(join(tmpdir(), "ship-change-"));
  try {
    await git(repo, "init", "-qb", "feature");
    await git(repo, "remote", "add", "origin", join(repo, "unused.git"));
    const file = join(repo, "new.txt");
    const { ctx, notifications } = context(repo);
    let confirmations = 0;
    ctx.ui.confirm = async () => { confirmations++; await writeFile(file, "third"); return true; };
    const pi = { exec(command, args) {
      assert.ok(!["add", "commit", "push"].includes(args[0]));
      return run(command, args, repo);
    } };
    await writeFile(file, "first");
    await ship.runShip(pi, ctx, "push");
    assert.match(notifications.at(-1).message, /state changed/);
    await writeFile(file, "other");
    const result = await ship.runGitContinuation(pi, ctx, "pr", { gitActions: { actions: [], evidence: [] } }, { status: "success" });
    assert.match(result, /state changed/);
    assert.equal(confirmations, 2);
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test("ship cancellation performs no push", async () => {
  const repo = await mkdtemp(join(tmpdir(), "pi-toolkit-ship-cancel-"));
  try {
    await git(repo, "init", "-q");
    await git(repo, "config", "user.name", "Pi Toolkit Test");
    await git(repo, "config", "user.email", "pi-toolkit@example.invalid");
    await writeFile(join(repo, "tracked.txt"), "content\\n");
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "chore: initial commit");
    await git(repo, "remote", "add", "origin", repo);
    const calls = [];
    const { ctx, notifications } = context(repo, false);
    await ship.runShip({ exec: async (command, args, options) => { calls.push([command, ...args]); return run(command, args, options?.cwd ?? repo); } }, ctx, "push");
    assert.equal(calls.some((call) => call.includes("push")), false);
    assert.match(notifications.at(-1).message, /cancelled|failed/);
  } finally { await rm(repo, { recursive: true, force: true }); }
});
