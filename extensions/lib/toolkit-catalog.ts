import type { SlashCommandInfo } from "@earendil-works/pi-coding-agent";

/**
 * Static catalog of pi-toolkit user-facing commands, prompt templates, and skills.
 * Used by the /toolkit and /help palette: the runtime catalog is built by filtering
 * this static data against the actual pi.getCommands() result, so only installed,
 * enabled resources with their real invocation names are ever shown.
 */

export type ToolkitResourceType = SlashCommandInfo["source"];
export type ToolkitCategory =
  | "Everyday"
  | "Code & Quality"
  | "Git & Delivery"
  | "Planning & Review"
  | "Context & Recovery"
  | "Accounts & Usage"
  | "Tools & Diagnostics";

export const TOOLKIT_CATEGORIES: readonly ToolkitCategory[] = [
  "Everyday",
  "Code & Quality",
  "Git & Delivery",
  "Planning & Review",
  "Context & Recovery",
  "Accounts & Usage",
  "Tools & Diagnostics",
];

export interface ToolkitCatalogEntry {
  /** Canonical invocation name without the leading slash (skills use the skill: prefix). */
  name: string;
  resource: ToolkitResourceType;
  category: ToolkitCategory;
  /** Short English description shown in the palette list. */
  description: string;
  /** Full invocation syntax including the leading slash. */
  syntax: string;
  /** Practical examples; they are documentation, never executed actions. */
  examples: string[];
  /** English search synonyms for finding the command by its purpose. */
  synonyms: string[];
  /** Essential constraints shown with the details. */
  notes?: string;
  /** Equivalent registered names (without slash) that point to the same behavior. */
  aliases?: string[];
}

export interface ToolkitCommand {
  /** Actual invocation name assigned by Pi, without the leading slash (may carry a conflict suffix like btw:2). */
  name: string;
  entry: ToolkitCatalogEntry;
  /** Registered alias names actually available in this environment. */
  aliases: string[];
}

