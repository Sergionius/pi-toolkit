# pi-toolkit

[Pi](https://pi.dev) package with modular extensions, prompt templates, and skills: Ralphex planning, execution, and Claude review; implementation and discussion prompts; usage dashboards; and everyday quality-of-life commands. The optional Flutter integration lives separately in [Flutter Agent Refresh](https://github.com/Sergionius/flutter-agent-refresh); tax push/reply lives in [`Sergionius/tax`](https://github.com/Sergionius/tax).

## Install and quick start

```bash
pi install npm:@sergionius/pi-toolkit
# or: pi install git:github.com/Sergionius/pi-toolkit
```

Requires Pi, Node.js 22.19 or newer, and Git (for the Git source). Only install a package whose source you trust: installing a Pi package executes its extension code. Run `/reload` after installing, then try:

```text
/commit                                       # local Conventional Commit, never pushes
/context                                      # local context-window usage estimate
/focus                                        # toggle compact tool output and work stats
/insights                                     # local usage summary for the last 7 days
/rewind status                                # inspect automatic local checkpoints
/ship                                         # safely choose push or PR/MR-link delivery
/ralphex-plan add retries to the upload job   # conversational plan in docs/plans/
/duo fix the login error                      # Pi implements, Claude reviews via Orca
/pi-toolkit-doctor                            # check what the toolkit installed
```

## Capabilities

The commands are grouped by workflow so each extension can still be enabled independently.

### Everyday work

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `later.ts` | `/later`, `/later list`, `/later cancel [<id>\|all]` | In-memory schedules; interactive UI is optional and tasks disappear on reload or session change. |
| `btw/` | `/btw [question]` | Independent side request; optional `PI_BTW_MODEL`; up to 20 in-memory dialogs; does not enter the main history. |
| `recap.ts` | `/recap [refresh\|auto on\|auto off\|status]` | Independent request with cache; automatic resume recap is off by default and needs no external service. |

### Code quality

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `simplify` skill | `/simplify [--check] [path]` | Uses the bundled skill and existing project checks; `--check` is read-only and no extra agent or provider is required. |
| `verify` skill | `/verify [scenario]` | Uses safe local project tools; reports `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`; it never fixes code or performs production actions. |
| `commit.ts` | `/commit` | Requires `PI_COMMIT_MODEL`; stages all changes and creates a local commit, but never pushes. |

### Context and interface

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `context/` | `/context` | Local, approximate context-window estimate; no model request and no automatic `/compact`. |
| `focus.ts` | `/focus [on\|off\|status]` | Public TUI controls collapse tool output and show work stats; standard tool rows cannot always be hidden. |
| `pi-fleet.ts` | `/fleet ...` and Fleet tools | Coordinates sessions and file ownership; requires only the Pi runtime and does not replace Pi's renderer. |

### Delivery

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `ship/` | `/ship`, `/ship push`, `/ship pr`, `/ship test [task-id ...] [--pipeline name]`, `/ship pr --test ...` | Uses Git and optional `cdt.yaml`; no `gh`, `glab`, REST API, token, or production pipeline is required. |
| `plan/`, `ralphex/` | `/ralphex-plan`, `/ralphex-exec`, `/ralphex-auto`, `/ralphex-review`, `/ralphex-loop`, `/ralphex-models` | Planning and review workflows are optional; Ralphex release flows have their own CDT and Claude/Orca prerequisites. |

### Analytics and recovery

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `insights/` | `/insights [7d\|30d\|Nd] [--project <path>\|--all]`, `/insights on\|off\|clear` | Local privacy-preserving metadata and offline HTML; collection is optional and no external provider is required. |
| `rewind/` | `/rewind`, `/rewind status`, `/rewind on\|off\|list\|clear`, `/rewind preview`, `/rewind restore <id>`, `/rewind undo` | Private checkpoints outside the repository; restores only supported file changes and Pi dialog navigation. |

### Other toolkit modules

`backlog-choice.ts` provides `backlog_choice`; `codex-accounts.ts`, `codex-status.ts`, `zai-status.ts`, `figma-context.ts`, `orca-ralphex-status.ts`, and `toolkit.ts` provide their existing account, quota, Figma, Ralphex-status, and diagnostics commands/tools. They remain independently selectable through the package configuration.

### Compact command reference

```text
/later                         # open the in-memory task menu
/btw explain this error        # ask a side question without queueing the main agent
/recap refresh                 # refresh the separate cached recap
/simplify --check src/file.ts  # inspect only; do not edit
/verify login flow             # run a safe observable scenario
/context                      # show approximate local context usage
/focus on                     # collapse tool output and show work statistics
/commit                       # create a local commit; never push
/ship push                    # preview, confirm, and push the current branch
/ship pr                      # push and print a PR/MR preparation link
/ship test TASK-1 --pipeline qa
/ship pr --test TASK-1       # optional CDT test plus delivery flow
/insights 30d --project .    # generate a local offline report
/rewind preview               # preview a supported checkpoint restoration
/rewind restore <id>          # restore files after conflict checks and confirmation
```

All stateful features are local to the current Pi/project context: `/later` and `/btw` keep bounded in-memory state, `/recap` caches by session context, `/focus` restores its saved TUI settings, `/insights` stores minimal local metadata, and `/rewind` stores private checkpoints. Commands that need a model use the current model unless their documented environment variable or workflow configuration selects one explicitly. Missing optional UI, CDT, Orca, or external project tooling is reported as unavailable rather than replaced silently.

Delivery boundaries are intentionally explicit: `/commit` stages changes and creates only a local commit; `/ship push` previews and confirms a normal push of the current branch; `/ship pr` performs that delivery and prints a sanitized GitHub/GitLab comparison or MR preparation URL, but does not create or verify a PR/MR. `/ship test` runs only a selected non-production CDT test pipeline and does not add toolkit Git operations. `/ship pr --test` combines the test pipeline with delivery only when CDT's inspected Git effects are known and separately confirmed; it refuses unknown effects and avoids duplicate actions already performed by CDT.

## Prompts

`/simplify [--check] [path]` loads the bundled `simplify` skill. It analyzes the current task's staged, unstaged, and related new files by default; an explicit path narrows the scope. Normal mode makes only confirmed behavior-preserving edits and runs applicable existing checks. `--check` is strictly read-only and reports findings without changing files. It does not require Orca, Claude Code, or additional agents.

`/verify [scenario]` loads the bundled `verify` skill. It infers the changed behavior and project type, then exercises the safest available observable scenario in an isolated environment. Results are reported as `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`; successful compilation and unit tests alone are not treated as user-scenario evidence. Verification never fixes defects or performs production and other irreversible actions.

Both collaboration prompts work in any Pi project with Orca and a configured Claude agent. They load Orca's `orchestration` skill and version-matched CLI guide instead of their own command reference; missing Orca or Claude is reported as a blocker, not silently replaced. Both require a task; an empty invocation starts nothing.

### `/duo` — implement and review

```text
/duo fix the login error
```

Pi implements and tests the task, delegates read-only review of its changes to Claude through Orca, assesses the findings, fixes verified problems, and reruns relevant checks. Claude never edits files. For discussion without implementation, use `/discuss` instead.

### `/discuss` — analysis and argument exchange

```text
/discuss investigate ways to speed up list loading
```

Pi and Claude investigate the question independently, then exchange arguments through Orca for up to two read-only rounds. Pi reports the conclusion and any unresolved disagreement without implementing it.

## Skills

- `backlog` — Git-backed deferred-work list in each project's `docs/backlog/<slug>.md` (adapted from [cc-thingz](https://github.com/umputun/cc-thingz), MIT). Use `/skill:backlog [slug|--all]`; an optional `priority: p0 | p1 | p2` frontmatter field records known urgency. Cancelling the `backlog_choice` menu makes no changes; the skill does not fix items or commit without your authorization. Git is required.
- `simplify` — scoped, behavior-preserving review and simplification of changed code; used by `/simplify [--check] [path]`.
- `verify` — safe, evidence-based checks of observable application behavior; used by `/verify [scenario]`.
- `figma-to-css` — workflow for implementing screens from Figma.

## Load only what you need

The default installation loads all toolkit resources. To load fewer, replace the **existing** pi-toolkit entry in `~/.pi/agent/settings.json` with the object in [`config/package-selection.example.json`](config/package-selection.example.json) (keep your installed `source` value; never add a second pi-toolkit entry). The example loads only `/commit`, `/later`, and `backlog_choice`; add exact paths to opt in:

| Workflow | Add these paths |
| --- | --- |
| Ralphex planning and execution | `+extensions/plan/index.ts`, `+extensions/ralphex/index.ts` |
| Simplify changed code | enable the `simplify` skill and `simplify.md` prompt |
| Figma context | `+extensions/figma-context.ts` |
| Codex accounts | `+extensions/codex-accounts.ts` |
| Codex usage | `+extensions/codex-status.ts` |
| Z.ai usage | `+extensions/zai-status.ts` |
| Orca Ralphex status | `+extensions/orca-ralphex-status.ts` |
| Fleet coordination | `+extensions/pi-fleet.ts` |
| Independent side questions | `+extensions/btw/index.ts` |
| Context recap | `+extensions/recap.ts` |
| Context usage | `+extensions/context/index.ts` |
| Compact work view | `+extensions/focus.ts` |
| Local usage insights | `+extensions/insights/index.ts` |
| Automatic rewind checkpoints | `+extensions/rewind/index.ts` |
| Verify application behavior | enable the `verify` skill and `verify.md` prompt |
| Toolkit doctor | `+extensions/toolkit.ts` |

`pi config` provides an interactive alternative for enabling individual resources. Run `/reload` after changing settings and check that only the chosen commands are available. This filters **what Pi loads**, not what `pi install` downloads. Skills and prompts are filtered separately with the package entry's `skills` and `prompts` fields; for example, `"skills": []` and `"prompts": []` disable all toolkit skills and prompts.

## Ralphex

Ralphex turns a task into a validated plan in `docs/plans/`, executes it task by task, and reviews the result with Claude.

### Model setup

```text
/ralphex-models
/ralphex-models --global --plan openai-codex/gpt-5.6-sol --exec zai/glm-5.3-flash
/ralphex-models --project --exec zai/glm-5.3-flash
```

Separate saved models are used for planning and execution. Global defaults are stored without credentials in `${PI_CODING_AGENT_DIR:-~/.pi/agent}/ralphex.json`; trusted-project overrides live in `.pi/ralphex.json`. Missing or unauthenticated models stop before planning and never fall back silently.

### Plan creation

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

### Execution

```text
/ralphex-exec docs/plans/yyyy-MM-dd-feature.md
/ralphex-exec --auto --model zai/glm-5.3-flash docs/plans/yyyy-MM-dd-feature.md
/ralphex-exec --auto --engine opencode --model opencode/deepseek-v4.1-flash-free docs/plans/yyyy-MM-dd-feature.md
```

Execution defaults to the saved `execModel`; `--default` uses the current Pi model; `--model provider/model` overrides both (the two flags cannot be combined). Each task runs in a fresh Pi process, completes exactly one `### Task N:` section, runs the plan's validation steps (or the project's cheapest existing compile/analyze/typecheck/build check), marks its checkboxes, and creates one `feat: ...` commit containing code plus the updated plan. A build does not establish runtime behavior: applicable behavioral checks run when available, and unverified manual scenarios are reported as limitations.

