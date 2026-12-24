import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getContextBreakdown, renderContextReport } from "./usage.ts";
import { recordCommandUsage } from "../lib/usage-events.ts";

export { getContextBreakdown, renderContextReport } from "./usage.ts";

export default function (pi: ExtensionAPI) {
  pi.registerCommand("context", {
    description: "Show local context-window usage and approximate contributors",
    handler: async (_args, ctx) => {
      recordCommandUsage(ctx, "context");
      const { data } = getContextBreakdown(ctx);
      const lines = renderContextReport(data, 72);
      if (ctx.hasUI && ctx.ui.setWidget) {
        ctx.ui.setWidget("pi-toolkit-context", lines);
      }
      ctx.ui.notify(lines.join("\n"), data.tokens === null ? "warning" : "info");
    },
  });
}
