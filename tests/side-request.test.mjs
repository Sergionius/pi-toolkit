import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const jiti = createJiti(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const { completeSideRequest } = await jiti.import(join(root, "extensions/lib/side-request.ts"));

const model = { provider: "test", id: "current", contextWindow: 4096, maxTokens: 512 };
const message = { role: "assistant", content: [{ type: "text", text: "answer" }], api: "test", provider: "test", model: "current", usage: {}, stopReason: "stop", timestamp: 1 };

function context(overrides = {}) {
  const calls = [];
  return {
    calls,
    model,
    modelRegistry: {
      find: (provider, id) => provider === "test" && id === "side" ? { ...model, provider, id } : undefined,
      complete: async (...args) => { calls.push(args); return message; },
    },
    sessionManager: {
      getEntries: () => [],
      getLeafId: () => null,
      buildContextEntries: () => [],
    },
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
  assert.equal(ctx.calls[0][0], model);
  assert.equal(ctx.calls[0][1].messages[0].content, "side system");
  assert.equal(ctx.calls[0][1].messages.at(-1).content, "question");
  assert.equal(ctx.calls[0][1].tools, undefined);
  assert.equal(ctx.calls[0][2].signal, controller.signal);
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
    complete: async (_model, _request, options) => {
      assert.equal(options.signal, controller.signal);
      throw new Error("provider failed");
    },
  }});
  await assert.rejects(() => completeSideRequest(ctx, { systemPrompt: "s", userPrompt: "q", signal: controller.signal, includeSessionContext: false }), /provider failed/);
});

test("does not write to the session manager", async () => {
  const ctx = context();
  await completeSideRequest(ctx, { systemPrompt: "s", userPrompt: "q" });
  assert.deepEqual(ctx.sessionManager.getEntries(), []);
});
