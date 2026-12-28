import assert from "node:assert/strict";
import test from "node:test";
import { isRecord } from "../extensions/lib/guards.ts";
import extension from "../extensions/orca-ralphex-status.ts";
import { asExtensionContext, createTestPi, handlerFor } from "./helpers/pi.ts";

type HookPost = { hook_event_name: string; prompt?: string; session_id?: string };
const delay = (milliseconds: number): Promise<void> => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

test("Ralphex child-process lifecycle keeps Orca busy across UI prompts", async () => {
  const previous = {
    endpoint: process.env.ORCA_AGENT_HOOK_ENDPOINT,
    port: process.env.ORCA_AGENT_HOOK_PORT,
    token: process.env.ORCA_AGENT_HOOK_TOKEN,
    pane: process.env.ORCA_PANE_KEY,
    fetch: globalThis.fetch,
  };
  const posts: HookPost[] = [];
  const pi = createTestPi();
  delete process.env.ORCA_AGENT_HOOK_ENDPOINT;
  process.env.ORCA_AGENT_HOOK_PORT = "1234";
  process.env.ORCA_AGENT_HOOK_TOKEN = "token";
  process.env.ORCA_PANE_KEY = "pane";
  globalThis.fetch = async (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    assert.ok(init?.body);
    const body = typeof init.body === "string" ? init.body : new TextDecoder().decode(await new Response(init.body).arrayBuffer());
    const parsed: unknown = JSON.parse(body);
    assert.ok(typeof parsed === "object" && parsed !== null && "payload" in parsed);
    assert.ok(isRecord(parsed.payload));
    const { hook_event_name, prompt, session_id } = parsed.payload;
    assert.ok(typeof hook_event_name === "string");
    assert.ok(prompt === undefined || typeof prompt === "string");
    assert.ok(session_id === undefined || typeof session_id === "string");
    posts.push({ hook_event_name, prompt, session_id });
    return new Response(null, { status: 200 });
  };

  try {
    extension(pi.api);
    const sessionStart = handlerFor(pi.handlers, "session_start");
    await sessionStart({ type: "session_start", reason: "startup" }, asExtensionContext({ sessionManager: { getSessionId: () => "session-id", getSessionFile: () => "/tmp/session.jsonl" } }));
    pi.eventHandlers.get("ralphex:progress")?.({ activity: "ignored before start" });
    pi.eventHandlers.get("ralphex:started")?.({ name: "Ralphex auto" });
    await delay(10);
    pi.eventHandlers.get("ralphex:progress")?.({ activity: "Task 1 · Validation" });
    pi.eventHandlers.get("ralphex:progress")?.({ activity: "Task 1 · Validation" });
    await handlerFor(pi.handlers, "ui_prompt_end")({ type: "ui_prompt_end", reason: "ui_prompt", kind: "select" }, asExtensionContext({}));
    await delay(80);
    pi.eventHandlers.get("ralphex:completed")?.({});
    pi.eventHandlers.get("ralphex:progress")?.({ activity: "ignored after completion" });
    await delay(10);

    assert.deepEqual(posts.map(({ hook_event_name }) => hook_event_name), ["before_agent_start", "agent_start", "agent_start", "agent_start", "agent_end"]);
    assert.equal(posts[0]?.prompt, "Ralphex auto");
    assert.equal(posts[0]?.session_id, "session-id");
    assert.equal(posts[2]?.prompt, "Task 1 · Validation");
  } finally {
    if (previous.endpoint === undefined) delete process.env.ORCA_AGENT_HOOK_ENDPOINT;
    else process.env.ORCA_AGENT_HOOK_ENDPOINT = previous.endpoint;
    if (previous.port === undefined) delete process.env.ORCA_AGENT_HOOK_PORT;
    else process.env.ORCA_AGENT_HOOK_PORT = previous.port;
    if (previous.token === undefined) delete process.env.ORCA_AGENT_HOOK_TOKEN;
    else process.env.ORCA_AGENT_HOOK_TOKEN = previous.token;
    if (previous.pane === undefined) delete process.env.ORCA_PANE_KEY;
    else process.env.ORCA_PANE_KEY = previous.pane;
    globalThis.fetch = previous.fetch;
  }
});
