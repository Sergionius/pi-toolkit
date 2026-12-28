import { isRecord } from "./guards.ts";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export type UsageEvent = {
  id: string;
  timestamp: number;
  project: string;
  name: string;
  kind: "command" | "skill" | "tool";
  outcome?: "success" | "error" | "cancelled" | "unknown";
};

const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
let enabled = false;

export function usageEventsPath(): string {
  return process.env.PI_TOOLKIT_USAGE_EVENTS_FILE || join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "pi-toolkit", "usage-events.jsonl");
}

export function setUsageCollectionEnabled(value: boolean): void { enabled = value; }
export function isUsageCollectionEnabled(): boolean { return enabled; }

/** Stable, non-reversible-enough identifier used instead of recording a workspace path. */
export function usageProjectId(project: string): string {
  return createHash("sha256").update(project).digest("hex").slice(0, 20);
}

export function recordCommandUsage(
  context: { cwd?: string } | string,
  name: string,
  outcome?: UsageEvent["outcome"],
): Promise<void> {
  const project = typeof context === "string" ? context : context.cwd;
  if (!project) return Promise.resolve();
  return recordUsageEvent({ project, name, kind: "command", ...(outcome ? { outcome } : {}) });
}

export async function recordUsageEvent(input: Omit<UsageEvent, "id" | "timestamp"> & Partial<Pick<UsageEvent, "id" | "timestamp">>): Promise<void> {
  if (!enabled || process.env.PI_INSIGHTS_DISABLED === "1") return;
  const event: UsageEvent = {
    id: input.id || randomUUID(),
    timestamp: typeof input.timestamp === "number" && Number.isFinite(input.timestamp) ? input.timestamp : Date.now(),
    project: usageProjectId(input.project),
    name: input.name,
    kind: input.kind,
    ...(input.outcome ? { outcome: input.outcome } : {}),
  };
  try {
    const path = usageEventsPath();
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${JSON.stringify(event)}\n`, "utf8");
    await pruneUsageEvents();
  } catch {
    // Analytics must never affect the command that produced the event.
  }
}

export async function readUsageEvents(now = Date.now()): Promise<{ events: UsageEvent[]; invalid: number }> {
  try {
    const content = await readFile(usageEventsPath(), "utf8");
    const events: UsageEvent[] = [];
    let invalid = 0;
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const value: unknown = JSON.parse(line);
        if (!isRecord(value) || typeof value.id !== "string" || typeof value.timestamp !== "number" || !Number.isFinite(value.timestamp) ||
            typeof value.project !== "string" || typeof value.name !== "string" ||
            (value.kind !== "command" && value.kind !== "skill" && value.kind !== "tool")) throw new Error("invalid event");
        const { id, timestamp, project, name, kind, outcome } = value;
        if (outcome !== undefined && outcome !== "success" && outcome !== "error" && outcome !== "cancelled" && outcome !== "unknown") throw new Error("invalid outcome");
        events.push({ id, timestamp, project, name, kind, ...(outcome && { outcome }) });
      } catch { invalid++; }
    }
    return { events: events.filter((event) => event.timestamp >= now - MAX_AGE_MS), invalid };
  } catch {
    return { events: [], invalid: 0 };
  }
}

export async function clearUsageEvents(): Promise<void> {
  try { await writeFile(usageEventsPath(), "", "utf8"); } catch { /* absent storage is already clear */ }
}

export async function pruneUsageEvents(now = Date.now()): Promise<void> {
  const path = usageEventsPath();
  try {
    const { events } = await readUsageEvents(now);
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, events.map((event) => `${JSON.stringify(event)}\n`).join(""), "utf8");
    await rename(temp, path);
  } catch { /* best effort only */ }
}

export const USAGE_EVENT_RETENTION_DAYS = 90;
