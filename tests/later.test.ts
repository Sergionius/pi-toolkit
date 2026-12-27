import assert from "node:assert/strict";
import test from "node:test";
import * as later from "../extensions/later.ts";
import type { LaterPlan, LaterTask } from "../extensions/later.ts";
import { createTestPi, asCommandContext } from "./helpers/pi.ts";
import type { ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
type LaterCommand = { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> };
class RequiredMap<K, V> extends Map<K, V> {
  override get(key: K): V {
    const value = super.get(key);
    assert.ok(value);
    return value;
  }
}
function eventHandler(pi: ReturnType<typeof fakePi>, event: string) {
  const entry = pi.handlers.find((item) => item.event === event);
  assert.ok(entry);
  return entry.handler as (event: unknown, ctx: ExtensionContext) => unknown;
}
class Records<T> extends Array<T> {
  override at(index: number): T {
    const value = super.at(index);
    assert.ok(value);
    return value;
  }
}

function fakePi() {
  const userMessages: Array<{ message: string; options?: unknown }> = [];
  const statusSets = new Records<{ key: string; text?: string }>();
  const notifications = new Records<{ message: string; type?: string }>();
  const testPi = createTestPi({
    getCommands: () => [{ name: "ralphex-exec", source: "extension", sourceInfo: { path: "test", source: "test", scope: "user", origin: "package" } }],
    onUserMessage: (message, options) => userMessages.push({ message, options }),
  });
  const commands = new RequiredMap<string, LaterCommand>();
  testPi.api.registerCommand = (name, definition) => { commands.set(name, definition); };
  const ui = {
    notify: (message: string, type?: "info" | "warning" | "error") => notifications.push({ message, type }),
    setStatus: (key: string, text?: string) => statusSets.push({ key, text }),
    select: async (): Promise<string | undefined> => undefined,
    confirm: async (): Promise<boolean> => true,
    input: async (): Promise<string | undefined> => undefined,
    editor: async (): Promise<string | undefined> => undefined,
  };
  return {
    handlers: testPi.handlers,
    commands,
    userMessages,
    statusSets,
    notifications,
    ui,
    api: testPi.api,
    ctx: asCommandContext({ ui, isIdle: () => true, hasPendingMessages: () => false }),
  };
}

test("parseDelayMs accepts unit combinations and rejects invalid delays", () => {
  assert.equal(later.parseDelayMs("30s"), 30_000);
  assert.equal(later.parseDelayMs("10m"), 600_000);
  assert.equal(later.parseDelayMs("2h"), 7_200_000);
  assert.equal(later.parseDelayMs("1h30m"), 5_400_000);
  assert.equal(later.parseDelayMs("1h30m10s"), 5_410_000);
  assert.equal(later.parseDelayMs(" 45M "), 2_700_000, "units are case-insensitive");

  assert.equal(later.parseDelayMs(""), null);
  assert.equal(later.parseDelayMs("0s"), null, "zero delay is rejected");
  assert.equal(later.parseDelayMs("5"), null);
  assert.equal(later.parseDelayMs("abc"), null);
  assert.equal(later.parseDelayMs("1h30"), null, "every part needs a unit");
  assert.equal(later.parseDelayMs("25h"), null, "delays above 24h are rejected");
  assert.equal(later.parseDelayMs("24h1s"), null, "delays above 24h are rejected");
});

test("parseLaterArgs covers schedule, list, cancel, and usage branches", () => {
  assert.deepEqual(later.parseLaterArgs("30m /ralphex-exec plan.md"), {
    action: "schedule",
    delayMs: 1_800_000,
    payload: "/ralphex-exec plan.md",
  });
  assert.deepEqual(later.parseLaterArgs("1h30m  check the build status  "), {
    action: "schedule",
    delayMs: 5_400_000,
    payload: "check the build status",
  });

  assert.deepEqual(later.parseLaterArgs("list"), { action: "list" });
  assert.deepEqual(later.parseLaterArgs("cancel 3"), { action: "cancel", target: "3" });
  assert.deepEqual(later.parseLaterArgs("cancel all"), { action: "cancel", target: "all" });

  assert.equal(later.parseLaterArgs("").action, "usage");
  assert.deepEqual(later.parseLaterArgs("cancel"), { action: "cancel", target: "" });
  assert.equal(later.parseLaterArgs("10m").action, "usage", "a delay without a payload is usage");
  assert.equal(later.parseLaterArgs("banana hello").action, "usage", "an invalid delay is usage");
});

test("parseLaterArgs accepts absolute local time HH:MM with at/в aliases", () => {
  const now = new Date(2026, 10, 4, 12, 53, 34).getTime();
  const target = new Date(2026, 10, 4, 15, 1, 0, 0).getTime();
  const expected = { action: "schedule", delayMs: target - now, payload: "привет", atLabel: "15:01" };

  assert.deepEqual(later.parseLaterArgs("15:01 привет", now), expected, "bare HH:MM form");
  assert.deepEqual(later.parseLaterArgs("at 15:01 привет", now), expected, "at-prefixed form");
  assert.deepEqual(later.parseLaterArgs("в 15:01 привет", now), expected, "в-prefixed form");
});

test("parseLaterArgs rejects invalid and past absolute times with error plans", () => {
  assert.deepEqual(later.parseLaterArgs("25:00 x"), {
    action: "error",
    reason: '"25:00" is not a valid local time (HH:MM).',
  });
  assert.deepEqual(later.parseLaterArgs("12:60 x"), {
    action: "error",
    reason: '"12:60" is not a valid local time (HH:MM).',
  });

  const now = new Date(2026, 10, 4, 13, 0, 0).getTime();
  assert.deepEqual(later.parseLaterArgs("12:30 x", now), {
    action: "error",
    reason: '"12:30" has already passed today. Use a future time or a relative delay like 1h30m.',
  });

  assert.equal(later.parseLaterArgs("15:1 x").action, "usage", "15:1 does not match HH:MM");
  const invalidShort = later.parseLaterArgs("15:1 x");
  assert.equal(invalidShort.action, "usage");
  assert.ok("reason" in invalidShort);
  assert.match(invalidShort.reason ?? "", /local time like 15:01/);
  assert.equal(later.parseLaterArgs("15:01:30 x").action, "usage", "HH:MM:SS is out of scope");
  const invalidSeconds = later.parseLaterArgs("15:01:30 x");
  assert.equal(invalidSeconds.action, "usage");
  assert.ok("reason" in invalidSeconds);
  assert.match(invalidSeconds.reason ?? "", /local time like 15:01/);
});

test("parseLaterArgs keeps relative delays unchanged alongside absolute time", () => {
  const now = new Date(2026, 10, 4, 12, 53, 34).getTime();
  assert.deepEqual(later.parseLaterArgs("2h7m привет", now), {
    action: "schedule",
    delayMs: 7_620_000,
    payload: "привет",
  }, "relative delay stays relative and has no atLabel");
});

test("formatRemaining renders compact human-readable remaining time", () => {
  assert.equal(later.formatRemaining(0), "0s");
  assert.equal(later.formatRemaining(45_000), "45s");
  assert.equal(later.formatRemaining(270_000), "4m 30s");
  assert.equal(later.formatRemaining(5_400_000), "1h 30m");
  assert.equal(later.formatRemaining(-5), "0s", "elapsed time clamps to zero");
});

test("LaterScheduler fires tasks with payload, removes them, and supports cancellation", async () => {
  const fired: LaterTask[] = [];
  const scheduler = new later.LaterScheduler((task) => fired.push(task));  const start = 1_000;
  let now = start;

  const first = scheduler.schedule(5, "/a first", now);
  now += 1;
  const second = scheduler.schedule(10, "b second", now);

  assert.deepEqual(scheduler.list().map((task) => task.id), [first.id, second.id], "list is ordered by fire time");
  assert.equal(scheduler.size, 2);
  assert.equal(scheduler.nextFireAt(), start + 5);

  await sleep(30);
  assert.deepEqual(
    fired.map((task) => task.id),
    [first.id, second.id],
  );
  assert.equal(fired[0].payload, "/a first");
  assert.equal(fired[0].fireAt, start + 5);
  assert.equal(scheduler.size, 0, "fired tasks are removed");
  assert.equal(scheduler.nextFireAt(), null);

  const cancelled = scheduler.schedule(5, "never fires", now);
  assert.deepEqual(scheduler.cancel(cancelled.id), cancelled);
  assert.equal(scheduler.cancel(999), null);
  await sleep(15);
  assert.deepEqual(fired.map((task) => task.id), [first.id, second.id], "cancelled tasks never fire");

  const batch = [scheduler.schedule(5, "x", now), scheduler.schedule(10, "y", now)];
  assert.equal(scheduler.cancelAll().length, 2);
  await sleep(20);
  assert.equal(scheduler.size, 0);
  assert.deepEqual(fired.map((task) => task.id), [first.id, second.id], "cancelAll stops every timer");

  scheduler.clear();
  assert.deepEqual(batch.map((task) => task.id).length, 2, "batch ids are independent");
});

test("later command schedules commands with template expansion and plain messages without it", async () => {
  const pi = fakePi();
  await later.default(pi.api);

  assert.deepEqual([...pi.commands.keys()], ["later"]);
  assert.equal(pi.handlers.filter(({ event }) => event === "session_shutdown").length, 1);

  const handler = pi.commands.get("later").handler;
  await handler("1s /ralphex-exec plan.md", pi.ctx);
  await handler("1s check the build", pi.ctx);
  assert.equal(pi.userMessages.length, 0, "nothing is sent before the delay elapses");
  const queueStatus = pi.statusSets.at(-1).text;
  assert.ok(queueStatus);
  assert.match(queueStatus, /2 pending/, "status line tracks the queue");

  await sleep(1_200);
  assert.equal(pi.userMessages.length, 2);
  assert.deepEqual(pi.userMessages[0], {
    message: "/ralphex-exec plan.md",
    options: { deliverAs: "followUp", expandPromptTemplates: true },
  });
  assert.deepEqual(pi.userMessages[1], {
    message: "check the build",
    options: { deliverAs: "followUp" },
  }, "plain messages do not expand templates");
  assert.match(pi.notifications[0].message, /^Scheduled \/later #1 in 1s/);
  assert.match(pi.notifications.at(-1).message, /^\/later #2 dispatched: check the build/);
  assert.equal(pi.statusSets.at(-1).text, undefined, "status line clears when the queue empties");
});

test("later menu can run a current task and closes without changing the queue unexpectedly", async () => {
  const pi = fakePi();
  const choices = ["#1 in 1h: check later", "Run now", "Close"];
  pi.ui.select = async () => choices.shift();
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;

  await handler("1h check later", pi.ctx);
  await handler("", pi.ctx);
  assert.deepEqual(pi.userMessages.map(({ message }) => message), ["check later"]);
  assert.match(pi.notifications.at(-1).message, /Running \/later #1 now: check later/);
});

test("later menu edits task content and keeps its id", async () => {
  const pi = fakePi();
  const choices = ["#1 in 1h: old content", "Edit content", "Close"];
  pi.ui.select = async () => choices.shift();
  pi.ui.editor = async () => "updated content";
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;
  await handler("1h old content", pi.ctx);
  await handler("", pi.ctx);
  await handler("list", pi.ctx);
  assert.match(pi.notifications.at(-1).message, /#1 in 1h 00m .*updated content/);
  eventHandler(pi, "session_shutdown")({}, pi.ctx);
});

test("LaterScheduler updates in place and runNow consumes a task only once", async () => {
  const fired: LaterTask[] = [];
  const scheduler = new later.LaterScheduler((task) => fired.push(task));
  const original = scheduler.schedule(60_000, "old");
  const updated = scheduler.update(original.id, 60_000, "new");
  assert.ok(updated);
  assert.equal(updated.id, original.id);
  assert.equal(scheduler.list()[0].payload, "new");
  const runNow = scheduler.runNow(original.id);
  assert.ok(runNow);
  assert.equal(runNow.payload, "new");
  assert.equal(scheduler.runNow(original.id), null);
  assert.deepEqual(fired.map(task => task.payload), ["new"]);
});

test("later command supports list and cancel, and session changes cancel pending tasks", async () => {
  const pi = fakePi();
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;

  await handler("1h /ralphex-exec plan.md", pi.ctx);
  await handler("2h just a message", pi.ctx);

  await handler("list", pi.ctx);
  const listMessage = pi.notifications.at(-1).message;
  assert.match(listMessage, /#1 in 1h 00m .*\/ralphex-exec plan\.md/);
  assert.match(listMessage, /#2 in 2h 00m .*just a message/);

  await handler("cancel 1", pi.ctx);
  assert.match(pi.notifications.at(-1).message, /^Cancelled \/later #1/);
  await handler("cancel 1", pi.ctx);
  assert.match(pi.notifications.at(-1).message, /^No pending \/later task #1/);
  await handler("cancel all", pi.ctx);
  assert.equal(pi.notifications.at(-1).message, "Cancelled 1 /later task(s).");

  await handler("1h /ralphex-exec plan.md", pi.ctx);
  const switchHandler = eventHandler(pi, "session_before_switch");
  await switchHandler({}, pi.ctx);
  assert.match(pi.notifications.at(-1).message, /cancelled 1 pending \/later task\(s\)/);

  await sleep(30);
  assert.equal(pi.userMessages.length, 0, "cancelled tasks are never dispatched");
  assert.equal(pi.statusSets.at(-1).text, undefined, "status line clears after cancellation");

  assert.ok(pi.handlers.some(({ event }) => event === "session_before_fork"), "forks cancel pending tasks too");
  await handler("1h /ralphex-exec plan.md", pi.ctx);
  const shutdownHandler = eventHandler(pi, "session_shutdown");
  await shutdownHandler({}, pi.ctx);
  await handler("list", pi.ctx);
  assert.equal(pi.notifications.at(-1).message, "No pending /later tasks.", "shutdown clears the queue");
});

test("later cancel without an id opens a task picker", async () => {
  const pi = fakePi();
  pi.ui.select = async () => "#1 in 1h: check later";
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;
  await handler("1h check later", pi.ctx);
  await handler("cancel", pi.ctx);
  assert.match(pi.notifications.at(-1).message, /^Cancelled \/later #1/);
});

test("interactive cancel all requires confirmation", async () => {
  const pi = fakePi();
  const choices = ["Cancel all", "Close"];
  pi.ui.select = async () => choices.shift();
  pi.ui.confirm = async () => true;
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;
  await handler("1h first", pi.ctx);
  await handler("1h second", pi.ctx);
  await handler("", pi.ctx);
  assert.equal(pi.notifications.at(-1).message, "Cancelled 2 /later task(s).");
});

test("commandName distinguishes commands from file paths", () => {
  assert.equal(later.commandName("/ralphex-exec plan.md"), "ralphex-exec");
  assert.equal(later.commandName("/compact old messages"), "compact");
  assert.equal(later.commandName("/Users/me/report.txt summarize"), null, "a path token is not a command");
  assert.equal(later.commandName("plain message"), null);
});

test("path-like payloads schedule as plain text while unknown commands stay rejected", async () => {
  const pi = fakePi();
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;

  await handler("1s /Users/me/report.txt summarize the failures", pi.ctx);
  assert.ok(!pi.notifications.some(({ message }) => message.includes("Unsupported command")), "paths are allowed");

  await handler("1s /compcat plan.md", pi.ctx);
  assert.match(pi.notifications.at(-1).message, /^Unsupported command/, "typo'd short commands still rejected");
  const pendingStatus = pi.statusSets.at(-1).text;
  assert.ok(pendingStatus);
  assert.match(pendingStatus, /1 pending/, "only the path task is queued");

  await sleep(1_200);
  assert.equal(pi.userMessages.length, 1);
  assert.deepEqual(pi.userMessages[0], {
    message: "/Users/me/report.txt summarize the failures",
    options: { deliverAs: "followUp" },
  }, "path payloads dispatch as plain text without template expansion");
  assert.equal(pi.statusSets.at(-1).text, undefined, "status clears after dispatch");
});

test("later command schedules an absolute HH:MM task and reports the at-label", async () => {
  const pi = fakePi();
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;

  const fire = new Date(Date.now() + 60_000);
  const label = `${String(fire.getHours()).padStart(2, "0")}:${String(fire.getMinutes()).padStart(2, "0")}`;
  await handler(`${label} ping`, pi.ctx);

  assert.match(pi.notifications.at(-1).message, /^Scheduled \/later #1 at \d{2}:\d{2} \(in/);
  assert.ok(pi.notifications.at(-1).message.includes(`at ${label}`), "confirmation echoes the requested local time");
  const absoluteStatus = pi.statusSets.at(-1).text;
  assert.ok(absoluteStatus);
  assert.match(absoluteStatus, /1 pending/, "task is queued in the scheduler");
});

test("later command reports an invalid absolute time as a warning without scheduling", async () => {
  const pi = fakePi();
  await later.default(pi.api);
  const handler = pi.commands.get("later").handler;

  await handler("12:60 x", pi.ctx);

  assert.equal(pi.notifications.length, 1);
  assert.equal(pi.notifications[0].type, "warning");
  assert.match(pi.notifications[0].message, /not a valid local time/);
  assert.equal(pi.statusSets.length, 0, "no status line appears for a rejected time");
});
