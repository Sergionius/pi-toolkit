# pi-toolkit

Modular [Pi](https://pi.dev) package for everyday coding work: quality-of-life commands, code-quality prompts, safe Git delivery, planning and execution with Ralphex, local usage analytics, and protected checkpoints. Every extension loads independently, so you can enable only the workflows you use. The optional Flutter integration lives separately in [Flutter Agent Refresh](https://github.com/Sergionius/flutter-agent-refresh); tax push/reply lives in [`Sergionius/tax`](https://github.com/Sergionius/tax).

## Install

```bash
pi install npm:@sergionius/pi-toolkit
# or: pi install git:github.com/Sergionius/pi-toolkit
```

Requires Pi, Node.js 22.19 or newer, and Git (for the Git source). Installing a Pi package executes its extension code — only install a package whose source you trust. Run `/reload` after installing or updating.

For development, install dependencies with `npm ci`, then run `npm run check` for strict typechecking, linting, and the full test suite. See [Contributing](CONTRIBUTING.md) for local checks and running an individual test.

## Find a command

Run `/toolkit` (or its alias `/help`) inside Pi: it opens a searchable, grouped palette of every pi-toolkit command your configuration currently enables. Type what you want to do — knowing the exact command name is not required:

```text
/toolkit            # browse all available commands
/help review        # find review-related commands
/toolkit rewind     # jump straight to checkpoint restore
/help publish       # "publish" is a synonym for /ship
```

Selecting a command only inserts it into the editor for you to review and run — nothing is executed automatically. The palette is fully local: no model calls, no network requests, no extra dependencies.

## Everyday commands

| Command | What it does |
| --- | --- |
| `/commit` | Stage all changes and create a local Conventional Commit; never pushes |
| `/ship` | Preview and push the current branch, or get a PR/MR preparation link |
| `/simplify [path]` | Simplify changed code without changing behavior (`--check` is read-only) |
| `/verify [scenario]` | Check real application behavior; reports `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN` |
| `/duo <task>` | Pi implements the task, Claude reviews the diff via Orca |
| `/discuss <task>` | Read-only analysis and argument exchange between Pi and Claude |
| `/later <time> <task>` | Run a command or message after a delay or at a set time |
| `/rewind` | Browse protected checkpoints; restore files or conversation state |
| `/context` | Approximate context-window usage, computed locally |
| `/insights [7d\|30d]` | Local, privacy-preserving usage report |
| `/ralphex-plan <request>` | Turn a task into a validated plan in `docs/plans/` |
| `/btw <question>` | Ask a side question without disturbing the main conversation |

Commands that need a model, Orca, CDT, or another integration say so in the [command reference](https://github.com/Sergionius/pi-toolkit/blob/main/docs/commands.md).

## Documentation

- [Command reference](https://github.com/Sergionius/pi-toolkit/blob/main/docs/commands.md) — every command, prompt, and skill in detail, with palette controls and safety boundaries
- [Ralphex workflows](https://github.com/Sergionius/pi-toolkit/blob/main/docs/ralphex.md) — model setup, planning, execution, autonomous mode, Claude review, CDT release
- [Configuration](https://github.com/Sergionius/pi-toolkit/blob/main/docs/configuration.md) — selective module loading, Codex accounts, environment variables, update and uninstall
- [Contributing](https://github.com/Sergionius/pi-toolkit/blob/main/CONTRIBUTING.md) — development setup, checks, and pull request guidelines
- [Security](https://github.com/Sergionius/pi-toolkit/blob/main/SECURITY.md) — trust model, vulnerability reporting, and data boundaries
