import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { processTree } from "../lib/process-tree";
import { createWorkerLog } from "./worker-logs";
import { redactDiagnostic } from "./diagnostics";
export { redactDiagnostic } from "./diagnostics";

export type ProcessResult = {
  code: number;
  stdout: string;
  stderr: string;
  assistantText: string;
  workerError?: string;
  logPath?: string;
};

export type WorkerOptions = {
  cwd: string;
  prompt: string;
  model?: string;
  thinking?: string;
  tools?: string[];
  onText?: (text: string) => void;
  onActivity?: (text: string) => void;
  idleTimeoutMs?: number;
  toolTimeoutMs?: number;
  killGraceMs?: number;
  invocation?: { command: string; args: string[] };
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : undefined;
}

function textValue(value: unknown): string { return typeof value === "string" ? value : ""; }

export function taskFailures(result: ProcessResult, unchecked: number | undefined, before: string, after: string, dirty: string[]): string[] {
  return [
    unchecked === undefined ? "task section missing" : unchecked > 0 ? `unclosed checkboxes: ${unchecked}` : "",
    before === after ? "no new commit" : "",
    dirty.length ? `dirty tree: ${dirty.join(", ")}` : "",
    result.workerError ? `worker error: ${result.workerError}` : "",
    result.code !== 0 ? `worker exit code: ${result.code}` : "",
  ].filter(Boolean);
}

function lastFailedToolOutput(stdout: string): string | undefined {
  let last: string | undefined;
  const commands = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    if (!line.includes('"type":"tool_execution_') && !line.includes('"type":"tool_use"')) continue;
    try {
      const event = asRecord(JSON.parse(line));
      if (!event) continue;
      const type = textValue(event.type);
      const toolCallId = textValue(event.toolCallId);
      if (type === "tool_execution_start") {
        const args = asRecord(event.args);
        commands.set(toolCallId, textValue(args?.command));
      } else if (type === "tool_execution_end" && event.isError === true) {
        const result = asRecord(event.result);
        const content = result?.content;
        const output = (Array.isArray(content) ? content : [])
          .map(asRecord)
          .filter((part): part is JsonRecord => part !== undefined && part.type === "text")
          .map((part) => textValue(part.text)).join("\n");
        if (output) last = `${commands.get(toolCallId) ?? ""}\n${output.slice(-3000)}`.trim();
      } else {
        const part = asRecord(event.part);
        const state = asRecord(part?.state);
        const input = asRecord(state?.input);
        if (type === "tool_use" && part?.type === "tool" && state?.status === "error") {
          const output = textValue(state.output || state.error).slice(-3000);
          if (output) last = `${textValue(part.tool)} ${textValue(input?.command)}\n${output}`.trim();
        }
      }
    } catch { /* An incomplete event is not a diagnostic. */ }
  }
  return last;
}

export function workerDiagnostic(result: ProcessResult, failures: string[] = []): string {
  const toolOutput = lastFailedToolOutput(result.stdout);
  return redactDiagnostic([
    ...failures.map((reason) => `- ${reason}`),
    result.workerError && !failures.includes(`worker error: ${result.workerError}`) && `worker error: ${result.workerError}`,
    `exit code: ${result.code}`,
    result.logPath && `diagnostic log: ${result.logPath}`,
    toolOutput && `last failed tool output:\n${toolOutput}`,
    result.assistantText ? `assistant: ${result.assistantText.slice(-3000)}` : "empty assistant response",
    result.stderr.slice(-2000),
  ].filter(Boolean).join("\n"));
}

function piInvocation(args: string[]): { command: string; args: string[] } {
  const currentScript = process.argv[1];
  const bunVirtual = currentScript?.startsWith("/$bunfs/root/");
  if (currentScript && !bunVirtual && existsSync(currentScript)) {
    return { command: process.execPath, args: [currentScript, ...args] };
  }
  const executable = basename(process.execPath).toLowerCase();
  if (!/^(node|bun)(\.exe)?$/.test(executable)) return { command: process.execPath, args };
  return { command: "pi", args };
}

type WorkerMessage = {
  role?: string;
  content?: Array<{ type?: string; text?: unknown }>;
  errorMessage?: string;
  stopReason?: string;
};
type WorkerInput = { command?: unknown; path?: unknown; file_path?: unknown };
type WorkerPart = { type?: string; id?: unknown; messageID?: unknown; text?: unknown; tool?: unknown; state?: { status?: string; input?: WorkerInput; output?: unknown; error?: unknown } };
type WorkerEvent = {
  type?: string;
  message?: WorkerMessage | string;
  messages?: WorkerMessage[];
  assistantMessageEvent?: { type?: string; error?: { errorMessage?: string }; reason?: string };
  success?: boolean;
  finalError?: string;
  errorMessage?: string;
  aborted?: boolean;
  error?: { message?: unknown; type?: unknown };
  toolCallId?: string;
  toolName?: string;
  args?: WorkerInput;
  input?: WorkerInput;
  part?: WorkerPart;
};

