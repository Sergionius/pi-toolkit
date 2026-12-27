import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { asCommandContext, createCommandContext, createTestPi, registerExtensions } from "./helpers/pi.ts";
import { loadExtension } from "./helpers/load-extension.ts";
import planExtension, { startAutonomousRalphexPlan, startRalphexPlan } from "../extensions/plan/index.ts";

const agentDir = await mkdtemp(join(tmpdir(), "pi-toolkit-test-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
test.after(() => rm(agentDir, { recursive: true, force: true }));
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
interface PackageManifest { pi: { prompts: string[] } }
await writeFile(join(agentDir, "ralphex.json"), JSON.stringify({ planModel: "test/planner", execModel: "test/worker" }));
const extensionFiles: readonly string[] = [
  "extensions/backlog-choice.ts",
  "extensions/btw/index.ts",
  "extensions/codex-accounts.ts",
  "extensions/codex-status.ts",
  "extensions/commit.ts",
  "extensions/context/index.ts",
  "extensions/figma-context.ts",
  "extensions/focus.ts",
  "extensions/insights/index.ts",
  "extensions/later.ts",
  "extensions/orca-ralphex-status.ts",
  "extensions/pi-fleet.ts",
  "extensions/plan/index.ts",
  "extensions/ralphex/index.ts",
  "extensions/recap.ts",
  "extensions/rewind/index.ts",
  "extensions/ship/index.ts",
  "extensions/toolkit.ts",
];

async function loadFactories(paths: readonly string[]): Promise<ExtensionFactory[]> {
  return Promise.all(paths.map((path) => loadExtension(join(root, path))));
}

test("all extension entry points load and register expected commands once", async () => {
  assert.ok(extensionFiles.every((path) => !path.startsWith("extensions/lib/")), "shared libraries are not entry points");
  const pi = createTestPi();
  for (const relative of extensionFiles) {
    const factory = await loadExtension(join(root, relative));
    assert.equal(typeof factory, "function", `${relative} must export a default extension factory`);
    await factory(pi.api);
  }

  const expected = [
    "ralphex-plan",
    "ralphex-auto",
    "ralphex-models",
    "ralphex-exec",
    "ralphex-review",
    "ralphex-loop",
    "btw",
    "recap",
    "rewind",
    "context",
    "focus",
    "insights",
    "ship",
    "codex-status",
    "commit",
    "later",
    "codex-account-save",
    "codex-account-list",
    "codex-account-current",
    "codex-account-switch",
    "codex-account-remove",
    "pi-toolkit-doctor",
    "toolkit",
    "help",
  ];
  for (const command of expected) {
    assert.equal(pi.commands.filter((name) => name === command).length, 1, `${command} must be registered once`);
  }
  assert.equal(pi.tools.filter((name) => name === "backlog_choice").length, 1);
  for (const command of ["plan", "plan-exit", "implement-plan"]) {
    assert.ok(!pi.commands.includes(command), `${command} must not be registered`);
  }
  assert.ok(!pi.tools.includes("request_user_input"), "request_user_input must not be registered");
  assert.equal(new Set(pi.commands).size, pi.commands.length, "no duplicate commands are allowed inside pi-toolkit");
});

test("ralphex bundles its own Claude wrapper without the standalone ask-claude skill", async () => {
  const wrapper = join(root, "extensions", "ralphex", "ask-claude.sh");
  assert.ok(existsSync(wrapper), "the internal Claude wrapper must ship inside extensions/ralphex/");
  assert.ok(!existsSync(join(root, "skills", "ask-claude")), "the standalone ask-claude skill must be removed");
  const wrapperText = await readFile(wrapper, "utf8");
  assert.match(wrapperText, /--permission-mode plan/);
  assert.doesNotMatch(wrapperText, /--dangerously-skip-permissions/);
});

test("prompts directory contains the bundled prompt templates", async () => {
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as PackageManifest;
  const files = (await readdir(join(root, "prompts"))).filter((name) => name.endsWith(".md")).sort();

  assert.deepEqual(manifest.pi.prompts, ["./prompts"]);
  assert.deepEqual(files, ["discuss.md", "duo.md", "simplify.md", "verify.md"]);
  assert.ok(!existsSync(join(root, "prompts", "auto.md")), "the standalone /auto prompt must be removed");
  assert.ok(!existsSync(join(root, "prompts", "parallel.md")), "the standalone /parallel prompt must be removed");
  assert.ok(!existsSync(join(root, "prompts", "fleet-work.md")), "the standalone /fleet-work prompt must be removed");
});

test("ralphex-plan starts an isolated planning workflow from command arguments", async () => {
  const pi = createTestPi();
  await planExtension(pi.api);

  const { ctx, inputCalls, notifications } = createCommandContext(root);
  await startRalphexPlan(pi.api, ctx, "  добавить кеширование API  ");

  assert.equal(inputCalls.length, 0, "an explicit request must not trigger an extra input dialog");
  assert.equal(pi.userMessages.length, 1);
  const prompt = pi.userMessages[0].message;
  assert.match(prompt, /добавить кеширование API/);
  assert.match(prompt, /Do not launch subagents/);
  assert.match(prompt, /Do not create or modify any file/);
  assert.match(prompt, /<ralphex_plan>/);
  assert.match(prompt, /Never save the plan yourself/);
  assert.match(prompt, /do not implement the requested feature/i);
  assert.match(prompt, /Do not invent a test framework, mandatory tests, coverage targets/);
  assert.doesNotMatch(prompt, /every task MUST include.*tests/i);
  assert.doesNotMatch(prompt, /launch.*review.*agent/i);
  assert.deepEqual(notifications, [{ message: "Starting /ralphex-plan", level: "info" }]);
  assert.deepEqual(pi.modelChanges, [{ provider: "test", id: "planner" }]);
  assert.ok(!existsSync(join(agentDir, "plan-state.json")), "planning must not create or modify Plan Mode state");
});

test("interactive ralphex-plan --default keeps the current model", async () => {
  const pi = createTestPi();
  const { ctx } = createCommandContext(root);
  await startRalphexPlan(pi.api, ctx, "--default add caching");
  assert.deepEqual(pi.modelChanges, []);
  assert.match(pi.userMessages[0].message, /add caching/);
  assert.doesNotMatch(pi.userMessages[0].message, /--default/);
});

test("ralphex-plan saves a selected draft directly without another model turn", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-plan-direct-save-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: temporary });
    const pi = createTestPi();
    await planExtension(pi.api);
    const notifications: Array<{ message: string; level: string }> = [];
    const ctx = asCommandContext({
      cwd: temporary,
      isProjectTrusted: () => false,
      model: { provider: "test", id: "current" },
      modelRegistry: {
        find: (provider: string, id: string) => ({ provider, id }),
        getProviderAuthStatus: () => ({ configured: true }),
      },
      hasUI: true,
      sessionManager: { getSessionFile: () => join(temporary, "session.jsonl") },
      waitForIdle: async () => {},
      isIdle: () => true,
      ui: {
        notify: (message: string, level?: "info" | "warning" | "error") => notifications.push({ message, level: level ?? "info" }),
        select: async () => "Save plan",
      },
    });
    await startRalphexPlan(pi.api, ctx, "add caching");
    const handlerEntry = pi.handlers.find(({ event }) => event === "agent_end");
    assert.ok(handlerEntry);
    const handler = handlerEntry.handler;
    await handler({
      messages: [{ role: "assistant", content: "<ralphex_plan>\n# Cache API\n\n## Goal\nAdd caching.\n</ralphex_plan>" }],
    }, ctx);

    assert.equal(pi.userMessages.length, 1, "saving must not send an acceptance turn to the model");
    assert.deepEqual(pi.modelChanges, [{ provider: "test", id: "planner" }]);
    const files = await readdir(join(temporary, "docs", "plans"));
    assert.equal(files.length, 1);
    assert.match(files[0], /^\d{4}-\d{2}-\d{2}-cache-api\.md$/);
    const lastNotification = notifications.at(-1);
    assert.ok(lastNotification);
    assert.match(lastNotification.message, /^Plan saved to docs\/plans\//);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex-plan autonomous JSON mode reports saved decisions without executing", async () => {
  const pi = createTestPi();
  const widgetCalls: unknown[][] = [];
  const ctx = asCommandContext({
    cwd: "/tmp/project",
    mode: "tui",
    ui: { setWidget: (...args: unknown[]) => widgetCalls.push(args) },
  });
  const calls: Array<{ request: string; model: string | undefined; useCurrent?: boolean }> = [];
  await startAutonomousRalphexPlan(
    pi.api,
    ctx,
    "--auto --json --model openai-codex/gpt-5.6-sol add separators",
    async (_ctx, request, model) => {
      calls.push({ request, model });
      return {
        root: "/tmp/project",
        planPath: "/tmp/project/docs/plans/feature.md",
        model: model ?? "test/current",
        decisions: [{
          decision: "use a border",
          alternatives: ["divider component"],
          reason: "matches existing markup",
          sideEffects: ["row boundary becomes visible"],
        }],
        assumptions: ["the current table remains"],
        limitations: [],
      };
    },
  );

  assert.deepEqual(calls, [{ request: "add separators", model: "openai-codex/gpt-5.6-sol" }]);
  assert.equal(pi.customMessages.length, 1);
  assert.deepEqual(JSON.parse(pi.customMessages[0].message.content), {
    status: "planned",
    plan: "docs/plans/feature.md",
    model: "openai-codex/gpt-5.6-sol",
    decisions: [{
      decision: "use a border",
      alternatives: ["divider component"],
      reason: "matches existing markup",
      sideEffects: ["row boundary becomes visible"],
    }],
    assumptions: ["the current table remains"],
    limitations: [],
  });
  assert.deepEqual(widgetCalls.at(-1), ["ralphex", undefined]);
  assert.deepEqual(pi.emittedEvents.map(({ name }) => name), ["ralphex:started", "ralphex:completed"]);
});

