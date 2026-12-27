import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  createCheckpoint, finishCheckpoint, markCheckpointIncomplete, recordExpectedState, recordOriginalState, storageFor,
  writeCheckpoint, type Checkpoint,
} from "./checkpoints.ts";
import { safeRelativePath, type CheckpointStorageOptions, type StoragePaths } from "./storage.ts";

export type TrackingOutcome = "completed" | "aborted" | "error";
export type TrackingEvent = {
  toolCallId?: string;
  toolName: string;
  args?: { path?: unknown; command?: unknown };
  isError?: boolean;
};

type TaskState = {
  sessionId: string;
  branchId: string;
  prompt: string;
  checkpoint: Checkpoint;
  paths: Set<string>;
  error: boolean;
};

const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls", "glob", "search"]);
const WRITE_TOOLS = new Set(["edit", "write"]);

export function messageText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part) => part && typeof part === "object" && (part as { type?: string }).type === "text")
    .map((part) => (part as { text?: unknown }).text).filter((text): text is string => typeof text === "string").join("\n");
}

export function findUserMessageId(ctx: Pick<ExtensionContext, "sessionManager">, prompt: string): string | undefined {
  const branch = ctx.sessionManager.getBranch();
  for (const entry of [...branch].reverse()) {
    if (entry.type === "message" && entry.message.role === "user" && (!prompt || messageText(entry.message) === prompt)) return entry.id;
  }
  return undefined;
}

export function toolPath(ctx: Pick<ExtensionContext, "cwd">, event: TrackingEvent): string | undefined {
  if (!WRITE_TOOLS.has(event.toolName)) return undefined;
  const path = event.args?.path;
  if (typeof path !== "string" || !path.trim()) return undefined;
  return safeRelativePath(ctx.cwd, path);
}

export class RewindTracker {
  private task?: TaskState;
  private enabled = true;
  private queue: Promise<void> = Promise.resolve();
  private readonly options: CheckpointStorageOptions;
  private readonly limits?: { maxFileBytes?: number };
  private readonly onWarning?: (message: string) => void;
  private readonly toolArgs = new Map<string, { toolName: string; args?: { path?: unknown; command?: unknown } }>();

  constructor(options: CheckpointStorageOptions, onWarning?: (message: string) => void, limits?: { maxFileBytes?: number }) {
    this.options = options;
    this.onWarning = onWarning;
    this.limits = limits;
  }

  get current(): Checkpoint | undefined { return this.task?.checkpoint; }
  get isEnabled(): boolean { return this.enabled; }
  setEnabled(value: boolean): void { this.enabled = value; }

  private enqueue(action: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(action, action).catch((error) => {
      this.onWarning?.(`Checkpoint protection unavailable: ${error instanceof Error ? error.message : String(error)}`);
    });
    return this.queue;
  }

  begin(ctx: ExtensionContext, prompt: string): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    return this.enqueue(async () => {
      const sessionId = ctx.sessionManager.getSessionId();
      const branchId = ctx.sessionManager.getLeafId() ?? "root";
      if (this.task && this.task.sessionId === sessionId && this.task.branchId === branchId) return;
      const checkpoint = await createCheckpoint({
        ...this.options, sessionId, branchId, userMessageId: findUserMessageId(ctx, prompt),
      });
      this.task = { sessionId, branchId, prompt, checkpoint, paths: new Set(), error: false };
    });
  }

  bindUserMessage(ctx: ExtensionContext): Promise<void> {
    return this.enqueue(() => this.bindCurrentUser(ctx));
  }

  private async bindCurrentUser(ctx: ExtensionContext): Promise<void> {
    if (!this.task || this.task.checkpoint.userMessageId) return;
    const id = findUserMessageId(ctx, this.task.prompt);
    if (id) {
      this.task.checkpoint.userMessageId = id;
      this.task.branchId = id;
      this.task.checkpoint.branchId = id;
      await writeCheckpoint(storageFor(this.options), this.task.checkpoint);
    }
  }

  beforeTool(ctx: ExtensionContext, event: TrackingEvent): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    if (event.toolCallId) this.toolArgs.set(event.toolCallId, { toolName: event.toolName, args: event.args });
    return this.enqueue(async () => {
      if (!this.task) {
        const prompt = "";
        const sessionId = ctx.sessionManager.getSessionId();
        const branchId = ctx.sessionManager.getLeafId() ?? "root";
        const checkpoint = await createCheckpoint({ ...this.options, sessionId, branchId, userMessageId: findUserMessageId(ctx, prompt) });
        this.task = { sessionId, branchId, prompt, checkpoint, paths: new Set(), error: false };
      }
      await this.bindCurrentUser(ctx);
      await this.bindPath(ctx, event);
      const task = this.task;
      if (!task) return;
      if (event.toolName === "bash") await markCheckpointIncomplete(storageFor(this.options), task.checkpoint, "bash may modify files; affected paths are not attributable");
      else if (!WRITE_TOOLS.has(event.toolName) && !READ_ONLY_TOOLS.has(event.toolName)) {
        await markCheckpointIncomplete(storageFor(this.options), task.checkpoint, `${event.toolName} may modify files; affected paths are unknown`);
      }
    });
  }

  private async bindPath(ctx: ExtensionContext, event: TrackingEvent): Promise<void> {
    let path: string | undefined;
    try { path = toolPath(ctx, event); } catch (error) {
      const task = this.task;
      if (task) await markCheckpointIncomplete(storageFor(this.options), task.checkpoint, `unsupported tool path: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!path || !this.task) return;
    this.task.paths.add(path);
    await recordOriginalState(storageFor(this.options), this.task.checkpoint, [path], this.limits);
  }

  afterTool(ctx: ExtensionContext, event: TrackingEvent): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    return this.enqueue(async () => {
      const started = event.toolCallId ? this.toolArgs.get(event.toolCallId) : undefined;
      if (event.toolCallId) this.toolArgs.delete(event.toolCallId);
      if (!this.task) return;
      if (event.isError) {
        this.task.error = true;
        return;
      }
      let path: string | undefined;
      try { path = toolPath(ctx, started ?? event); } catch { return; }
      if (path) {
        this.task.paths.add(path);
        await recordExpectedState(storageFor(this.options), this.task.checkpoint, [path], this.limits);
      }
    });
  }

  settle(outcome: TrackingOutcome): Promise<void> {
    return this.enqueue(async () => {
      if (!this.task) return;
      const finalOutcome = outcome === "completed" && this.task.error ? "error" : outcome;
      await finishCheckpoint(storageFor(this.options), this.task.checkpoint, finalOutcome);
      this.task = undefined;
    });
  }

  reset(): Promise<void> { this.toolArgs.clear(); return this.settle("aborted"); }
}

export function checkpointStorage(options: CheckpointStorageOptions): StoragePaths { return storageFor(options); }
