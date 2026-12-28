import { errorCode } from "../lib/guards.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { recordCommandUsage } from "../lib/usage-events.ts";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { planSlug, PLAN_NAMING_INSTRUCTIONS } from "../ralphex/naming";
export { planSlug } from "../ralphex/naming";
import { createAutonomousPlan, parsePlanCommandArgs, repositoryRoot, resolveRalphexModel, type AutonomousPlanResult } from "../ralphex/index";

export const RALPHEX_PLAN_INSTRUCTIONS = `# Ralphex implementation plan creation

${PLAN_NAMING_INSTRUCTIONS}

Create an implementation plan for the request below. Work conversationally in the current Pi session. Your only deliverable is an accepted plan file; do not implement the requested feature.

## Workflow

1. Ground yourself in the actual project before asking questions. Read project instructions and inspect relevant code, structure, dependencies, and existing conventions directly with the available read-only tools. Trace existing interfaces and call paths needed by risky requirements; verify signatures instead of assuming they support the proposed behavior. Keep exploration targeted, but read as much as needed to understand the change. Do not launch subagents or delegate the investigation.
2. Briefly summarize what you found: the current flow, likely affected files, constraints, and remaining ambiguity.
3. Ask only questions that materially affect behavior, scope, compatibility, interfaces, or architecture and cannot be answered from the repository. Ask exactly one question at a time, as plain text in the conversation; never use input, question, or request-user-input tools. Do not ask about a testing preference.
4. If there is a meaningful implementation choice, present 2–3 approaches with concrete trade-offs, lead with a recommendation, and ask the user to choose. Skip this when there is one obvious path.
5. Once the request is decision-complete, show the full Markdown plan as a draft in chat. Wrap the complete draft in exactly one <ralphex_plan> block, with the opening and closing tags on their own lines. Do not create or modify any file. The client will ask the user whether to save or continue editing.
6. After revision feedback, show a new complete <ralphex_plan> draft. Continue until the client saves or cancels the workflow.
7. Never save the plan yourself and never ask the user to confirm it in a separate message. The client performs accepted-plan duplicate checking and file creation without another model turn.
8. Do not implement the plan, review it, commit it, create or switch branches, create a worktree, or invoke another workflow.

## Mutation boundary

Use only non-mutating exploration. Do not call edit or write, and do not run commands that modify project files or Git state. The client, not the model, owns accepted-plan file creation.

## Plan format

Use the language of the user's request, except that every executable task heading must retain the exact structural form ### Task N: <title> with sequential integers.

The plan should contain:

# <Title>

## Goal
A concrete description of the intended outcome.

## Context
Relevant current behavior, files, patterns, dependencies, and constraints discovered in the repository.

## Scope
What the implementation includes.

## Out of Scope
Include only when useful to prevent ambiguity.

## Implementation Steps

### Task 1: <specific completed unit>

**Files:**
- Modify: path/to/file
- Create: path/to/file (only when genuinely needed)

- [ ] concrete, automatable implementation action
- [ ] another action belonging to the same logical unit

Continue with ordered Task sections. Put executable checkboxes only inside Task sections. Tasks should describe coherent, independently verifiable outcomes rather than impose a fixed file, line, or checkbox limit. Split unrelated subflows, but keep tightly coupled changes together. For each Task, list necessary existing-contract and caller changes in Files/actions (or in a preceding Task), with dependencies ordered so another agent need not discover missing prerequisites mid-execution. Every Task must leave the project in a state that passes the plan's applicable Validation; combine interdependent changes into one Task when an intermediate split would knowingly break compilation or analysis.

## Validation
Include the project's existing cheapest relevant non-destructive compile, analyze, typecheck, lint, or build commands when they can be discovered. For behavior not established by compilation (such as offline retries), name concrete observable acceptance scenarios and any existing automated checks; distinguish manual verification from automated validation. Do not invent a test framework, mandatory tests, coverage targets, or testing tasks for a project that does not already use them. Tests belong here only when the project already relies on them for this area or the user explicitly requested them.

## Acceptance Criteria
A short, observable list of conditions proving the requested behavior is complete. Do not use checkboxes here.

## Planning constraints

- Prefer the simplest implementation that fits existing project conventions; avoid speculative abstractions and future-proofing. Before drafting, cross-check critical requirements against discovered interfaces, task prerequisites, and validation; do not claim compilation proves runtime behavior.
- Use exact file paths when they can be discovered. Clearly identify any path that can only be resolved during implementation.
- Do not add plan review, code review, deployment, release, commit, branch, worktree, rebase, squash, push, or merge steps.
- Do not propose implementing anything after the plan is created.
- Do not use <proposed_plan> tags. Wrap only complete Ralphex drafts in the required <ralphex_plan> block.`;

