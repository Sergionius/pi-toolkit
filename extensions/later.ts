import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { recordCommandUsage } from "./lib/usage-events.ts";

const UNIT_MS: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1_000 };
const MAX_DELAY_MS = 24 * UNIT_MS.h;
const DELAY_PATTERN = /^(?:\d+[hms])+$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;
const PAYLOAD_PREVIEW_LIMIT = 80;

const USAGE =
  "Usage: /later <delay|HH:MM> <command or message> (e.g. /later 30m /ralphex-exec plan.md | /later at 15:01 check the build) | /later list | /later cancel [<id|all>]";

type MinimalUi = {
  notify: (message: string, type?: "info" | "warning" | "error") => void;
  setStatus: (key: string, text: string | undefined) => void;
  select?: (title: string, options: string[]) => Promise<string | undefined>;
  confirm?: (title: string, message: string) => Promise<boolean>;
  input?: (title: string, placeholder?: string) => Promise<string | undefined>;
  editor?: (title: string, prefill?: string) => Promise<string | undefined>;
};

export type LaterTask = { id: number; payload: string; fireAt: number };

export type LaterPlan =
  | { action: "schedule"; delayMs: number; payload: string; atLabel?: string }
  | { action: "list" }
  | { action: "cancel"; target: string }
  | { action: "error"; reason: string }
  | { action: "usage"; reason?: string };

export function parseDelayMs(raw: string): number | null {
  const token = raw.trim().toLowerCase();
  if (!DELAY_PATTERN.test(token)) return null;
  let ms = 0;
  for (const match of token.matchAll(/(\d+)([hms])/g)) ms += Number(match[1]) * UNIT_MS[match[2]];
  if (ms <= 0 || ms > MAX_DELAY_MS) return null;
  return ms;
}

export function parseLaterArgs(raw: string, now: number = Date.now()): LaterPlan {
  const args = raw.trim();
  if (!args) return { action: "usage" };
  if (args === "list") return { action: "list" };

  const cancelMatch = /^cancel(?:\s+(\S+))?$/.exec(args);
  if (cancelMatch) {
    if (!cancelMatch[1]) return { action: "cancel", target: "" };
    return { action: "cancel", target: cancelMatch[1] };
  }

  const prefixed = /^(at|в)\s+(\S+)(?:\s+([\s\S]+))?$/.exec(args);
  if (prefixed && TIME_PATTERN.test(prefixed[2])) return parseAbsolutePlan(prefixed[2], prefixed[3] ?? "", now);

  const match = /^(\S+)(?:\s+([\s\S]+))?$/.exec(args);
  if (!match) return { action: "usage" };
  if (TIME_PATTERN.test(match[1])) return parseAbsolutePlan(match[1], match[2] ?? "", now);
  const delayMs = parseDelayMs(match[1]);
  if (delayMs === null) {
    return { action: "usage", reason: `Invalid delay "${match[1]}". Use h/m/s like 90s, 45m, or 1h30m, or a local time like 15:01 (max 24h).` };
  }
  const payload = (match[2] ?? "").trim();
  if (!payload) return { action: "usage", reason: "Add the command or message to run after the delay." };
  return { action: "schedule", delayMs, payload };
}

function parseAbsolutePlan(token: string, rawPayload: string, now: number): LaterPlan {
  const [hours, minutes] = token.split(":").map(Number);
  if (hours > 23 || minutes > 59) return { action: "error", reason: `"${token}" is not a valid local time (HH:MM).` };
  const payload = rawPayload.trim();
  if (!payload) return { action: "usage", reason: "Add the command or message to run after the delay." };
  const target = new Date(now);
  target.setHours(hours, minutes, 0, 0);
  const delayMs = target.getTime() - now;
  if (delayMs <= 0) return { action: "error", reason: `"${token}" has already passed today. Use a future time or a relative delay like 1h30m.` };
  return { action: "schedule", delayMs, payload, atLabel: token };
}

export function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

function previewPayload(payload: string): string {
  const firstLine = payload.split("\n", 1)[0].trim();
  return firstLine.length > PAYLOAD_PREVIEW_LIMIT ? `${firstLine.slice(0, PAYLOAD_PREVIEW_LIMIT - 1)}…` : firstLine;
}

