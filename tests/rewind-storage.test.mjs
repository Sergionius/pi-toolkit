import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const storage = await jiti.import(new URL("../extensions/rewind/storage.ts", import.meta.url).pathname);
const checkpoints = await jiti.import(new URL("../extensions/rewind/checkpoints.ts", import.meta.url).pathname);

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pi-rewind-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-rewind-agent-"));
  return { root, agent, file: join(root, "file.txt"), other: join(root, "new.txt"), cleanup: () => Promise.all([rm(root, { recursive: true, force: true }), rm(agent, { recursive: true, force: true })]) };
}

test("storage is private and separated by repository/worktree identity", async () => {
  const a = storage.checkpointStoragePaths({ agentDir: "/agent", repositoryRoot: "/repo", worktreeRoot: "/repo/a" });
  const b = storage.checkpointStoragePaths({ agentDir: "/agent", repositoryRoot: "/repo", worktreeRoot: "/repo/b" });
  assert.notEqual(a.root, b.root);
  assert.match(a.root, /pi-toolkit[\\/]rewind[\\/][a-f0-9]{64}$/);
});

test("captures content, checksum, existence, and mode without following symlinks", async () => {
  const f = await fixture();
  try {
    await writeFile(f.file, "before");
    const snap = await storage.captureFileSnapshot(f.root, f.file);
    assert.equal(snap.exists, true); assert.equal(snap.kind, "file"); assert.equal(snap.supported, true); assert.equal(snap.size, 6); assert.equal(typeof snap.sha256, "string"); assert.ok(snap.mode);
    await symlink(f.file, join(f.root, "link"));
    const link = await storage.captureFileSnapshot(f.root, join(f.root, "link"));
    assert.equal(link.supported, false); assert.match(link.reason, /symbolic/);
  } finally { await f.cleanup(); }
});

test("checkpoint preserves original and expected states and deduplicates blobs", async () => {
  const f = await fixture();
  try {
    await writeFile(f.file, "before");
    const cp = await checkpoints.createCheckpoint({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root, sessionId: "s", branchId: "b", userMessageId: "u", filePaths: [f.file] });
    await writeFile(f.file, "after");
    await writeFile(f.other, "after");
    await checkpoints.recordExpectedState(checkpoints.storageFor({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root }), cp, [f.file, f.other]);
    const loaded = await checkpoints.loadCheckpoint(checkpoints.storageFor({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root }), cp.id);
    assert.equal(loaded.sessionId, "s"); assert.equal(loaded.userMessageId, "u"); assert.equal(loaded.files["file.txt"].exists, true); assert.equal(loaded.expected["new.txt"].exists, true);
    assert.equal(checkpoints.classifyFileChange(loaded.files["new.txt"], loaded.expected["new.txt"]), "create");
    assert.equal(checkpoints.classifyFileChange(loaded.files["file.txt"], loaded.expected["file.txt"]), "modify");
    const blobs = await (await import("node:fs/promises")).readdir(checkpoints.storageFor({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root }).blobs);
    assert.equal(blobs.length, 2);
  } finally { await f.cleanup(); }
});

test("missing files represent deletions and excluded files make the point incomplete", async () => {
  const f = await fixture();
  try {
    const cp = await checkpoints.createCheckpoint({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root, sessionId: "s", branchId: "b", filePaths: [f.file, join(f.root, ".env")] });
    assert.equal(cp.files["file.txt"].exists, false); assert.equal(cp.files[".env"].supported, false); assert.equal(cp.complete, false);
    assert.equal(checkpoints.classifyFileChange(cp.files["file.txt"], { ...cp.files["file.txt"], exists: true, kind: "file", supported: true }), "create");
  } finally { await f.cleanup(); }
});

test("corrupt metadata is ignored and cleanup honors count and age", async () => {
  const f = await fixture();
  try {
    await writeFile(f.file, "x");
    const old = await checkpoints.createCheckpoint({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root, sessionId: "s", branchId: "b", filePaths: [f.file], createdAt: 1 });
    await writeFile(join(checkpoints.storageFor({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root }).checkpoints, "broken.json"), "{");
    const fresh = await checkpoints.createCheckpoint({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root, sessionId: "s", branchId: "b", filePaths: [f.file], createdAt: 2, limits: { retentionMs: 1, maxCheckpoints: 1 } });
    assert.equal(old.id !== fresh.id, true);
    assert.deepEqual((await checkpoints.listCheckpoints(checkpoints.storageFor({ agentDir: f.agent, repositoryRoot: f.root, worktreeRoot: f.root }))).map((x) => x.id), [fresh.id]);
  } finally { await f.cleanup(); }
});

test("rejects paths outside the worktree and Pi/Git service directories", () => {
  assert.throws(() => storage.safeRelativePath("/repo", "/other/file"), /outside/);
  assert.throws(() => storage.safeRelativePath("/repo", "/repo/.git/config"), /excluded/);
  assert.throws(() => storage.safeRelativePath("/repo", "/repo/.pi/state"), /excluded/);
});
