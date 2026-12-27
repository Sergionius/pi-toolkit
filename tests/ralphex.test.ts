import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as planModule from "../extensions/ralphex/plan.ts";
import { buildRalphexPlanPrompt } from "../extensions/plan/index.ts";
import * as modelConfig from "../extensions/ralphex/model-config.ts";
import * as prompts from "../extensions/ralphex/prompts.ts";
import * as ralphex from "../extensions/ralphex/index.ts";
import { asCommandContext, createTestPi } from "./helpers/pi.ts";
import type { ProcessResult, WorkerOptions } from "../extensions/ralphex/process.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

const commandContext = (value: unknown): ExtensionCommandContext => asCommandContext(value);

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

const sample = `# Feature

## Implementation Steps

### Task 1: First task

- [x] done
- [ ] pending

### Task 2: Second task

- [ ] another

## Acceptance Criteria
- no task checkbox
`;

test("ralphex formats elapsed workflow duration", () => {
  assert.equal(ralphex.formatDuration(999), "0 сек");
  assert.equal(ralphex.formatDuration(42_900), "42 сек");
  assert.equal(ralphex.formatDuration(754_000), "12 мин 34 сек");
  assert.equal(ralphex.formatDuration(3_905_000), "1 ч 05 мин 05 сек");
});

test("ralphex workflow status right-aligns model and execution mode", () => {
  const status = ralphex.formatWorkflowStatus("Ralphex exec", "zai/glm-5.3-flash · auto", 60);
  assert.equal(status.length, 60);
  assert.ok(status.startsWith("Ralphex exec"));
  assert.ok(status.endsWith("zai/glm-5.3-flash · auto"));
});

test("ralphex reports concise workflow progress to its UI and event bus", () => {
  const widgets: Array<{ name: string; lines: string[] }> = [];
  const pi = createTestPi();
  ralphex.reportProgress(
    pi.api,
    commandContext({ ui: { setWidget: (name: string, lines: string[]) => widgets.push({ name, lines }) } }),
    "Ralphex exec · Task 1",
    "  Running   validation  ",
  );
  assert.deepEqual(widgets, [{ name: "ralphex", lines: ["Ralphex exec · Task 1", "Running validation"] }]);
  assert.deepEqual(pi.emittedEvents, [{
    name: "ralphex:progress",
    payload: { activity: "Ralphex exec · Task 1 · Running validation" },
  }]);
});

test("ralphex displays clarification in the input title, not its placeholder", async () => {
  const calls: Array<[string, string, string | undefined]> = [];
  const question = "Как обработать HTML вместо JSON?";
  const answer = await ralphex.askTaskClarification({
    notify: (text: string, level: "info" | "warning" | "error") => calls.push(["notify", text, level]),
    input: async (title: string, placeholder?: string) => {
      calls.push(["input", title, placeholder]);
      return "Как указано в плане";
    },
  }, 4, question);
  assert.equal(answer, "Как указано в плане");
  assert.deepEqual(calls, [
    ["notify", `Task 4 clarification: ${question}`, "info"],
    ["input", `Task 4: ${question}`, undefined],
  ]);
});

test("ralphex release arguments support optional and repeated task IDs", () => {
  assert.deepEqual(
    ralphex.parseCommandArgs("--auto --release test --id BTL-123 --id=BTL-456 feature.md"),
    {
      auto: true,
      requested: "feature.md",
      release: { pipeline: "test", ids: ["BTL-123", "BTL-456"] },
    },
  );
  assert.deepEqual(ralphex.parseCommandArgs("--release test feature.md"), {
    auto: false,
    requested: "feature.md",
    release: { pipeline: "test", ids: [] },
  });
  assert.throws(() => ralphex.parseCommandArgs("--id BTL-123 feature.md"), /requires --release/);
});

test("ralphex auto and exec model arguments preserve natural-language requests", () => {
  assert.deepEqual(
    ralphex.parseAutoArgs("--plan-model openai/gpt-5.6-sol --exec-model=zai/glm-5.3-flash добавь сепараторы на странице"),
    {
      request: "добавь сепараторы на странице",
      planModel: "openai/gpt-5.6-sol",
      execModel: "zai/glm-5.3-flash",
    },
  );
  assert.deepEqual(ralphex.parseCommandArgs("--auto --model zai/glm-5.3-flash feature.md"), {
    auto: true,
    requested: "feature.md",
    model: "zai/glm-5.3-flash",
  });
  assert.throws(() => ralphex.parseAutoArgs("--plan-model"), /requires provider\/model/);
  assert.deepEqual(ralphex.parseModelConfigArgs("--project --exec zai/glm-5.3-flash"), {
    scope: "project",
    planModel: undefined,
    execModel: "zai/glm-5.3-flash",
  });
});