test("autonomous ralphex-plan --default forwards current-model selection", async () => {
  const pi = createTestPi();
  const calls: Array<{ request: string; model: string | undefined; useCurrent?: boolean }> = [];
  await startAutonomousRalphexPlan(
    pi.api,
    asCommandContext({ cwd: root, mode: "tui", ui: { setWidget() {} } }),
    "--auto --default plan caching",
    async (_ctx, request, model, _pi, useCurrent) => {
      calls.push({ request, model, useCurrent });
      return { root, planPath: join(root, "docs/plans/feature.md"), model: "test/current", decisions: [], assumptions: [], limitations: [] };
    },
  );
  assert.deepEqual(calls, [{ request: "plan caching", model: undefined, useCurrent: true }]);
});

test("ralphex-plan autonomous JSON mode returns structured blocked output", async () => {
  const pi = createTestPi();
  const ctx = asCommandContext({ cwd: "/tmp/project", mode: "tui", ui: { setWidget() {} } });
  await startAutonomousRalphexPlan(pi.api, ctx, "--auto --json task", async () => {
    throw new Error("planning model is unavailable");
  });
  assert.deepEqual(JSON.parse(pi.customMessages[0].message.content), {
    status: "blocked",
    phase: "planning",
    reason: "planning model is unavailable",
  });
  assert.deepEqual(pi.emittedEvents.map(({ name }) => name), ["ralphex:started", "ralphex:failed"]);
});

test("ralphex-plan asks for a request when command arguments are empty", async () => {
  const pi = createTestPi();
  const { ctx, inputCalls } = createCommandContext(root, "спланировать новый экран профиля");

  await startRalphexPlan(pi.api, ctx, "");

  assert.deepEqual(inputCalls, [
    { title: "Ralphex plan", placeholder: "What should the implementation plan cover?" },
  ]);
  assert.equal(pi.userMessages.length, 1);
  assert.match(pi.userMessages[0].message, /спланировать новый экран профиля/);
});

test("ralphex-plan cancellation sends no prompt", async () => {
  const pi = createTestPi();
  const { ctx, notifications } = createCommandContext(root);

  await startRalphexPlan(pi.api, ctx, "   ");

  assert.equal(pi.userMessages.length, 0);
  assert.deepEqual(notifications, [{ message: "Ralphex plan creation cancelled", level: "warning" }]);
});
