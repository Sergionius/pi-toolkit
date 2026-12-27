import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const read = (path: string): Promise<string> => readFile(join(root, path), "utf8");

test("simplify prompt delegates exact arguments to the simplify skill", async () => {
  const prompt = await read("prompts/simplify.md");
  const skill = await read("skills/simplify/SKILL.md");

  assert.match(prompt, /^---\ndescription: "Simplify changed code without changing behavior"\nargument-hint: "\[--check\] \[path\]"\n---/);
  assert.match(prompt, /`simplify` skill/);
  assert.match(prompt, /\$ARGUMENTS/);
  assert.match(prompt, /Pass the arguments below .* exactly as written/);
  assert.ok(prompt.length < skill.length / 2, "the prompt should delegate rather than duplicate the skill");
});

test("simplify skill covers supported scopes and read-only check mode", async () => {
  const skill = await read("skills/simplify/SKILL.md");

  for (const phrase of [
    "/simplify",
    "/simplify <path>",
    "/simplify --check [path]",
    "git diff --cached",
    "git diff",
    "git ls-files --others --exclude-standard",
    "directly related contracts",
    "existing project utilities",
    "unnecessary work or repeated computation",
    "dead or unreachable code",
    "behavior-preserving change",
    "public interfaces",
    "strictly read-only",
    "do not edit, write, delete, rename, stage, commit",
    "applicable existing checks",
    "what was simplified",
  ]) {
    assert.match(skill, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), phrase);
  }
  assert.match(skill, /Do not use Orca, Claude Code, subagents, or additional agents/);
  assert.match(skill, /If no relevant changes are present, report that no suitable changes were found/);
});

test("simplify resources are included by the package manifest", async () => {
  const manifest = JSON.parse(await read("package.json")) as {
    pi: {
      prompts: string[];
      skills: string[];
    };
  };
  assert.deepEqual(manifest.pi.prompts, ["./prompts"]);
  assert.deepEqual(manifest.pi.skills, ["./skills"]);
  assert.equal(existsSync(join(root, "prompts/simplify.md")), true);
  assert.equal(existsSync(join(root, "skills/simplify/SKILL.md")), true);

  const commandsDoc = await read("docs/commands.md");
  assert.match(commandsDoc, /`\/simplify \[--check\] \[path\]`/);
  assert.match(commandsDoc, /`simplify` skill/);
});
