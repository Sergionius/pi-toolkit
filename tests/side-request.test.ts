import assert from "node:assert/strict";
import test from "node:test";
import { completeSideRequest, type SideRequestContext } from "../extensions/lib/side-request.ts";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";

const model = { provider: "test", id: "current", contextWindow: 4096, maxTokens: 512 } as Model<Api>;
const message: AssistantMessage = { role: "assistant", content: [{ type: "text", text: "answer" }], api: "test", provider: "test", model: "current", usage: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 1, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 1 };

type CompleteArgs = Parameters<NonNullable<SideRequestContext["modelRegistry"]["complete"]>>;
type TestContext = SideRequestContext & { calls: CompleteArgs[] };

function context(overrides: Partial<TestContext> = {}): TestContext {
  const calls: CompleteArgs[] = [];
  return {
    calls,
    model,
    getSystemPrompt: () => "",
    modelRegistry: {
      find: (provider: string, id: string) => provider === "test" && id === "side" ? { ...model, provider, id } : undefined,
      complete: async <TApi extends Api>(...args: Parameters<SideRequestContext["modelRegistry"]["complete"]>) => { calls.push(args); return message; },
    } as never,
    sessionManager: { getEntries: () => [], getLeafId: () => null, buildContextEntries: () => [] } as never,
    ...overrides,
  };
}

test("completes an isolated request with a request id and signal", async () => {
  const ctx = context();
  const controller = new AbortController();
  const result = await completeSideRequest(ctx, { systemPrompt: "side system", userPrompt: "question", signal: controller.signal, includeSessionContext: false });
  assert.match(result.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(result.text, "answer");
  assert.equal(ctx.calls.length, 1);
  const call = ctx.calls[0];
  assert.ok(call);
  assert.equal(call[0], model);
  assert.equal(call[1].messages[0]?.content, "side system");
  assert.equal(call[1].messages.at(-1)?.content, "question");
  assert.equal(call[1].tools, undefined);
  assert.equal(call[2]?.signal, controller.signal);
});

test("uses the current model or an explicit provider/model without fallback", async () => {
  const ctx = context();
  const result = await completeSideRequest(ctx, { systemPrompt: "s", userPrompt: "q", model: "test/side", includeSessionContext: false });
  assert.deepEqual(result.model, { provider: "test", id: "side" });
  await assert.rejects(() => completeSideRequest(ctx, { systemPrompt: "s", userPrompt: "q", model: "missing/nope", includeSessionContext: false }), /unavailable/);
  await assert.rejects(() => completeSideRequest(context({ model: undefined }), { systemPrompt: "s", userPrompt: "q", includeSessionContext: false }), /No current model/);
});

test("propagates provider errors and keeps cancellation on the side request", async () => {
  const controller = new AbortController();
  const ctx = context({ modelRegistry: {
    find: () => undefined,
    complete: async (...args: CompleteArgs) => {
      assert.equal(args[2]?.signal, controller.signal);
      throw new Error("provider failed");
    },
  } as never });
  await assert.rejects(() => completeSideRequest(ctx, { systemPrompt: "s", userPrompt: "q", signal: controller.signal, includeSessionContext: false }), /provider failed/);
});

test("does not write to the session manager", async () => {
  const ctx = context();
  await completeSideRequest(ctx, { systemPrompt: "s", userPrompt: "q" });
  assert.deepEqual(ctx.sessionManager.getEntries(), []);
});