A worker may amend its current task for a small, necessary, reversible dependency inside the accepted scope and records the reason under `## Execution Notes`; material ambiguities are asked interactively or stop unattended execution. Ordinary failures get one fresh retry that preserves valid uncommitted work; structural blockers stop execution and preserve the diff. Existing uncommitted changes other than the plan stop execution. The first task stores the pre-task HEAD in an invisible `ralphex-base` comment in the plan; review uses that exact baseline.

In a repository with no commits, a `chore: initial commit` baseline is created first (check `.gitignore` before running). On `main`, `master`, or `trunk`, interactive execution offers to continue directly, cancel, or create/switch to `feature/<plan-name>`; an existing generated branch is reused on resume. `--auto` treats the explicit unattended invocation as approval to create task commits on the current branch.

Without `--engine`, execution always runs a Pi worker. `--engine opencode` is supported only by direct autonomous `/ralphex-exec`: it requires `--auto` plus an explicit `--model opencode/<name>` that the OpenCode CLI resolves with its own authorization (Ralphex stores and passes no API key), probes `opencode --version` before starting, and refuses to run when the CLI is missing. `/ralphex-loop` and `/ralphex-review` reject `--engine`; free `opencode/<name>` models are reachable only through the OpenCode CLI, not Pi's direct model API.

