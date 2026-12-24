---
name: verify
description: Verify observable application behavior through the safest available local scenario and report evidence without changing the implementation.
license: MIT (see LICENSE)
---

# Verify real application behavior

Use Pi's `read`, `bash`, and other available tools to verify an application's observable behavior. Do not use Orca, Claude Code, subagents, or additional agents. This is a verification workflow, not an implementation or repair workflow: never edit, write, delete, rename, stage, commit, or automatically fix a defect found during verification.

## Establish the scenario and scope

- `/verify` infers the scenario from the current task, the staged and unstaged Git diff, related untracked files, project documentation, and available commands.
- `/verify <scenario>` uses the explicitly provided scenario as the primary goal while still inspecting the relevant task and diff for context.
- Read the relevant implementation, tests, package metadata, and documentation before choosing a command. Do not treat a successful compile, static analysis, or unit-test run as proof of the user-visible scenario.
- Keep the scope to the requested behavior and directly related setup. Reject or clearly report an unsupported or ambiguous scenario instead of inventing one.
- Record assumptions separately from observations. A command's exit code, output, created artifact, HTTP response, rendered screen, or other directly observed result is evidence; an inferred result is not.

## Identify the project and available tools

Determine the project type from its files, scripts, launch instructions, and documentation rather than from a filename alone. Inspect the available local tools before using them. Select the least invasive reproducible path:

- **Flutter:** inspect the available devices or emulators, then run the relevant app on an available test device/emulator and exercise the requested user scenario. If no suitable device, emulator, or Flutter tooling exists, report `BLOCKED` or `NOT RUN` with the exact missing capability.
- **Web:** use the available local browser or browser automation tools to load the application and exercise the scenario. Use Orca Browser when it is available and the environment supports it; do not claim browser behavior from a build alone.
- **Native applications:** use available safe programmatic APIs and GUI tools when they are required to observe the behavior. Do not substitute static inspection for a required interaction.
- **Backend:** start or call only a safe local or explicitly test environment, use isolated data where possible, and verify observable responses, state transitions, and safe side effects. Never use production credentials or services.
- **CLI:** run the documented command in an isolated temporary directory or fixture when possible, and check exit code, stdout, stderr, output files, and other expected side effects. Do not modify the user's project state unnecessarily.
- **Pi extensions:** load the command in an isolated Pi-like session with fake context, model, UI, and filesystem data. Exercise the command without real user sessions, credentials, external APIs, or the main user's history.

If the needed runtime, device, browser, GUI, credentials, dependency, or test data is unavailable, do not silently downgrade the result. Mark the scenario `BLOCKED` or `NOT RUN` and explain what would be needed.

## Execute safely

1. State the exact scenario and the observable acceptance signal before running it.
2. Prepare only disposable, isolated fixtures and temporary processes. Preserve the user's files, environment, session, and Git state.
3. Run the smallest command or interaction that exercises the real behavior. Unit tests may support setup or diagnostics, but they are not a substitute for the scenario.
4. Capture concrete observations, including command, exit status, relevant output, UI state, response, and safe artifact paths. Redact secrets and do not print full session files, credentials, or sensitive tool output.
5. Stop temporary servers, emulators, browsers, and child processes in cleanup, including on failure or cancellation. Do not leave background processes or modify persistent configuration.
6. Never perform production actions, real payments, external data submission, destructive operations, push/release actions, or other irreversible steps without separate explicit permission. Report such a scenario as `BLOCKED` when safe verification is impossible.
7. Do not repair a failure as part of verification. Preserve the evidence and report the defect for a separate implementation task.

## Report results

For every requested scenario, use exactly one of these result labels:

- `PASS` — the requested behavior was exercised and the expected observable result was directly observed.
- `FAIL` — the scenario was exercised and the observed behavior contradicted the expected result; include reproducible evidence.
- `BLOCKED` — verification could not safely proceed because a required capability, environment, or permission was unavailable.
- `NOT RUN` — the scenario was identified but deliberately not executed, for example because it would require an unsafe or irreversible action.

Separate the report into `Scenario`, `Result`, `Observations`, `Assumptions`, `Cleanup`, and `Limitations`. Do not call inferred behavior observed, do not call a test pass a user scenario pass, and do not claim a PR, deployment, payment, or other external result unless it was directly verified.
