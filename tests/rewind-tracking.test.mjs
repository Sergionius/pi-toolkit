import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { RewindTracker } = await jiti.import("../extensions/rewind/tracking.ts");
const { listCheckpoints, storageFor } = await jiti.import("../extensions/rewind/checkpoints.ts");

async function fixture() {
  const cwd = await mkdtemp(join(tmpdir(), "pi-toolkit-rewind-tracking-"));
  const agentDir = await mkdtemp(join(tmpdir(), "pi-toolkit-rewind-agent-"));
  const file = join(cwd, "file.txt");
  await writeFile(file, "before\n");
  const state = { sessionId: "session-1", leafId: "leaf-1", branch: [] };
  const ctx = {
    cwd,
    sessionManager: {
      getSessionId: () => state.sessionId,
      getLeafId: () => state.leafId,
      getBranch: () => state.branch,
    },
    hasUI: false,
  };
  return { cwd, agentDir, file, state, ctx, cleanup: () => Promise.all([
    rm(cwd, { recursive: true, force: true }), rm(agentDir, { recursive: true, force: true }),
  ]) };
}

test("tracks original and latest confirmed state across repeated writes and binds user id", async () => {
  const f = await fixture();
  try {
    const tracker = new RewindTracker({ agentDir: f.agentDir, repositoryRoot: f.cwd, worktreeRoot: f.cwd });
    await tracker.begin(f.ctx, "change file");
    f.state.branch.push({ type: "message", id: "user-1", message: { role: "user", content: "change file" } });
    await tracker.bindUserMessage(f.ctx);
    await tracker.beforeTool(f.ctx, { toolCallId: "1", toolName: "write", args: { path: "file.txt" } });
    await writeFile(f.file, "middle\n");
    await tracker.afterTool(f.ctx, { toolCallId: "1", toolName: "write", isError: false });
    await tracker.beforeTool(f.ctx, { toolCallId: "2", toolName: "edit", args: { path: "file.txt" } });
    await writeFile(f.file, "after\n");
    await tracker.afterTool(f.ctx, { toolCallId: "2", toolName: "edit", isError: false });
    await tracker.settle("completed");
    const points = await listCheckpoints(storageFor({ agentDir: f.agentDir, repositoryRoot: f.cwd, worktreeRoot: f.cwd }));
    assert.equal(points.length, 1);
    assert.equal(points[0].userMessageId, "user-1");
    assert.notEqual(points[0].files["file.txt"].sha256, points[0].expected["file.txt"].sha256);
    assert.equal(points[0].outcome, "completed");
  } finally { await f.cleanup(); }
});

test("marks bash and failed or cancelled tasks without attributing bash paths", async () => {
  const f = await fixture();
  try {
    const tracker = new RewindTracker({ agentDir: f.agentDir, repositoryRoot: f.cwd, worktreeRoot: f.cwd });
    await tracker.begin(f.ctx, "run command");
    await tracker.beforeTool(f.ctx, { toolCallId: "bash", toolName: "bash", args: { command: "printf x > file.txt" } });
    await tracker.afterTool(f.ctx, { toolCallId: "bash", toolName: "bash", isError: true });
    await tracker.settle("aborted");
    const points = await listCheckpoints(storageFor({ agentDir: f.agentDir, repositoryRoot: f.cwd, worktreeRoot: f.cwd }));
    assert.equal(points[0].outcome, "aborted");
    assert.equal(points[0].files["file.txt"], undefined);
    assert.match(points[0].limitations.join("\n"), /bash may modify files/);
  } finally { await f.cleanup(); }
});

test("snapshot failures are warnings rather than thrown task failures", async () => {
  const f = await fixture();
  const warnings = [];
  try {
    const tracker = new RewindTracker({ agentDir: f.agentDir, repositoryRoot: f.cwd, worktreeRoot: f.cwd }, (message) => warnings.push(message));
    await tracker.begin(f.ctx, "bad path");
    await tracker.beforeTool(f.ctx, { toolCallId: "1", toolName: "write", args: { path: "../outside" } });
    assert.ok(warnings.length === 0 || warnings.every((message) => message.includes("Checkpoint")));
  } finally { await f.cleanup(); }
});