Worker diagnostics preserve each attempt for 7 days in private `$TMPDIR/pi-toolkit-<uid>-worker-logs/attempt-*/` (mode `0700`, files `0600`) with best-effort secret redaction — inspect logs before sharing. Retention is configurable with `RALPHEX_WORKER_LOG_RETENTION_DAYS`. A watchdog terminates an idle worker after 10 minutes without stdout/stderr activity outside active tool calls (`RALPHEX_WORKER_IDLE_TIMEOUT_MS`, `0` disables; `RALPHEX_WORKER_TOOL_TIMEOUT_MS` caps a single tool call).

### Autonomous end-to-end

```text
/ralphex-auto add row separators to localhost:3000/claims/list
/ralphex-auto --plan-model openai-codex/gpt-5.6-sol --exec-model zai/glm-5.3-flash add row separators
```

`/ralphex-auto` plans and executes without questions, manual acceptance, Claude review, release, or push. One-run model overrides take precedence over project and global settings. The final report lists the models, implementation, validation, autonomous decisions, side effects, assumptions, limitations, and elapsed time; the checked plan remains in `docs/plans/` because review and completed-plan movement are intentionally skipped.

### Claude review

```text
/ralphex-review docs/plans/yyyy-MM-dd-feature.md
/ralphex-loop --auto yyyy-MM-dd-feature.md
```

