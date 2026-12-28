import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { aggregateInsights, renderInsights } from "./aggregate.ts";
import { collectInsights, parseInsightsArgs } from "./collect.ts";
import { writeInsightsReport } from "./report.ts";
import { clearUsageEvents, recordCommandUsage, recordUsageEvent, setUsageCollectionEnabled } from "../lib/usage-events.ts";

export { aggregateInsights, renderInsights } from "./aggregate.ts";
export { collectInsights, parseInsightsArgs } from "./collect.ts";
export { renderInsightsHtml, readFeedbackRules, writeInsightsReport } from "./report.ts";
export { buildRecommendations } from "./recommendations.ts";

export default function (pi: ExtensionAPI) {
  setUsageCollectionEnabled(true);
  pi.on("tool_execution_end", (event, ctx) => {
    void recordUsageEvent({
      project: ctx.cwd,
      name: event.toolName,
      kind: "tool",
      outcome: event.isError ? "error" : "success",
    });
  });
  pi.registerCommand("insights", {
    description: "Show local, privacy-preserving Pi usage insights",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "insights");
      const trimmed = args.trim();
      if (trimmed === "off") { setUsageCollectionEnabled(false); ctx.ui.notify("Insights collection is off.", "info"); return; }
      if (trimmed === "on") { setUsageCollectionEnabled(true); ctx.ui.notify("Insights collection is on.", "info"); return; }
      if (trimmed === "clear") { await clearUsageEvents(); ctx.ui.notify("Insights usage events were cleared.", "info"); return; }
      try {
        const options = parseInsightsArgs(trimmed, ctx.cwd);
        const summary = aggregateInsights(await collectInsights(options));
        const report = await writeInsightsReport(summary, { cwd: ctx.cwd });
        ctx.ui.notify(`${renderInsights(summary)}\nHTML report: ${report.path}\nOpen it locally in a browser if desired.`, "info");
      } catch (error) {
        ctx.ui.notify(`Insights: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });
  pi.on("session_shutdown", () => setUsageCollectionEnabled(false));
}
