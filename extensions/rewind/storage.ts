import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const CHECKPOINT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CHECKPOINTS = 100;
export const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;

export type CheckpointStorageOptions = {
  agentDir?: string;
  repositoryRoot: string;
  worktreeRoot: string;
};

export type StoragePaths = {
  root: string;
  checkpoints: string;
  blobs: string;
  metadata: string;
};

function agentDataDir(agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent")): string {
  return resolve(agentDir);
}

/** Private, deterministic storage. Neither key component is used as a filesystem path. */
export function checkpointStoragePaths(options: CheckpointStorageOptions): StoragePaths {
  const repositoryRoot = resolve(options.repositoryRoot);
  const worktreeRoot = resolve(options.worktreeRoot);
  const key = createHash("sha256").update(`${repositoryRoot}\0${worktreeRoot}`).digest("hex");
  const root = join(agentDataDir(options.agentDir), "pi-toolkit", "rewind", key);
  return { root, checkpoints: join(root, "checkpoints"), blobs: join(root, "blobs"), metadata: join(root, "index.json") };
}

export function isWithin(root: string, candidate: string): boolean {
  const base = resolve(root);
  const path = resolve(candidate);
  return path === base || path.startsWith(`${base}${sep}`);
}

export function safeRelativePath(worktreeRoot: string, filePath: string): string {
  const root = resolve(worktreeRoot);
  const absolute = isAbsolute(filePath) ? resolve(filePath) : resolve(root, filePath);
  if (!isWithin(root, absolute)) throw new Error(`Path is outside the worktree: ${filePath}`);
  const result = relative(root, absolute);
  if (!result || result === "." || result.split(sep).includes("..")) throw new Error(`Invalid worktree path: ${filePath}`);
  if (result === ".git" || result.startsWith(`.git${sep}`) || result === ".pi" || result.startsWith(`.pi${sep}`)) {
    throw new Error(`Path is excluded from rewind: ${filePath}`);
  }
  return result.split(sep).join("/");
}

export function isSecretPath(relativePath: string): boolean {
  const lower = relativePath.toLowerCase();
  const name = lower.split("/").at(-1) || lower;
  return [".env", ".env.local", ".env.production", "credentials", "credentials.json", "auth.json", "id_rsa", "id_ed25519"].includes(name) ||
    lower.includes("/credentials/") || lower.includes("/secrets/") || lower.endsWith(".pem") || lower.endsWith(".key");
}

export type FileSnapshot = {
  path: string;
  exists: boolean;
  kind: "file" | "directory" | "symlink" | "other" | "missing";
  size?: number;
  sha256?: string;
  mode?: number;
  blob?: string;
  supported: boolean;
  reason?: string;
};

export async function captureFileSnapshot(worktreeRoot: string, filePath: string, options: { maxFileBytes?: number } = {}): Promise<FileSnapshot> {
  const path = safeRelativePath(worktreeRoot, filePath);
  if (isSecretPath(path)) return { path, exists: false, kind: "missing", supported: false, reason: "excluded sensitive path" };
  const absolute = resolve(worktreeRoot, path);
  let info;
  try { info = await lstat(absolute, { bigint: false }); } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return { path, exists: false, kind: "missing", supported: true };
    return { path, exists: false, kind: "missing", supported: false, reason: "could not inspect file" };
  }
  const mode = info.mode & 0o777;
  if (info.isSymbolicLink()) return { path, exists: true, kind: "symlink", mode, supported: false, reason: "symbolic links are not supported" };
  if (info.isDirectory()) return { path, exists: true, kind: "directory", mode, supported: false, reason: "directories are not supported" };
  if (!info.isFile()) return { path, exists: true, kind: "other", mode, supported: false, reason: "file type is not supported" };
  const max = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (info.size > max) return { path, exists: true, kind: "file", size: info.size, mode, supported: false, reason: `file exceeds ${max} bytes` };
  const content = await readFile(absolute);
  const sha256 = createHash("sha256").update(content).digest("hex");
  return { path, exists: true, kind: "file", size: content.byteLength, sha256, mode, supported: true };
}

async function atomicWrite(path: string, content: string, mode = 0o600): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.tmp-${process.pid}-${randomUUID()}`;
  try { await writeFile(temp, content, { encoding: "utf8", mode }); await rename(temp, path); } catch (error) { await unlink(temp).catch(() => {}); throw error; }
}

export async function writeBlob(paths: StoragePaths, content: Uint8Array, sha256?: string): Promise<string> {
  const hash = sha256 || createHash("sha256").update(content).digest("hex");
  const target = join(paths.blobs, hash);
  if (!isWithin(paths.blobs, target)) throw new Error("Invalid blob path");
  try { await stat(target); return hash; } catch { /* write below */ }
  await mkdir(paths.blobs, { recursive: true, mode: 0o700 });
  const temp = `${target}.tmp-${process.pid}-${randomUUID()}`;
  try { await writeFile(temp, content, { mode: 0o600 }); await rename(temp, target); } catch (error) { await unlink(temp).catch(() => {}); throw error; }
  return hash;
}

export async function readBlob(paths: StoragePaths, hash: string): Promise<Buffer> {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid blob hash");
  return readFile(join(paths.blobs, hash));
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> { await atomicWrite(path, `${JSON.stringify(value, null, 2)}\n`); }
export async function readJson(path: string): Promise<unknown> {
  try { const value: unknown = JSON.parse(await readFile(path, "utf8")); return value; } catch { return null; }
}

export async function ensureStorage(paths: StoragePaths): Promise<void> {
  await mkdir(paths.checkpoints, { recursive: true, mode: 0o700 });
  await mkdir(paths.blobs, { recursive: true, mode: 0o700 });
  await chmod(paths.root, 0o700).catch(() => {});
}

export async function removeCheckpointFile(paths: StoragePaths, id: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid checkpoint id");
  await rm(join(paths.checkpoints, `${id}.json`), { force: true });
}

export async function listCheckpointFiles(paths: StoragePaths): Promise<string[]> {
  try { return (await readdir(paths.checkpoints)).filter((name) => /^[a-zA-Z0-9_-]+\.json$/.test(name)).map((name) => join(paths.checkpoints, name)); }
  catch { return []; }
}