Review is autonomous: the bundled read-only wrapper invokes the Claude Code CLI (`claude -p --permission-mode plan`, no session persistence, Chrome, or external MCP) against the complete diff from the `ralphex-base` baseline. A fresh Pi fixer validates every finding and fixes confirmed issues, and Claude reviews again — three normal fix iterations (committed as `fix: address code review findings`) plus one final critical/high-only attempt. Recommendations are never applied automatically; all severities are considered. On approval, the plan moves to `docs/plans/completed/`. Review never creates or switches branches, rebases, pushes, or merges.

The wrapper requires the Claude Code CLI (`claude --version`, `claude auth status`). Model and effort default to `opus` and `high`, overridden with `ASK_CLAUDE_MODEL` and `ASK_CLAUDE_EFFORT`.

`/ralphex-loop` runs execution and review as one resumable workflow: it executes remaining task sections or skips straight to review when all tasks are checked; with no argument it selects active plans from `docs/plans/`. A failure stops the current phase, preserves the working state, and reports the exact resume command; the final report includes task/review counts, validation status, and the completed plan path.

### Optional CDT test release

After successful review, `/ralphex-review` and `/ralphex-loop` accept `--release test` with optional repeatable `--id` values:

```text
/ralphex-loop --auto --release test --id BTL-123 yyyy-MM-dd-feature.md
```

Ralphex verifies `cdt.yaml`, runs CDT pipeline preflight, rejects every production-like pipeline, starts `cdt agent-release` detached, and waits for its exact run ID for up to 90 minutes. Release failure or timeout does not undo a completed plan; afterwards, release changes are committed (`chore: release <version> [for IDs]`) and the current branch is pushed — a push failure is a warning, not a result change. Release is intentionally unsupported by `/ralphex-exec`: code must pass Claude review before distribution.

## Multiple Codex accounts

Pi stores one `openai-codex` credential at a time; the toolkit keeps multiple local profiles and switches the active credential atomically without putting tokens in Git:

```text
/codex-account-save primary
/logout
/login
/codex-account-save secondary
/codex-account-switch secondary
```

