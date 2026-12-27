import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import backlogChoice from "../extensions/backlog-choice.ts";
import { createTestPi } from "./helpers/pi.ts";
import type { ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function loadTool(): ToolDefinition {
  const pi = createTestPi();
  backlogChoice(pi.api);
  const tool = pi.toolDefinitions[0];
  assert.ok(tool);
  return tool;
}

function context(hasUI: boolean, select: (question: string, options: string[]) => Promise<string | undefined>): ExtensionToolContext {
  return {
    hasUI,
    ui: { select },
  } as ExtensionToolContext;
}

const args = { question: "Fix item?", options: ["Fix item", "Leave unchanged"] };

test("backlog choice selects the explicit menu action outside Plan Mode", async () => {
  const tool = await loadTool();
  assert.equal(tool.name, "backlog_choice");
  assert.equal(tool.exposure, "model-only");
  let seen;
  const result = await tool.execute("id", args, undefined, undefined, context(true, async (...values) => {
    seen = values;
    return "Leave unchanged";
  }));
  assert.deepEqual(seen, [args.question, args.options]);
  assert.ok(result.details && typeof result.details === "object" && "selected" in result.details);
  assert.equal(result.details.selected, "Leave unchanged");
  assert.equal(result.isError, undefined);
});

test("cancellation, missing UI and invalid options never authorize an action", async () => {
  const tool = await loadTool();
  const cancelled = await tool.execute("id", args, undefined, undefined, context(true, async () => undefined));
  assert.equal(cancelled.isError, true);
  assert.equal(cancelled.details, undefined);
  const unavailable = await tool.execute("id", args, undefined, undefined, context(false, () => { throw Error("should not open"); }));
  assert.equal(unavailable.isError, true);
  const invalid = await tool.execute("id", { question: "Fix?", options: ["Yes", "Yes"] }, undefined, undefined, context(true, () => { throw Error("should not open"); }));
  assert.equal(invalid.isError, true);
});

test("backlog skill is bundled with source attribution and Pi-specific commands", async () => {
  const parsed: unknown = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  assert.ok(parsed && typeof parsed === "object" && "pi" in parsed);
  const pi = parsed.pi;
  assert.ok(pi && typeof pi === "object" && "skills" in pi);
  assert.deepEqual(pi.skills, ["./skills"]);
  const skill = await readFile(resolve(root, "skills/backlog/SKILL.md"), "utf8");
  assert.match(skill, /name: backlog/);
  assert.match(skill, /umputun\/cc-thingz/);
  assert.match(skill, /\/skill:backlog --all/);
  assert.match(skill, /backlog_choice/);
  assert.match(skill, /priority: p0 \| p1 \| p2/);
  assert.match(skill, /Omit the field when impact or urgency is unknown/);
  assert.match(skill, /Never treat missing priority as `p2`/);
  assert.doesNotMatch(skill, /AskUserQuestion|\/workflow:backlog/);
  assert.match(skill, /Never auto-commit/);
  assert.match(skill, /git diff --cached --name-only/);
});
