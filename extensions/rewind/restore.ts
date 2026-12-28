import { chmod, lstat, mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createCheckpoint, listCheckpoints, writeCheckpoint, storageFor, type Checkpoint, type CheckpointFile } from "./checkpoints.ts";
import { captureFileSnapshot, safeRelativePath, type FileSnapshot } from "./storage.ts";
import { fleetRoot, listLocks, type LockRow } from "../lib/fleet-core.ts";

export type RestoreKind = "restore" | "create" | "delete" | "conflict" | "unsupported";
export type RestoreFile = {
  path: string;
  kind: RestoreKind;
  before?: FileSnapshot;
  expected?: CheckpointFile;
  target?: CheckpointFile;
  reason?: string;
};
export type RestorePlan = {
  checkpoint: Checkpoint;
  files: RestoreFile[];
  complete: boolean;
  limitations: string[];
};

function branchIds(ctx: Pick<ExtensionContext, "sessionManager">): Set<string> {
  return new Set(ctx.sessionManager.getBranch().map((entry) => entry.id));
}

function inActiveBranch(ctx: Pick<ExtensionContext, "sessionManager">, checkpoint: Checkpoint): boolean {
  return checkpoint.sessionId === ctx.sessionManager.getSessionId() && branchIds(ctx).has(checkpoint.branchId);
}

export async function checkpointsOnActiveBranch(ctx: Pick<ExtensionContext, "sessionManager">, checkpoints: Checkpoint[]): Promise<Checkpoint[]> {
  return checkpoints.filter((checkpoint) => inActiveBranch(ctx, checkpoint)).sort((a, b) => a.createdAt - b.createdAt);
}

function snapshotFor(checkpoint: Checkpoint, path: string): CheckpointFile | undefined {
  return checkpoint.files[path] || checkpoint.expected[path];
}

/** Build the cumulative file set from the selected task through the current active branch. */
export async function buildRestorePlan(
  ctx: Pick<ExtensionContext, "sessionManager" | "cwd">,
  selected: Checkpoint,
  allCheckpoints?: Checkpoint[],
): Promise<RestorePlan> {
  // Undo is an exact inverse, not a cumulative rewind of subsequent tasks.
  const points = selected.undoOf ? [] : (await checkpointsOnActiveBranch(ctx, allCheckpoints || await listCheckpoints(storageFor({ repositoryRoot: ctx.cwd, worktreeRoot: ctx.cwd })))).filter(point => !point.undoOf);
  const start = points.findIndex((point) => point.id === selected.id);
  if (start < 0) {
    if (selected.sessionId !== ctx.sessionManager.getSessionId()) return { checkpoint: selected, files: [], complete: false, limitations: ["The checkpoint is not from the active session"] };
    points.push(selected);
    points.sort((a, b) => a.createdAt - b.createdAt);
  }
  const chain = points.slice(points.findIndex((point) => point.id === selected.id));
  const first = new Map<string, CheckpointFile>();
  const latest = new Map<string, CheckpointFile>();
  const limitations = new Set<string>();
  for (const point of chain) {
    for (const limitation of point.limitations) limitations.add(`${point.id}: ${limitation}`);
    for (const [path, snapshot] of Object.entries(point.files)) if (!first.has(path)) first.set(path, snapshot);
    for (const [path, snapshot] of Object.entries(point.expected)) latest.set(path, snapshot);
  }
  const files: RestoreFile[] = [];
  for (const path of new Set([...first.keys(), ...latest.keys()])) {
    const target = first.get(path);
    const expected = latest.get(path) || snapshotFor(selected, path);
    if (!target || !expected || !target.supported || !expected.supported) {
      files.push({ path, kind: "unsupported", target, expected, reason: "checkpoint does not contain a supported complete snapshot" });
      continue;
    }
    const kind = !target.exists && expected.exists ? "create" : target.exists && !expected.exists ? "delete" : "restore";
    files.push({ path, kind, target, expected });
  }
  return { checkpoint: selected, files: files.sort((a, b) => a.path.localeCompare(b.path)), complete: limitations.size === 0 && files.every((file) => file.kind !== "unsupported"), limitations: [...limitations] };
}

export async function currentSnapshot(worktreeRoot: string, path: string): Promise<FileSnapshot> {
  return captureFileSnapshot(worktreeRoot, safeRelativePath(worktreeRoot, path));
}

export async function compareRestorePlan(worktreeRoot: string, plan: RestorePlan): Promise<RestorePlan> {
  const files: RestoreFile[] = [];
  for (const file of plan.files) {
    if (file.kind === "unsupported" || !file.expected) { files.push(file); continue; }
    const before = await currentSnapshot(worktreeRoot, file.path);
    const matches = before.supported && before.exists === file.expected.exists &&
      (!before.exists || (before.sha256 === file.expected.sha256 && before.mode === file.expected.mode));
    files.push(matches ? { ...file, before } : { ...file, before, kind: "conflict", reason: "file differs from the last confirmed state" });
  }
  return { ...plan, files, complete: plan.complete && files.every((file) => file.kind !== "conflict" && file.kind !== "unsupported") };
}

