import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const root = new URL("..", import.meta.url).pathname;
const jiti = createJiti(import.meta.url);
const report = await jiti.import(join(root, "extensions/insights/report.ts"));
const now = Date.parse("2026-01-08T12:00:00Z");
function summary(overrides = {}) {
  return {
    period: { since: now - 86400000, until: now, days: 1 },
    totals: { count: 2, messages: 1, toolCalls: 1, errors: 1, tokens: 10, cost: 0, costKnown: true, sessions: 1, projects: 1 },
    byDay: { "2026-01-08": { count: 2, messages: 1, toolCalls: 1, errors: 1, tokens: 10, cost: 0 } },
    byProject: { "/private/project": { count: 2, messages: 1, toolCalls: 1, errors: 1, tokens: 10, cost: 0 } },
    byModel: { model: { count: 2, messages: 1, toolCalls: 1, errors: 1, tokens: 10, cost: 0 } },
    byProvider: {},
    commands: { commit: { count: 2, errors: 1, kind: "command" }, read: { count: 1, errors: 0, kind: "tool" }, simplify: { count: 1, errors: 0, kind: "skill" } },
    source: ["test source"], limitations: ["test limitation"], ...overrides,
  };
}

test("renders a standalone escaped report with confirmed dimensions and recommendations", () => {
  const html = report.renderInsightsHtml(summary(), [{ rule: "Check <local> config first" }], now);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /style>/);
  assert.match(html, /commit/);
  assert.match(html, /skill/);
  assert.match(html, /Check &lt;local&gt; config first/);
  assert.match(html, /No network requests/);
  assert.doesNotMatch(html, /secret message/);
  assert.doesNotMatch(html, /<script/i);
});

test("empty reports distinguish no confirmed calls from proof of no usage", () => {
  const html = report.renderInsightsHtml(summary({ totals: { count: 0, messages: 0, toolCalls: 0, errors: 0, tokens: 0, cost: null, costKnown: false, sessions: 0, projects: 0 }, byDay: {}, byProject: {}, byModel: {}, commands: {} }), [], now);
  assert.match(html, /No confirmed command, tool, or skill calls/);
  assert.match(html, /does not prove that none occurred/);
  assert.match(html, /Unknown/);
});

test("reads only feedback rules and writes outside the project", async () => {
  const project = await mkdtemp(join(tmpdir(), "pi-insights-report-project-"));
  const agent = await mkdtemp(join(tmpdir(), "pi-insights-report-agent-"));
  const { mkdir, writeFile: put } = await import("node:fs/promises");
  await mkdir(join(project, ".pi", "feedback-memory"), { recursive: true });
  await put(join(project, ".pi", "feedback-memory", "memory.json"), JSON.stringify([{ rule: "Use local config", evidence: "secret message", credentials: "token" }]));
  const rules = await report.readFeedbackRules(project);
  assert.deepEqual(rules, [{ rule: "Use local config" }]);
  const result = await report.writeInsightsReport(summary(), { cwd: project, agentDir: agent, generatedAt: now });
  assert.ok(result.path.startsWith(join(agent, "pi-toolkit", "insights", "reports")));
  assert.equal((await readFile(result.path, "utf8")).includes("secret message"), false);
  assert.equal((await readFile(result.path, "utf8")).includes("token"), false);
  await rm(project, { recursive: true, force: true });
  await rm(agent, { recursive: true, force: true });
});
