import type { Message } from "@earendil-works/pi-ai";
import { getSessionContextSnapshot, type SessionContextSnapshot } from "../lib/session-context.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type ContextUsageBreakdown = {
  systemPrompt: number | null;
  toolDescriptions: number | null;
  skills: number | null;
  userMessages: number;
  assistantMessages: number;
  toolResults: number;
  unallocated: number | null;
  approximate: boolean;
  toolDetails: Array<{ name: string; size: number; description: string }>;
};

export type ContextReportData = ContextUsageBreakdown & {
  contextWindow: number | null;
  tokens: number | null;
  percent: number | null;
  incomplete: boolean;
  omittedMessages: number;
};

function tokensFor(value: unknown): number {
  return Math.max(1, Math.ceil(JSON.stringify(value).length / 4));
}

function messageTokens(message: Message): number {
  return tokensFor(message);
}

function safeToolDescription(message: Message): string {
  if (message.role !== "toolResult") return "tool result";
  const content = Array.isArray(message.content) ? message.content : [];
  const textLength = content.filter((part) => part.type === "text").reduce((sum, part) => sum + part.text.length, 0);
  return textLength > 0 ? `text output (${textLength.toLocaleString()} chars)` : (message.isError ? "tool returned an error" : "structured or non-text result");
}

function toolName(message: Message): string {
  if (message.role === "toolResult") return message.toolName || message.toolCallId || "tool";
  return "tool";
}

/** Build an explicitly approximate breakdown of the active, compaction-aware context. */
export function estimateContextBreakdown(messages: Message[], systemPrompt?: string, contextWindow?: number | null): ContextUsageBreakdown {
  let userMessages = 0;
  let assistantMessages = 0;
  let toolResults = 0;
  const toolDetails: ContextUsageBreakdown["toolDetails"] = [];
  for (const message of messages) {
    const size = messageTokens(message);
    if (message.role === "user") userMessages += size;
    else if (message.role === "assistant") assistantMessages += size;
    else if (message.role === "toolResult") {
      toolResults += size;
      toolDetails.push({ name: toolName(message), size, description: safeToolDescription(message) });
    }
  }
  const rawSystemTokens = systemPrompt ? tokensFor(systemPrompt) : null;
  const toolDescriptions = systemPrompt ? estimateToolDescriptionTokens(systemPrompt) : null;
  const skills = systemPrompt ? estimateSkillTokens(systemPrompt) : null;
  const systemPromptTokens = rawSystemTokens === null ? null : Math.max(0, rawSystemTokens - (toolDescriptions ?? 0) - (skills ?? 0));
  const allocated = [systemPromptTokens, toolDescriptions, skills, userMessages, assistantMessages, toolResults]
    .filter((value): value is number => value !== null)
    .reduce((sum, value) => sum + value, 0);
  const unallocated = typeof contextWindow === "number" && Number.isFinite(contextWindow)
    ? Math.max(0, contextWindow - allocated)
    : null;
  return { systemPrompt: systemPromptTokens, toolDescriptions, skills, userMessages, assistantMessages, toolResults, unallocated, approximate: true, toolDetails };
}

function estimateToolDescriptionTokens(prompt: string): number {
  const marker = prompt.match(/(?:Available tools|Tools available)[:\s]([\s\S]*)/i);
  return marker ? Math.ceil(marker[1].length / 4) : 0;
}

function estimateSkillTokens(prompt: string): number | null {
  const matches = prompt.match(/(?:^|\n)(?:Active )?Skills?:\s*[^\n]+(?:\n(?!\n).*)*/gi);
  return matches ? Math.ceil(matches.join("\n").length / 4) : null;
}

export function getContextBreakdown(ctx: ExtensionContext): { snapshot: SessionContextSnapshot; data: ContextReportData } {
  const snapshot = getSessionContextSnapshot(ctx);
  const usage = typeof ctx.getContextUsage === "function" ? ctx.getContextUsage() : undefined;
  const systemPrompt = typeof ctx.getSystemPrompt === "function" ? ctx.getSystemPrompt() : undefined;
  const data = estimateContextBreakdown(snapshot.messages, systemPrompt, usage?.contextWindow ?? ctx.model?.contextWindow ?? null);
  return {
    snapshot,
    data: {
      ...data,
      contextWindow: usage?.contextWindow ?? ctx.model?.contextWindow ?? null,
      tokens: usage?.tokens ?? null,
      percent: usage?.percent ?? null,
      incomplete: snapshot.incomplete,
      omittedMessages: snapshot.omittedMessages,
    },
  };
}

export function formatTokens(value: number | null): string {
  return value === null ? "unknown" : `${value.toLocaleString()} tok`;
}

export function renderContextReport(data: ContextReportData, width = 72): string[] {
  const title = data.tokens === null || data.percent === null
    ? "Context usage: unavailable (Pi has not reported a current estimate)"
    : `Context usage: ${formatTokens(data.tokens)} / ${formatTokens(data.contextWindow)} (${data.percent.toFixed(1)}%)`;
  const barWidth = Math.max(10, Math.min(42, width - 26));
  const filled = data.percent === null ? 0 : Math.min(barWidth, Math.round((data.percent / 100) * barWidth));
  const bar = `[${"#".repeat(filled)}${"-".repeat(barWidth - filled)}]`;
  const lines = [title, data.percent === null ? "  [unknown]" : `  ${bar}`, "", "Approximate distribution (categories may overlap; not a precise sum):"];
  const rows: Array<[string, number | null]> = [
    ["System prompt", data.systemPrompt],
    ["Tool descriptions", data.toolDescriptions],
    ["User messages", data.userMessages],
    ["Model responses", data.assistantMessages],
    ["Tool results", data.toolResults],
    ["Unallocated context", data.unallocated],
  ];
  for (const [label, value] of rows) lines.push(`  ${label.padEnd(22)} ${formatTokens(value)}`);
  if (data.skills !== null) lines.push(`  ${"Skills (detected)".padEnd(22)} ${formatTokens(data.skills)}`);
  if (data.toolDetails.length) {
    lines.push("", "Largest tool results (names and safe summaries only):");
    for (const item of [...data.toolDetails].sort((a, b) => b.size - a.size).slice(0, 5)) {
      lines.push(`  ${item.name}: ${formatTokens(item.size)} — ${item.description}`);
    }
  }
  lines.push("", "Suggestions: compact or summarize old work, reduce repeated instructions, and trim large tool outputs.");
  if (data.incomplete || data.omittedMessages > 0) lines.push("Context snapshot is incomplete; older or unfinished records were omitted.");
  return lines;
}
