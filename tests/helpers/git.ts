import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Exec } from "../../extensions/commit.ts";
import { asRecord } from "../../extensions/lib/guards.ts";
const execFileAsync = promisify(execFile);

export type GitExecResult = {
  stdout: string;
  stderr: string;
  code: number;
  killed: boolean;
  truncated: boolean;
};

export async function runGitCommand(command: string, args: string[], cwdOrOptions?: string | { cwd?: string; timeout?: number }): Promise<GitExecResult> {
  const options = typeof cwdOrOptions === "string" ? { cwd: cwdOrOptions } : cwdOrOptions;
  try {
    const result = await execFileAsync(command, args, { cwd: options?.cwd, timeout: options?.timeout, encoding: "utf8" });
    return { stdout: result.stdout, stderr: result.stderr, code: 0, killed: false, truncated: false };
  } catch (error: unknown) {
    const failure = asRecord(error) ?? {};
    return {
      stdout: typeof failure.stdout === "string" ? failure.stdout : "",
      stderr: typeof failure.stderr === "string" ? failure.stderr : String(failure.message ?? ""),
      code: typeof failure.code === "number" ? failure.code : 1,
      killed: false,
      truncated: false,
    };
  }
}

export const execGit: Exec = (command, args, options) => runGitCommand(command, args, options);

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGitCommand("git", args, cwd);
  if (result.code !== 0) throw new Error(result.stderr || `git ${args.join(" ")} failed`);
  return result.stdout.trim();
}

export async function createTempRepository(prefix: string, options: { bare?: boolean; branch?: string } = {}): Promise<string> {
  const repository = await mkdtemp(join(tmpdir(), prefix));
  const args = ["init", "-q"];
  if (options.bare) args.push("--bare");
  if (options.branch) args.push("-b", options.branch);
  await git(repository, ...args);
  return repository;
}

export async function removeTempRepository(repository: string): Promise<void> {
  await rm(repository, { recursive: true, force: true });
}
