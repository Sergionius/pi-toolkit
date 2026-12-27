import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { SideRequestContext } from "../lib/side-request.ts";
import { completeSideRequest } from "../lib/side-request.ts";
import { BtwOverlay, type BtwDialogView, type BtwOverlayAction, type BtwTurn } from "./overlay.ts";
import { recordCommandUsage } from "../lib/usage-events.ts";

const MAX_DIALOGS = 20;
const MAX_MEMORY_CHARS = 200_000;
const SYSTEM_PROMPT = `You are answering a side question in an independent /btw dialog. Use the primary conversation context as background, but do not claim that you changed files, ran commands, or sent messages unless the context explicitly shows it. Be concise and answer the user's question directly. This is a private side conversation and must not address the main agent.`;

type Dialog = BtwDialogView & { turns: BtwTurn[]; controller?: AbortController };

export class BtwDialogStore {
  private dialogs: Dialog[] = [];
  private nextId = 1;

  list(): BtwDialogView[] { return this.dialogs.map(({ controller: _controller, ...dialog }) => ({ ...dialog, turns: dialog.turns.map((turn) => ({ ...turn })) })); }
  get(id: number): Dialog | undefined { return this.dialogs.find((dialog) => dialog.id === id); }
  clear(): void { this.cancelAll(); this.dialogs = []; this.nextId = 1; }
  cancelAll(): void { for (const dialog of this.dialogs) dialog.controller?.abort(); }

  create(question: string): Dialog {
    const dialog: Dialog = { id: this.nextId++, turns: [], selected: true };
    this.dialogs.unshift(dialog);
    this.trim();
    dialog.turns.push({ question, state: "queued" });
    return dialog;
  }

  private trim(): void {
    while (this.dialogs.length > MAX_DIALOGS || this.size() > MAX_MEMORY_CHARS) this.dialogs.pop();
  }
  private size(): number { return JSON.stringify(this.dialogs).length; }
}

function transcript(dialog: Dialog, question: string): string {
  const previous = dialog.turns.map((turn) => `Question: ${turn.question}\nAnswer: ${turn.answer ?? `[${turn.state}]`}`).join("\n\n");
  return `${previous ? `${previous}\n\n` : ""}Question: ${question}`;
}

function sideContext(ctx: ExtensionCommandContext): SideRequestContext {
  return { model: ctx.model, modelRegistry: ctx.modelRegistry, sessionManager: ctx.sessionManager, getSystemPrompt: ctx.getSystemPrompt };
}

export default function (pi: ExtensionAPI) {
  const store = new BtwDialogStore();
  const active = new Set<AbortController>();
  let overlayDone: (() => void) | undefined;

  const cancelRequests = () => {
    for (const controller of active) controller.abort();
    active.clear();
    store.clear();
    overlayDone?.();
    overlayDone = undefined;
  };

  pi.on("session_before_switch", cancelRequests);
  pi.on("session_before_fork", cancelRequests);
  pi.on("session_shutdown", cancelRequests);

  pi.registerCommand("btw", {
    description: "Ask an independent side question without adding it to the main conversation",
    handler: async (args, ctx) => {
      recordCommandUsage(ctx, "btw");
      if (ctx.mode !== "tui") {
        ctx.ui.notify("/btw requires interactive mode", "error");
        return;
      }
      let dialog = args.trim() ? store.create(args.trim()) : undefined;
      let closed = false;
      const finish = () => { closed = true; overlayDone?.(); };

      const request = async (target: Dialog, turn: BtwTurn) => {
        const controller = new AbortController();
        target.controller = controller;
        active.add(controller);
        turn.state = "running";
        try {
          const result = await completeSideRequest(sideContext(ctx), {
            systemPrompt: SYSTEM_PROMPT,
            userPrompt: transcript(target, turn.question),
            signal: controller.signal,
            model: process.env.PI_BTW_MODEL || undefined,
            maxOutputTokens: 2048,
          });
          turn.answer = result.text;
          turn.state = "done";
        } catch (error) {
          turn.state = controller.signal.aborted ? "cancelled" : "error";
          turn.error = controller.signal.aborted ? "cancelled" : String(error instanceof Error ? error.message : error);
        } finally {
          active.delete(controller);
          if (target.controller === controller) target.controller = undefined;
        }
      };

      const open = async () => {
        const result = await ctx.ui.custom<"close">((tui, theme, _keys, done) => {
          overlayDone = () => done("close");
          const overlay = new BtwOverlay(tui, theme, {
            dialog,
            history: store.list(),
            onAction: (action: BtwOverlayAction) => {
              if (action.type === "close") { finish(); return; }
              if (action.type === "cancel") {
                dialog?.controller?.abort();
                return;
              }
              if (action.type === "transfer") {
                if (!dialog) return;
                const text = dialog.turns.map((turn) => `Q: ${turn.question}\nA: ${turn.answer ?? ""}`).join("\n\n");
                if (text) { ctx.ui.pasteToEditor(text); ctx.ui.notify("Side dialog pasted into the editor; it was not submitted.", "info"); }
                return;
              }
              if (action.type === "open") { dialog = store.get(action.id); overlay.setDialog(dialog); return; }
              if (action.type === "new") {
                dialog = store.create(action.question);
                overlay.setDialog(dialog);
                const firstTurn = dialog.turns[0];
                if (firstTurn) void request(dialog, firstTurn);
                return;
              }
              if (action.type === "followup" && dialog) {
                const turn: BtwTurn = { question: action.question, state: "queued" };
                dialog.turns.push(turn);
                overlay.setDialog(dialog);
                void request(dialog, turn);
              }
            },
          });
          if (dialog && dialog.turns[0]?.state === "queued") void request(dialog, dialog.turns[0]);
          return overlay;
        }, { overlay: true, blocked: { kind: "question", message: "btw" } });
        overlayDone = undefined;
        if (result === "close") closed = true;
      };

      await open();
      if (!closed) finish();
    },
  });
}

export { MAX_DIALOGS, MAX_MEMORY_CHARS, SYSTEM_PROMPT };