export const toolkitCatalog: readonly ToolkitCatalogEntry[] = [
  // Everyday
  {
    name: "btw",
    resource: "extension",
    category: "Everyday",
    description: "Ask a side question without disturbing the main conversation",
    syntax: "/btw [question]",
    examples: ["/btw explain this error"],
    synonyms: ["ask", "question", "side", "quick", "clarify"],
    notes: "Requires interactive mode; the answer never enters the main conversation.",
  },
  {
    name: "recap",
    resource: "extension",
    category: "Everyday",
    description: "Summarize the session and catch up after a break",
    syntax: "/recap [refresh|status|auto on|auto off]",
    examples: ["/recap", "/recap auto on"],
    synonyms: ["summarize", "summary", "catch up", "digest", "restore", "continue"],
    notes: "auto on enables a summary when you return after a long break.",
  },
  {
    name: "later",
    resource: "extension",
    category: "Everyday",
    description: "Run a command or message after a delay",
    syntax: "/later <delay|HH:MM> <command or message> | /later list | /later cancel [<id|all>]",
    examples: ["/later 30m /ralphex-exec plan.md", "/later at 15:01 check the build"],
    synonyms: ["schedule", "remind", "delay", "timer", "postpone", "wait"],
  },
  {
    name: "focus",
    resource: "extension",
    category: "Everyday",
    description: "Toggle compact tool output and show work statistics",
    syntax: "/focus [on|off|status]",
    examples: ["/focus", "/focus off"],
    synonyms: ["compact", "quiet", "stats", "noise", "distraction"],
  },

  // Code & Quality
  {
    name: "simplify",
    resource: "prompt",
    category: "Code & Quality",
    description: "Simplify changed code without changing behavior",
    syntax: "/simplify [--check] [path]",
    examples: ["/simplify src/", "/simplify --check"],
    synonyms: ["refactor", "clean", "cleanup", "simplify code"],
  },
  {
    name: "verify",
    resource: "prompt",
    category: "Code & Quality",
    description: "Verify the real behavior of the current application",
    syntax: "/verify [scenario]",
    examples: ["/verify login flow"],
    synonyms: ["test", "check", "behavior", "evidence"],
  },
  {
    name: "duo",
    resource: "prompt",
    category: "Code & Quality",
    description: "Implement a task with Pi while Claude reviews the changes via Orca",
    syntax: "/duo <task>",
    examples: ["/duo add retry logic to the uploader"],
    synonyms: ["pair", "collaborate", "claude review while coding"],
    notes: "Requires Orca with Claude available.",
  },
  {
    name: "skill:simplify",
    resource: "skill",
    category: "Code & Quality",
    description: "Workflow for behavior-preserving simplifications",
    syntax: "/skill:simplify",
    examples: ["/skill:simplify"],
    synonyms: ["simplify skill", "refactor skill"],
    notes: "Usually invoked through /simplify.",
  },
  {
    name: "skill:verify",
    resource: "skill",
    category: "Code & Quality",
    description: "Workflow for evidence-based behavior verification",
    syntax: "/skill:verify",
    examples: ["/skill:verify"],
    synonyms: ["verify skill", "test skill"],
    notes: "Usually invoked through /verify.",
  },

  // Git & Delivery
  {
    name: "commit",
    resource: "extension",
    category: "Git & Delivery",
    description: "Stage all repository changes and commit with a generated message",
    syntax: "/commit",
    examples: ["/commit"],
    synonyms: ["commit changes", "commit message", "stage", "save changes"],
    notes: "Stages untracked files too; never pushes.",
  },
  {
    name: "ship",
    resource: "extension",
    category: "Git & Delivery",
    description: "Safely deliver Git changes; optionally run a CDT test build",
    syntax: "/ship [push|pr [--test] [ids...] [--pipeline name]|test [ids...] [--pipeline name]]",
    examples: ["/ship", "/ship pr", "/ship test"],
    synonyms: ["publish", "push", "deliver", "pull request", "pr", "release", "deploy"],
  },
  {
    name: "fleet",
    resource: "extension",
    category: "Git & Delivery",
    description: "Coordinate a team of Pi agents: locks, messages, status",
    syntax: "/fleet [team | lock <paths> | release [all|paths] | msg <to> <text> | auto on|off | debug on|off]",
    examples: ["/fleet team", "/fleet lock src/"],
    synonyms: ["team", "multi-agent", "lock", "coordination", "message"],
  },

  // Planning & Review
  {
    name: "ralphex-plan",
    resource: "extension",
    category: "Planning & Review",
    description: "Create an implementation plan with the saved plan model",
    syntax: "/ralphex-plan [request] [--default] [--model provider/model] [--auto [--json]]",
    examples: ["/ralphex-plan add CSV export", "/ralphex-plan --auto fix the flaky test"],
    synonyms: ["plan", "planning", "design", "spec", "breakdown"],
    notes: "With --auto it continues straight into autonomous execution.",
  },
  {
    name: "ralphex-exec",
    resource: "extension",
    category: "Planning & Review",
    description: "Execute a plan with the saved exec model",
    syntax: "/ralphex-exec <plan.md> [--default] [--auto] [--model provider/model]",
    examples: ["/ralphex-exec docs/plans/2026-01-01-feature.md"],
    synonyms: ["execute", "implement", "run plan", "work plan"],
  },
  {
    name: "ralphex-auto",
    resource: "extension",
    category: "Planning & Review",
    description: "Autonomously create and execute a plan without Claude review",
    syntax: "/ralphex-auto <request> [--plan-model provider/model] [--exec-model provider/model]",
    examples: ["/ralphex-auto fix the failing login test"],
    synonyms: ["autonomous", "unattended", "fully automatic", "hands-off"],
  },
  {
    name: "ralphex-review",
    resource: "extension",
    category: "Planning & Review",
    description: "Run autonomous Claude review of the current changes",
    syntax: "/ralphex-review [--release <pipeline>] [--id <value>]...",
    examples: ["/ralphex-review"],
    synonyms: ["review", "code review", "claude review", "critique"],
  },
  {
    name: "ralphex-loop",
    resource: "extension",
    category: "Planning & Review",
    description: "Execute a plan, then run Claude review",
    syntax: "/ralphex-loop <plan.md> [--auto] [--release <pipeline>] [--id <value>]...",
    examples: ["/ralphex-loop docs/plans/2026-01-01-feature.md"],
    synonyms: ["loop", "execute and review", "cycle"],
  },
  {
    name: "ralphex-models",
    resource: "extension",
    category: "Planning & Review",
    description: "Configure the plan and exec models used by Ralphex commands",
    syntax: "/ralphex-models [--global|--project] [--plan provider/model] [--exec provider/model]",
    examples: ["/ralphex-models --global", "/ralphex-models --project --plan provider/model"],
    synonyms: ["model", "configure models", "plan model", "exec model"],
  },
  {
    name: "discuss",
    resource: "prompt",
    category: "Planning & Review",
    description: "Read-only discussion of a task between Pi and Claude via Orca",
    syntax: "/discuss <task>",
    examples: ["/discuss compare the two migration approaches"],
    synonyms: ["discuss", "talk", "consult", "second opinion"],
    notes: "Neither side changes code; requires Orca.",
  },
  {
    name: "skill:backlog",
    resource: "skill",
    category: "Planning & Review",
    description: "Read, work, and maintain deferred-work items in docs/backlog/",
    syntax: "/skill:backlog",
    examples: ["/skill:backlog"],
    synonyms: ["backlog", "deferred work", "follow-ups", "todo items"],
  },

  // Context & Recovery
  {
    name: "rewind",
    resource: "extension",
    category: "Context & Recovery",
    description: "Browse protected tasks and restore files or conversation state",
    syntax: "/rewind [on|off|list|clear]",
    examples: ["/rewind", "/rewind list"],
    synonyms: ["undo", "restore", "rollback", "revert", "recover", "checkpoint", "history"],
    notes: "Restore offers file, code, and dialog scopes with a preview before applying.",
  },
  {
    name: "context",
    resource: "extension",
    category: "Context & Recovery",
    description: "Show context-window usage and its main contributors",
    syntax: "/context",
    examples: ["/context"],
    synonyms: ["context window", "tokens", "memory", "fill"],
  },

  // Accounts & Usage
  {
    name: "codex-status",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Show Codex ChatGPT usage and rate-limit status",
    syntax: "/codex-status",
    examples: ["/codex-status"],
    synonyms: ["usage", "quota", "limits", "rate limit", "codex", "credits"],
    aliases: ["codex-usage"],
  },
  {
    name: "codex-reset-limit",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Spend one Codex fast reset credit to reset the rate limit",
    syntax: "/codex-reset-limit",
    examples: ["/codex-reset-limit"],
    synonyms: ["reset limit", "reset rate limit", "credits"],
    aliases: ["codex-reset"],
  },
  {
    name: "codex-account-save",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Save the current Codex OAuth credential as a named profile",
    syntax: "/codex-account-save <name>",
    examples: ["/codex-account-save work"],
    synonyms: ["save account", "profile", "store credential"],
  },
  {
    name: "codex-account-list",
    resource: "extension",
    category: "Accounts & Usage",
    description: "List saved Codex account profiles without showing tokens",
    syntax: "/codex-account-list",
    examples: ["/codex-account-list"],
    synonyms: ["accounts", "profiles"],
  },
  {
    name: "codex-account-current",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Show which saved Codex profile matches the active credential",
    syntax: "/codex-account-current",
    examples: ["/codex-account-current"],
    synonyms: ["current account", "active profile"],
  },
  {
    name: "codex-account-switch",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Switch the active Codex profile and exit Pi to load it",
    syntax: "/codex-account-switch <name>",
    examples: ["/codex-account-switch work"],
    synonyms: ["switch account", "change account", "login"],
    notes: "Pi exits so the next start picks up the new credential.",
  },
  {
    name: "codex-account-remove",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Remove a saved Codex profile without deleting the active credential",
    syntax: "/codex-account-remove <name>",
    examples: ["/codex-account-remove old"],
    synonyms: ["remove account", "delete profile", "forget"],
  },
  {
    name: "zai-usage",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Show Z.ai GLM Coding Plan quota",
    syntax: "/zai-usage",
    examples: ["/zai-usage"],
    synonyms: ["usage", "quota", "zai", "glm", "limits"],
  },
  {
    name: "insights",
    resource: "extension",
    category: "Accounts & Usage",
    description: "Show local, privacy-preserving Pi usage insights",
    syntax: "/insights [on|off|clear|<period>] [--all] [--project <path>]",
    examples: ["/insights", "/insights 30d", "/insights off"],
    synonyms: ["usage", "statistics", "analytics", "stats", "report", "history"],
  },

  // Tools & Diagnostics
  {
    name: "toolkit",
    resource: "extension",
    category: "Tools & Diagnostics",
    description: "Browse and search every available pi-toolkit command",
    syntax: "/toolkit [query]",
    examples: ["/toolkit git", "/toolkit rewind"],
    synonyms: ["help", "search", "find command", "commands", "palette", "how to", "getting started"],
    aliases: ["help"],
    notes: "Same as /help. Selecting a command only inserts it into the editor; it is never executed automatically.",
  },
  {
    name: "pi-toolkit-doctor",
    resource: "extension",
    category: "Tools & Diagnostics",
    description: "Check pi-toolkit integrations (Codex auth, FIGMA_TOKEN)",
    syntax: "/pi-toolkit-doctor",
    examples: ["/pi-toolkit-doctor"],
    synonyms: ["doctor", "diagnostics", "health", "troubleshooting", "setup"],
  },
  {
    name: "skill:figma-to-css",
    resource: "skill",
    category: "Tools & Diagnostics",
    description: "Convert a Figma frame into CSS and implementation details",
    syntax: "/skill:figma-to-css",
    examples: ["/skill:figma-to-css"],
    synonyms: ["figma", "design", "css", "frontend"],
    notes: "Needs the figma_get_screen_context tool, so FIGMA_TOKEN must be set.",
  },
];

