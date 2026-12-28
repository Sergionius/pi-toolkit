import assert from "node:assert/strict";
import test from "node:test";
import { getSessionContextSnapshot, limitSessionContext, removeInvalidToolPairs } from "../extensions/lib/session-context.ts";
import type { AssistantMessage, Message, ToolResultMessage } from "@earendil-works/pi-ai";
import { asExtensionContext } from "./helpers/context.ts";

const assistant = (content: AssistantMessage["content"]): AssistantMessage => ({ role: "assistant", content, api: "test", provider: "test", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 1 });
const call = (id: string): AssistantMessage["content"][number] => ({ type: "toolCall", id, name: "read", arguments: {} });
const result = (id: string): ToolResultMessage => ({ role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 2 });

test("removes orphaned and unfinished tool protocol records", () => {
  const complete = assistant([{ type: "text", text: "before" }, call("ok"), call("unfinished")]);
  const output = removeInvalidToolPairs([complete, result("ok"), result("orphan")]);
  assert.equal(output.incomplete, true);
  assert.equal(output.messages.length, 2);
  const firstMessage = output.messages[0];
  const secondMessage = output.messages[1];
  assert.ok(firstMessage?.role === "assistant");
  assert.ok(secondMessage?.role === "toolResult");
  assert.deepEqual(firstMessage.content.map((part) => part.type), ["text", "toolCall"]);
  assert.equal(secondMessage.toolCallId, "ok");
  const active = removeInvalidToolPairs([assistant([{ type: "text", text: "still generating" }],),]);
  assert.equal(active.messages.length, 1);
  assert.equal(active.incomplete, false);
  const pending: AssistantMessage = { ...assistant([{ type: "text", text: "partial" }]), stopReason: "pending" };
  assert.equal(removeInvalidToolPairs([pending]).messages.length, 0);
});

test("reads only the active branch through SessionManager and buildSessionContext", () => {
  const source = asExtensionContext({
    sessionManager: {
      getEntries: () => [
        { type: "message", id: "root", parentId: null, timestamp: "1", message: { role: "user", content: "old", timestamp: 1 } },
        { type: "message", id: "leaf", parentId: "root", timestamp: "2", message: { role: "user", content: "current", timestamp: 2 } },
      ],
      getLeafId: () => "leaf",
      buildContextEntries: () => [{ type: "message", id: "leaf", parentId: "root", timestamp: "2", message: { role: "user", content: "current", timestamp: 2 } }],
    },
  });
  const snapshot = getSessionContextSnapshot(source);
  assert.deepEqual(snapshot.messages.map((message) => message.role === "user" ? message.content : undefined), ["old", "current"]);
  assert.equal(snapshot.sourceEntryCount, 1);
  assert.equal(snapshot.leafId, "leaf");
});

test("limits from the oldest side and marks the snapshot incomplete", () => {
  const snapshot = { messages: ["a", "b", "c"].map((content) => ({ role: "user" as const, content: content.repeat(1000), timestamp: 1 } satisfies Message)), sourceEntryCount: 3, omittedMessages: 0, incomplete: false, leafId: null };
  const limited = limitSessionContext(snapshot, 256);
  assert.deepEqual(limited.messages.map((message) => message.content[0]), ["c"]);
  assert.equal(limited.incomplete, true);
  assert.equal(limited.omittedMessages, 2);
});