export function buildRalphexPlanPrompt(request: string) {
  return `${RALPHEX_PLAN_INSTRUCTIONS}\n\n## User request\n\n${request.trim()}`;
}

export const RALPHEX_DRAFT_CHOICES = [
  "Save plan",
  "Continue editing",
  "Cancel",
] as const;

const activeRalphexPlans = new Set<string>();

export function extractRalphexDraft(text: string): string | undefined {
  return text.match(/<ralphex_plan>\s*([\s\S]*?)\s*<\/ralphex_plan>/i)?.[1]?.trim();
}

function threadId(ctx: { sessionManager: ExtensionCommandContext["sessionManager"]; cwd: string }) {
  return ctx.sessionManager.getSessionFile() ?? ctx.sessionManager.getSessionId?.() ?? `cwd:${ctx.cwd}`;
}

function localDateStamp(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => index === 0 ? String(part) : String(part).padStart(2, "0"))
    .join("-");
}

export async function saveProposedPlan(cwd: string, plan: string, date = new Date()): Promise<string> {
  const directory = join(cwd, "docs", "plans");
  const stem = `${localDateStamp(date)}-${planSlug(plan)}`;
  await mkdir(directory, { recursive: true });

  for (let suffix = 1; ; suffix += 1) {
    const filename = `${stem}${suffix === 1 ? "" : `-${suffix}`}.md`;
    const path = join(directory, filename);
    try {
      await writeFile(path, `${plan.trim()}\n`, { encoding: "utf8", flag: "wx" });
      return path;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }
}

async function markdownFiles(directory: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await markdownFiles(path));
    else if (entry.isFile() && entry.name.endsWith(".md")) files.push(path);
  }
  return files;
}

export async function saveRalphexDraft(
  cwd: string,
  plan: string,
  date = new Date(),
): Promise<{ path: string; created: boolean }> {
  const normalized = plan.trim();
  const directory = join(cwd, "docs", "plans");
  for (const path of await markdownFiles(directory)) {
    if ((await readFile(path, "utf8")).trim() === normalized) return { path, created: false };
  }
  return { path: await saveProposedPlan(cwd, normalized, date), created: true };
}

async function sendPrompt(pi: ExtensionAPI, ctx: ExtensionCommandContext, prompt: string) {
  if (typeof ctx.waitForIdle === "function") await ctx.waitForIdle();
  if (typeof ctx.isIdle === "function" && !ctx.isIdle()) {
    pi.sendUserMessage(prompt, { deliverAs: "followUp" });
    return;
  }
  pi.sendUserMessage(prompt);
}

