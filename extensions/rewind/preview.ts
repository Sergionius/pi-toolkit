import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { buildRestorePlan, compareRestorePlan, type RestoreFile, type RestorePlan } from "./restore.ts";
import type { Checkpoint } from "./checkpoints.ts";

export type Preview = RestorePlan & { lines: string[] };

function label(file: RestoreFile): string {
  if (file.kind === "conflict") return `CONFLICT ${file.path}: ${file.reason || "unexpected change"}`;
  if (file.kind === "unsupported") return `UNSUPPORTED ${file.path}: ${file.reason || "unsupported snapshot"}`;
  if (file.kind === "create") return `CREATE ${file.path} (restore missing file)`;
  if (file.kind === "delete") return `DELETE ${file.path} (restore original file)`;
  return `RESTORE ${file.path}`;
}

export async function previewRestore(
  ctx: Pick<ExtensionContext, "cwd" | "sessionManager">,
  selected: Checkpoint,
  allCheckpoints?: Checkpoint[],
): Promise<Preview> {
  const plan = await buildRestorePlan(ctx, selected, allCheckpoints);
  const checked = await compareRestorePlan(ctx.cwd, plan);
  const lines = [
    `Rewind preview for ${selected.id}`,
    checked.complete ? "Status: safe to restore" : "Status: blocked or incomplete",
    ...checked.files.map(label),
    ...checked.limitations.map((limitation) => `LIMITATION ${limitation}`),
  ];
  if (!checked.files.length) lines.push("No supported file changes are recorded.");
  return { ...checked, lines };
}

export function formatPreview(preview: Preview): string { return preview.lines.join("\n"); }
