# Ralphex workflows

Ralphex turns a task into a validated plan in `docs/plans/`, executes it task by task, and reviews the result with Claude. All commands below require the Ralphex extensions (`extensions/plan/index.ts` and `extensions/ralphex/index.ts`) to be enabled; see [configuration](configuration.md#load-only-the-modules-you-need).

## Model setup

Syntax: `/ralphex-models [--global|--project] [--plan provider/model] [--exec provider/model]`.

```text
/ralphex-models
/ralphex-models --global --plan openai-codex/gpt-5.6-sol --exec zai/glm-5.3-flash
/ralphex-models --project --exec zai/glm-5.3-flash
```

Separate saved models are used for planning and execution. Global defaults are stored without credentials in `${PI_CODING_AGENT_DIR:-~/.pi/agent}/ralphex.json`; trusted-project overrides live in `.pi/ralphex.json`. Missing or unauthenticated models stop before planning and never fall back silently.

## Plan creation

Syntax: `/ralphex-plan [request] [--default] [--model provider/model] [--auto [--json]]`.

```text
/ralphex-plan add response caching to the API client
```

Interactive planning selects the saved `planModel` (`--default` keeps the current Pi model; `--model provider/model` selects one explicitly; the flags are mutually exclusive), inspects the relevant project files, asks only material questions as plain text one at a time, and shows a complete Markdown draft with a **Save plan / Continue editing / Cancel** menu. **Save plan** writes `docs/plans/yyyy-MM-dd-<slug>.md` without another model turn; an identical existing plan is reused, while other filename collisions get a numeric suffix. The command does not use subagents, review the plan, implement it, or create commits or branches.

New drafts include `<!-- plan-slug: meaningful-english-name -->`: filenames and new execution branches use concise English kebab-case, while titles and bodies may stay in your language.

For unattended plan-only use, add `--auto`; scripts can request one stable JSON result and treat its `status` field as authoritative:

```bash
pi -p '/ralphex-plan --auto --json --model openai-codex/gpt-5.6-sol add response caching' > plan-result.json
PLAN=$(jq -r 'select(.status == "planned") | .plan' plan-result.json)
pi -p "/ralphex-exec --auto --model zai/glm-5.3-flash $PLAN"
```

Blocked planning returns `{"status":"blocked","phase":"planning","reason":"..."}` and creates no plan.

## Execution

Syntax: `/ralphex-exec <plan.md> [--default] [--auto] [--model provider/model]`.

```text
/ralphex-exec docs/plans/yyyy-MM-dd-feature.md
/ralphex-exec --auto --model zai/glm-5.3-flash docs/plans/yyyy-MM-dd-feature.md
/ralphex-exec --auto --engine opencode --model opencode/deepseek-v4.1-flash-free docs/plans/yyyy-MM-dd-feature.md
```

Execution defaults to the saved `execModel`; `--default` uses the current Pi model; `--model provider/model` overrides both (the two flags cannot be combined). Each task runs in a fresh Pi process, completes exactly one `### Task N:` section, runs the plan's validation steps (or the project's cheapest existing compile/analyze/typecheck/build check), marks its checkboxes, and creates one `feat: ...` commit containing code plus the updated plan. A build does not establish runtime behavior: applicable behavioral checks run when available, and unverified manual scenarios are reported as limitations.

A worker may amend its current task for a small, necessary, reversible dependency inside the accepted scope and records the reason under `## Execution Notes`; material ambiguities are asked interactively or stop unattended execution. Existing uncommitted changes other than the plan stop execution. The first task stores the pre-task HEAD in an invisible `ralphex-base` comment in the plan; review uses that exact baseline.

In a repository with no commits, a `chore: initial commit` baseline is created first (check `.gitignore` before running). On `main`, `master`, or `trunk`, interactive execution offers to continue directly, cancel, or create/switch to `feature/<plan-name>`; an existing generated branch is reused on resume. `--auto` treats the explicit unattended invocation as approval to create task commits on the current branch.

