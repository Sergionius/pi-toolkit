---
name: simplify
description: Inspect changed code and make only confirmed, behavior-preserving simplifications. Use for /simplify, /simplify <path>, and /simplify --check [path].
license: MIT (see LICENSE)
---

# Simplify changed code

Use Pi's `read`, `edit`, `write`, and `bash` tools. Do not use Orca, Claude Code, subagents, or additional agents. Treat the command arguments as scope, not as permission to edit unrelated files.

## Parse the request

- `/simplify` analyzes the current task's relevant changes.
- `/simplify <path>` limits analysis and edits to that path or directory, plus only the directly related contracts, callers, tests, and documentation needed to understand or preserve its behavior.
- `/simplify --check [path]` performs the same scoped analysis but is strictly read-only: do not edit, write, delete, rename, stage, commit, install dependencies, or run commands that intentionally modify files.
- Reject or clearly report unsupported/ambiguous arguments instead of guessing a broader scope.

## Establish scope before judging code

For the default scope, inspect the current task context, then the staged diff (`git diff --cached`), unstaged diff (`git diff`), and untracked files (`git ls-files --others --exclude-standard`). Include a new file only when it is related to the current task; do not treat every repository file as changed work. Preserve valid user changes and never reset, restore, or stage them.

For an explicit path, inspect that path and its necessary related contracts. Do not silently include unrelated repository changes. If no relevant changes are present, report that no suitable changes were found and stop without creating work.

Read the surrounding implementation and project documentation before making a judgment. Prefer existing project utilities and conventions over new helpers. Check for:

- duplicated logic that can safely reuse existing code;
- abstractions, branches, data conversions, or calculations that add complexity without value;
- dead or unreachable code;
- unnecessary work or repeated computation;
- consistency with established project conventions.

Do not label correct, clear code as a problem merely because another style would be preferred.

## Edit rules

In normal mode, edit only confirmed problems with a small, behavior-preserving change. Keep external behavior, user-authored changes, error handling, public interfaces, and documented contracts intact. Do not rewrite working code for style, restructure unrelated files, or broaden the task to make a larger cleanup look complete.

After each change, inspect the diff and run the cheapest applicable existing checks named by the project or affected area. Use the repository's existing test, analyze, typecheck, lint, or build commands; do not invent test infrastructure. If a check is unavailable, say so. Fix failures introduced by this work and rerun the relevant check. Do not fix unrelated pre-existing failures.

In `--check` mode, produce findings only. Do not edit files or perform any other changing action, and do not claim a simplification was made. Distinguish confirmed issues from suggestions and explain why leaving correct code unchanged is safer.

## Result

Finish with a concise report containing:

1. what was simplified, or that no changes were made;
2. what was inspected and intentionally left unchanged;
3. checks actually run and their results;
4. any limitation, unavailable check, or pre-existing failure.

Never claim a check passed unless it was actually run, and never claim an absent change proves that no problem exists.