test("ralphex exec engine arguments require auto, an explicit opencode model, and no default", () => {
  assert.deepEqual(
    ralphex.parseCommandArgs("--auto --engine opencode --model opencode/deepseek-v4.1-flash-free feature.md", true),
    {
      auto: true,
      requested: "feature.md",
      model: "opencode/deepseek-v4.1-flash-free",
      engine: "opencode",
    },
  );
  assert.deepEqual(
    ralphex.parseCommandArgs("--auto --engine=opencode --model=opencode/deepseek-v4.1-flash-free feature.md", true).engine,
    "opencode",
  );
  assert.throws(() => ralphex.parseCommandArgs("--engine opencode --model opencode/x feature.md", true), /requires --auto/);
  assert.throws(() => ralphex.parseCommandArgs("--auto --engine opencode feature.md", true), /requires --model opencode\//);
  assert.throws(() => ralphex.parseCommandArgs("--auto --engine opencode --model zai/glm feature.md", true), /requires --model opencode\//);
  assert.throws(
    () => ralphex.parseCommandArgs("--auto --engine opencode --model opencode/x --default feature.md", true),
    /--default is not supported/,
  );
  assert.throws(() => ralphex.parseCommandArgs("--auto --engine codex --model opencode/x feature.md", true), /only opencode is supported/);
  assert.throws(() => ralphex.parseCommandArgs("--auto --engine", true), /--engine requires a value/);
});

test("ralphex loop and review reject the engine while calls without it stay unchanged", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-engine-reject-"));
  const engineArgs = "--auto --engine opencode --model opencode/x plan.md";
  try {
    await assert.rejects(() => ralphex.resolvePlan(engineArgs, commandContext({ cwd: temporary }), "loop"), /only supported by \/ralphex-exec/);
    await assert.rejects(() => ralphex.resolvePlan(engineArgs, commandContext({ cwd: temporary }), "review"), /only supported by \/ralphex-exec/);
    assert.throws(() => ralphex.parseCommandArgs(engineArgs), /only supported by \/ralphex-exec/);
    assert.equal(ralphex.workerKind({ engine: "opencode" }), "opencode");
    assert.equal(ralphex.workerKind({}), "pi");
    // /ralphex-auto keeps its own parsing without an engine concept.
    assert.equal(ralphex.parseAutoArgs("--engine opencode task").request, "--engine opencode task");
    assert.equal("engine" in ralphex.parseCommandArgs("--auto feature.md", true), false);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex-plan auto arguments preserve interactive mode and support script flags", () => {
  assert.deepEqual(ralphex.parsePlanCommandArgs("add --json output"), {
    auto: false,
    json: false,
    request: "add --json output",
  });
  assert.deepEqual(
    ralphex.parsePlanCommandArgs("--auto --json --model=openai-codex/gpt-5.6-sol add separators"),
    {
      auto: true,
      json: true,
      request: "add separators",
      model: "openai-codex/gpt-5.6-sol",
    },
  );
  assert.deepEqual(ralphex.parsePlanCommandArgs("--default add caching"), {
    auto: false, json: false, request: "add caching", defaultModel: true,
  });
  assert.deepEqual(ralphex.parsePlanCommandArgs("--auto --json --default add caching"), {
    auto: true, json: true, request: "add caching", defaultModel: true,
  });
  assert.deepEqual(ralphex.parseCommandArgs("--default feature.md"), {
    auto: false, requested: "feature.md", defaultModel: true,
  });
  assert.throws(() => ralphex.parsePlanCommandArgs("--auto --model"), /requires provider\/model/);
  assert.throws(() => ralphex.parsePlanCommandArgs("--model a\/b --default task"), /either --model or --default/);
  assert.throws(() => ralphex.parseCommandArgs("--default --model a\/b feature.md"), /either --model or --default/);
});

test("plan and exec select saved models unless overridden for this run", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-selection-"));
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  try {
    process.env.PI_CODING_AGENT_DIR = join(temporary, "agent");
    const project = join(temporary, "project");
    const paths = modelConfig.modelConfigPaths(project);
    await modelConfig.writeModelConfig(paths.global, { planModel: "test/global-plan", execModel: "test/global-exec" });
    await modelConfig.writeModelConfig(paths.project, { execModel: "test/project-exec" });
    const checked: string[] = [];
    const ctx = {
      isProjectTrusted: () => true,
      model: { provider: "test", id: "current" },
      modelRegistry: {
        find: (provider: string, id: string) => { checked.push(`${provider}/${id}`); return { provider, id }; },
        getProviderAuthStatus: () => ({ configured: true }),
      },
    };
    assert.equal(await ralphex.resolveRalphexModel(commandContext(ctx), project, "plan"), "test/global-plan");
    assert.equal(await ralphex.resolveRalphexModel(commandContext(ctx), project, "exec"), "test/project-exec");
    assert.equal(await ralphex.resolveRalphexModel(commandContext(ctx), project, "exec", "test/explicit"), "test/explicit");
    const before = checked.length;
    assert.equal(await ralphex.resolveRalphexModel(commandContext(ctx), project, "plan", undefined, true), "test/current");
    assert.equal(checked.length, before, "--default must not validate or read saved models");
    ctx.isProjectTrusted = () => false;
    assert.equal(await ralphex.resolveRalphexModel(commandContext(ctx), project, "exec"), "test/global-exec");
    await rm(paths.global);
    await assert.rejects(() => ralphex.resolveRalphexModel(commandContext(ctx), project, "plan"), /run \/ralphex-models or pass --default/);
    assert.equal(await ralphex.resolveRalphexModel(commandContext(ctx), project, "plan", undefined, true), "test/current");
  } finally {
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
    await rm(temporary, { recursive: true, force: true });
  }
});

test("autonomous plan report parses decisions, alternatives, side effects, and assumptions", () => {
  const report = ralphex.autonomousPlanReport(`# Plan

## Execution Notes
- Decision: use CSS border; Alternatives: Divider component, pseudo-element; Reason: matches existing markup; Side effects: spacing changes, visible boundary
- Assumption: claims remain table rows
- Limitation: visual browser check unavailable
`);
  assert.deepEqual(report, {
    decisions: [{
      decision: "use CSS border",
      alternatives: ["Divider component", "pseudo-element"],
      reason: "matches existing markup",
      sideEffects: ["spacing changes", "visible boundary"],
    }],
    assumptions: ["claims remain table rows"],
    limitations: ["visual browser check unavailable"],
  });
});

test("ralphex model config resolves global, project, and one-run precedence", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-models-"));
  const agent = join(temporary, "agent");
  const project = join(temporary, "project");
  try {
    const paths = modelConfig.modelConfigPaths(project, agent);
    await modelConfig.writeModelConfig(paths.global, {
      planModel: "openai/global-plan",
      execModel: "openai/global-exec",
    }, true);
    await modelConfig.writeModelConfig(paths.project, { execModel: "zai/project-exec" });

    assert.deepEqual(await modelConfig.resolveModelConfig({ root: project, projectTrusted: true, agentDir: agent }), {
      planModel: "openai/global-plan",
      execModel: "zai/project-exec",
    });
    assert.deepEqual(await modelConfig.resolveModelConfig({
      root: project,
      projectTrusted: true,
      agentDir: agent,
      overrides: { planModel: "openai/one-run" },
    }), {
      planModel: "openai/one-run",
      execModel: "zai/project-exec",
    });
    assert.deepEqual(await modelConfig.resolveModelConfig({
      root: project,
      projectTrusted: true,
      agentDir: agent,
      overrides: { planModel: undefined, execModel: undefined },
    }), {
      planModel: "openai/global-plan",
      execModel: "zai/project-exec",
    });
    assert.deepEqual(await modelConfig.resolveModelConfig({ root: project, projectTrusted: false, agentDir: agent }), {
      planModel: "openai/global-plan",
      execModel: "openai/global-exec",
    });
    assert.equal((await stat(paths.global)).mode & 0o777, 0o600);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("planning prompts request a task-specific slug without anchoring on a sample", () => {
  for (const prompt of [
    prompts.autonomousPlanPrompt("Add a profile screen"),
    buildRalphexPlanPrompt("Add a profile screen"),
  ]) {
    assert.match(prompt, /plan-slug/);
    assert.match(prompt, /current task's meaning/);
    assert.doesNotMatch(prompt, /<!-- plan-slug: publish-android-app-bundle -->/);
  }
});

test("autonomous planning output is strict and saved without overwriting", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-generated-plan-"));
  const generated = `# Добавить сепараторы
<!-- plan-slug: add-separators -->

## Goal
Добавить разделители.

## Context
Существующий список.

## Scope
Только UI.

## Implementation Steps

### Task 1: Добавить стили

**Files:**
- Modify: src/page.ts

- [ ] Добавить сепаратор

## Validation
npm test

## Acceptance Criteria
Строки разделены.

## Execution Notes
- Decision: CSS border; Alternatives: markup; Reason: минимально; Side effects: none
`;
  try {
    assert.equal(
      ralphex.parseGeneratedPlan(`<<<RALPHEX:PLAN>>>\n${generated}<<<RALPHEX:END>>>`),
      generated,
    );
    const first = await ralphex.saveGeneratedPlan(temporary, generated, new Date(2026, 8, 11));
    const second = await ralphex.saveGeneratedPlan(temporary, generated, new Date(2026, 8, 11));
    assert.equal(first, join(temporary, "docs", "plans", "2026-09-11-add-separators.md"));
    assert.equal(second, join(temporary, "docs", "plans", "2026-09-11-add-separators-2.md"));
    assert.throws(
      () => ralphex.parseGeneratedPlan("<<<RALPHEX:PLAN_BLOCKED>>>\n{\"reason\":\"credentials required\"}\n<<<RALPHEX:END>>>"),
      /planning blocked: credentials required/,
    );
    assert.throws(() => ralphex.validateGeneratedPlan(generated.replace("### Task 1:", "### Task 2:")), /not sequential/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex commands resolve both full plan paths and bare filenames", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-resolve-"));
  try {
    const plans = join(temporary, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "20260817-feature.md");
    await writeFile(plan, sample, "utf8");
    assert.equal(await ralphex.resolveRequestedPlan(temporary, "20260817-feature.md"), plan);
    assert.equal(await ralphex.resolveRequestedPlan(temporary, "docs/plans/20260817-feature.md"), plan);
    await assert.rejects(() => ralphex.resolveRequestedPlan(temporary, "missing.md"), /plan file not found/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex execution branch names come from dated plan filenames", () => {
  assert.equal(
    ralphex.executionBranchName("docs/plans/20260912-self-release-pipeline.md"),
    "feature/self-release-pipeline",
  );
  assert.throws(() => ralphex.executionBranchName("docs/plans/2026-09-12-Добавить кеш.md"), /English plan-slug/);
  assert.equal(
    ralphex.executionBranchName("docs/plans/2026-09-12-publikatsiya-android.md", "# Публикация Android\n<!-- plan-slug: publish-android-app-bundle -->"),
    "feature/publish-android-app-bundle",
  );
  assert.throws(() => ralphex.executionBranchName("docs/plans/publikatsiya.md", "# Публикация"), /do not transliterate/);
  assert.throws(
    () => ralphex.executionBranchName("docs/plans/!!!.md"),
    /cannot derive execution branch/,
  );
});

test("ralphex preflight can create and resume a plan branch from main", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-exec-branch-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    git("branch", "-M", "main");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "20260912-self-release-pipeline.md");
    await writeFile(plan, sample, "utf8");
    git("add", ".");
    git("commit", "-qm", "initial");
    const initialHead = git("rev-parse", "HEAD");

    const selections: Array<{ title: string; options: string[] }> = [];
    const ctx = {
      cwd: repository,
      ui: {
        select: async (title: string, options: string[]) => {
          selections.push({ title, options });
          return options[1];
        },
      },
    };
    const created = await ralphex.ensureExecPreflight(commandContext(ctx), plan);
    assert.equal(git("branch", "--show-current"), "feature/self-release-pipeline");
    assert.equal(created.base, initialHead);
    assert.deepEqual(selections[0], {
      title: "Run Ralphex on the default branch?",
      options: [
        "Execute on main",
        "Create or switch to feature/self-release-pipeline",
        "Cancel",
      ],
    });

    const resumedBase = "abcdef1234567890";
    await writeFile(plan, planModule.ensureBaseCommit(sample, resumedBase), "utf8");
    git("add", ".");
    git("commit", "-qm", "record plan progress");
    git("switch", "-q", "main");

    const resumed = await ralphex.ensureExecPreflight(commandContext(ctx), plan);
    assert.equal(git("branch", "--show-current"), "feature/self-release-pipeline");
    assert.equal(resumed.base, resumedBase, "preflight must reread the plan after switching");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex ignores only untracked Xcode SwiftPM lockfiles", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-swiftpm-locks-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  const paths = [
    "ios/Runner.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved",
    "ios/Runner.xcworkspace/xcshareddata/swiftpm/Package.resolved",
  ];
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    const repository = git("rev-parse", "--show-toplevel");
    const plan = join(repository, "docs/plans/feature.md");
    await mkdir(join(repository, "docs/plans"), { recursive: true });
    await writeFile(plan, sample);
    git("add", "docs/plans/feature.md");
    git("commit", "-qm", "initial");
    const ctx = { cwd: repository, ui: {} };
    for (const path of paths) {
      await mkdir(dirname(join(repository, path)), { recursive: true });
      await writeFile(join(repository, path), "generated");
    }
    assert.match(git("status", "--porcelain=v1", "--untracked-files=all"), /\?\? ios\//);
    await ralphex.ensureExecPreflight(commandContext(ctx), plan, true);

    const other = "ios/Other.xcworkspace/xcshareddata/swiftpm/Package.resolved";
    await mkdir(dirname(join(repository, other)), { recursive: true });
    await writeFile(join(repository, other), "other");
    await assert.rejects(() => ralphex.ensureExecPreflight(commandContext(ctx), plan, true), /ios\/Other\.xcworkspace/);
    await rm(join(repository, other));

    git("add", paths[0]);
    await assert.rejects(() => ralphex.ensureExecPreflight(commandContext(ctx), plan, true), /ios\/Runner\.xcodeproj/);
    git("commit", "-qm", "track lockfile");
    await writeFile(join(repository, paths[0]), "modified");
    await assert.rejects(() => ralphex.ensureExecPreflight(commandContext(ctx), plan, true), /ios\/Runner\.xcodeproj/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

for (const branch of ["main", "master", "trunk"]) {
  test(`ralphex uses English plan metadata on ${branch} and leaves auto on its current branch`, async () => {
    const temporary = await mkdtemp(join(tmpdir(), "ralphex-english-branch-"));
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
    try {
      git("init", "-q");
      git("config", "user.email", "ralphex@example.test");
      git("config", "user.name", "Ralphex Test");
      git("branch", "-M", branch);
      const path = join(git("rev-parse", "--show-toplevel"), "publikatsiya-android.md");
      await writeFile(path, `<!-- plan-slug: publish-android-app-bundle -->\n${sample}`);
      git("add", ".");
      git("commit", "-qm", "initial");
      let prompts = 0;
      const ctx = { cwd: temporary, ui: { select: async (_title: string, options: string[]) => { prompts++; return options[1]; } } };
      await ralphex.ensureExecPreflight(commandContext(ctx), path, true);
      assert.equal(git("branch", "--show-current"), branch);
      assert.equal(prompts, 0);
      await ralphex.ensureExecPreflight(commandContext(ctx), path);
      assert.equal(git("branch", "--show-current"), "feature/publish-android-app-bundle");
      assert.equal(prompts, 1);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
}

test("ralphex preflight creates a baseline commit for an unborn repository", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-unborn-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "feature.md");
    await writeFile(plan, sample, "utf8");
    await writeFile(join(repository, "project.txt"), "project", "utf8");
    await writeFile(join(repository, ".gitignore"), "secret.txt\n", "utf8");
    await writeFile(join(repository, "secret.txt"), "secret", "utf8");
    const notifications: Array<[string, string]> = [];
    const ctx = {
      cwd: repository,
      ui: {
        notify: (message: string, level: string) => notifications.push([message, level]),
        select: async () => { throw new Error("unexpected branch prompt"); },
      },
    };

    const first = await ralphex.ensureExecPreflight(commandContext(ctx), plan, true);
    assert.equal(first.base, git("rev-parse", "HEAD"));
    assert.equal(git("log", "-1", "--format=%s"), "chore: initial commit");
    assert.deepEqual(git("ls-files").split("\n"), [".gitignore", "docs/plans/feature.md", "project.txt"]);
    assert.deepEqual(notifications, [["No commits yet: staging all non-ignored files and creating an initial commit", "info"]]);
    assert.equal(git("status", "--porcelain"), "");

    const second = await ralphex.ensureExecPreflight(commandContext(ctx), plan, true);
    assert.equal(second.base, first.base);
    assert.equal(git("rev-list", "--count", "HEAD"), "1");
    await writeFile(join(repository, "another.txt"), "not committed", "utf8");
    await assert.rejects(() => ralphex.ensureExecPreflight(commandContext(ctx), plan, true), /uncommitted changes exist besides the plan file/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex preflight creates an empty initial commit when all files are ignored", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-unborn-ignored-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    git("config", "core.excludesFile", "/dev/null");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "feature.md");
    await writeFile(plan, sample, "utf8");
    await writeFile(join(repository, ".git", "info", "exclude"), "*\n", "utf8");
    const ctx = { cwd: repository, ui: { notify: () => {}, select: async () => { throw new Error("unexpected prompt"); } } };
    const result = await ralphex.ensureExecPreflight(commandContext(ctx), plan, true);
    assert.equal(result.base, git("rev-parse", "HEAD"));
    assert.equal(git("ls-files"), "");
    assert.equal(git("status", "--porcelain"), "");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex preflight keeps direct, cancel, feature-branch, and auto behavior", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-exec-choice-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    git("branch", "-M", "main");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "20260912-feature.md");
    await writeFile(plan, sample, "utf8");
    git("add", ".");
    git("commit", "-qm", "initial");

    let calls = 0;
    const directCtx = {
      cwd: repository,
      ui: { select: async (_title: string, options: string[]) => { calls++; return options[0]; } },
    };
    await ralphex.ensureExecPreflight(commandContext(directCtx), plan);
    assert.equal(git("branch", "--show-current"), "main");
    assert.equal(calls, 1);

    const cancelCtx = { cwd: repository, ui: { select: async () => "Cancel" } };
    await assert.rejects(() => ralphex.ensureExecPreflight(commandContext(cancelCtx), plan), /cancelled on default branch/);
    assert.equal(git("branch", "--show-current"), "main");

    const noPromptCtx = { cwd: repository, ui: { select: async () => { throw new Error("unexpected prompt"); } } };
    await ralphex.ensureExecPreflight(commandContext(noPromptCtx), plan, true);
    assert.equal(git("branch", "--show-current"), "main");

    git("switch", "-qc", "feature/manual");
    await ralphex.ensureExecPreflight(commandContext(noPromptCtx), plan);
    assert.equal(git("branch", "--show-current"), "feature/manual");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex-loop discovers both incomplete and review-ready active plans", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-loop-select-"));
  try {
    const plans = join(temporary, "docs", "plans");
    await mkdir(plans, { recursive: true });
    await writeFile(join(plans, "incomplete.md"), sample, "utf8");
    const ready = planModule.ensureBaseCommit(sample.replaceAll("[ ]", "[x]"), "abcdef1234567890");
    await writeFile(join(plans, "ready.md"), ready, "utf8");
    const selections: string[][] = [];
    const ctx = {
      cwd: temporary,
      ui: {
        select: async (_title: string, options: string[]) => {
          selections.push(options);
          return "docs/plans/ready.md";
        },
      },
    };

    const loopPlan = await ralphex.resolvePlan("", commandContext(ctx), "loop");
    assert.equal(loopPlan.path, join(plans, "ready.md"));
    assert.deepEqual(selections[0], ["docs/plans/incomplete.md", "docs/plans/ready.md"]);
    assert.equal((await ralphex.resolvePlan("", commandContext({ ...ctx, ui: { select: async () => undefined } }), "exec")).path, join(plans, "incomplete.md"));
    assert.equal((await ralphex.resolvePlan("", commandContext({ ...ctx, ui: { select: async () => undefined } }), "review")).path, join(plans, "ready.md"));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("completed plan move force-adds plans ignored by the repository", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-move-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    await writeFile(join(temporary, ".gitignore"), "docs/\n", "utf8");
    git("add", ".gitignore");
    git("commit", "-qm", "initial");

    const plans = join(temporary, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const source = join(plans, "feature.md");
    await writeFile(source, sample.replaceAll("[ ]", "[x]"), "utf8");
    git("add", "-f", "docs/plans/feature.md");
    git("commit", "-qm", "feat: implementation");

    const target = await ralphex.moveCompletedPlan(temporary, source);
    assert.equal(await readFile(target, "utf8"), sample.replaceAll("[ ]", "[x]"));
    assert.equal(git("status", "--porcelain"), "");
    assert.equal(git("log", "-1", "--pretty=%s"), "move completed plan: feature.md");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("completed plan move recovers when the source deletion is already staged", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-move-recovery-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    await writeFile(join(temporary, ".gitignore"), "docs/\n", "utf8");
    git("add", ".gitignore");
    git("commit", "-qm", "initial");

    const plans = join(temporary, "docs", "plans");
    const completed = join(plans, "completed");
    await mkdir(completed, { recursive: true });
    const source = join(plans, "feature.md");
    const target = join(completed, "feature.md");
    await writeFile(source, sample, "utf8");
    git("add", "-f", "docs/plans/feature.md");
    git("commit", "-qm", "feat: implementation");

    await rename(source, target);
    git("add", "-u", "--", "docs/plans/feature.md");
    assert.match(git("status", "--porcelain"), /^D  docs\/plans\/feature\.md$/m);

    await ralphex.commitCompletedPlanMove(temporary, source, target);
    assert.equal(git("status", "--porcelain"), "");
    assert.equal(git("log", "-1", "--pretty=%s"), "move completed plan: feature.md");
    assert.equal(git("ls-files", "docs/plans/completed/feature.md"), "docs/plans/completed/feature.md");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("successful release changes are committed and pushed", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-release-git-"));
  const repository = join(temporary, "repo");
  const remote = join(temporary, "origin.git");
  await mkdir(repository);
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
  try {
    execFileSync("git", ["init", "--bare", "-q", remote]);
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    git("branch", "-M", "feature/release");
    await writeFile(join(repository, "pubspec.yaml"), "version: 1.0.0+1\n", "utf8");
    git("add", "pubspec.yaml");
    git("commit", "-qm", "initial");
    git("remote", "add", "origin", remote);
    git("push", "-qu", "origin", "feature/release");

    await writeFile(join(repository, "pubspec.yaml"), "version: 1.0.0+2\n", "utf8");
    const result = await ralphex.commitAndPushReleaseChanges(repository, {
      status: "success",
      pipeline: "test",
      ids: ["BTL-42"],
      version: "1.0.0+2",
      artifacts: [],
    });

    assert.equal(result.releaseCommit, "chore: release 1.0.0+2 for BTL-42");
    assert.equal(result.pushWarning, undefined);
    assert.deepEqual(result.remainingChanges, []);
    assert.equal(git("log", "-1", "--pretty=%s"), "chore: release 1.0.0+2 for BTL-42");
    const remoteSubject = execFileSync("git", ["--git-dir", remote, "log", "feature/release", "-1", "--pretty=%s"], { encoding: "utf8" }).trim();
    assert.equal(remoteSubject, "chore: release 1.0.0+2 for BTL-42");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("release push failure remains a completed local commit with warning", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-release-push-failure-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    await writeFile(join(temporary, "pubspec.yaml"), "version: 1.0.0+1\n", "utf8");
    git("add", "pubspec.yaml");
    git("commit", "-qm", "initial");
    await writeFile(join(temporary, "pubspec.yaml"), "version: 1.0.0+2\n", "utf8");

    const result = await ralphex.commitAndPushReleaseChanges(temporary, {
      status: "success",
      pipeline: "test",
      ids: [],
      version: "1.0.0+2",
      artifacts: [],
    });

    assert.equal(result.releaseCommit, "chore: release 1.0.0+2");
    assert.match(result.pushWarning ?? "", /origin|repository|remote/i);
    assert.deepEqual(result.remainingChanges, []);
    assert.equal(git("log", "-1", "--pretty=%s"), "chore: release 1.0.0+2");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex plan parser finds ordered incomplete task sections", () => {
  const tasks = planModule.parseTasks(sample);
  assert.deepEqual(tasks.map(({ number, title, unchecked }) => ({ number, title, unchecked })), [
    { number: 1, title: "First task", unchecked: 1 },
    { number: 2, title: "Second task", unchecked: 1 },
  ]);
  const firstTask = planModule.firstIncompleteTask(sample);
  assert.ok(firstTask);
  assert.equal(firstTask.number, 1);
});

test("ralphex task progress parser accepts valid live updates", () => {
  const checkbox = ralphex.parseTaskProgress(`before
<<<RALPHEX:PROGRESS>>>
{"stage":"checkbox","index":2,"total":4,"text":" Update error handling "}
<<<RALPHEX:END>>>`);
  assert.deepEqual(checkbox, {
    stage: "checkbox",
    index: 2,
    total: 4,
    text: "Update error handling",
  });
  assert.equal(
    ralphex.formatTaskProgress(checkbox, "bash: npm test"),
    "Checkbox 2/4 · Update error handling — bash: npm test",
  );

  const validation = ralphex.parseTaskProgress(`
<<<RALPHEX:PROGRESS>>>
{"stage":"validation","text":"npm test"}
<<<RALPHEX:END>>>`);
  assert.deepEqual(validation, { stage: "validation", text: "npm test" });
  assert.equal(ralphex.formatTaskProgress(validation), "Validation · npm test");
});

test("ralphex task progress parser ignores malformed or invalid updates", () => {
  const invalid = [
    `<<<RALPHEX:PROGRESS>>>\nnot json\n<<<RALPHEX:END>>>`,
    `<<<RALPHEX:PROGRESS>>>\n{"stage":"checkbox","index":0,"total":2,"text":"item"}\n<<<RALPHEX:END>>>`,
    `<<<RALPHEX:PROGRESS>>>\n{"stage":"checkbox","index":3,"total":2,"text":"item"}\n<<<RALPHEX:END>>>`,
    `<<<RALPHEX:PROGRESS>>>\n{"stage":"validation","text":"  "}\n<<<RALPHEX:END>>>`,
    `<<<RALPHEX:PROGRESS>>>\n{"stage":"unknown","text":"item"}\n<<<RALPHEX:END>>>`,
  ];
  for (const signal of invalid) assert.equal(ralphex.parseTaskProgress(signal), undefined);
});

test("ralphex base marker is stable and machine-readable", () => {
  const withBase = planModule.ensureBaseCommit(sample, "abcdef1234567890");
  assert.equal(planModule.baseCommit(withBase), "abcdef1234567890");
  assert.equal(planModule.ensureBaseCommit(withBase, "deadbeef"), withBase);
});

test("execution notes are appended without introducing checkboxes", () => {
  const first = planModule.appendExecutionNote(sample, "Task 1: chose the existing API");
  const second = planModule.appendExecutionNote(first, "Task 2: retained fallback");
  assert.match(second, /## Execution Notes/);
  assert.match(second, /Task 1: chose the existing API/);
  assert.match(second, /Task 2: retained fallback/);
  assert.deepEqual(planModule.executionNotes(second), [
    "Task 1: chose the existing API",
    "Task 2: retained fallback",
  ]);
  assert.equal(planModule.parseTasks(second)[1].unchecked, 1);
});

test("task prompt enforces one task, validation, commit, and mode-specific ambiguity handling", () => {
  const task = planModule.firstIncompleteTask(sample);
  assert.ok(task);
  const interactive = prompts.taskPrompt({ planPath: "docs/plans/feature.md", task, auto: false });
  assert.match(interactive, /execute exactly Task 1/);
  assert.match(interactive, /Do not execute any other Task section/);
  assert.match(interactive, /compile, analyze, typecheck, or build/);
  assert.match(interactive, /documentation-only task/);
  assert.match(interactive, /pre-existing issues outside this task/);
  assert.match(interactive, /non-regression pass/);
  assert.match(interactive, /feat: <task summary>/);
  assert.match(interactive, /entire commit message in English only/);
  assert.match(interactive, /regardless of the language used in the plan or user request/);
  assert.match(interactive, /Immediately before starting each unchecked item/);
  assert.match(interactive, /preserve valid uncommitted work/);
  assert.match(interactive, /resolve each diagnostic and rerun validation/);
  assert.match(interactive, /"stage":"checkbox"/);
  assert.match(interactive, /Immediately before each validation command/);
  assert.match(interactive, /"stage":"validation"/);
  assert.match(interactive, /<<<RALPHEX:QUESTION>>>/);
  assert.match(interactive, /existing interface or prerequisite contradicts the plan/);
  assert.match(interactive, /update this Task's Files\/actions/);
  assert.match(interactive, /discovered mismatch and proposed correction/);
  assert.match(interactive, /restart this same Task in a fresh worker/);
  assert.match(interactive, /compilation\/analyze alone cannot prove runtime behavior/);

  const auto = prompts.taskPrompt({ planPath: "docs/plans/feature.md", task, auto: true });
  assert.match(auto, /unattended mode/);
  assert.match(auto, /## Execution Notes/);
  assert.match(auto, /Amend this Task for safe, necessary dependencies/);
  assert.match(auto, /Stop without committing if a safe decision requires/);
  assert.match(auto, /<<<RALPHEX:TASK_BLOCKED>>>/);
  assert.match(auto, /<<<RALPHEX:SUMMARY>>>/);
  assert.doesNotMatch(auto, /<<<RALPHEX:QUESTION>>>/);
  assert.deepEqual(ralphex.parseTaskSummary(`<<<RALPHEX:SUMMARY>>>
{"result":"added separators","sideEffects":["spacing changed"],"limitations":[]}
<<<RALPHEX:END>>>`), {
    result: "added separators",
    sideEffects: ["spacing changed"],
    limitations: [],
  });
});

test("structural task blocker requires a concrete reason and correction", () => {
  assert.deepEqual(ralphex.parseTaskBlocker(`<<<RALPHEX:TASK_BLOCKED>>>\n{"reason":"network API lacks cancellation","proposal":"add cancel token to upload API in Task 4"}\n<<<RALPHEX:END>>>`), {
    reason: "network API lacks cancellation",
    proposal: "add cancel token to upload API in Task 4",
  });
  assert.equal(ralphex.parseTaskBlocker(`<<<RALPHEX:TASK_BLOCKED>>>\n{"reason":"missing"}\n<<<RALPHEX:END>>>`), undefined);
  assert.equal(ralphex.parseTaskBlocker("<<<RALPHEX:TASK_FAILED>>>"), undefined);
});

test("autonomous planning prompt forbids questions and implementation mutations", () => {
  const prompt = prompts.autonomousPlanPrompt("add separators");
  assert.match(prompt, /Do not ask the user questions/);
  assert.match(prompt, /Do not modify files, Git state/);
  assert.match(prompt, /Decision: <choice>; Alternatives:/);
  assert.match(prompt, /<<<RALPHEX:PLAN>>>/);
  assert.match(prompt, /Trace the existing interfaces and call paths/);
  assert.match(prompt, /existing contracts in its Files and actions/);
  assert.match(prompt, /coherent, independently verifiable outcome/);
  assert.match(prompt, /compilation alone/);
  assert.doesNotMatch(prompt, /4–6 production files or 800 lines/);
  assert.match(prompt, /review, release, push/);
});

test("interactive Ralphex planning checks call paths, prerequisites and behavioral evidence", () => {
  const prompt = buildRalphexPlanPrompt("offline checklist sync");
  assert.match(prompt, /verify signatures instead of assuming/);
  assert.match(prompt, /necessary existing-contract and caller changes/);
  assert.match(prompt, /rather than impose a fixed file, line, or checkbox limit/);
  assert.match(prompt, /distinguish manual verification from automated validation/);
});

test("Claude review parser accepts strict JSON and rejects invalid output", () => {
  const parsed = prompts.parseClaudeReview(JSON.stringify({
    verdict: "needs-attention",
    summary: "one issue",
    findings: [{
      severity: "high",
      title: "broken fallback",
      body: "evidence",
      file: "lib/a.dart",
      line_start: 10,
      line_end: 11,
      confidence: 0.9,
      recommendation: "fix it",
    }],
    next_steps: [],
  }));
  assert.equal(parsed.findings[0].severity, "high");
  assert.throws(() => prompts.parseClaudeReview("not json"));
  assert.throws(() => prompts.parseClaudeReview(JSON.stringify({ verdict: "maybe", findings: [] })));
});

test("fixer prompt uses the agreed autonomous commit contract", () => {
  const prompt = prompts.fixerPrompt({
    planPath: "docs/plans/feature.md",
    findings: [{
      severity: "low",
      title: "edge case",
      body: "evidence",
      file: "src/a.ts",
      line_start: 1,
      line_end: 1,
      confidence: 0.8,
      recommendation: "handle it",
    }],
  });
  assert.match(prompt, /Evaluate every Claude finding/);
  assert.match(prompt, /fix: address code review findings/);
  assert.match(prompt, /every finding is a false positive/);
  assert.match(prompt, /<<<RALPHEX:NO_FIXES>>>/);
});

const singleTaskPlan = `# OpenCode feature

## Implementation Steps

### Task 1: Synthetic task

**Files:**
- Modify: docs/plans/20260912-opencode-feature.md

- [ ] pending checkbox

## Acceptance Criteria
- done

## Execution Notes
`;

test("ralphex opencode engine checks availability before preflight and never starts a worker on failure", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-opencode-preflight-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    const plans = join(temporary, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "20260912-opencode-feature.md");
    await writeFile(plan, singleTaskPlan, "utf8");
    git("add", ".");
    git("commit", "-qm", "initial");

    let workerRuns = 0;
    const ctx = { cwd: temporary, ui: { notify() {}, setWidget() {}, setStatus() {} } };
    const pi = createTestPi().api;
    await assert.rejects(
      () => ralphex.executePlan(pi, commandContext(ctx), `--auto --engine opencode --model opencode/deepseek-v4.1-flash-free ${relative(temporary, plan)}`, {
        checkOpenCode: async () => { throw new Error("OpenCode CLI is not available: not installed"); },
        runWorker: async () => { workerRuns++; throw new Error("worker must not run"); },
      }),
      /OpenCode CLI is not available/,
    );
    assert.equal(workerRuns, 0);
    const markdown = await readFile(plan, "utf8");
    assert.ok(!markdown.includes("ralphex-base"), "plan must stay untouched before engine availability is proven");
    assert.equal(git("log", "--oneline").split("\n").length, 1);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex opencode engine executes a task through one synthetic retry and shared completion checks", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-opencode-exec-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "20260912-opencode-feature.md");
    await writeFile(plan, singleTaskPlan, "utf8");
    git("add", ".");
    git("commit", "-qm", "initial");

    const notifications: string[] = [];
    const attempts: WorkerOptions[] = [];
    const runWorker = async (workerOptions: WorkerOptions): Promise<ProcessResult> => {
      attempts.push(workerOptions);
      if (attempts.length === 1) {
        return { code: 0, stdout: "", stderr: "", assistantText: "First attempt stalled without changes", logPath: join(temporary, "attempt-1.json") };
      }
      const planPath = join(repository, "docs", "plans", "20260912-opencode-feature.md");
      const markdown = await readFile(planPath, "utf8");
      await writeFile(planPath, markdown.replace("- [ ] pending checkbox", "- [x] pending checkbox"), "utf8");
      git("add", "-A");
      git("commit", "-qm", "feat: opencode synthetic task");
      return {
        code: 0,
        stdout: "",
        stderr: "",
        assistantText: `<<<RALPHEX:SUMMARY>>>\n{"result":"closed the pending checkbox","sideEffects":["plan committed"],"limitations":[]}\n<<<RALPHEX:END>>>\n<<<RALPHEX:TASK_DONE>>>`,
        logPath: join(temporary, "attempt-2.json"),
      };
    };
    const result = await ralphex.executePlan(
      createTestPi().api,
      commandContext({ cwd: repository, ui: { notify: (message: string) => notifications.push(message), setWidget() {}, setStatus() {} } }),
      `--auto --engine opencode --model opencode/deepseek-v4.1-flash-free ${relative(repository, plan)}`,
      { progressName: "Ralphex exec test", checkOpenCode: async () => {}, runWorker },
    );

    assert.equal(result.tasksCompleted, 1);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].model, "opencode/deepseek-v4.1-flash-free");
    assert.match(attempts[0].prompt, /execute exactly Task 1/);
    assert.match(attempts[1].prompt, /Previous attempt diagnostics/);
    assert.match(attempts[1].prompt, /no new commit/);
    assert.ok(notifications.some((message) => message.includes("retrying once in a fresh OpenCode context")));
    assert.deepEqual(result.summaries, [{ result: "closed the pending checkbox", sideEffects: ["plan committed"], limitations: [] }]);
    assert.equal(git("status", "--porcelain"), "");
    assert.match(git("log", "-1", "--pretty=%s"), /opencode synthetic task/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex retry passes without a new commit when a previous attempt already committed", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-retry-baseline-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    // The plan file is git-ignored, so closing checkboxes never creates a commit.
    await writeFile(join(repository, ".gitignore"), "docs/plans/\n", "utf8");
    const plan = join(plans, "20260912-opencode-feature.md");
    await writeFile(plan, singleTaskPlan, "utf8");
    git("add", ".");
    git("commit", "-qm", "initial");

    const notifications: string[] = [];
    const attempts: WorkerOptions[] = [];
    const runWorker = async (workerOptions: WorkerOptions): Promise<ProcessResult> => {
      attempts.push(workerOptions);
      if (attempts.length === 1) {
        // First attempt implements the task and commits, but leaves the checkbox unclosed.
        const feature = join(repository, "feature.txt");
        await writeFile(feature, "implemented\n", "utf8");
        git("add", "-A");
        git("commit", "-qm", "feat: implemented in first attempt");
        return { code: 0, stdout: "", stderr: "", assistantText: "Implemented but forgot to close the checkbox", logPath: join(temporary, "attempt-1.json") };
      }
      // Retry only closes the checkbox in the ignored plan file — no new commit.
      const planPath = join(repository, "docs", "plans", "20260912-opencode-feature.md");
      const markdown = await readFile(planPath, "utf8");
      await writeFile(planPath, markdown.replace("- [ ] pending checkbox", "- [x] pending checkbox"), "utf8");
      return {
        code: 0,
        stdout: "",
        stderr: "",
        assistantText: `<<<RALPHEX:SUMMARY>>>\n{"result":"closed the pending checkbox left by the first attempt","sideEffects":[],"limitations":[]}\n<<<RALPHEX:END>>>\n<<<RALPHEX:TASK_DONE>>>`,
        logPath: join(temporary, "attempt-2.json"),
      };
    };
    const result = await ralphex.executePlan(
      createTestPi().api,
      commandContext({ cwd: repository, ui: { notify: (message: string) => notifications.push(message), setWidget() {}, setStatus() {} } }),
      `--auto --engine opencode --model opencode/deepseek-v4.1-flash-free ${relative(repository, plan)}`,
      { progressName: "Ralphex exec test", checkOpenCode: async () => {}, runWorker },
    );

    assert.equal(result.tasksCompleted, 1);
    assert.equal(attempts.length, 2);
    assert.match(attempts[1].prompt, /Previous attempt diagnostics/);
    assert.match(attempts[1].prompt, /unclosed checkboxes/);
    assert.ok(!attempts[1].prompt.includes("no new commit"));
    const retryNotice = notifications.find((message) => message.includes("retrying once in a fresh OpenCode context"));
    assert.ok(retryNotice);
    assert.match(retryNotice, /unclosed checkboxes/);
    assert.ok(notifications.some((message) => message.includes("Task 1 completed")));
    assert.equal(git("status", "--porcelain"), "");
    assert.match(git("log", "-1", "--pretty=%s"), /implemented in first attempt/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("ralphex task fails after retry when no attempt creates a commit", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "ralphex-no-commit-fail-"));
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: temporary, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.email", "ralphex@example.test");
    git("config", "user.name", "Ralphex Test");
    const repository = git("rev-parse", "--show-toplevel");
    const plans = join(repository, "docs", "plans");
    await mkdir(plans, { recursive: true });
    const plan = join(plans, "20260912-opencode-feature.md");
    await writeFile(plan, singleTaskPlan, "utf8");
    git("add", ".");
    git("commit", "-qm", "initial");

    const notifications: string[] = [];
    const attempts: WorkerOptions[] = [];
    const runWorker = async (workerOptions: WorkerOptions): Promise<ProcessResult> => {
      attempts.push(workerOptions);
      // Neither attempt commits or closes the checkbox.
      return { code: 0, stdout: "", stderr: "", assistantText: `Attempt ${attempts.length} did nothing`, logPath: join(temporary, `attempt-${attempts.length}.json`) };
    };
    await assert.rejects(
      ralphex.executePlan(
        createTestPi().api,
        commandContext({ cwd: repository, ui: { notify: (message: string) => notifications.push(message), setWidget() {}, setStatus() {} } }),
        `--auto --engine opencode --model opencode/deepseek-v4.1-flash-free ${relative(repository, plan)}`,
        { progressName: "Ralphex exec test", checkOpenCode: async () => {}, runWorker },
      ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Task 1 failed after retry/);
        assert.match(error.message, /no new commit/);
        return true;
      },
    );
    assert.equal(attempts.length, 2);
    assert.ok(notifications.some((message) => message.includes("retrying once in a fresh OpenCode context") && message.includes("no new commit")));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
