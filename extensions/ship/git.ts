import type { Exec, ExecResult } from "../commit";
import { access, lstat, readlink } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

export type GitFileChange = {
  path: string;
  index: string;
  worktree: string;
  kind: "staged" | "unstaged" | "untracked" | "both";
};

export type RemoteInfo = { name: string; url: string; host?: string; projectPath?: string; platform: "github" | "gitlab" | "unknown" };

export type RepositoryInfo = {
  root: string;
  branch: string;
  upstream?: string;
  remote?: RemoteInfo;
  remotes: RemoteInfo[];
  changes: GitFileChange[];
  head?: string;
  fingerprint?: string;
  operation?: string;
};

async function run(exec: Exec, cwd: string, args: string[]): Promise<ExecResult> {
  return exec("git", args, { cwd });
}

async function success(exec: Exec, cwd: string, args: string[]): Promise<string> {
  const result = await run(exec, cwd, args);
  if (result.code !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
    throw new Error(`git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout.trim();
}

function parseRemoteUrl(name: string, raw: string): RemoteInfo {
  let value = raw.trim();
  if (value.includes("@") && value.includes(":" ) && !value.includes("://")) value = `ssh://${value.replace(":", "/")}`;
  let url: URL;
  try { url = new URL(value); } catch { return { name, url: "[redacted remote URL]", platform: "unknown" }; }
  const host = url.hostname.toLowerCase();
  const projectPath = url.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  const platform = host === "github.com" ? "github" : host.includes("gitlab") || url.pathname.includes("/-/") ? "gitlab" : "unknown";
  return { name, url: `${url.protocol}//${url.host}/${projectPath}`, host, projectPath, platform };
}

export function parsePorcelainStatus(raw: string): GitFileChange[] {
  const records = raw.split("\0").filter(Boolean);
  const changes: GitFileChange[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const index = record[0] ?? " ";
    const worktree = record[1] ?? " ";
    const path = record.slice(3);
    // In -z mode the destination comes first, then the original name.
    if (index === "R" || index === "C") i += 1;
    const staged = index !== " " && index !== "?";
    const unstaged = worktree !== " " && worktree !== "?";
    const kind = index === "?" && worktree === "?" ? "untracked" : staged && unstaged ? "both" : staged ? "staged" : "unstaged";
    changes.push({ path, index, worktree, kind });
  }
  return changes;
}

async function operationFromGitDir(gitDir: string): Promise<string | undefined> {
  const checks: Array<[string, string]> = [
    ["MERGE_HEAD", "merge"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"],
    ["rebase-merge", "rebase"], ["rebase-apply", "rebase"],
  ];
  for (const [marker, label] of checks) {
    try { await access(join(gitDir, marker)); return label; } catch { /* marker is absent */ }
  }
  return undefined;
}

export async function inspectRepository(cwd: string, exec: Exec): Promise<RepositoryInfo> {
  const root = await success(exec, cwd, ["rev-parse", "--show-toplevel"]);
  const branch = await success(exec, root, ["branch", "--show-current"]);
  if (!branch) throw new Error("Cannot ship from a detached HEAD");
  const gitDir = await success(exec, root, ["rev-parse", "--absolute-git-dir"]);
  const operation = await operationFromGitDir(gitDir);
  if (operation) throw new Error(`Finish the active Git operation first: ${operation}`);
  const status = await run(exec, root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (status.code !== 0) throw new Error(status.stderr.trim() || "Could not inspect Git status");
  const changes = parsePorcelainStatus(status.stdout);
  if (changes.some((change) => ["U", "A", "D"].includes(change.index) && ["U", "A", "D"].includes(change.worktree))) {
    throw new Error("Resolve Git conflicts before shipping");
  }
  const digest = createHash("sha256").update(status.stdout);
  if (changes.length) {
    digest.update(await success(exec, root, ["ls-files", "--stage", "-z"]));
    for (const change of changes) {
      const path = join(root, change.path);
      const stat = await lstat(path).catch((error: unknown) => {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
      });
      if (!stat) { digest.update("absent"); continue; }
      digest.update(`${stat.mode}:`);
      if (stat.isSymbolicLink()) digest.update(await readlink(path));
      else if (stat.isFile()) {
        const content = createHash("sha256");
        for await (const chunk of createReadStream(path)) {
          if (typeof chunk === "string" || Buffer.isBuffer(chunk)) content.update(chunk);
          else throw new Error(`Unexpected binary chunk while reading ${change.path}`);
        }
        digest.update(content.digest());
      } else throw new Error(`Cannot safely preview ${change.path}`);
    }
  }
  const fingerprint = digest.digest("hex");
  const remoteNames = (await success(exec, root, ["remote"])).split(/\r?\n/).filter(Boolean);
  const remotes: RemoteInfo[] = [];
  for (const name of remoteNames) {
    const url = await success(exec, root, ["remote", "get-url", name]);
    remotes.push(parseRemoteUrl(name, url));
  }
  const upstreamResult = await run(exec, root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  const upstream = upstreamResult.code === 0 ? upstreamResult.stdout.trim() : undefined;
  const upstreamRemote = upstream?.split("/")[0];
  const selected = upstreamRemote ? remotes.find((remote) => remote.name === upstreamRemote) : remotes.length === 1 ? remotes[0] : undefined;
  const headResult = await run(exec, root, ["rev-parse", "--short", "HEAD"]);
  return { root, branch, upstream, remote: selected, remotes, changes, fingerprint, head: headResult.code === 0 ? headResult.stdout.trim() : undefined };
}

export function selectRemote(info: RepositoryInfo, name?: string): RemoteInfo {
  if (name) {
    const remote = info.remotes.find((item) => item.name === name);
    if (!remote) throw new Error(`Remote "${name}" was not found`);
    return remote;
  }
  if (info.remote) return info.remote;
  if (info.remotes.length === 0) throw new Error("No Git remote is configured");
  throw new Error(`Multiple Git remotes are configured (${info.remotes.map((remote) => remote.name).join(", ")}); choose one explicitly`);
}

export async function targetBranch(info: RepositoryInfo, remote: RemoteInfo, exec: Exec): Promise<string | undefined> {
  const result = await run(exec, info.root, ["symbolic-ref", "--short", `refs/remotes/${remote.name}/HEAD`]);
  if (result.code === 0) return result.stdout.trim().replace(new RegExp(`^${remote.name}/`), "");
  return undefined;
}

export function formatChanges(changes: GitFileChange[]): string {
  if (!changes.length) return "Working tree changes: none";
  return ["Working tree changes:", ...changes.map((change) => `- ${change.kind}: ${change.path}`)].join("\n");
}

export function makeDeliveryLink(remote: RemoteInfo, sourceBranch: string, target: string): string | undefined {
  if (!remote.host || !remote.projectPath) return undefined;
  const source = encodeURIComponent(sourceBranch);
  const destination = encodeURIComponent(target);
  const base = `https://${remote.host}/${remote.projectPath}`;
  if (remote.platform === "github") return `${base}/compare/${destination}...${source}`;
  if (remote.platform === "gitlab") return `${base}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${source}&merge_request%5Btarget_branch%5D=${destination}`;
  return undefined;
}

export async function pushBranch(info: RepositoryInfo, remote: RemoteInfo, exec: Exec): Promise<void> {
  const args = ["push", remote.name, info.branch];
  const result = await run(exec, info.root, args);
  if (result.code !== 0) throw new Error(`git push failed: ${[result.stderr, result.stdout].filter(Boolean).join("\n").trim()}`);
}

export function snapshotKey(info: RepositoryInfo): string {
  return JSON.stringify({ branch: info.branch, head: info.head, changes: info.changes, fingerprint: info.fingerprint, remotes: info.remotes });
}
