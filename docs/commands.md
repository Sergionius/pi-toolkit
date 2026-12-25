# Command reference

Every user-facing command, prompt template, and skill in pi-toolkit, grouped by workflow. The live source of truth is the `/toolkit` palette inside Pi: it lists only the commands your configuration actually enables, under the invocation names Pi assigned (including numeric conflict suffixes such as `/btw:2`). This page documents the default names.

## Browsing commands

`/toolkit` and its alias `/help` open the same interactive palette. It is fully local: no model calls, no network requests, and no new dependencies.

- Type to filter results live, without confirmation. Search is case-insensitive, works with or without the leading slash, accepts several words, and matches names, aliases, descriptions, categories, and purpose keywords (English synonyms such as *undo*, *publish*, or *remind*).
- `↑` / `↓` navigate the list, `Enter` inserts the selected command into the editor, `Esc` closes. Insertion never executes the command, never sends a message, and never starts the model; when the syntax documents arguments, one trailing space is added for you to keep typing.
- Selecting a command never runs it automatically, and placeholder arguments, task ids, or side-effecting flags are never inserted.
- If the editor already contains a draft, replacing it requires your explicit confirmation; canceling the palette always leaves the editor untouched.
- Only pi-toolkit resources are shown: disabled modules, third-party commands with clashing names, and internal tools are filtered out. When Pi resolves a name conflict by assigning a numeric suffix, the palette shows and inserts that actual invocation name.
- The palette never caches: every opening rebuilds the list from Pi's current commands, so `/reload` and selective installs are reflected immediately.
- In print, RPC, and JSON modes the interactive palette cannot open; a compact command list is reported through the available notification channel instead (or the request ends quietly when no channel exists).
- Opening help is recorded as a usage event for `/insights`. Neither the search query nor the editor content is ever stored.

## Everyday work

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `later.ts` | `/later <delay\|HH:MM> <command or message>` | In-memory schedules; interactive UI is optional and tasks disappear on reload or session change. |
| `btw/` | `/btw [question]` | Independent side request; optional `PI_BTW_MODEL`; up to 20 in-memory dialogs; does not enter the main history. |
| `recap.ts` | `/recap [refresh\|status\|auto on\|auto off]` | Independent request with cache; automatic resume recap is off by default and needs no external service. |

### `/later`

Syntax: `/later <delay|HH:MM> <command or message> | /later list | /later cancel [<id|all>]`.

Without arguments it opens a task menu for creating, running, editing, rescheduling, or cancelling tasks. `/later cancel` opens a task picker, while `/later cancel all` remains an explicit immediate action. Also supports `/later list` and `/later at 15:01 check the build`.

`/later` is in-memory only: switching or forking sessions, shutdown, or `/reload` clears its tasks.

### `/btw`

Runs an independent request without waiting for or adding to the main agent queue. Esc only closes the overlay, Ctrl+C cancels the side request, and Ctrl+Y pastes the selected dialog into the editor without submitting it. Side dialogs stay in memory for the current session only (up to 20 dialogs and a bounded total size). Requires interactive mode; the answer never enters the main conversation.

### `/recap`

Displays a separate, concise summary and caches it until the active branch changes; `refresh` forces a new request, `status` shows whether automatic recap is on. Automatic recap is off by default and only runs after `/recap auto on`, when a resumed session has been inactive for at least 30 minutes. It never blocks the new user message.

## Code quality

| Resource | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `simplify` skill + `simplify.md` prompt | `/simplify [--check] [path]` | Uses the bundled skill and existing project checks; `--check` is read-only and no extra agent or provider is required. |
| `verify` skill + `verify.md` prompt | `/verify [scenario]` | Uses safe local project tools; reports `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`; it never fixes code or performs production actions. |
| `commit.ts` | `/commit` | Requires `PI_COMMIT_MODEL`; stages all changes and creates a local commit, but never pushes. |
| `duo.md` prompt | `/duo <task>` | Pi implements, Claude reviews via Orca; missing Orca or Claude is reported as a blocker. |
| `discuss.md` prompt | `/discuss <task>` | Read-only discussion; neither side changes code. |

### `/simplify`

Loads the bundled `simplify` skill. It analyzes the current task's staged, unstaged, and related new files by default; an explicit path narrows the scope. Normal mode makes only confirmed behavior-preserving edits and runs applicable existing checks. `--check` is strictly read-only and reports findings without changing files. It does not require Orca, Claude Code, or additional agents.

### `/verify`

Loads the bundled `verify` skill. It infers the changed behavior and project type, then exercises the safest available observable scenario in an isolated environment. Results are reported as `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`; successful compilation and unit tests alone are not treated as user-scenario evidence. Verification never fixes defects or performs production and other irreversible actions.

### `/commit`

Requires `PI_COMMIT_MODEL` (for example `zai/glm-5.3-flash`) and reports a configuration error when it is absent. Untracked files are listed in a warning before staging, and the command never pushes.

### `/duo`

```text
/duo fix the login error
```

Pi implements and tests the task, delegates read-only review of its changes to Claude through Orca, assesses the findings, fixes verified problems, and reruns relevant checks. Claude never edits files. For discussion without implementation, use `/discuss` instead.