export async function findForeignOwnership(worktreeRoot: string, paths: string[]): Promise<Map<string, LockRow>> {
  const result = new Map<string, LockRow>();
  const wanted = new Set(paths.map((path) => resolve(worktreeRoot, path)));
  for (const row of await listLocks(fleetRoot(worktreeRoot))) if (wanted.has(resolve(row.absPath))) result.set(safeRelativePath(worktreeRoot, row.absPath), row);
  return result;
}

export async function createUndoCheckpoint(ctx: Pick<ExtensionContext, "cwd" | "sessionManager">, paths: string[]): Promise<Checkpoint> {
  const checkpoint = await createCheckpoint({
    repositoryRoot: ctx.cwd, worktreeRoot: ctx.cwd, sessionId: ctx.sessionManager.getSessionId(),
    branchId: ctx.sessionManager.getLeafId() || "root", filePaths: paths,
  });
  return checkpoint;
}

async function writeAtomic(path: string, content: Buffer, mode: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.rewind-${process.pid}`;
  try { await writeFile(temp, content, { mode: 0o600, flag: "wx" }); await chmod(temp, mode & 0o777); await rename(temp, path); }
  catch (error) { await unlink(temp).catch(() => {}); throw error; }
}

async function applyFile(worktreeRoot: string, file: RestoreFile, content?: Buffer): Promise<void> {
  if (!file.target) throw new Error(`${file.path}: missing target snapshot`);
  const absolute = resolve(worktreeRoot, safeRelativePath(worktreeRoot, file.path));
  const current = await lstat(absolute).catch((error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT" ? null : Promise.reject(error));
  if (current?.isSymbolicLink() || current && !current.isFile()) throw new Error(`${file.path}: path was replaced by an unsupported file type`);
  if (!file.target.exists) { if (current) await rm(absolute); return; }
  if (file.target.kind !== "file" || !file.target.blob) throw new Error(`${file.path}: target is unsupported`);
  const paths = storageFor({ repositoryRoot: worktreeRoot, worktreeRoot });
  const { readBlob } = await import("./storage.ts");
  await writeAtomic(absolute, content || await readBlob(paths, file.target.blob), file.target.mode || 0o644);
}

export async function restorePlan(ctx: Pick<ExtensionContext, "cwd" | "sessionManager">, plan: RestorePlan): Promise<{ undo: Checkpoint; restored: string[]; problems: string[] }> {
  const checked = await compareRestorePlan(ctx.cwd, plan);
  if (!checked.complete) throw new Error(`Restore is not safe: ${checked.files.filter((file) => file.kind === "conflict" || file.kind === "unsupported").map((file) => `${file.path}: ${file.reason}`).join("; ")}`);
  const ownership = await findForeignOwnership(ctx.cwd, checked.files.map((file) => file.path));
  if (ownership.size) throw new Error(`Restore blocked by Fleet ownership: ${[...ownership.keys()].join(", ")}`);
  const finalCheck = await compareRestorePlan(ctx.cwd, checked);
  if (!finalCheck.complete) throw new Error("Files changed while preparing restore; preview again");
  const targetContent = new Map<string, Buffer>();
  const { readBlob } = await import("./storage.ts");
  const restoreStorage = storageFor({ repositoryRoot: ctx.cwd, worktreeRoot: ctx.cwd });
  for (const file of finalCheck.files) if (file.target?.exists && file.target.blob) targetContent.set(file.path, await readBlob(restoreStorage, file.target.blob));
  const undo = await createUndoCheckpoint(ctx, finalCheck.files.map((file) => file.path));
  const restored: string[] = [];
  const problems: string[] = [];
  for (const file of finalCheck.files) {
    try {
      const current = await currentSnapshot(ctx.cwd, file.path);
      const expected = file.expected;
      if (!expected || !current.supported || current.exists !== expected.exists || current.sha256 !== expected.sha256 || current.mode !== expected.mode) {
        throw new Error("file changed during restore");
      }
      await applyFile(ctx.cwd, file, targetContent.get(file.path));
      restored.push(file.path);
    }
    catch (error) {
      problems.push(`${file.path}: ${error instanceof Error ? error.message : String(error)}`);
      for (const path of restored) {
        const snapshot = undo.files[path];
        if (!snapshot) { problems.push(`${path}: compensation snapshot missing`); continue; }
        try { await applyFile(ctx.cwd, { path, kind: "restore", target: snapshot }); }
        catch (compensationError) { problems.push(`${path}: compensation failed: ${compensationError instanceof Error ? compensationError.message : String(compensationError)}`); }
      }
      break;
    }
  }
  if (!problems.length) {
    // Expect the state we wrote, never a later manual edit read from disk.
    const expectedFiles: Record<string, CheckpointFile> = {};
    for (const file of finalCheck.files) {
      if (!file.target) throw new Error(`Missing restore target for ${file.path}`);
      expectedFiles[file.path] = file.target;
    }
    undo.expected = expectedFiles;
    undo.undoOf = plan.checkpoint.id;
    await writeCheckpoint(restoreStorage, undo);
  }
  return { undo, restored: problems.length ? [] : restored, problems };
}
