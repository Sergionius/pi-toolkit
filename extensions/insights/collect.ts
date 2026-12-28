import { SessionManager, type SessionInfo, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { readUsageEvents, usageProjectId, type UsageEvent } from "../lib/usage-events.ts";

export type InsightsOptions = { days: number; project?: string; all: boolean; cwd: string; now?: number };
export type CollectedSession = { info: SessionInfo; entries: SessionEntry[] };
export type CollectedData = {
  since: number;
  until: number;
  sessions: CollectedSession[];
  usageEvents: UsageEvent[];
  skippedSessions: number;
  invalidUsageEvents: number;
};

export function parseInsightsArgs(raw: string, cwd: string): InsightsOptions {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  let days = 7;
  let project: string | undefined;
  let all = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].toLowerCase();
    if (/^\d+d$/.test(token)) days = Number(token.slice(0, -1));
    else if (token === "--all") all = true;
    else if (token === "--project") project = tokens[++i];
    else if (token.startsWith("--project=")) project = token.slice("--project=".length);
  }
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error("Period must be a whole number of days between 1 and 3650 (for example, 7d or 30d).");
  if (project?.trim() === "") throw new Error("--project requires a project path.");
  if (!all) project = project || cwd;
  return { days, project, all, cwd };
}

function sessionDate(info: SessionInfo): number {
  const value = info.modified instanceof Date ? info.modified.getTime() : new Date(info.modified).getTime();
  return Number.isFinite(value) ? value : 0;
}

export async function collectInsights(options: InsightsOptions, dependencies: {
  list?: typeof SessionManager.list;
  listAll?: typeof SessionManager.listAll;
  open?: (path: string) => Pick<SessionManager, "buildContextEntries"> & Partial<Pick<SessionManager, "getBranch">>;
} = {}): Promise<CollectedData> {
  const now = options.now ?? Date.now();
  const since = now - options.days * 24 * 60 * 60 * 1000;
  const list = dependencies.list || SessionManager.list;
  const listAll = dependencies.listAll || SessionManager.listAll;
  const open = dependencies.open || SessionManager.open;
  const infos = options.all ? await listAll() : await list(options.project || options.cwd);
  const sessions: CollectedSession[] = [];
  let skippedSessions = 0;
  for (const info of infos) {
    if (sessionDate(info) < since || sessionDate(info) > now + 60_000) continue;
    try {
      const manager = open(info.path);
      const entries = typeof manager.buildContextEntries === "function" ? manager.buildContextEntries() : manager.getBranch?.() ?? [];
      sessions.push({ info, entries });
    } catch {
      skippedSessions++;
    }
  }
  const usage = await readUsageEvents(now);
  return {
    since,
    until: now,
    sessions,
    usageEvents: usage.events.filter((event) => event.timestamp >= since && event.timestamp <= now && (options.all || event.project === usageProjectId(options.project || options.cwd) || event.project === (options.project || options.cwd))),
    skippedSessions,
    invalidUsageEvents: usage.invalid,
  };
}

export function sessionEntryTime(entry: SessionEntry): number | undefined {
  const value = Date.parse(entry.timestamp);
  return Number.isFinite(value) ? value : undefined;
}