function messageText(message: WorkerMessage): string {
  if (message.role !== "assistant" || !message.content) return "";
  return message.content.map((part) => part.type === "text" ? String(part.text ?? "") : "").filter(Boolean).join("\n");
}

/** Shared spawn, watchdog, process-tree and private-log machinery for JSON-event workers. */
async function runEventWorker(options: {
  cwd: string;
  invocation: { command: string; args: string[] };
  model?: string;
  onEvent: (event: WorkerEvent, activeTools: Map<string, number>) => void;
  finalState: () => { assistantText: string; workerError?: string };
  idleTimeoutMs?: number;
  toolTimeoutMs?: number;
  killGraceMs?: number;
}): Promise<ProcessResult> {
  const idleMs = options.idleTimeoutMs ?? Number(process.env.RALPHEX_WORKER_IDLE_TIMEOUT_MS ?? 600000);
  const toolMs = options.toolTimeoutMs ?? Number(process.env.RALPHEX_WORKER_TOOL_TIMEOUT_MS ?? 0);
  for (const value of [idleMs, toolMs]) if (!Number.isFinite(value) || value < 0) throw new Error("Worker timeouts must be nonnegative milliseconds (0 disables)");
  const log = createWorkerLog();
  const logPath = log.path;
  return new Promise((resolve) => {
    const child = spawn(options.invocation.command, options.invocation.args, {
      cwd: options.cwd,
      shell: false,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let buffer = "";
    let terminalError: string | undefined;
    let lastActivity = Date.now();
    const activeTools = new Map<string, number>();
    const tree = processTree(child, options.killGraceMs, (message) => { stderr += `${message}\n`; });
    const timer = setInterval(() => {
      if (terminalError) return;
      const now = Date.now();
      const toolExpired = toolMs > 0 && [...activeTools.values()].some((start) => now - start >= toolMs);
      if (toolExpired || (activeTools.size === 0 && idleMs > 0 && now - lastActivity >= idleMs)) {
        terminalError = `watchdog: ${toolExpired ? "tool execution" : "worker inactivity"} timeout (${toolExpired ? toolMs : idleMs}ms)`;
        tree.stop();
      }
    }, Math.max(10, Math.min(1000, idleMs || 1000, toolMs || 1000)));
    let finished = false;
    const finish = (code: number) => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      tree.dispose();
      const state = options.finalState();
      const result = { code, stdout, stderr, assistantText: state.assistantText, workerError: terminalError ?? state.workerError, logPath };
      try {
        log.finish({ ...result, cwd: options.cwd, model: options.model });
      } catch (error) {
        result.workerError = `${result.workerError ?? ""}\nCannot save diagnostic log: ${String(error)}`;
      }
      resolve(result);
    };

    const consume = (line: string) => {
      if (!line.trim()) return;
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          options.onEvent(parsed as WorkerEvent, activeTools);
        }
      } catch {
        // Keep malformed/non-event output in stdout for diagnostics.
      }
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      lastActivity = Date.now();
      const text = typeof chunk === "string" ? chunk : String(chunk);
      stdout += text;
      buffer += text;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) consume(line);
    });
    child.stderr.on("data", (chunk) => { lastActivity = Date.now(); stderr += typeof chunk === "string" ? chunk : String(chunk); });
    child.on("error", (error) => {
      terminalError = error.message;
      stderr += `${error.message}\n`;
      finish(1);
    });
    child.on("close", (code) => {
      if (buffer.trim()) consume(buffer);
      finish(code ?? 1);
    });
  });
}

export async function runPiWorker(options: WorkerOptions): Promise<ProcessResult> {
  const args = [
    "--mode", "json", "-p", "--no-session",
    "--no-extensions", "--no-skills", "--no-prompt-templates",
  ];
  if (options.model) args.push("--model", options.model);
  if (options.thinking) args.push("--thinking", options.thinking);
  if (options.tools) args.push("--tools", options.tools.join(","));
  args.push(options.prompt);

  let assistantText = "";
  let workerError: string | undefined;
  const acceptMessage = (message: WorkerMessage) => {
    if (message?.role !== "assistant") return;
    workerError = message.errorMessage || (message.stopReason && ["error", "aborted"].includes(message.stopReason) ? `assistant stopReason=${message.stopReason}` : undefined);
    assistantText = messageText(message);
    if (assistantText) options.onText?.(assistantText);
  };
  return runEventWorker({
    cwd: options.cwd,
    invocation: options.invocation ?? piInvocation(args),
    model: options.model,
    idleTimeoutMs: options.idleTimeoutMs,
    toolTimeoutMs: options.toolTimeoutMs,
    killGraceMs: options.killGraceMs,
    onEvent: (event, activeTools) => {
      if (event.type === "message_end" && event.message && typeof event.message !== "string") acceptMessage(event.message);
      if (event.type === "agent_end") {
        const last = event.messages?.filter((message) => message.role === "assistant").at(-1);
        if (last) acceptMessage(last);
      }
      if (event.type === "message_update" && event.assistantMessageEvent?.type === "error") {
        const update = event.assistantMessageEvent;
        workerError = update.error?.errorMessage || update.reason || "provider stream error";
      }
      if (event.type === "auto_retry_end" && !event.success) workerError = event.finalError || "automatic retry exhausted";
      if (event.type === "compaction_end" && (event.errorMessage || event.aborted)) workerError = event.errorMessage || "compaction aborted";
      if (event.type === "tool_execution_end") activeTools.delete(String(event.toolCallId ?? "tool"));
      if (event.type === "tool_execution_start") {
        activeTools.set(String(event.toolCallId ?? "tool"), Date.now());
        const name = String(event.toolName ?? "tool");
        const input = event.args ?? event.input ?? {};
        const detail = name === "bash"
          ? String(input.command ?? "")
          : String(input.path ?? input.file_path ?? "");
        options.onActivity?.(detail ? `${name}: ${detail}` : name);
      }
    },
    finalState: () => ({ assistantText, workerError }),
  });
}

