import { isRecord } from "../lib/guards.ts";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir, rm, stat } from "node:fs/promises";
import { resolve } from "node:path";
import {
  CHECKPOINT_RETENTION_MS, DEFAULT_MAX_BYTES, DEFAULT_MAX_CHECKPOINTS, captureFileSnapshot, checkpointStoragePaths,
  ensureStorage, isWithin, readBlob, readJson, safeRelativePath, writeBlob, writeJsonAtomic,
  type CheckpointStorageOptions, type FileSnapshot, type StoragePaths,
} from "./storage.ts";

export type CheckpointFile = FileSnapshot & { blob?: string };
export type Checkpoint = {
  id: string;
  sessionId: string;
  branchId: string;
  userMessageId?: string;
  createdAt: number;
  repositoryRoot: string;
  worktreeRoot: string;
  files: Record<string, CheckpointFile>;
  expected: Record<string, CheckpointFile>;
  complete: boolean;
  limitations: string[];
  outcome?: "active" | "completed" | "aborted" | "error";
  undoOf?: string;
};

export type FileChangeKind = "create" | "modify" | "delete" | "unchanged" | "unsupported";
export type CheckpointLimits = { retentionMs?: number; maxCheckpoints?: number; maxBytes?: number; maxFileBytes?: number };
export type CreateCheckpointOptions = CheckpointStorageOptions & {
  sessionId: string;
  branchId: string;
  userMessageId?: string;
  filePaths?: string[];
  files?: Record<string, FileSnapshot>;
  expected?: Record<string, FileSnapshot>;
  createdAt?: number;
  limits?: CheckpointLimits;
};

export function storageFor(input: Pick<CheckpointStorageOptions, "agentDir" | "repositoryRoot" | "worktreeRoot">): StoragePaths {
  return checkpointStoragePaths(input);
}

function checkpointId(now: number): string { return `${now.toString(36)}-${randomUUID().replaceAll("-", "").slice(0, 12)}`; }
function fileKey(worktreeRoot: string, value: string): string { return safeRelativePath(worktreeRoot, value); }

async function persistSnapshot(paths: StoragePaths, worktreeRoot: string, snapshot: FileSnapshot): Promise<CheckpointFile> {
  const result: CheckpointFile = { ...snapshot, path: fileKey(worktreeRoot, snapshot.path) };
  if (snapshot.supported && snapshot.exists && snapshot.kind === "file") {
    const content = await readFile(resolve(worktreeRoot, result.path));
    result.blob = await writeBlob(paths, content, snapshot.sha256);
  }
  return result;
}

export async function createCheckpoint(options: CreateCheckpointOptions): Promise<Checkpoint> {
  const createdAt = options.createdAt ?? Date.now();
  const paths = storageFor(options);
  await ensureStorage(paths);
  const source = options.files ? Object.values(options.files) : await capturePaths(options.worktreeRoot, options.filePaths || [], options.limits?.maxFileBytes);
  const files: Record<string, CheckpointFile> = {};
  const limitations: string[] = [];
  for (const snapshot of source) {
    const persisted = await persistSnapshot(paths, options.worktreeRoot, snapshot);
    files[persisted.path] = persisted;
    if (!persisted.supported && persisted.reason) limitations.push(`${persisted.path}: ${persisted.reason}`);
  }
  const expected: Record<string, CheckpointFile> = {};
  for (const snapshot of Object.values(options.expected || {})) {
    const persisted = await persistSnapshot(paths, options.worktreeRoot, snapshot);
    expected[persisted.path] = persisted;
    if (!persisted.supported && persisted.reason) limitations.push(`${persisted.path}: ${persisted.reason}`);
  }
  const checkpoint: Checkpoint = {
    id: checkpointId(createdAt), sessionId: options.sessionId, branchId: options.branchId, userMessageId: options.userMessageId,
    createdAt, repositoryRoot: resolve(options.repositoryRoot), worktreeRoot: resolve(options.worktreeRoot), files, expected,
    complete: limitations.length === 0, limitations: [...new Set(limitations)], outcome: "active",
  };
  await writeCheckpoint(paths, checkpoint);
  await pruneCheckpoints(paths, options.limits, createdAt);
  return checkpoint;
}

