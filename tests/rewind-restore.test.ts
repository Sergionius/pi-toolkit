import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import * as checkpoints from "../extensions/rewind/checkpoints.ts";
import * as restore from "../extensions/rewind/restore.ts";
import * as preview from "../extensions/rewind/preview.ts";
import * as fleet from "../extensions/lib/fleet-core.ts";
import { asExtensionContext } from "./helpers/pi.ts";

type Fixture = { root: string; agent: string; ctx: ExtensionContext; file: string; cleanup: () => Promise<void> };
async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-restore-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-restore-agent-"));
  process.env.PI_CODING_AGENT_DIR = agent;
  await writeFile(join(root, "file.txt"), "original\n");
  const branch: SessionEntry[] = [
    { type: "message", id: "u1", parentId: null, timestamp: new Date().toISOString(), message: { role: "user", content: "one", timestamp: Date.now() } },
    { type: "message", id: "u2", parentId: "u1", timestamp: new Date().toISOString(), message: { role: "user", content: "two", timestamp: Date.now() } },
  ];
  const state = { sessionId: "s", leafId: "u1", branch };
  const ctx = asExtensionContext({ cwd: root, sessionManager: { getSessionId: () => state.sessionId, getLeafId: () => state.leafId, getBranch: () => state.branch } });
  return { root, agent, ctx, file: join(root, "file.txt"), cleanup: async () => { await Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]); } };
}

async function checkpoint(f: Fixture, branchId: string, paths: string[]): Promise<checkpoints.Checkpoint> {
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
    const firstFile = first.files["file.txt"];
    const secondExpected = second.expected["file.txt"];
    assert.ok(firstFile); assert.ok(secondExpected); assert.ok(plan.files[0]?.target);
    assert.equal(plan.files[0].target.sha256, firstFile.sha256);
    const storedBlobs = await (await import("node:fs/promises")).readdir(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }).blobs);
    assert.ok(firstFile.blob); assert.ok(storedBlobs.includes(firstFile.blob));
    assert.ok(plan.files[0]?.expected); assert.equal(plan.files[0].expected.sha256, secondExpected.sha256);
    const shown = await preview.previewRestore(f.ctx, first, [first, second]);
    assert.match(preview.formatPreview(shown), /RESTORE file\.txt/);
    const result = await restore.restorePlan(f.ctx, plan);
    assert.deepEqual(result.problems, []);
    assert.equal(await readFile(f.file, "utf8"), "original\n");
    assert.equal(result.undo.undoOf, first.id);
    const stored = await checkpoints.listCheckpoints(checkpoints.storageFor({ repositoryRoot: f.root, worktreeRoot: f.root }));
    const undoPoint = stored.find((cp) => cp.id === result.undo.id);
    assert.ok(undoPoint);
    const inverse = await restore.buildRestorePlan(f.ctx, undoPoint, stored);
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
