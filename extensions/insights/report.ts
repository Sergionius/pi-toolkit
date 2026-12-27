import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { InsightsSummary, InsightBucket } from "./aggregate.ts";
import { buildRecommendations, type FeedbackRule } from "./recommendations.ts";

export type ReportResult = { path: string; html: string; feedbackRules: number };

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    const replacement = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    return replacement ?? character;
  });
}
function number(value: number): string { return new Intl.NumberFormat("en-US").format(value); }
function cost(value: number | null, known: boolean): string { return known && value !== null ? `$${value.toFixed(4)}` : "Unknown"; }
function rows(map: Record<string, InsightBucket>, formatter = (key: string) => key): string {
  const values = Object.entries(map).sort((a, b) => b[1].count - a[1].count);
  if (!values.length) return '<p class="muted">No confirmed data for this period.</p>';
  return `<table><thead><tr><th>Dimension</th><th>Events</th><th>Messages</th><th>Tokens</th><th>Errors</th></tr></thead><tbody>${values.map(([key, value]) => `<tr><td>${escapeHtml(formatter(key))}</td><td>${number(value.count)}</td><td>${number(value.messages)}</td><td>${number(value.tokens)}</td><td>${number(value.errors)}</td></tr>`).join("")}</tbody></table>`;
}
function activityChart(byDay: Record<string, InsightBucket>): string {
  const values = Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b));
  if (!values.length) return '<p class="muted">No confirmed activity for this period.</p>';
  const max = Math.max(...values.map(([, value]) => value.count), 1);
  return `<div class="chart" aria-label="Activity by day">${values.map(([day, value]) => `<div class="bar-wrap"><div class="bar" style="height:${Math.max(4, Math.round(value.count / max * 100))}%" title="${escapeHtml(`${day}: ${value.count} events`)}"></div><span>${escapeHtml(day.slice(5))}</span></div>`).join("")}</div>`;
}
function commandRows(summary: InsightsSummary): string {
  const values = Object.entries(summary.commands).sort((a, b) => b[1].count - a[1].count);
  if (!values.length) return '<p class="muted">No confirmed command, tool, or skill calls were recorded for this period. This does not prove that none occurred.</p>';
  return `<table><thead><tr><th>Name</th><th>Kind</th><th>Calls</th><th>Errors</th></tr></thead><tbody>${values.map(([name, value]) => `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(value.kind)}</td><td>${number(value.count)}</td><td>${number(value.errors)}</td></tr>`).join("")}</tbody></table>`;
}
function feedbackPath(cwd: string): string { return join(resolve(cwd), ".pi", "feedback-memory", "memory.json"); }

export async function readFeedbackRules(cwd: string): Promise<FeedbackRule[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(feedbackPath(cwd), "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is { rule: string } => Boolean(item && typeof item === "object" && typeof (item as { rule?: unknown }).rule === "string"))
      .map((item) => ({ rule: item.rule.trim() })).filter((item) => item.rule.length > 0).slice(0, 20);
  } catch { return []; }
}

export function renderInsightsHtml(summary: InsightsSummary, feedbackRules: FeedbackRule[] = [], generatedAt = Date.now()): string {
  const recommendations = buildRecommendations(summary, feedbackRules);
  const period = `${new Date(summary.period.since).toISOString().slice(0, 10)} – ${new Date(summary.period.until).toISOString().slice(0, 10)}`;
  const source = summary.source.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const limitations = summary.limitations.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pi Insights</title><style>
:root{color-scheme:light dark;--bg:#10131a;--card:#191e27;--text:#edf2f7;--muted:#aab5c4;--accent:#69a7ff;--line:#303846}*{box-sizing:border-box}body{margin:0;padding:24px;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,sans-serif}main{max-width:1100px;margin:auto}h1,h2{line-height:1.2}h1{margin-bottom:4px}.muted{color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}.card,section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:14px 0}.metric{font-size:24px;font-weight:700}.label{color:var(--muted)}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line)}th{color:var(--muted)}.chart{height:190px;display:flex;align-items:end;gap:5px;border-bottom:1px solid var(--line);padding:10px 0}.bar-wrap{height:100%;flex:1;display:flex;flex-direction:column;justify-content:end;align-items:center;min-width:12px}.bar{width:100%;max-width:28px;background:var(--accent);border-radius:4px 4px 0 0}.bar-wrap span{font-size:10px;color:var(--muted);margin-top:5px;transform:rotate(-35deg)}li{margin:5px 0}code{color:var(--accent)}
</style></head><body><main><h1>Pi Insights</h1><p class="muted">Local report · ${escapeHtml(period)} · generated ${escapeHtml(new Date(generatedAt).toISOString())}</p>
<div class="grid">${[["Messages", number(summary.totals.messages)], ["Tool calls", number(summary.totals.toolCalls)], ["Errors", number(summary.totals.errors)], ["Tokens", number(summary.totals.tokens)], ["Cost", cost(summary.totals.cost, summary.totals.costKnown)], ["Sessions", number(summary.totals.sessions)]].map(([label, value]) => `<div class="card"><div class="metric">${escapeHtml(value)}</div><div class="label">${escapeHtml(label)}</div></div>`).join("")}</div>
<section><h2>Activity by day</h2>${activityChart(summary.byDay)}</section>
<section><h2>Models</h2>${rows(summary.byModel)}</section><section><h2>Projects</h2>${rows(summary.byProject)}</section>
<section><h2>Confirmed commands, tools, and skills</h2>${commandRows(summary)}</section>
<section><h2>Recommendations</h2>${recommendations.map((item) => `<article><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.detail)}</p><p class="muted">${escapeHtml(item.basis)}</p></article>`).join("")}</section>
<section><h2>Sources and limitations</h2><p>Costs are <strong>${summary.totals.costKnown ? "reported" : "unknown"}</strong>; unknown is not zero.</p><h3>Sources</h3><ul>${source}</ul><h3>Limitations</h3><ul>${limitations}</ul><p class="muted">This file is standalone: it uses inline CSS only. No network requests are made, and session or feedback content is never executed.</p></section></main></body></html>`;
}

export function insightsReportDirectory(agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent")): string {
  return join(agentDir, "pi-toolkit", "insights", "reports");
}

export async function writeInsightsReport(summary: InsightsSummary, options: { cwd: string; agentDir?: string; generatedAt?: number } ): Promise<ReportResult> {
  const generatedAt = options.generatedAt ?? Date.now();
  const feedbackRules = await readFeedbackRules(options.cwd);
  const html = renderInsightsHtml(summary, feedbackRules, generatedAt);
  const directory = insightsReportDirectory(options.agentDir);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `insights-${generatedAt}.html`);
  await writeFile(path, html, { encoding: "utf8", mode: 0o600 });
  return { path, html, feedbackRules: feedbackRules.length };
}
