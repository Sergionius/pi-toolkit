import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import * as commitExtension from "../extensions/commit.ts";
import type { Exec } from "../extensions/commit.ts";
import { createTempRepository, execGit, git, removeTempRepository } from "./helpers/git.ts";

test("getCommitModel requires PI_COMMIT_MODEL", () => {
  assert.equal(commitExtension.getCommitModel({ PI_COMMIT_MODEL: " zai/glm-5.3-flash " }), "zai/glm-5.3-flash");
  assert.throws(() => commitExtension.getCommitModel({}), /PI_COMMIT_MODEL is required/);
  assert.throws(() => commitExtension.getCommitModel({ PI_COMMIT_MODEL: "   " }), /PI_COMMIT_MODEL is required/);
});

test("cleanCommitMessage validates a single Conventional Commit line", () => {
  assert.equal(commitExtension.cleanCommitMessage("feat(core): add commit command\n"), "feat(core): add commit command");
  assert.equal(commitExtension.cleanCommitMessage("```\nfix: handle failure\n```"), "fix: handle failure");
  assert.throws(() => commitExtension.cleanCommitMessage("message without type"), /invalid Conventional Commit/);
  assert.throws(() => commitExtension.cleanCommitMessage("fix: one\nfix: two"), /exactly one/);
});

test("commitAllChanges stages the repository root, commits once, and never pushes", async () => {
  const repository = await createTempRepository("pi-toolkit-commit-");
  try {
    await git(repository, "init", "-q");
    await git(repository, "config", "user.name", "Pi Toolkit Test");
    await git(repository, "config", "user.email", "pi-toolkit@example.invalid");
    await writeFile(join(repository, "tracked.txt"), "before\n", "utf8");
    await git(repository, "add", ".");
    await git(repository, "commit", "-qm", "chore: initial commit");

    await writeFile(join(repository, "tracked.txt"), "after\n", "utf8");
    await writeFile(join(repository, "new.txt"), "new\n", "utf8");
    await writeFile(join(repository, "space and\nnewline.txt"), "new\n", "utf8");
    await mkdir(join(repository, "nested"));
    const commands: string[][] = [];
    const recordingExec: Exec = async (command, args, options) => {
      commands.push([command, ...args]);
      return execGit(command, args, options);
    };
    let suppliedDiff = "";
    let preview: string[] | undefined;
    const result = await commitExtension.commitAllChanges(
      join(repository, "nested"),
      recordingExec,
      async (diff) => {
        suppliedDiff = diff;
        return "feat(test): commit all changes";
      },
      (paths) => {
        assert.equal(commands.some((command) => command[1] === "add"), false);
        preview = paths;
      },
    );

    assert.deepEqual(preview, ["new.txt", "space and\nnewline.txt"]);
    assert.equal(result.committed, true);
    assert.equal(result.message, "feat(test): commit all changes");
    assert.match(suppliedDiff, /tracked\.txt/);
    assert.match(suppliedDiff, /new\.txt/);
    assert.equal(await git(repository, "status", "--porcelain"), "");
    assert.equal(await git(repository, "log", "-1", "--pretty=%s"), "feat(test): commit all changes");
    assert.equal(commands.some((command) => command.includes("push")), false);
  } finally {
    await removeTempRepository(repository);
  }
});

test("commitAllChanges skips a clean repository without generating a message", async () => {
  const repository = await createTempRepository("pi-toolkit-commit-clean-");
  try {
    await git(repository, "init", "-q");
    await git(repository, "config", "user.name", "Pi Toolkit Test");
    await git(repository, "config", "user.email", "pi-toolkit@example.invalid");
    await writeFile(join(repository, "tracked.txt"), "clean\n", "utf8");
    await git(repository, "add", ".");
    await git(repository, "commit", "-qm", "chore: initial commit");

    const result = await commitExtension.commitAllChanges(repository, execGit, async () => {
      throw new Error("message generator must not run");
    });
    assert.deepEqual(result, { committed: false, reason: "clean" });
  } finally {
    await removeTempRepository(repository);
  }
});
