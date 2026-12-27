import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { CollectedData } from "./collect.ts";

export type InsightBucket = { count: number; messages: number; toolCalls: number; errors: number; tokens: number; cost: number | null };
export type InsightsSummary = {
  period: { since: number; until: number; days: number };
  totals: Omit<InsightBucket, "cost"> & { cost: number | null; costKnown: boolean; sessions: number; projects: number };
  byDay: Record<string, InsightBucket>;
  byProject: Record<string, InsightBucket>;
  byModel: Record<string, InsightBucket>;
  byProvider: Record<string, InsightBucket>;
  commands: Record<string, { count: number; errors: number; kind: "command" | "skill" | "tool" }>;
  source: string[];
  limitations: string[];
};

function emptyBucket(): InsightBucket { return { count: 0, messages: 0, toolCalls: 0, errors: 0, tokens: 0, cost: null }; }
function addBucket(target: InsightBucket, value: InsightBucket): void {
  target.count += value.count; target.messages += value.messages; target.toolCalls += value.toolCalls; target.errors += value.errors; target.tokens += value.tokens;
  if (value.cost !== null) target.cost = (target.cost ?? 0) + value.cost;
}
function bucketFor(map: Record<string, InsightBucket>, key: string): InsightBucket { return map[key] || (map[key] = emptyBucket()); }
function dateKey(timestamp: number): string { return new Date(timestamp).toISOString().slice(0, 10); }
function messageRole(entry: SessionEntry): string | undefined { return entry.type === "message" ? (entry.message as { role?: string }).role : undefined; }
function assistantDetails(entry: SessionEntry): { model?: string; provider?: string; tokens: number; cost: number | null; error: boolean } {
  if (entry.type !== "message" || messageRole(entry) !== "assistant") return { tokens: 0, cost: null, error: false };
  const message = entry.message as { model?: string; provider?: string; usage?: { totalTokens?: number; cost?: { total?: number } }; stopReason?: string; errorMessage?: string };
  const usage = message.usage;
  const tokens = typeof usage?.totalTokens === "number" && Number.isFinite(usage.totalTokens) ? usage.totalTokens : 0;
  const cost = typeof usage?.cost?.total === "number" && Number.isFinite(usage.cost.total) ? usage.cost.total : null;
  return { model: message.model, provider: message.provider, tokens, cost, error: message.stopReason === "error" || Boolean(message.errorMessage) };
}

export function aggregateInsights(data: CollectedData): InsightsSummary {
  const byDay: Record<string, InsightBucket> = {}, byProject: Record<string, InsightBucket> = {}, byModel: Record<string, InsightBucket> = {}, byProvider: Record<string, InsightBucket> = {};
  const totals = emptyBucket();
  const seen = new Set<string>();
  const projects = new Set<string>();
  for (const session of data.sessions) {
    const project = session.info.cwd || "unknown";
    projects.add(project);
    for (const entry of session.entries) {
      const timestamp = Date.parse(entry.timestamp);
      if (!Number.isFinite(timestamp) || timestamp < data.since || timestamp > data.until || seen.has(entry.id)) continue;
      seen.add(entry.id);
      const role = messageRole(entry);
      const details = assistantDetails(entry);
      const value = emptyBucket();
      value.count = 1;
      value.messages = role === "user" || role === "assistant" ? 1 : 0;
      if (role === "toolResult" && entry.type === "message") {
        value.toolCalls = 1;
        value.errors = entry.message.role === "toolResult" && entry.message.isError ? 1 : 0;
      }
      if (details.error) value.errors = 1;
      value.tokens = details.tokens; value.cost = details.cost;
      const keys = [dateKey(timestamp), project, details.model || "unknown", details.provider || "unknown"];
      addBucket(totals, value); addBucket(bucketFor(byDay, keys[0]), value); addBucket(bucketFor(byProject, keys[1]), value); addBucket(bucketFor(byModel, keys[2]), value); addBucket(bucketFor(byProvider, keys[3]), value);
    }
  }
  const commands: InsightsSummary["commands"] = {};
  for (const event of data.usageEvents) {
    const item = commands[event.name] || (commands[event.name] = { count: 0, errors: 0, kind: event.kind });
    item.count++; if (event.outcome === "error") item.errors++;
  }
  const costKnown = totals.cost !== null;
  const limitations = [
    "Session statistics use the active saved branch and exclude messages outside the selected period.",
    "Command and skill counts include only confirmed local usage events; mentions and installed extensions are not evidence of calls.",
  ];
  if (data.skippedSessions) limitations.push(`${data.skippedSessions} session file(s) could not be read.`);
  if (data.invalidUsageEvents) limitations.push(`${data.invalidUsageEvents} malformed usage event(s) were ignored.`);
  return {
    period: { since: data.since, until: data.until, days: Math.ceil((data.until - data.since) / 86400000) },
    totals: { ...totals, costKnown, sessions: data.sessions.length, projects: projects.size },
    byDay, byProject, byModel, byProvider, commands,
    source: ["Saved Pi session files via SessionManager.list/listAll and read-only session opens", "Local pi-toolkit usage events when available"],
    limitations,
  };
}

export function renderInsights(summary: InsightsSummary): string {
  const cost = summary.totals.costKnown && summary.totals.cost !== null ? `$${summary.totals.cost.toFixed(4)}` : "unknown";
  const lines = [
    `Insights · last ${summary.period.days} days`,
    `Messages: ${summary.totals.messages} · Tool calls: ${summary.totals.toolCalls} · Errors: ${summary.totals.errors}`,
    `Tokens: ${summary.totals.tokens} · Cost: ${cost} · Sessions: ${summary.totals.sessions}`,
    `Projects: ${Object.keys(summary.byProject).length} · Models: ${Object.keys(summary.byModel).length} · Providers: ${Object.keys(summary.byProvider).length}`,
    `Source: ${summary.source.join("; ")}`,
    `Limitations: ${summary.limitations.join(" ")}`,
  ];
  return lines.join("\n");
}