### `/discuss`

```text
/discuss investigate ways to speed up list loading
```

Pi and Claude investigate the question independently, then exchange arguments through Orca for up to two read-only rounds. Pi reports the conclusion and any unresolved disagreement without implementing it.

Both collaboration prompts work in any Pi project with Orca and a configured Claude agent. They load Orca's `orchestration` skill and version-matched CLI guide instead of their own command reference; missing Orca or Claude is reported as a blocker, not silently replaced. Both require a task; an empty invocation starts nothing.

## Context and interface

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `context/` | `/context` | Local, approximate context-window estimate; no model request and no automatic `/compact`. |
| `focus.ts` | `/focus [on\|off\|status]` | Public TUI controls collapse tool output and show work stats; standard tool rows cannot always be hidden. |

### `/context`

Reads Pi's public context-usage estimate and the active compaction-aware transcript locally. The category breakdown is approximate, may contain an unallocated portion, and shows unknown rather than zero after compaction until Pi reports fresh usage. It never calls a model, runs `/compact`, or prints full tool output.

### `/focus`

Uses only public TUI controls to collapse tool output and show read/changed file counts, active tools, elapsed time, and line deltas when Pi supplies explicit reliable data. `/focus on`, `/focus off`, and `/focus status` control it explicitly; settings are restored from the saved TUI state.

## Delivery

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `ship/` | `/ship [push\|pr [--test] [ids...] [--pipeline name]\|test [ids...] [--pipeline name]]` | Uses Git and optional `cdt.yaml`; no `gh`, `glab`, REST API, token, or production pipeline is required. |
| `pi-fleet.ts` | `/fleet [team \| lock <paths> \| release [all\|paths] \| msg <to> <text> \| auto on\|off \| debug on\|off]` | Coordinates sessions and file ownership; requires only the Pi runtime and does not replace Pi's renderer. |

### `/ship`

Previews staged, unstaged, and untracked files before confirmation, pushes the current branch with `/ship push`, and pushes plus generates (but never creates or verifies) a GitHub/GitLab PR/MR preparation link with `/ship pr`.

Delivery boundaries are intentionally explicit: `/ship push` previews and confirms a normal push of the current branch; `/ship pr` performs that delivery and prints a sanitized comparison or MR preparation URL. Optional CDT test builds are available only when the project has `cdt.yaml`: use `/ship test [task-id ...] [--pipeline name]`, or combine them with `/ship pr --test [task-id ...] [--pipeline name]`. CDT inspection rejects production-like and ambiguous pipelines, shows platforms, version/artifact destinations, and Git effects before confirmation, and does not add toolkit Git operations to test-only runs. Combined delivery refuses unknown custom Git effects and avoids duplicate commit/push actions already declared by a successful pipeline. A running or failed CDT release stops Git continuation and reports its `runId` when available.

`/ship` refuses detached or in-progress Git states, force pushes, ambiguous remotes without a choice, and changes made after preview; unknown platforms are reported without an invented link.

### `/fleet`

Coordinates Pi agents: `/fleet team` shows the team, `/fleet lock <paths>` and `/fleet release [all|paths]` manage file ownership, `/fleet msg <to> <text>` sends messages, and `auto on|off` / `debug on|off` toggle modes. Rewind and Ship recheck Fleet ownership before changing files.

## Analytics and recovery

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `insights/` | `/insights [on\|off\|clear\|<period>] [--all] [--project <path>]` | Local privacy-preserving metadata and offline HTML; collection is optional and no external provider is required. |
| `rewind/` | `/rewind [on\|off\|list\|clear]`, `/rewind preview [id]`, `/rewind restore <id>`, `/rewind undo [id]` | Private checkpoints outside the repository; restores only supported file changes and Pi dialog navigation. |

### `/insights`

`/insights [7d|30d|Nd]` reads saved sessions through Pi's public SessionManager APIs, aggregates only the selected active branches, and writes a standalone HTML report under the private Pi data directory (`$PI_CODING_AGENT_DIR/pi-toolkit/insights/reports/`, or `~/.pi/agent/...`); it never writes inside the project. The report has inline CSS only, makes no network requests, and shows activity, models, projects, tokens, cost, confirmed command/tool/skill events, transparent rule-based recommendations, and source/coverage limits. It optionally reads only the `rule` field from the current project's `.pi/feedback-memory/memory.json`; it does not modify that file or include evidence, original messages, credentials, or raw logs. It supports `--project <path>` or `--all`.

It also reads minimal confirmed toolkit usage events when collection is enabled; command names mentioned in text, installed extensions, and file modification times are not counted as calls. Use `/insights on|off|clear`: metadata is local, argument-free, retained for 90 days, and may be incomplete for damaged sessions or uninstrumented commands. `/insights clear` removes collected usage metadata and generated reports; `/insights off` stops future collection without deleting existing data.

Costs are shown only when session usage contains a reported value; zero and unknown remain distinct.

### `/rewind`

