import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const read = (path: string): Promise<string> => readFile(join(root, path), "utf8");

test("verify prompt delegates the optional scenario to the verify skill", async () => {
  const prompt = await read("prompts/verify.md");
  const skill = await read("skills/verify/SKILL.md");

  assert.match(prompt, /^---\ndescription: "Verify the real behavior of the current application"\nargument-hint: "\[scenario\]"\n---/);
  assert.match(prompt, /`verify` skill/);
  assert.match(prompt, /Pass the scenario below exactly as written/);
  assert.match(prompt, /\$ARGUMENTS/);
  assert.ok(prompt.length < skill.length / 2, "the prompt should delegate rather than duplicate the skill");
});

test("verify skill defines observable verification for supported project types", async () => {
  const skill = await read("skills/verify/SKILL.md");

  for (const phrase of [
    "/verify",
    "/verify <scenario>",
    "staged and unstaged Git diff",
    "project type",
    "Flutter",
    "devices or emulators",
    "Web",
    "Orca Browser",
    "Native applications",
    "Backend",
    "CLI",
    "isolated temporary directory",
    "Pi extensions",
    "isolated Pi-like session",
    "successful compile",
    "unit-test run",
    "PASS",
    "FAIL",
    "BLOCKED",
    "NOT RUN",
    "production actions",
    "real payments",
    "Do not repair a failure",
    "temporary servers, emulators, browsers",
    "Assumptions",
    "directly observed result",
  ]) {
    assert.match(skill, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), phrase);
  }
  assert.match(skill, /Do not use Orca, Claude Code, subagents, or additional agents/);
  assert.match(skill, /never edit, write, delete, rename, stage, commit/);
  assert.match(skill, /Redact secrets/);
});

test("verify resources are included by the package manifest and documented", async () => {
  const manifest = JSON.parse(await read("package.json")) as {
    pi: {
      prompts: string[];
      skills: string[];
    };
  };
  assert.deepEqual(manifest.pi.prompts, ["./prompts"]);
  assert.deepEqual(manifest.pi.skills, ["./skills"]);
  assert.equal(existsSync(join(root, "prompts/verify.md")), true);
  assert.equal(existsSync(join(root, "skills/verify/SKILL.md")), true);

  const commandsDoc = await read("docs/commands.md");
  assert.match(commandsDoc, /`\/verify \[scenario\]`/);
  assert.match(commandsDoc, /`verify` skill/);
  assert.match(commandsDoc, /`PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`/);
});