export async function capturePaths(worktreeRoot: string, filePaths: string[], maxFileBytes?: number): Promise<FileSnapshot[]> {
  const unique = [...new Set(filePaths.map((path) => safeRelativePath(worktreeRoot, path)))];
  return Promise.all(unique.map((path) => captureFileSnapshot(worktreeRoot, path, { maxFileBytes })));
}

export async function writeCheckpoint(paths: StoragePaths, checkpoint: Checkpoint): Promise<void> {
  if (!isWithin(paths.checkpoints, `${paths.checkpoints}/${checkpoint.id}.json`)) throw new Error("Invalid checkpoint location");
  await writeJsonAtomic(`${paths.checkpoints}/${checkpoint.id}.json`, checkpoint);
}

export async function loadCheckpoint(paths: StoragePaths, id: string): Promise<Checkpoint | null> {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
  const value = await readJson(`${paths.checkpoints}/${id}.json`);
  return validateCheckpoint(value) ? value : null;
}

function validFiles(files: unknown): files is Record<string, CheckpointFile> {
  return isRecord(files) && Object.values(files).every((file) => isRecord(file) &&
    typeof file.path === "string" && typeof file.exists === "boolean" && typeof file.supported === "boolean" &&
    typeof file.kind === "string" && ["file", "directory", "symlink", "other", "missing"].includes(file.kind) &&
    [file.size, file.mode].every((v) => v === undefined || typeof v === "number") &&
    [file.blob, file.sha256, file.reason].every((v) => v === undefined || typeof v === "string"));
}

function validateCheckpoint(value: unknown): value is Checkpoint {
  return isRecord(value) && typeof value.id === "string" && typeof value.sessionId === "string" && typeof value.branchId === "string" &&
    typeof value.createdAt === "number" && typeof value.worktreeRoot === "string" && typeof value.repositoryRoot === "string" &&
    typeof value.complete === "boolean" && Array.isArray(value.limitations) && value.limitations.every((v) => typeof v === "string") &&
    (value.outcome === undefined || (typeof value.outcome === "string" && ["active", "completed", "aborted", "error"].includes(value.outcome))) &&
    [value.userMessageId, value.undoOf].every((v) => v === undefined || typeof v === "string") && validFiles(value.files) && validFiles(value.expected);
}

export async function listCheckpoints(paths: StoragePaths): Promise<Checkpoint[]> {
  const { listCheckpointFiles } = await import("./storage.ts");
  const result: Checkpoint[] = [];
  for (const path of await listCheckpointFiles(paths)) {
    const value = await readJson(path);
    if (validateCheckpoint(value)) result.push(value); // corrupt metadata is ignored, never executed
  }
  return result.sort((a, b) => a.createdAt - b.createdAt);
}

export async function readCheckpointFile(paths: StoragePaths, checkpoint: Checkpoint, path: string): Promise<Buffer | null> {
  const relative = fileKey(checkpoint.worktreeRoot, path);
  const snapshot = checkpoint.files[relative] || checkpoint.expected[relative];
  if (!snapshot?.exists || snapshot.kind !== "file" || !snapshot.blob) return null;
  return readBlob(paths, snapshot.blob);
}

export async function recordExpectedState(paths: StoragePaths, checkpoint: Checkpoint, filePaths: string[], limits?: CheckpointLimits): Promise<Checkpoint> {
  const snapshots = await capturePaths(checkpoint.worktreeRoot, filePaths, limits?.maxFileBytes);
  for (const snapshot of snapshots) {
    checkpoint.expected[snapshot.path] = await persistSnapshot(paths, checkpoint.worktreeRoot, snapshot);
    if (!snapshot.supported && snapshot.reason) checkpoint.limitations.push(`${snapshot.path}: ${snapshot.reason}`);
  }
  checkpoint.limitations = [...new Set(checkpoint.limitations)];
  checkpoint.complete = checkpoint.limitations.length === 0;
  await writeCheckpoint(paths, checkpoint);
  return checkpoint;
}

export async function recordOriginalState(paths: StoragePaths, checkpoint: Checkpoint, filePaths: string[], limits?: CheckpointLimits): Promise<Checkpoint> {
  const snapshots = await capturePaths(checkpoint.worktreeRoot, filePaths, limits?.maxFileBytes);
  for (const snapshot of snapshots) {
    if (!checkpoint.files[snapshot.path]) checkpoint.files[snapshot.path] = await persistSnapshot(paths, checkpoint.worktreeRoot, snapshot);
    if (!snapshot.supported && snapshot.reason) checkpoint.limitations.push(`${snapshot.path}: ${snapshot.reason}`);
  }
  checkpoint.limitations = [...new Set(checkpoint.limitations)];
  checkpoint.complete = checkpoint.limitations.length === 0;
  await writeCheckpoint(paths, checkpoint);
  return checkpoint;
}