`/codex-account-switch` backs up `auth.json` to `auth.json.codex-switch.bak`, replaces only the `openai-codex` entry, and exits Pi; resume the same project with `pi -c`. Profiles live in `${PI_CODING_AGENT_DIR:-~/.pi/agent}/codex-accounts.json` (mode `0600`, directory `0700`); neither file is part of any repository. Recovery after an interrupted switch: copy the `.bak` back over `auth.json`, `chmod 600`, restart Pi. Profile names may contain only letters, digits, `_`, and `-`.

## Configuration

Environment variables (values are never stored in this repository):

| Variable | Purpose |
| --- | --- |
| `FIGMA_TOKEN` | Figma API access for `figma_get_screen_context` |
| `PI_COMMIT_MODEL` | Required `provider/model` for `/commit`, e.g. `zai/glm-5.3-flash`; `/commit` reports a configuration error when it is absent |
| `PI_BTW_MODEL` | Optional `provider/model` used for `/btw` side requests; unset uses the current model |
| `PI_RECAP_MODEL` | Optional `provider/model` used for `/recap` side requests; unset uses the current model |
| `PI_CODEX_USER_AGENT` | Override the pinned Codex CLI user agent used by the ChatGPT bridge |
| `ASK_CLAUDE_MODEL`, `ASK_CLAUDE_EFFORT` | Ralphex review model and effort, default `opus` / `high` |
| `RALPHEX_WORKER_IDLE_TIMEOUT_MS` | Worker watchdog, default 10 minutes (`0` disables) |
| `RALPHEX_WORKER_TOOL_TIMEOUT_MS` | Maximum single tool duration, default unlimited |
| `RALPHEX_WORKER_LOG_RETENTION_DAYS` | Worker diagnostic retention, default 7 |

`config/settings.example.json` documents sanitized defaults and is never copied over the active Pi settings automatically.

Command boundaries worth knowing: `/later` without arguments opens a task menu for creating, running, editing, rescheduling, or cancelling tasks; `/later cancel` opens a task picker, while `/later cancel all` remains an explicit immediate action. `/btw` runs an independent request without waiting for or adding to the main agent queue; Esc only closes the overlay, Ctrl+C cancels the side request, and Ctrl+Y pastes the selected dialog into the editor without submitting it. Side dialogs stay in memory for the current session only (up to 20 dialogs and a bounded total size). `/recap` displays a separate, concise summary and caches it until the active branch changes; `refresh` forces a new request. Automatic recap is off by default and only runs after `/recap auto on`, when a resumed session has been inactive for at least 30 minutes. It never blocks the new user message. `/context` reads Pi's public context-usage estimate and the active compaction-aware transcript locally; its category breakdown is approximate, may contain an unallocated portion, and shows unknown rather than zero after compaction until Pi reports fresh usage. `/insights [7d|30d|Nd]` reads saved sessions through Pi's public SessionManager APIs, aggregates only the selected active branches, and writes a standalone HTML report under the private Pi data directory (`$PI_CODING_AGENT_DIR/pi-toolkit/insights/reports/`, or `~/.pi/agent/...`); it never writes inside the project. The report has inline CSS only, makes no network requests, and shows activity, models, projects, tokens, cost, confirmed command/tool/skill events, transparent rule-based recommendations, and source/coverage limits. It optionally reads only the `rule` field from the current project's `.pi/feedback-memory/memory.json`; it does not modify that file or include evidence, original messages, credentials, or raw logs. It supports `--project <path>` or `--all`. It also reads minimal confirmed toolkit usage events when collection is enabled; command names mentioned in text, installed extensions, and file modification times are not counted as calls. Use `/insights on|off|clear`; metadata is local, argument-free, retained for 90 days, and may be incomplete for damaged sessions or uninstrumented commands. `/insights clear` removes collected usage metadata and generated reports; `/insights off` stops future collection without deleting existing data.

