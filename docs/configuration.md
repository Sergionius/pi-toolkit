# Configuration

How to load only the pi-toolkit modules you need, how accounts and environment variables are configured, and how to update or remove the package.

## Load only the modules you need

The default installation loads all toolkit resources. To load fewer, replace the **existing** pi-toolkit entry in `~/.pi/agent/settings.json` with the object in [`config/package-selection.example.json`](../config/package-selection.example.json) (keep your installed `source` value; never add a second pi-toolkit entry). The example loads only `/commit`, `/later`, and `backlog_choice`; add exact paths to opt in:

| Workflow | Add these paths |
| --- | --- |
| Toolkit help and diagnostics (`/toolkit`, `/help`, `/pi-toolkit-doctor`) | `+extensions/toolkit.ts` |
| Ralphex planning and execution | `+extensions/plan/index.ts`, `+extensions/ralphex/index.ts` |
| Simplify changed code | enable the `simplify` skill and `simplify.md` prompt |
| Verify application behavior | enable the `verify` skill and `verify.md` prompt |
| Independent side questions (`/btw`) | `+extensions/btw/index.ts` |
| Context recap (`/recap`) | `+extensions/recap.ts` |
| Context usage (`/context`) | `+extensions/context/index.ts` |
| Compact work view (`/focus`) | `+extensions/focus.ts` |
| Local usage insights (`/insights`) | `+extensions/insights/index.ts` |
| Automatic rewind checkpoints (`/rewind`) | `+extensions/rewind/index.ts` |
| Delivery (`/ship`) | `+extensions/ship/index.ts` |
| Fleet coordination (`/fleet`) | `+extensions/pi-fleet.ts` |
| Figma context | `+extensions/figma-context.ts` |
| Codex accounts | `+extensions/codex-accounts.ts` |
| Codex usage | `+extensions/codex-status.ts` |
| Z.ai usage | `+extensions/zai-status.ts` |
| Orca Ralphex status | `+extensions/orca-ralphex-status.ts` |

Note that `/toolkit`, `/help`, and `/pi-toolkit-doctor` are **not** part of the minimal example configuration: if you use a minimal setup and want the interactive help, add `+extensions/toolkit.ts` explicitly.

`pi config` provides an interactive alternative for enabling individual resources. Run `/reload` after changing settings and check that only the chosen commands are available (or run `/pi-toolkit-doctor` when it is enabled). This filters **what Pi loads**, not what `pi install` downloads. Skills and prompts are filtered separately with the package entry's `skills` and `prompts` fields; for example, `"skills": []` and `"prompts": []` disable all toolkit skills and prompts.

## Environment variables

Values are never stored in this repository.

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

## Integrations

Each optional integration is reported as unavailable rather than replaced silently when its tooling is missing:

- **Orca + Claude Code** — required by `/duo` and `/discuss`, and by Ralphex review.
- **CDT** — optional test pipelines for `/ship test` and Ralphex `--release test`; needs `cdt.yaml` in the project.
- **Figma** — `figma_get_screen_context` and the `figma-to-css` skill need `FIGMA_TOKEN`.
- **OpenCode CLI** — only for `--engine opencode` autonomous execution, with the CLI's own authorization.
- **Flutter** — the Flutter bridge lives separately in [Flutter Agent Refresh](https://github.com/Sergionius/flutter-agent-refresh); tax push/reply lives in [`Sergionius/tax`](https://github.com/Sergionius/tax).

## Update and uninstall

```bash
pi update --extensions
pi remove npm:@sergionius/pi-toolkit   # or, for a Git installation: pi remove git:github.com/Sergionius/pi-toolkit
```

Run `/reload` after either. Update the Flutter bridge separately with `pi update git:github.com/Sergionius/flutter-agent-refresh`.

Removing the package does not delete private data under the Pi data directory (insights reports and usage metadata, rewind checkpoints, Ralphex worker logs, saved Ralphex models, or Codex profiles); remove those directories manually if you want them gone. See the [command reference](commands.md#boundaries-and-data-storage) for where each kind of data lives, and [Security](../SECURITY.md) for the trust model.
