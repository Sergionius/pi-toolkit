import { randomUUID } from "node:crypto";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { contextTextNotice, getSessionContextSnapshot, limitSessionContext, removeInvalidToolPairs } from "./session-context.ts";

export type SideRequestContext = Pick<ExtensionContext, "sessionManager" | "getSystemPrompt"> & {
  model: Model<Api> | undefined;
  modelRegistry: Pick<ExtensionContext["modelRegistry"], "find"> & {
    complete(...args: Parameters<ExtensionContext["modelRegistry"]["complete"]>): Promise<AssistantMessage>;
  };
};

export type SideRequestOptions = {
  systemPrompt: string;
  userPrompt: string;
  signal?: AbortSignal;
  model?: string;
  maxOutputTokens?: number;
  includeSessionContext?: boolean;
};

export type SideRequestResult = {
  requestId: string;
  model: { provider: string; id: string };
  message: AssistantMessage;
  text: string;
  incompleteContext: boolean;
};

function parseModelRef(value: string): { provider: string; id: string } {
  const separator = value.indexOf("/");
  if (separator <= 0 || separator === value.length - 1) throw new Error(`Invalid model reference "${value}"; use provider/model`);
  return { provider: value.slice(0, separator), id: value.slice(separator + 1) };
}

function resolveModel(ctx: SideRequestContext, requested?: string): Model<Api> {
  if (requested) {
    const ref = parseModelRef(requested);
    const model = ctx.modelRegistry.find(ref.provider, ref.id);
    if (!model) throw new Error(`Requested side-request model "${requested}" is unavailable`);
    return model;
  }
  if (!ctx.model) throw new Error("No current model is available for the independent request");
  return ctx.model;
}

function assistantText(message: AssistantMessage): string {
  return message.content.filter((part) => part.type === "text").map((part) => part.text).join("");
}

/** Complete a model call without entering AgentSession or writing to its transcript. */
export async function completeSideRequest(ctx: SideRequestContext, options: SideRequestOptions): Promise<SideRequestResult> {
  const requestId = randomUUID();
  const model = resolveModel(ctx, options.model);
  const snapshot = options.includeSessionContext === false ? undefined : getSessionContextSnapshot(ctx);
  const reserve = Math.max(256, options.maxOutputTokens ?? model.maxTokens ?? 1024);
  const limited = snapshot ? limitSessionContext(snapshot, Math.max(0, model.contextWindow - reserve)) : undefined;
  const notice = limited ? contextTextNotice(limited) : "";
  const sessionMessages = limited ? removeInvalidToolPairs(limited.messages).messages : [];
  const messages = [
    { role: "system" as const, content: options.systemPrompt, timestamp: Date.now() },
    ...(notice ? [{ role: "user" as const, content: notice, timestamp: Date.now() }] : []),
    ...sessionMessages,
    { role: "user" as const, content: options.userPrompt, timestamp: Date.now() },
  ];
  const message = await ctx.modelRegistry.complete(model, { messages }, {
    signal: options.signal,
    maxTokens: options.maxOutputTokens,
  });
  return {
    requestId,
    model: { provider: model.provider, id: model.id },
    message,
    text: assistantText(message),
    incompleteContext: limited?.incomplete ?? false,
  };
}
