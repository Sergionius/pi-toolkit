import { createJiti } from "jiti";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

interface ExtensionModule {
  default?: ExtensionFactory;
}

const jiti = createJiti(import.meta.url);

export async function loadExtension(path: string): Promise<ExtensionFactory> {
  const module = await jiti.import<ExtensionModule>(path);
  const factory = module.default;
  if (typeof factory !== "function") {
    throw new TypeError(`Extension module ${path} must export a callable default factory`);
  }
  return factory;
}