/** One isolated `opencode run` per attempt: a fresh session without --continue/--session/--worktree and no secrets in argv. */
export async function runOpenCodeWorker(options: WorkerOptions): Promise<ProcessResult> {
  if (!options.model) throw new Error("OpenCode worker requires --model opencode/<name>");
  const invocation = options.invocation ?? {
    command: "opencode",
    args: ["run", "--model", options.model, "--format", "json", "--auto", options.prompt],
  };
  const textParts: { id: string; text: string }[] = [];
  let workerError: string | undefined;
  return runEventWorker({
    cwd: options.cwd,
    invocation,
    model: options.model,
    idleTimeoutMs: options.idleTimeoutMs,
    toolTimeoutMs: options.toolTimeoutMs,
    killGraceMs: options.killGraceMs,
    onEvent: (event, activeTools) => {
      if (!event || typeof event !== "object") return;
      const part = event.part;
      if (event.type === "text" && part?.type === "text" && typeof part.text === "string" && part.text) {
        // Streaming updates reuse the part id; only the latest text of each part counts.
        const id = String(part.id ?? `text-${textParts.length}`);
        const existing = textParts.find((candidate) => candidate.id === id);
        if (existing) existing.text = part.text;
        else textParts.push({ id, text: part.text });
        const text = textParts.map((candidate) => candidate.text).filter(Boolean).join("\n").trim();
        // A text part after an error event means OpenCode recovered; only a final error stays a failure.
        workerError = undefined;
        if (text) options.onText?.(text);
        return;
      }
      if (event.type === "error") {
        const errorMessage = event.error && typeof event.error.message === "string" ? event.error.message : undefined;
        const errorType = event.error && typeof event.error.type === "string" ? event.error.type : undefined;
        const eventMessage = typeof event.message === "string" ? event.message : undefined;
        const message = errorMessage?.trim() || errorType?.trim() || eventMessage?.trim() || "";
        workerError = message || "opencode reported an error event";
        return;
      }
      if (event.type === "tool_use" && part?.type === "tool") {
        const id = String(part.id ?? part.messageID ?? "tool");
        const status = String(part.state?.status ?? "running");
        if (status === "completed" || status === "error") {
          activeTools.delete(id);
          return;
        }
        if (!activeTools.has(id)) {
          activeTools.set(id, Date.now());
          const name = String(part.tool ?? "tool");
          const input = part.state?.input ?? {};
          const detail = String(input.command ?? input.path ?? input.file_path ?? "");
          options.onActivity?.(detail ? `${name}: ${detail}` : name);
        }
      }
    },
    finalState: () => {
      const assistantText = textParts.map((candidate) => candidate.text).filter(Boolean).join("\n").trim();
      return {
        assistantText,
        // A missing or non-text final answer is never a silent success, even at exit code zero.
        workerError: workerError ?? (assistantText ? undefined : "opencode produced no assistant text"),
      };
    },
  });
}

export async function runCommand(options: {
  command: string;
  args: string[];
  cwd: string;
  stdin?: string;
  timeoutMs?: number;
  killGraceMs?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      detached: process.platform !== "win32",
      stdio: [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const tree = processTree(child, options.killGraceMs, (message) => { stderr += `${message}\n`; });
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      tree.dispose();
      resolve({ code: timedOut ? 124 : code, stdout, stderr, assistantText: stdout.trim() });
    };
    const timer = options.timeoutMs ? setTimeout(() => {
      timedOut = true;
      stderr += `process timed out after ${options.timeoutMs}ms\n`;
      tree.stop();
    }, options.timeoutMs) : undefined;

    child.stdout?.on("data", (chunk) => { stdout += typeof chunk === "string" ? chunk : String(chunk); });
    child.stderr?.on("data", (chunk) => { stderr += typeof chunk === "string" ? chunk : String(chunk); });
    child.on("error", (error) => { stderr += `${error.message}\n`; finish(1); });
    child.on("close", (code) => finish(code ?? 1));
    if (options.stdin !== undefined) {
      child.stdin?.on("error", (error) => { stderr += `${error.message}\n`; });
      child.stdin?.end(options.stdin);
    }
  });
}