export async function pruneCheckpoints(paths: StoragePaths, limits: CheckpointLimits = {}, now = Date.now()): Promise<{ removed: number; bytes: number }> {
  const all = await listCheckpoints(paths);
  const retention = limits.retentionMs ?? CHECKPOINT_RETENTION_MS;
  const maxCount = limits.maxCheckpoints ?? DEFAULT_MAX_CHECKPOINTS;
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const remove = new Set<string>();
  for (const checkpoint of all) if (checkpoint.createdAt < now - retention) remove.add(checkpoint.id);
  const keep = all.filter((checkpoint) => !remove.has(checkpoint.id)).sort((a, b) => b.createdAt - a.createdAt);
  for (const checkpoint of keep.slice(maxCount)) remove.add(checkpoint.id);
  let bytes = 0;
  const kept = keep.filter((checkpoint) => !remove.has(checkpoint.id));
  const referenced = () => new Set(kept.filter((checkpoint) => !remove.has(checkpoint.id)).flatMap((checkpoint) => [
    ...Object.values(checkpoint.files), ...Object.values(checkpoint.expected),
  ]).map((snapshot) => snapshot.blob).filter((blob): blob is string => !!blob));
  const blobSizes = async () => {
    let total = 0;
    for (const blob of referenced()) total += await stat(`${paths.blobs}/${blob}`).then((value) => value.size).catch(() => 0);
    return total;
  };
  for (const checkpoint of kept) bytes += JSON.stringify(checkpoint).length;
  bytes += await blobSizes();
  for (const checkpoint of kept) {
    if (bytes <= maxBytes) break;
    remove.add(checkpoint.id);
    bytes = 0;
    for (const candidate of kept.filter((value) => !remove.has(value.id))) bytes += JSON.stringify(candidate).length;
    bytes += await blobSizes();
  }
  const { removeCheckpointFile } = await import("./storage.ts");
  for (const id of remove) await removeCheckpointFile(paths, id);
  const referencedAfter = referenced();
  for (const blob of await readdir(paths.blobs).catch(() => [])) if (!referencedAfter.has(blob)) await rm(`${paths.blobs}/${blob}`, { force: true });
  return { removed: remove.size, bytes };
}

export async function markCheckpointIncomplete(paths: StoragePaths, checkpoint: Checkpoint, limitation: string): Promise<Checkpoint> {
  checkpoint.limitations = [...new Set([...checkpoint.limitations, limitation])];
  checkpoint.complete = false;
  await writeCheckpoint(paths, checkpoint);
  return checkpoint;
}

export async function finishCheckpoint(paths: StoragePaths, checkpoint: Checkpoint, outcome: NonNullable<Checkpoint["outcome"]>): Promise<Checkpoint> {
  checkpoint.outcome = outcome;
  await writeCheckpoint(paths, checkpoint);
  return checkpoint;
}

export async function clearCheckpoints(paths: StoragePaths): Promise<void> {
  const { listCheckpointFiles } = await import("./storage.ts");
  for (const path of await listCheckpointFiles(paths)) await rm(path, { force: true });
  await rm(paths.blobs, { recursive: true, force: true });
  await ensureStorage(paths);
}

export function classifyFileChange(before: FileSnapshot | undefined, after: FileSnapshot | undefined): FileChangeKind {
  if (!before && after?.supported && after.exists) return "create";
  if (before?.supported && before.exists && !after) return "delete";
  if (!before || !after || !before.supported || !after.supported) return "unsupported";
  if (!before.exists && after.exists) return "create";
  if (before.exists && !after.exists) return "delete";
  if (before.exists && after.exists && (before.sha256 !== after.sha256 || before.mode !== after.mode)) return "modify";
  return "unchanged";
}

export async function restoreSnapshotToBuffer(paths: StoragePaths, snapshot: CheckpointFile): Promise<Buffer | null> {
  return snapshot.exists && snapshot.kind === "file" && snapshot.blob ? readBlob(paths, snapshot.blob) : null;
}
