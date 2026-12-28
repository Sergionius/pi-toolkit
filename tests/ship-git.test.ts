import assert from "node:assert/strict";
import test from "node:test";
import * as git from "../extensions/ship/git.ts";

test("parses staged, unstaged, and untracked porcelain records", () => {
  const changes = git.parsePorcelainStatus("M  staged.ts\0 M unstaged.ts\0?? new file.ts\0");
  assert.deepEqual(changes.map(({ path, kind }) => ({ path, kind })), [
    { path: "staged.ts", kind: "staged" },
    { path: "unstaged.ts", kind: "unstaged" },
    { path: "new file.ts", kind: "untracked" },
  ]);
});

test("sanitizes remotes and creates encoded GitHub and nested GitLab links", () => {
  const github = git.makeDeliveryLink({ name: "origin", url: "https://github.com/acme/tool.git", host: "github.com", projectPath: "acme/tool", platform: "github" }, "feature/a b", "main");
  assert.equal(github, "https://github.com/acme/tool/compare/main...feature%2Fa%20b");
  const gitlab = git.makeDeliveryLink({ name: "origin", url: "https://gitlab.example/group/sub/tool.git", host: "gitlab.example", projectPath: "group/sub/tool", platform: "gitlab" }, "feature/x", "develop");
  assert.equal(gitlab, "https://gitlab.example/group/sub/tool/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Fx&merge_request%5Btarget_branch%5D=develop");
});

test("selectRemote rejects missing and ambiguous choices", () => {
  const info = {
    root: "/tmp/repo", branch: "feature", changes: [],
    remotes: [
      { name: "origin", url: "https://example.com/origin.git", platform: "unknown" as const },
      { name: "backup", url: "https://example.com/backup.git", platform: "unknown" as const },
    ],
  };
  assert.throws(() => git.selectRemote(info), /Multiple Git remotes/);
  assert.throws(() => git.selectRemote(info, "missing"), /not found/);
});

test("pushBranch uses ordinary non-force git push through the injected executor", async () => {
  const calls: string[][] = [];
  await git.pushBranch({ root: "/tmp/repo", branch: "feature/a", remotes: [], changes: [] }, { name: "origin", url: "https://example.com/origin.git", platform: "unknown" }, async (command, args) => {
    calls.push([command, ...args]);
    return { stdout: "", stderr: "", code: 0 };
  });
  assert.deepEqual(calls, [["git", "push", "origin", "feature/a"]]);
});
