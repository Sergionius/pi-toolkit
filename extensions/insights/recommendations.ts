import type { InsightsSummary } from "./aggregate.ts";

export type FeedbackRule = { rule: string };
export type Recommendation = { title: string; detail: string; basis: string };

export function buildRecommendations(summary: InsightsSummary, feedback: FeedbackRule[] = []): Recommendation[] {
  const recommendations: Recommendation[] = [];
  const repeated = Object.entries(summary.commands).filter(([, value]) => value.count >= 2).sort((a, b) => b[1].count - a[1].count);
  if (summary.totals.errors > 0) {
    recommendations.push({
      title: "Investigate recurring failures",
      detail: `${summary.totals.errors} confirmed error${summary.totals.errors === 1 ? "" : "s"} occurred in the selected period. Start with the commands or tools with the highest error counts and verify their local prerequisites.`,
      basis: "Rule: suggest investigation only when session or usage data contains confirmed errors.",
    });
  }
  if (repeated.length > 0) {
    const names = repeated.slice(0, 3).map(([name, value]) => `${name} (${value.count})`).join(", ");
    recommendations.push({
      title: "Consider a repeatable workflow",
      detail: `Repeated confirmed calls were observed for ${names}. A local prompt, shortcut, or documented checklist may reduce repetition; no automation was inferred or executed.`,
      basis: "Rule: repeated confirmed command/tool events are a signal, not proof that automation is appropriate.",
    });
  }
  for (const item of feedback.slice(0, 5)) {
    recommendations.push({
      title: "Review a saved feedback rule",
      detail: item.rule,
      basis: "Source: current project's local feedback-memory rule; evidence and original messages are intentionally excluded.",
    });
  }
  if (recommendations.length === 0) {
    recommendations.push({
      title: "Keep collecting representative data",
      detail: "There is not enough confirmed activity in this period for a targeted recommendation.",
      basis: "Rule: do not infer usage or problems from missing events, installed extensions, or file timestamps.",
    });
  }
  return recommendations;
}
