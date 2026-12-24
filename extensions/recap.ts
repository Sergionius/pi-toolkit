import { createHash } from "node:crypto";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { completeSideRequest, type SideRequestContext } from "./lib/side-request.ts";
import { recordCommandUsage } from "./lib/usage-events.ts";

const AUTO_GAP_MS = 30 * 60 * 1000;
const SYSTEM_PROMPT = `You are a context-recap assistant. Summarize only what is supported by the supplied conversation. Do not invent results, error causes, completed work, checks, files, or blockers. Distinguish planned, attempted, completed, and unknown. Keep the answer concise and use exactly these headings: Task, Completed, Remaining, Blockers. If a section has no supported information, write "None recorded".`;

type RecapCacheEntry = { key: string; text: string; incompleteContext: boolean };

type RecapArgs = { action: "show" | "refresh" | "auto" | "status"; enabled?: boolean };

export function parseRecapArgs(raw: string): RecapArgs {
  const args = raw.trim().toLowerCase();
  if (!args) return { action: "show" };
  if (args === "refresh") return { action: "refresh" };
  if (args === "status") return { action: "status" };
  if (args === "auto on") return { action: "auto", enabled: true };
  if (args === "auto off") return { action: "auto", enabled: false };
  return { action: "show" };
}

function contextFor(ctx: ExtensionContext): SideRequestContext {
  return { model: ctx.model, modelRegistry: ctx.modelRegistry, sessionManager: ctx.sessionManager, getSystemPrompt: ctx.getSystemPrompt };
}

function sessionKey(ctx: ExtensionContext): string {
  const manager = ctx.sessionManager;
  const entries = manager.getBranch();
  const state = {
    session: manager.getSessionId(),
    leaf: manager.getLeafId(),
    entries: entries.map((entry) => entry),
  };
  return createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

function entryTime(entry: SessionEntry): number | undefined {
  const value = (entry as { timestamp?: string | number }).timestamp;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

function hasConversation(ctx: ExtensionContext): boolean {
  return ctx.sessionManager.getBranch().some((entry) => entry.type !== "session" && entry.type !== "compaction");
}

function display(text: string, incomplete: boolean): string {
  return `Recap${incomplete ? " (context was incomplete)" : ""}\n\n${text.trim()}`;
}

export class RecapCache {
  private entry?: RecapCacheEntry;
  get(key: string): RecapCacheEntry | undefined { return this.entry?.key === key ? this.entry : undefined; }
  set(value: RecapCacheEntry): void { this.entry = value; }
  clear(): void { this.entry = undefined; }
}

export default function (pi: ExtensionAPI) {
  const cache = new RecapCache();
  let auto = false;
  let resumedAfterLongGap = false;
  const clear = () => { cache.clear(); resumedAfterLongGap = false; };
  pi.on("session_before_switch", clear);
  pi.on("session_before_fork", clear);
  pi.on("session_shutdown", clear);

  pi.on("session_start", (event, ctx) => {
    cache.clear();
    const reason = String((event as { reason?: string }).reason ?? "");
    const latest = ctx.sessionManager.getBranch().map(entryTime).filter((value): value is number => value !== undefined).at(-1);
    resumedAfterLongGap = reason !== "startup" && latest !== undefined && Date.now() - latest >= AUTO_GAP_MS;
  });

  pi.on("input", (_event, ctx) => {
    if (!auto || !resumedAfterLongGap || !hasConversation(ctx)) return;
    resumedAfterLongGap = false;
    void generate(ctx, false, cache).then((text) => {
      if (text) ctx.ui.notify(text, "info");
    }).catch(() => {
      // Automatic recap is advisory and must never affect message delivery.
    });
  });

  pi.registerCommand("recap", {
    description: "Summarize the current conversation and optionally restore context after a long break",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "recap");
      const parsed = parseRecapArgs(args);
      if (parsed.action === "status") {
        ctx.ui.notify(`Automatic recap is ${auto ? "on" : "off"}.`, "info");
        return;
      }
      if (parsed.action === "auto") {
        auto = parsed.enabled === true;
        ctx.ui.notify(`Automatic recap is now ${auto ? "on" : "off"}.`, "info");
        return;
      }
      if (!hasConversation(ctx)) {
        ctx.ui.notify("Recap: no conversation history is available.", "info");
        return;
      }
      const text = await generate(ctx, parsed.action === "refresh", cache);
      if (text) ctx.ui.notify(text, "info");
    },
  });
}

async function generate(ctx: ExtensionCommandContext, refresh: boolean, cache: RecapCache): Promise<string | undefined> {
  const key = sessionKey(ctx);
  if (!refresh) {
    const cached = cache.get(key);
    if (cached) return display(cached.text, cached.incompleteContext);
  }
  const request = completeSideRequest(contextFor(ctx), {
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: "Create the requested recap now. Use only evidence in the conversation context.",
    model: process.env.PI_RECAP_MODEL || undefined,
    maxOutputTokens: 700,
  }).then((result) => {
    cache.set({ key, text: result.text, incompleteContext: result.incompleteContext });
    return display(result.text, result.incompleteContext);
  });
  return request;
}

export { AUTO_GAP_MS, SYSTEM_PROMPT, sessionKey };
