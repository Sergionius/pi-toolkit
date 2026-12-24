import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const git = await jiti.import(new URL("../extensions/ship/git.ts", import.meta.url).pathname);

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
  const info = { remotes: [{ name: "origin" }, { name: "backup" }] };
  assert.throws(() => git.selectRemote(info), /Multiple Git remotes/);
  assert.throws(() => git.selectRemote(info, "missing"), /not found/);
});

test("pushBranch uses ordinary non-force git push through the injected executor", async () => {
  const calls = [];
  await git.pushBranch({ root: "/tmp/repo", branch: "feature/a", remotes: [], changes: [] }, { name: "origin" }, async (command, args) => {
    calls.push([command, ...args]);
    return { stdout: "", stderr: "", code: 0 };
  });
  assert.deepEqual(calls, [["git", "push", "origin", "feature/a"]]);
});