Creates private checkpoints outside the repository at each user-task boundary. With no arguments it lists user tasks on the active branch, labels fully protected, partially protected, and dialog-only points, and offers restore code and dialog, code only, dialog only, preview, or cancel. `/rewind list` prints saved checkpoints, `/rewind preview [id]` shows what a restoration would change, `/rewind restore <id>` restores files, and `/rewind undo [id]` compensates. `/rewind status`, `/rewind on`, `/rewind off`, and `/rewind clear` manage collection.

Dialog restoration uses Pi's public `navigateTree()` to move to the state before the selected user message; it never edits JSONL, deletes branches, or submits returned messages. File restoration requires a complete checkpoint, rechecks conflicts and Fleet ownership, and creates an undo checkpoint. Combined restoration preflights both sides and, if navigation fails after files changed, reports the explicit undo path. The menu is unavailable while Pi is responding, has queued work, or another rewind is running; cancellation leaves files and conversation position unchanged.

It records only files touched by successful standard `edit` and `write` tool calls; repeated writes retain the first original and latest confirmed state. Bash and unknown potentially mutating tools make a checkpoint incomplete rather than attributing a Git diff. External services, databases, operating-system state, Git index/history, user stashes, symlinks, secrets, files outside the worktree, and oversized or otherwise unsupported files are never promised as restorable; incomplete points are labeled and cannot be treated as a safe full rollback.

Checkpoint failures never fail the agent task, but are reported as missing protection. Checkpoints are session- and branch-associated, and switching, forking, or tree navigation closes the active task.

## Accounts and usage

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `codex-status.ts` | `/codex-status` (alias `/codex-usage`) | Local queries only; shows Codex ChatGPT usage and rate-limit status. |
| `codex-status.ts` | `/codex-reset-limit` (alias `/codex-reset`) | Spends one Codex fast reset credit; never retried automatically. |
| `codex-accounts.ts` | `/codex-account-save <name>`, `/codex-account-list`, `/codex-account-current`, `/codex-account-switch <name>`, `/codex-account-remove <name>` | Multiple local Codex profiles; see [configuration](configuration.md#multiple-codex-accounts). |
| `zai-status.ts` | `/zai-usage` | Shows the Z.ai GLM Coding Plan quota. |

`/codex-reset-limit` is never retried automatically because a timeout may still have consumed the credit.

## Tools and diagnostics

| Extension | Syntax | State, dependencies, and limits |
| --- | --- | --- |
| `toolkit.ts` | `/toolkit [query]`, `/help [query]` | Interactive local palette; see [Browsing commands](#browsing-commands). |
| `toolkit.ts` | `/pi-toolkit-doctor` | Checks Codex profile state and `FIGMA_TOKEN`; read-only. |
| `figma-to-css` skill | `/skill:figma-to-css` | Needs the `figma_get_screen_context` tool, so `FIGMA_TOKEN` must be set. |

`/pi-toolkit-doctor` reports how many Codex profiles are saved and whether the current credential matches one of them, plus whether `FIGMA_TOKEN` is set. It is read-only and safe to run at any time.

Figma exports cache in the private toolkit directory (`~/.pi/agent/cache/figma/` or `PI_CODING_AGENT_DIR`), never in the working repository, and the last good generation stays readable if a refresh fails.

## Skills

- `backlog` — Git-backed deferred-work list in each project's `docs/backlog/<slug>.md` (adapted from [cc-thingz](https://github.com/umputun/cc-thingz), MIT). Use `/skill:backlog [slug|--all]`; an optional `priority: p0 | p1 | p2` frontmatter field records known urgency. Cancelling the `backlog_choice` menu makes no changes; the skill does not fix items or commit without your authorization. Git is required.
- `simplify` — scoped, behavior-preserving review and simplification of changed code; invoke with `/skill:simplify` or through `/simplify [--check] [path]`.
- `verify` — safe, evidence-based checks of observable application behavior; invoke with `/skill:verify` or through `/verify [scenario]`.
- `figma-to-css` — workflow for implementing screens from Figma.

## Boundaries and data storage

All stateful features are local to the current Pi/project context: `/later` and `/btw` keep bounded in-memory state, `/recap` caches by session context, `/focus` restores its saved TUI settings, `/insights` stores minimal local metadata, and `/rewind` stores private checkpoints. Commands that need a model use the current model unless their documented environment variable or workflow configuration selects one explicitly. Missing optional UI, CDT, Orca, or external project tooling is reported as unavailable rather than replaced silently.

Insights reports and usage metadata live under the private Pi data directory, never in the project tree. Rewind checkpoint metadata and content blobs use a separate private, repository/worktree-keyed Pi directory; retention limits and `/rewind clear` remove old checkpoints, while `/rewind off` stops new snapshots without deleting existing ones.

Never commit: `auth.json`, `codex-accounts.json`, account-switch backups, or provider tokens; Pi sessions, goals, trust decisions, or model state; `.env` files; the generated Figma cache; machine-specific backup files.

Ralphex commits only within its own workflow, pushes only after an explicit CDT test release, and never rebases, merges, or applies review recommendations automatically; `--auto` means unattended approval for exactly the invoked workflow and nothing more. See [Ralphex workflows](ralphex.md) and [Security](../SECURITY.md) for the full trust model.
