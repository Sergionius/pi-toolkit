import { buildSessionContext, convertToLlm } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, Message, ToolResultMessage } from "@earendil-works/pi-ai";

export type SessionContextSource = Pick<ExtensionContext, "sessionManager">;

export type SessionContextSnapshot = {
  messages: Message[];
  sourceEntryCount: number;
  omittedMessages: number;
  incomplete: boolean;
  leafId: string | null;
};

function isAssistant(message: Message): message is AssistantMessage {
  return message.role === "assistant";
}

function isToolResult(message: Message): message is ToolResultMessage {
  return message.role === "toolResult";
}

/** Remove active/orphaned tool protocol records before a transcript is sent elsewhere. */
export function removeInvalidToolPairs(messages: Message[]): { messages: Message[]; incomplete: boolean } {
  const callPositions = new Map<string, number>();
  const completed = new Set<string>();
  const resultPositions = new Map<string, number>();
  messages.forEach((message, index) => {
    if (isAssistant(message)) {
      for (const part of message.content) {
        if (part.type === "toolCall") callPositions.set(part.id, index);
      }
    } else if (isToolResult(message)) {
      const callPosition = callPositions.get(message.toolCallId);
      if (callPosition !== undefined && callPosition < index && !resultPositions.has(message.toolCallId)) {
        completed.add(message.toolCallId);
        resultPositions.set(message.toolCallId, index);
      }
    }
  });

  let incomplete = false;
  const result: Message[] = [];
  messages.forEach((message, index) => {
    if (isAssistant(message)) {
      if (message.stopReason === "pending") incomplete = true;
      const toolCalls = message.content.filter((part) => part.type === "toolCall");
      const kept = message.content.filter((part) => part.type !== "toolCall" || completed.has(part.id));
      if (toolCalls.length !== kept.filter((part) => part.type === "toolCall").length) incomplete = true;
      if (message.stopReason !== "pending" && kept.length > 0) result.push(kept.length === message.content.length ? message : { ...message, content: kept });
    } else if (isToolResult(message)) {
      if (completed.has(message.toolCallId) && resultPositions.get(message.toolCallId) === index) result.push(message);
      else incomplete = true;
    } else {
      result.push(message);
    }
  });
  return { messages: result, incomplete };
}

/** Read only the active, compaction-aware branch through SessionManager's public API. */
export function getSessionContextSnapshot(source: SessionContextSource): SessionContextSnapshot {
  const entries = source.sessionManager.getEntries();
  const leafId = source.sessionManager.getLeafId();
  const activeEntries = source.sessionManager.buildContextEntries();
  const context = buildSessionContext(entries, leafId);
  const converted = convertToLlm(context.messages);
  const sanitized = removeInvalidToolPairs(converted);
  return {
    messages: sanitized.messages,
    sourceEntryCount: activeEntries.length,
    omittedMessages: 0,
    incomplete: sanitized.incomplete,
    leafId,
  };
}

function messageSize(message: Message): number {
  return JSON.stringify(message).length;
}

/** Keep the system-independent transcript within a model's input budget. */
export function limitSessionContext(snapshot: SessionContextSnapshot, maxTokens: number): SessionContextSnapshot {
  if (!Number.isFinite(maxTokens) || maxTokens <= 0) return { ...snapshot, messages: [], omittedMessages: snapshot.messages.length, incomplete: true };
  const budget = Math.max(256, Math.floor(maxTokens * 4));
  const messages = snapshot.messages;
  let used = 0;
  const kept: Message[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const size = messageSize(messages[index]);
    if (kept.length > 0 && used + size > budget) break;
    kept.unshift(messages[index]);
    used += size;
  }
  const omittedMessages = messages.length - kept.length;
  return {
    ...snapshot,
    messages: kept,
    omittedMessages: snapshot.omittedMessages + omittedMessages,
    incomplete: snapshot.incomplete || omittedMessages > 0,
  };
}

export function contextTextNotice(snapshot: SessionContextSnapshot): string {
  if (!snapshot.incomplete) return "";
  return "[The side request received an incomplete context: older or unfinished transcript records were omitted.]";
}