function assistantTextFromAgentEnd(event: unknown): string | undefined {
  if (typeof event !== "object" || event === null || !("messages" in event) || !Array.isArray(event.messages)) return undefined;
  const messages: unknown[] = event.messages;
  return messages
    .filter((message): message is { role: string; content: unknown } => typeof message === "object" && message !== null && "role" in message && message.role === "assistant" && "content" in message)
    .map((message) => {
      if (!Array.isArray(message.content)) return String(message.content ?? "");
      const parts: unknown[] = message.content;
      return parts
        .filter((part): part is { type: "text"; text: string } => typeof part === "object" && part !== null && "type" in part && part.type === "text" && "text" in part && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n");
    })
    .join("\n");
}

function autonomousPlanPayload(result: AutonomousPlanResult) {
  return {
    status: "planned" as const,
    plan: relative(result.root, result.planPath),
    model: result.model,
    decisions: result.decisions,
    assumptions: result.assumptions,
    limitations: result.limitations,
  };
}

function formatAutonomousPlanResult(result: AutonomousPlanResult): string {
  const lines = [
    "✓ Ralphex autonomous plan created",
    "",
    `Plan: ${relative(result.root, result.planPath)}`,
    `Model: ${result.model}`,
    "",
    "Решения:",
  ];
  if (!result.decisions.length) lines.push("- Материальных автономных решений не зафиксировано");
  for (const item of result.decisions) {
    lines.push(`- Выбрано: ${item.decision}`);
    lines.push(`  Альтернативы: ${item.alternatives.length ? item.alternatives.join(", ") : "не было"}`);
    lines.push(`  Причина: ${item.reason}`);
    lines.push(`  Побочные эффекты: ${item.sideEffects.length ? item.sideEffects.join(", ") : "нет"}`);
  }
  lines.push("", "Допущения:", ...(result.assumptions.length ? result.assumptions.map((item) => `- ${item}`) : ["- Нет"]));
  lines.push("", "Ограничения:", ...(result.limitations.length ? result.limitations.map((item) => `- ${item}`) : ["- Нет"]));
  return lines.join("\n");
}

function emitAutonomousPlanOutput(pi: ExtensionAPI, ctx: ExtensionCommandContext, content: string): void {
  if (ctx.mode === "print") {
    process.stdout.write(`${content}\n`);
    return;
  }
  pi.sendMessage({ customType: "ralphex", content, display: true });
}

export async function startAutonomousRalphexPlan(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  args: string,
  createPlan: typeof createAutonomousPlan = createAutonomousPlan,
): Promise<void> {
  let parsed;
  let completed = false;
  pi.events.emit("ralphex:started", { name: "Ralphex plan" });
  try {
    parsed = parsePlanCommandArgs(args);
    const result = await createPlan(ctx, parsed.request, parsed.model, pi, parsed.defaultModel);
    const content = parsed.json
      ? JSON.stringify(autonomousPlanPayload(result))
      : formatAutonomousPlanResult(result);
    emitAutonomousPlanOutput(pi, ctx, content);
    completed = true;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const json = parsed?.json ?? commandTokensForJsonFallback(args);
    const content = json
      ? JSON.stringify({ status: "blocked", phase: "planning", reason })
      : `✗ Ralphex autonomous plan blocked\n\nPhase: planning\nReason: ${reason}`;
    emitAutonomousPlanOutput(pi, ctx, content);
  } finally {
    ctx.ui.setWidget("ralphex", undefined);
    pi.events.emit(completed ? "ralphex:completed" : "ralphex:failed", { name: "Ralphex plan" });
  }
}

function commandTokensForJsonFallback(args: string): boolean {
  return /(?:^|\s)--json(?:\s|$)/.test(args);
}

export async function startRalphexPlan(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  args: string,
) {
  const parsed = parsePlanCommandArgs(args);
  let request = parsed.request;
  if (!request) {
    request = (await ctx.ui.input("Ralphex plan", "What should the implementation plan cover?"))?.trim() ?? "";
    if (!request) {
      ctx.ui.notify("Ralphex plan creation cancelled", "warning");
      return;
    }
  }

  const root = parsed.model || parsed.defaultModel ? ctx.cwd : await repositoryRoot(ctx.cwd);
  const selected = await resolveRalphexModel(ctx, root, "plan", parsed.model, parsed.defaultModel);
  if (`${ctx.model?.provider}/${ctx.model?.id}` !== selected) {
    const slash = selected.indexOf("/");
    const candidate = ctx.modelRegistry.find(selected.slice(0, slash), selected.slice(slash + 1));
    if (!candidate || !(await pi.setModel(candidate))) throw new Error(`Planning model could not be selected: ${selected}`);
  }
  activeRalphexPlans.add(threadId(ctx));
  ctx.ui.notify("Starting /ralphex-plan", "info");
  await sendPrompt(pi, ctx, buildRalphexPlanPrompt(request));
}

export default function (pi: ExtensionAPI) {
  pi.on("agent_end", async (event, ctx) => {
    const assistantText = assistantTextFromAgentEnd(event) ?? "";
    const id = threadId(ctx);
    const ralphexDraft = extractRalphexDraft(assistantText);
    if (activeRalphexPlans.has(id) && ralphexDraft && ctx.hasUI) {
      const choice = await ctx.ui.select("Ralphex plan draft", [...RALPHEX_DRAFT_CHOICES]);
      if (choice === "Save plan") {
        try {
          const saved = await saveRalphexDraft(ctx.cwd, ralphexDraft);
          activeRalphexPlans.delete(id);
          ctx.ui.notify(
            saved.created
              ? `Plan saved to ${relative(ctx.cwd, saved.path)}`
              : `Matching plan already exists at ${relative(ctx.cwd, saved.path)}`,
            "info",
          );
        } catch (error) {
          ctx.ui.notify(`Failed to save plan: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
      } else if (choice === "Cancel") {
        activeRalphexPlans.delete(id);
        ctx.ui.notify("Ralphex plan creation cancelled", "warning");
      }
    }
  });

  pi.registerCommand("ralphex-plan", {
    description: "Create an implementation plan using the saved plan model; --default uses the current model; supports --model and --auto [--json]",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "ralphex-plan");
      if (/(?:^|\s)--auto(?:\s|$)/.test(args)) {
        await startAutonomousRalphexPlan(pi, ctx, args);
        return;
      }
      await startRalphexPlan(pi, ctx, args);
    },
  });
}