export function formatLaterList(tasks: LaterTask[], now: number = Date.now(), waitingForIdle = (_task: LaterTask) => false): string {
  if (tasks.length === 0) return "No pending /later tasks.";
  const lines = tasks.map((task) => {
    const at = new Date(task.fireAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const state = waitingForIdle(task) ? "waiting for idle; " : "";
    return `  #${task.id} in ${formatRemaining(task.fireAt - now)} (at ${at}; ${state}pending) ${previewPayload(task.payload)}`;
  });
  return `Pending /later tasks:\n${lines.join("\n")}`;
}

export class LaterScheduler {
  private tasks = new Map<number, { task: LaterTask; timer: ReturnType<typeof setTimeout> }>();
  private nextId = 1;

  constructor(private readonly onFire: (task: LaterTask) => void, private readonly canFire: () => boolean = () => true) {}

  schedule(delayMs: number, payload: string, now: number = Date.now(), id?: number): LaterTask {
    const taskId = id ?? this.nextId++;
    if (id !== undefined) this.nextId = Math.max(this.nextId, id + 1);
    const task: LaterTask = { id: taskId, payload, fireAt: now + delayMs };
    const fire = () => {
      const entry = this.tasks.get(taskId);
      if (!entry) return;
      if (!this.canFire()) {
        entry.timer = setTimeout(fire, 250);
        return;
      }
      this.tasks.delete(taskId);
      this.onFire(entry.task);
    };
    const timer = setTimeout(fire, delayMs);
    this.tasks.set(taskId, { task, timer });
    return task;
  }

  cancel(id: number): LaterTask | null {
    const entry = this.tasks.get(id);
    if (!entry) return null;
    clearTimeout(entry.timer);
    this.tasks.delete(id);
    return entry.task;
  }

  cancelAll(): LaterTask[] {
    const cancelled = this.list();
    for (const { timer } of this.tasks.values()) clearTimeout(timer);
    this.tasks.clear();
    return cancelled;
  }

  update(id: number, delayMs: number, payload: string, now: number = Date.now()): LaterTask | null {
    if (!this.tasks.has(id)) return null;
    this.cancel(id);
    return this.schedule(delayMs, payload, now, id);
  }

  runNow(id: number): LaterTask | null {
    const entry = this.tasks.get(id);
    if (!entry) return null;
    clearTimeout(entry.timer);
    this.tasks.delete(id);
    this.onFire(entry.task);
    return entry.task;
  }

  list(): LaterTask[] {
    return [...this.tasks.values()].map(({ task }) => task).sort((a, b) => a.fireAt - b.fireAt || a.id - b.id);
  }

  isWaiting(task: LaterTask): boolean { return task.fireAt <= Date.now() && !this.canFire(); }
  get size(): number { return this.tasks.size; }
  nextFireAt(): number | null { return this.list()[0]?.fireAt ?? null; }
  clear(): void { for (const { timer } of this.tasks.values()) clearTimeout(timer); this.tasks.clear(); }
}

export function commandName(payload: string): string | null {
  if (!payload.startsWith("/")) return null;
  const name = payload.slice(1).split(/\s/, 1)[0];
  return name.includes("/") ? null : name;
}

export function sendLaterPayload(pi: ExtensionAPI, payload: string): void {
  const options: { deliverAs: "followUp"; expandPromptTemplates?: boolean } = { deliverAs: "followUp" };
  if (commandName(payload) !== null) options.expandPromptTemplates = true;
  pi.sendUserMessage(payload, options);
}

async function chooseTask(ui: MinimalUi, scheduler: LaterScheduler, title: string): Promise<LaterTask | null> {
  if (!ui.select) return null;
  const tasks = scheduler.list();
  if (!tasks.length) return null;
  const selected = await ui.select(title, tasks.map((task) => `#${task.id} in ${formatRemaining(task.fireAt - Date.now())}: ${previewPayload(task.payload)}`));
  if (!selected) return null;
  const id = Number(/^#(\d+)/.exec(selected)?.[1]);
  return scheduler.list().find((task) => task.id === id) ?? null;
}

export default function (pi: ExtensionAPI) {
  let latestUi: MinimalUi | null = null;
  let context: ExtensionCommandContext | null = null;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let compacting = false;

  const safeNotify = (message: string, type?: "info" | "warning" | "error") => { try { latestUi?.notify(message, type); } catch { /* stale UI */ } };
  const updateStatus = () => {
    try {
      if (!latestUi) return;
      const nextFireAt = scheduler.nextFireAt();
      if (nextFireAt === null && ticker) { clearInterval(ticker); ticker = undefined; }
      latestUi.setStatus("later", nextFireAt === null ? undefined : `later: ${scheduler.size} pending, ${nextFireAt <= Date.now() ? "waiting for idle" : `next in ${formatRemaining(nextFireAt - Date.now())}`}`);
    } catch { /* cosmetic */ }
  };
  const supported = (payload: string) => {
    const name = commandName(payload);
    return name === null || name === "compact" || pi.getCommands().some((command) => command.name === name);
  };
  const scheduler = new LaterScheduler((task) => {
    try {
      if (!supported(task.payload)) throw new Error("Command is unavailable or unsupported");
      safeNotify(`/later #${task.id} dispatched: ${previewPayload(task.payload)}`, "info");
      if (/^\/compact(?:\s|$)/.test(task.payload)) {
        compacting = true;
        const currentContext = context;
        if (!currentContext) throw new Error("Pi context is unavailable");
        currentContext.compact({ customInstructions: task.payload.slice("/compact".length).trim() || undefined, onComplete: () => { compacting = false; }, onError: (error) => { compacting = false; safeNotify(error.message, "error"); } });
      } else sendLaterPayload(pi, task.payload);
    } catch (error) { compacting = false; safeNotify(`/later #${task.id} failed: ${String(error)}`, "error"); }
    finally { updateStatus(); }
  }, () => !!context && !compacting && context.isIdle() && !context.hasPendingMessages());

  const notifyUnsupported = (ui: MinimalUi) => ui.notify("Unsupported command. /later supports loaded extension, skill and prompt commands, plus /compact; other built-in commands cannot be scheduled.", "warning");
  const scheduleTask = (plan: Extract<LaterPlan, { action: "schedule" }>, ui: MinimalUi) => {
    if (!supported(plan.payload)) { notifyUnsupported(ui); return null; }
    const task = scheduler.schedule(plan.delayMs, plan.payload);
    if (!ticker) ticker = setInterval(updateStatus, 1_000);
    const confirmation = plan.atLabel ? `Scheduled /later #${task.id} at ${plan.atLabel} (in ${formatRemaining(plan.delayMs)})` : `Scheduled /later #${task.id} in ${formatRemaining(plan.delayMs)}`;
    ui.notify(`${confirmation}: ${previewPayload(task.payload)}. Cancel with /later cancel ${task.id}`, "info");
    updateStatus();
    return task;
  };

  const interactiveMenu = async (ui: MinimalUi) => {
    if (!ui.select || !ui.input) { ui.notify(USAGE, "warning"); return; }
    while (true) {
      const tasks = scheduler.list();
      const options = tasks.map((task) => `#${task.id} in ${formatRemaining(task.fireAt - Date.now())}${scheduler.isWaiting(task) ? " (waiting for idle)" : ""}: ${previewPayload(task.payload)}`);
      options.push("Create task", "Cancel all", "Close");
      const choice = await ui.select("/later — choose a task or action", options);
      if (!choice || choice === "Close") return;
      if (choice === "Cancel all") {
        const confirmed = ui.confirm ? await ui.confirm("Cancel all /later tasks?", `Cancel ${scheduler.size} pending task(s)?`) : false;
        if (confirmed) ui.notify(`Cancelled ${scheduler.cancelAll().length} /later task(s).`, "info");
        updateStatus();
        continue;
      }
      if (choice === "Create task") {
        const when = (await ui.input("When?", "30m or HH:MM"))?.trim();
        const payload = (await ui.editor?.("What should run?", ""))?.trim() ?? (await ui.input("What should run?"))?.trim();
        if (!when || !payload) continue;
        const plan = parseLaterArgs(`${when} ${payload}`);
        if (plan.action === "schedule") scheduleTask(plan, ui); else ui.notify(plan.action === "error" || plan.action === "usage" ? plan.reason ?? "Invalid schedule." : "Invalid schedule.", "warning");
        continue;
      }
      const id = Number(/^#(\d+)/.exec(choice)?.[1]);
      if (!Number.isInteger(id)) continue;
      const task = scheduler.list().find((item) => item.id === id);
      if (!task) { ui.notify(`Task #${id} is no longer pending.`, "warning"); continue; }
      const action = await ui.select(`Task #${id}`, ["Run now", "Change time", "Edit content", "Cancel", "Back"]);
      if (!action || action === "Back") continue;
      if (action === "Run now") {
        const current = scheduler.runNow(id);
        ui.notify(current ? `Running /later #${id} now: ${previewPayload(current.payload)}` : `Task #${id} is no longer pending.`, current ? "info" : "warning");
      } else if (action === "Cancel") {
        const current = scheduler.cancel(id);
        ui.notify(current ? `Cancelled /later #${id}: ${previewPayload(current.payload)}` : `Task #${id} is no longer pending.`, current ? "info" : "warning");
      } else if (action === "Edit content") {
        const payload = (await ui.editor?.(`Edit task #${id}`, task.payload))?.trim() ?? (await ui.input("Edit content", task.payload))?.trim();
        if (payload && supported(payload)) scheduler.update(id, Math.max(1, task.fireAt - Date.now()), payload);
        else if (payload) notifyUnsupported(ui);
      } else if (action === "Change time") {
        const when = (await ui.input("When?", "30m or HH:MM"))?.trim();
        if (!when) continue;
        const plan = parseLaterArgs(`${when} ${task.payload}`);
        if (plan.action === "schedule") scheduler.update(id, plan.delayMs, task.payload); else ui.notify(plan.action === "error" || plan.action === "usage" ? plan.reason ?? "Invalid schedule." : "Invalid schedule.", "warning");
      }
      updateStatus();
    }
  };

  pi.registerCommand("later", {
    description: "Run a command or send a message after a delay, e.g. /later 30m /ralphex-exec plan.md",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "later");
      latestUi = ctx.ui ?? null; context = ctx;
      if (!args.trim()) { await interactiveMenu(ctx.ui); return; }
      const plan = parseLaterArgs(args);
      if (plan.action === "usage") { ctx.ui.notify(plan.reason ? `${plan.reason}\n${USAGE}` : USAGE, "warning"); return; }
      if (plan.action === "error") { ctx.ui.notify(plan.reason, "warning"); return; }
      if (plan.action === "list") { ctx.ui.notify(formatLaterList(scheduler.list(), Date.now(), (task) => scheduler.isWaiting(task)), "info"); return; }
      if (plan.action === "cancel" && !plan.target) {
        const task = await chooseTask(ctx.ui, scheduler, "Cancel which /later task?");
        if (!task) { ctx.ui.notify(scheduler.size ? USAGE : "No pending /later tasks.", "warning"); return; }
        const cancelled = scheduler.cancel(task.id);
        ctx.ui.notify(cancelled ? `Cancelled /later #${cancelled.id}: ${previewPayload(cancelled.payload)}` : `Task #${task.id} is no longer pending.`, cancelled ? "info" : "warning");
        updateStatus(); return;
      }
      if (plan.action === "cancel") {
        if (plan.target === "all") {
          const cancelled = scheduler.cancelAll();
          ctx.ui.notify(cancelled.length ? `Cancelled ${cancelled.length} /later task(s).` : "No pending /later tasks.", "info");
        } else {
          const id = Number(plan.target); const task = Number.isInteger(id) && id > 0 ? scheduler.cancel(id) : null;
          ctx.ui.notify(task ? `Cancelled /later #${task.id}: ${previewPayload(task.payload)}` : `No pending /later task #${plan.target}.`, task ? "info" : "warning");
        }
        updateStatus(); return;
      }
      scheduleTask(plan, ctx.ui);
    },
  });

  const cancelOnSessionChange = () => { const cancelled = scheduler.cancelAll(); if (cancelled.length) safeNotify(`Session changed: cancelled ${cancelled.length} pending /later task(s).`, "warning"); updateStatus(); };
  pi.on("session_before_switch", cancelOnSessionChange);
  pi.on("session_before_fork", cancelOnSessionChange);
  pi.on("session_shutdown", () => { scheduler.clear(); updateStatus(); context = null; latestUi = null; compacting = false; });
}
