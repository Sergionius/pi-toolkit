import assert from "node:assert/strict";
import test from "node:test";
import { estimateContextBreakdown, renderContextReport } from "../extensions/context/usage.ts";
import type { Message } from "@earendil-works/pi-ai";

const result = (name: string, text: string): Message => ({ role: "toolResult", toolCallId: name, toolName: name, content: [{ type: "text", text }], isError: false, timestamp: 1 });

test("context breakdown handles empty history and unknown usage without zero claims", () => {
  const data = estimateContextBreakdown([], undefined, null);
  assert.equal(data.systemPrompt, null);
  assert.equal(data.toolDescriptions, null);
  assert.equal(data.toolResults, 0);
  const report = renderContextReport({ ...data, contextWindow: null, tokens: null, percent: null, incomplete: false, omittedMessages: 0 });
  assert.match(report[0], /unavailable/);
  assert.match(report.join("\n"), /unknown/);
});

test("context breakdown separates message categories and keeps tool summaries safe", () => {
  const data = estimateContextBreakdown([
    { role: "user", content: "question", timestamp: 1 },
    { role: "assistant", content: [{ type: "text", text: "answer" }], api: "test", provider: "test", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 1 },
    result("read", "secret-token-looking-content".repeat(30)),
  ], "Base instructions\n\nAvailable tools:\nread", 1000);
  assert.ok(data.userMessages > 0);
  assert.ok(data.assistantMessages > 0);
  assert.ok(data.toolResults > 0);
  assert.ok(data.toolDetails[0].description.includes("text output"));
  assert.doesNotMatch(data.toolDetails[0].description, /secret-token/);
  assert.ok(data.toolDescriptions !== null && data.toolDescriptions > 0);
  assert.ok(data.systemPrompt !== null && data.systemPrompt <= 10, "tool descriptions are not double-counted as base system prompt");
});

test("context report renders an adaptive fill bar, largest consumers, and recommendations", () => {
  const data = estimateContextBreakdown([result("bash", "x".repeat(4000))], "instructions", 10000);
  const report = renderContextReport({ ...data, contextWindow: 10000, tokens: 5000, percent: 50, incomplete: true, omittedMessages: 2 }, 40).join("\n");
  assert.match(report, /\[#/);
  assert.match(report, /bash/);
  assert.match(report, /Suggestions:/);
  assert.match(report, /incomplete/);
});
