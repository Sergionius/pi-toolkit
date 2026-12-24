import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const checkpoints = await jiti.import(new URL("../extensions/rewind/checkpoints.ts", import.meta.url).pathname);
const restore = await jiti.import(new URL("../extensions/rewind/restore.ts", import.meta.url).pathname);
const preview = await jiti.import(new URL("../extensions/rewind/preview.ts", import.meta.url).pathname);
const fleet = await jiti.import(new URL("../extensions/lib/fleet-core.ts", import.meta.url).pathname);

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-restore-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-restore-agent-"));
  process.env.PI_CODING_AGENT_DIR = agent;
  await writeFile(join(root, "file.txt"), "original\n");
  const state = { sessionId: "s", leafId: "u1", branch: [{ id: "u1" }, { id: "u2" }] };
  const ctx = { cwd: root, sessionManager: { getSessionId: () => state.sessionId, getLeafId: () => state.leafId, getBranch: () => state.branch } };
  return { root, agent, ctx, file: join(root, "file.txt"), cleanup: () => Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]) };
}

async function checkpoint(f, branchId, paths) {
  return checkpoints.createCheckpoint({ repositoryRoot: f.root, worktreeRoot: f.root, sessionId: "s", branchId, filePaths: paths });
}

test("builds cumulative plan and restores only confirmed files", async () => {
  const f = await fixture();
  try {
    const first = await checkpoint(f, "u1", [f.file]);
    await writeFile(f.file, "task one\n");
    await checkpoints.recordExpectedState(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }), first, [f.file]);
    const second = await checkpoint(f, "u2", [f.file]);
    await writeFile(f.file, "task two\n");
    await checkpoints.recordExpectedState(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }), second, [f.file]);
    const plan = await restore.buildRestorePlan(f.ctx, first, [first, second]);
    assert.equal(plan.files[0].target.sha256, first.files["file.txt"].sha256);
    const storedBlobs = await (await import("node:fs/promises")).readdir(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }).blobs);
    assert.ok(storedBlobs.includes(first.files["file.txt"].blob));
    assert.equal(plan.files[0].expected.sha256, second.expected["file.txt"].sha256);
    const shown = await preview.previewRestore(f.ctx, first, [first, second]);
    assert.match(preview.formatPreview(shown), /RESTORE file\.txt/);
    const result = await restore.restorePlan(f.ctx, plan);
    assert.deepEqual(result.problems, []);
    assert.equal(await readFile(f.file, "utf8"), "original\n");
    assert.equal(result.undo.undoOf, first.id);
    const stored = await checkpoints.listCheckpoints(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }));
    const inverse = await restore.buildRestorePlan(f.ctx, stored.find(cp => cp.id === result.undo.id), stored);
    await writeFile(f.file, "manual edit");
    await assert.rejects(restore.restorePlan(f.ctx, inverse), /differs/);
    await writeFile(f.file, "original\n");
    assert.deepEqual((await restore.restorePlan(f.ctx, inverse)).problems, []);
    assert.equal(await readFile(f.file, "utf8"), "task two\n");
  } finally { await f.cleanup(); }
});

test("blocks manual changes and reports unsupported checkpoint coverage", async () => {
  const f = await fixture();
  try {
    const point = await checkpoint(f, "u1", [f.file]);
    await writeFile(f.file, "confirmed\n");
    await checkpoints.recordExpectedState(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }), point, [f.file]);
    await writeFile(f.file, "manual\n");
    const shown = await preview.previewRestore(f.ctx, point, [point]);
    assert.equal(shown.complete, false);
    assert.match(preview.formatPreview(shown), /CONFLICT file\.txt/);
    await assert.rejects(() => restore.restorePlan(f.ctx, shown), /not safe/);
  } finally { await f.cleanup(); }
});

test("blocks a file actively owned by another Fleet session", async () => {
  const f = await fixture();
  try {
    const point = await checkpoint(f, "u1", [f.file]);
    await writeFile(f.file, "changed\n");
    await checkpoints.recordExpectedState(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }), point, [f.file]);
    const identity = { sessionId: "other", sessionName: "other", pid: process.pid, cwd: f.root };
    await fleet.acquireLock(fleet.fleetRoot(f.root), f.file, identity, "test");
    const plan = await restore.buildRestorePlan(f.ctx, point, [point]);
    await assert.rejects(() => restore.restorePlan(f.ctx, plan), /Fleet ownership/);
  } finally { await f.cleanup(); }
});
