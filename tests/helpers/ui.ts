import { ProcessTerminal, TuiMainScreen, type Component } from "@earendil-works/pi-tui";
import { initTheme, type ExtensionContext } from "@earendil-works/pi-coding-agent";
// Pi exports this class only as a type; the TUI base class lacks its config API.
import { KeybindingsManager } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { asExtensionContext } from "./context.ts";

// Never start the terminal or schedule rendering in component tests.
export const tui = new TuiMainScreen(new ProcessTerminal());
tui.requestRender = () => {};
initTheme("dark", false);
export const theme = asExtensionContext({}).ui.theme;
const keybindings = new KeybindingsManager();

type Custom = ExtensionContext["ui"]["custom"];
export function customUI(drive: (component: Component, options: Parameters<Custom>[1]) => void | Promise<void>): Custom {
  return (factory, options) => new Promise((resolve, reject) => {
    Promise.resolve(factory(tui, theme, keybindings, resolve))
      .then((component) => drive(component, options)).catch(reject);
  });
}