/**
 * True when a pi.getCommands() sourceInfo.source points at this package, whether it was
 * installed from npm (npm:@sergionius/pi-toolkit), Git (git:github.com/Sergionius/pi-toolkit),
 * or a local directory named pi-toolkit.
 */
export function isToolkitSource(source: string | undefined): boolean {
  if (!source) return false;
  const normalized = source.toLowerCase().replaceAll("\\", "/");
  if (normalized.startsWith("npm:")) return /^npm:@sergionius\/pi-toolkit(?:@[^/]+)?$/.test(normalized);
  if (/^(?:git:|https?:|ssh:|git@)/.test(normalized)) {
    return /^(?:git:)?(?:(?:https?|ssh):\/\/)?(?:git@)?github\.com[/:]sergionius\/pi-toolkit(?:\.git)?\/?(?:[@#].+)?$/.test(normalized);
  }
  return /^(?:[a-z]:\/|\/|~\/|\.\.?\/)(?:.*\/)?pi-toolkit\/?$/.test(normalized) || normalized === "pi-toolkit";
}

/** Strip the numeric conflict suffix Pi adds to duplicate command names (btw:2 -> btw). */
function stripConflictSuffix(name: string): string {
  return name.replace(/:\d+$/, "");
}

/** Match key for a getCommands() entry or a static catalog entry, normalized to one name space. */
function commandMatchKey(item: { name: string; source?: string; resource?: string }): string {
  const kind = item.resource ?? item.source;
  if (kind === "skill") {
    const withoutPrefix = item.name.startsWith("skill:") ? item.name.slice("skill:".length) : item.name;
    return `skill:${stripConflictSuffix(withoutPrefix)}`;
  }
  if (kind === "prompt") return `prompt:${stripConflictSuffix(item.name)}`;
  return stripConflictSuffix(item.name);
}

interface CatalogIndexEntry {
  entry: ToolkitCatalogEntry;
  /** Canonical key plus alias keys -> one card. */
  keys: Map<string, ToolkitResourceType>;
}

function catalogIndex(): Map<string, CatalogIndexEntry> {
  const index = new Map<string, CatalogIndexEntry>();
  for (const entry of toolkitCatalog) {
    const keys = new Map<string, ToolkitResourceType>();
    keys.set(commandMatchKey({ name: entry.name, resource: entry.resource }), entry.resource);
    for (const alias of entry.aliases ?? []) keys.set(commandMatchKey({ name: alias, resource: "extension" }), "extension");
    index.set(commandMatchKey({ name: entry.name, resource: entry.resource }), { entry, keys });
    for (const key of keys.keys()) if (!index.has(key)) index.set(key, { entry, keys });
  }
  return index;
}

/**
 * Build the catalog the palette should show from an actual pi.getCommands() result.
 * Only pi-toolkit resources are kept, so disabled resources, third-party commands with
 * clashing names, and tools never appear. Cards keep the invocation name Pi assigned,
 * including numeric conflict suffixes, and never invent unregistered invocation variants.
 */
export function buildAvailableCatalog(commands: readonly SlashCommandInfo[]): ToolkitCommand[] {
  const index = catalogIndex();
  const cards = new Map<ToolkitCatalogEntry, ToolkitCommand>();
  for (const command of commands) {
    if (!isToolkitSource(command.sourceInfo?.source)) continue;
    const indexed = index.get(commandMatchKey(command));
    if (!indexed) continue;
    const existing = cards.get(indexed.entry);
    if (existing) {
      const isCanonical = commandMatchKey(command) === commandMatchKey({ name: indexed.entry.name, resource: indexed.entry.resource });
      if (isCanonical && existing.name !== indexed.entry.name) {
        // The canonical command arrived after an alias took the card: promote it.
        existing.aliases.push(existing.name);
        existing.name = command.name;
      } else if (!isCanonical) {
        // An alias of an already-built card: remember the alias is actually available.
        existing.aliases.push(command.name);
      }
      continue;
    }
    cards.set(indexed.entry, { name: command.name, entry: indexed.entry, aliases: [] });
  }
  // When only an alias of a card is installed, card.name already holds that alias,
  // so every card always exposes an invocation name that actually exists.
  return toolkitCatalog.flatMap((entry) => {
    const card = cards.get(entry);
    return card ? [card] : [];
  });
}

const nameSearchText = (command: ToolkitCommand): string[] => [command.entry.name, command.name, ...command.aliases];

const keywordSearchText = (command: ToolkitCommand): string =>
  [command.entry.description, command.entry.category, ...command.entry.synonyms, command.entry.notes ?? ""].join(" ").toLowerCase();

type MatchTier = 0 | 1 | 2 | 3;

function wordTier(word: string, command: ToolkitCommand): MatchTier | undefined {
  const names = nameSearchText(command).map((name) => name.toLowerCase());
  if (names.some((name) => name === word)) return 0;
  if (names.some((name) => name.startsWith(word))) return 1;
  if (names.some((name) => name.includes(word))) return 2;
  if (keywordSearchText(command).includes(word)) return 3;
  return undefined;
}

/**
 * Case-insensitive local search over the available catalog. The query may or may not
 * start with a slash, may contain several words (all of them must match), and matches
 * names, aliases, descriptions, categories, and synonyms. Ranking: exact name, name
 * prefix, name substring, then purpose and keyword matches; ties keep catalog order.
 */
export function searchCatalog(commands: readonly ToolkitCommand[], query: string): ToolkitCommand[] {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^\/+/, ""))
    .filter(Boolean);
  if (words.length === 0) return [...commands];
  const ranked: Array<{ command: ToolkitCommand; tier: MatchTier }> = [];
  for (const command of commands) {
    let tier: MatchTier | undefined;
    for (const word of words) {
      const wordResult = wordTier(word, command);
      if (wordResult === undefined) {
        tier = undefined;
        break;
      }
      tier = tier === undefined ? wordResult : Math.min(tier, wordResult) as MatchTier;
    }
    if (tier !== undefined) ranked.push({ command, tier });
  }
  return ranked.sort((a, b) => a.tier - b.tier).map((ranked) => ranked.command);
}