Insights reports and usage metadata live under the private Pi data directory, never in the project tree. Rewind checkpoint metadata and content blobs use a separate private, repository/worktree-keyed Pi directory; retention limits and `/rewind clear` remove old checkpoints, while `/rewind off` stops new snapshots without deleting existing ones. Costs are shown only when session usage contains a reported value; zero and unknown remain distinct. It never calls a model, runs `/compact`, or prints full tool output. The command reports the generated path and suggests opening it locally without launching an external application. `/focus` uses only public TUI controls to collapse tool output and show read/changed file counts, active tools, elapsed time, and line deltas when Pi supplies explicit reliable data. `/rewind` creates private checkpoints outside the repository at each user-task boundary. With no arguments it lists user tasks on the active branch, labels fully protected, partially protected, and dialog-only points, and offers restore code and dialog, code only, dialog only, preview, or cancel. Dialog restoration uses Pi's public `navigateTree()` to move to the state before the selected user message; it never edits JSONL, deletes branches, or submits returned messages. File restoration requires a complete checkpoint, rechecks conflicts and Fleet ownership, and creates an undo checkpoint. Combined restoration preflights both sides and, if navigation fails after files changed, reports the explicit undo path. The menu is unavailable while Pi is responding, has queued work, or another rewind is running; cancellation leaves files and conversation position unchanged. It records only files touched by successful standard `edit` and `write` tool calls; repeated writes retain the first original and latest confirmed state. Bash and unknown potentially mutating tools make a checkpoint incomplete rather than attributing a Git diff. External services, databases, operating-system state, Git index/history, user stashes, symlinks, secrets, files outside the worktree, and oversized or otherwise unsupported files are never promised as restorable; incomplete points are labeled and cannot be treated as a safe full rollback. `/rewind status`, `/rewind on`, `/rewind off`, `/rewind list`, and `/rewind clear` manage collection. Checkpoint failures never fail the agent task, but are reported as missing protection. Checkpoints are session- and branch-associated, and switching, forking, or tree navigation closes the active task. It does not replace Pi's renderer, hide errors, prompts, user messages, or final answers; standard tool rows may remain visible because the public API exposes expansion control rather than arbitrary row filtering. `/ship` previews staged, unstaged, and untracked files before confirmation, can push the current branch with `/ship push`, and can push plus generate (but never create or verify) a GitHub/GitLab PR/MR preparation link with `/ship pr`. Optional CDT test builds are available only when the project has `cdt.yaml`: use `/ship test [task-id ...] [--pipeline name]`, or combine them with `/ship pr --test [task-id ...] [--pipeline name]`. CDT inspection rejects production-like and ambiguous pipelines, shows platforms, version/artifact destinations, and Git effects before confirmation, and does not add toolkit Git operations to test-only runs. Combined delivery refuses unknown custom Git effects and avoids duplicate commit/push actions already declared by a successful pipeline. A running or failed CDT release stops Git continuation and reports its `runId` when available. It refuses detached or in-progress Git states, force pushes, ambiguous remotes without a choice, and changes made after preview; unknown platforms are reported without an invented link. `/commit` lists untracked files in a warning before staging and never pushes; a Codex reset-credit request (`/codex-reset-limit`) is never retried automatically because a timeout may still have consumed the credit; Figma exports cache in the private toolkit directory (`~/.pi/agent/cache/figma/` or `PI_CODING_AGENT_DIR`), never in the working repository, and the last good generation stays readable if a refresh fails; `/later` is in-memory only — switching or forking sessions, shutdown, or `/reload` clears its tasks.

## Update and uninstall

```bash
pi update --extensions
pi remove npm:@sergionius/pi-toolkit   # or, for a Git installation: pi remove git:github.com/Sergionius/pi-toolkit
```

Run `/reload` after either. Update the Flutter bridge separately with `pi update git:github.com/Sergionius/flutter-agent-refresh`.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks, and pull request guidelines; report vulnerabilities as described in [SECURITY.md](SECURITY.md).

```bash
npm ci
npm test
npm audit --omit=dev
```

Tests load every toolkit extension, check command registration, exercise local commit behavior, and verify the Claude wrapper with a mock CLI. Flutter bridge and handshake tests live in the separate Flutter repository.

## Security boundaries

Never commit: `auth.json`, `codex-accounts.json`, account-switch backups, or provider tokens; Pi sessions, goals, trust decisions, or model state; `.env` files; the generated Figma cache; machine-specific backup files.

Ralphex commits only within its own workflow, pushes only after an explicit CDT test release, and never rebases, merges, or applies review recommendations automatically. `--auto` means unattended approval for exactly the invoked workflow and nothing more.