Without `--engine`, execution always runs a Pi worker. `--engine opencode` is supported only by direct autonomous `/ralphex-exec`: it requires `--auto` plus an explicit `--model opencode/<name>` that the OpenCode CLI resolves with its own authorization (Ralphex stores and passes no API key), probes `opencode --version` before starting, and refuses to run when the CLI is missing. `/ralphex-loop` and `/ralphex-review` reject `--engine`; free `opencode/<name>` models are reachable only through the OpenCode CLI, not Pi's direct model API.

Worker diagnostics preserve each attempt for 7 days in private `$TMPDIR/pi-toolkit-<uid>-worker-logs/attempt-*/` (mode `0700`, files `0600`) with best-effort secret redaction — inspect logs before sharing. Retention is configurable with `RALPHEX_WORKER_LOG_RETENTION_DAYS`. A watchdog terminates an idle worker after 10 minutes without stdout/stderr activity outside active tool calls (`RALPHEX_WORKER_IDLE_TIMEOUT_MS`, `0` disables; `RALPHEX_WORKER_TOOL_TIMEOUT_MS` caps a single tool call).

## Autonomous end-to-end

Syntax: `/ralphex-auto <request> [--plan-model provider/model] [--exec-model provider/model]`.

```text
/ralphex-auto add row separators to localhost:3000/claims/list
/ralphex-auto --plan-model openai-codex/gpt-5.6-sol --exec-model zai/glm-5.3-flash add row separators
```

`/ralphex-auto` plans and executes without questions, manual acceptance, Claude review, release, or push. One-run model overrides take precedence over project and global settings. The final report lists the models, implementation, validation, autonomous decisions, side effects, assumptions, limitations, and elapsed time; the checked plan remains in `docs/plans/` because review and completed-plan movement are intentionally skipped.

## Claude review

Syntax: `/ralphex-review [--release <pipeline>] [--id <value>]...` and `/ralphex-loop <plan.md> [--auto] [--release <pipeline>] [--id <value>]...`.

```text
/ralphex-review docs/plans/yyyy-MM-dd-feature.md
/ralphex-loop --auto yyyy-MM-dd-feature.md
```

Review is autonomous: the bundled read-only wrapper invokes the Claude Code CLI (`claude -p --permission-mode plan`, no session persistence, Chrome, or external MCP) against the complete diff from the `ralphex-base` baseline. A fresh Pi fixer validates every finding and fixes confirmed issues, and Claude reviews again — three normal fix iterations (committed as `fix: address code review findings`) plus one final critical/high-only attempt. Recommendations are never applied automatically; all severities are considered. On approval, the plan moves to `docs/plans/completed/`. Review never creates or switches branches, rebases, pushes, or merges.

The wrapper requires the Claude Code CLI (`claude --version`, `claude auth status`). Model and effort default to `opus` and `high`, overridden with `ASK_CLAUDE_MODEL` and `ASK_CLAUDE_EFFORT`.

`/ralphex-loop` runs execution and review as one workflow: it executes remaining task sections or skips straight to review when all tasks are checked; with no argument it selects active plans from `docs/plans/`. The final report includes task/review counts, validation status, and the completed plan path.

## Resuming after a failure

`/ralphex-loop` is resumable: a failure stops the current phase, preserves the working state, and reports the exact resume command. Execution gives ordinary worker failures one fresh retry that preserves valid uncommitted work from the interrupted attempt; structural blockers stop execution and keep the diff for inspection. Re-running `/ralphex-exec` on the same plan continues from the first unchecked task section, and an existing generated branch is reused.

## Optional CDT test release

After successful review, `/ralphex-review` and `/ralphex-loop` accept `--release test` with optional repeatable `--id` values:

```text
/ralphex-loop --auto --release test --id BTL-123 yyyy-MM-dd-feature.md
```

Ralphex verifies `cdt.yaml`, runs CDT pipeline preflight, rejects every production-like pipeline, starts `cdt agent-release` detached, and waits for its exact run ID for up to 90 minutes. Release failure or timeout does not undo a completed plan; afterwards, release changes are committed (`chore: release <version> [for IDs]`) and the current branch is pushed — a push failure is a warning, not a result change. Release is intentionally unsupported by `/ralphex-exec`: code must pass Claude review before distribution.
