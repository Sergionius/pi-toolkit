import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Checkpoint } from "./checkpoints.ts";
import { messageText } from "./tracking.ts";

export type RewindProtection = "protected" | "partial" | "dialog";
export type RewindTask = {
  id: string;
  parentId?: string;
  createdAt?: string;
  description: string;
  checkpoint?: Checkpoint;
  protection: RewindProtection;
  files: number;
  limitations: string[];
};

export type RewindAction = "code-dialog" | "code" | "dialog" | "preview" | "cancel";

function entryTime(entry: SessionEntry): string | undefined {
  return typeof entry?.timestamp === "string" ? entry.timestamp : undefined;
}

function checkpointFor(checkpoints: Checkpoint[], id: string): Checkpoint | undefined {
  return checkpoints.find((point) => point.userMessageId === id);
}

export function taskRows(branch: SessionEntry[], checkpoints: Checkpoint[]): RewindTask[] {
  const tasks: RewindTask[] = [];
  for (const entry of branch) {
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const point = checkpointFor(checkpoints, entry.id);
    const files = point ? new Set([...Object.keys(point.files), ...Object.keys(point.expected)]).size : 0;
    const protection: RewindProtection = !point || files === 0 ? "dialog" : point.complete ? "protected" : "partial";
    tasks.push({
      id: entry.id,
      parentId: typeof entry.parentId === "string" ? entry.parentId : undefined,
      createdAt: entryTime(entry),
      description: messageText(entry.message).replace(/\s+/g, " ").trim() || "(empty user task)",
      checkpoint: point,
      protection,
      files,
      limitations: point?.limitations ?? [],
    });
  }
  return tasks;
}

export function protectionLabel(protection: RewindProtection): string {
  if (protection === "protected") return "protected";
  if (protection === "partial") return "partial protection";
  return "dialog navigation only";
}

export function formatTask(task: RewindTask): string {
  const time = task.createdAt ? new Date(task.createdAt).toLocaleString() : "unknown time";
  const files = task.files ? `${task.files} file(s)` : "no tracked files";
  return `${time} — ${protectionLabel(task.protection)} — ${files} — ${task.description}`;
}

export function dialogTarget(task: RewindTask): string | undefined {
  return task.parentId;
}

export function actionLabels(task: RewindTask): string[] {
  const actions = ["Restore code and dialog", "Restore code only", "Restore dialog only", "Preview"];
  if (task.protection !== "protected") actions.splice(0, 2);
  if (!dialogTarget(task)) return actions.filter((action) => !action.includes("dialog"));
  return [...actions, "Cancel"];
}

export function parseAction(label: string): RewindAction {
  if (label === "Restore code and dialog") return "code-dialog";
  if (label === "Restore code only") return "code";
  if (label === "Restore dialog only") return "dialog";
  if (label === "Preview") return "preview";
  return "cancel";
}
