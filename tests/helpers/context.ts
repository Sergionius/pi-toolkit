import { InMemoryCredentialStore, InMemoryModelsStore, type Api, type AssistantMessage, type Model } from "@earendil-works/pi-ai";
import { createExtensionRuntime, ExtensionRunner, ModelRegistry, ModelRuntime, SessionManager, type ExtensionCommandContext, type ExtensionContext, type ExtensionToolContext } from "@earendil-works/pi-coding-agent";

// Use the SDK's own context defaults. Never open the user's credentials or refresh catalogs.
const models = await ModelRuntime.create({
  credentials: new InMemoryCredentialStore(), modelsStore: new InMemoryModelsStore(),
  modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
});

export function testModel(provider = "test", id = "current"): Model<Api> {
  return { provider, id, name: id, api: "test", baseUrl: "https://example.invalid", input: ["text"], reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 4096, maxTokens: 1024 };
}

export function assistantMessage(text: string): AssistantMessage {
  return { role: "assistant", content: [{ type: "text", text }], api: "test", provider: "test", model: "current", stopReason: "stop", timestamp: 1,
    usage: { input: 0, output: 1, totalTokens: 1, cacheRead: 0, cacheWrite: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
}

type Overrides = Partial<Omit<ExtensionCommandContext, "ui" | "sessionManager" | "modelRegistry">> & {
  ui?: Partial<ExtensionContext["ui"]>;
  sessionManager?: Partial<ExtensionContext["sessionManager"]>;
  modelRegistry?: Partial<ModelRegistry>;
};

export function asCommandContext({ ui, sessionManager, modelRegistry, ...fields }: Overrides): ExtensionCommandContext {
  const cwd = fields.cwd ?? process.cwd();
  const session = Object.assign(SessionManager.inMemory(cwd), sessionManager);
  const registry = Object.assign(new ModelRegistry(models), {
    complete: async () => { throw new Error("Unexpected model request in test"); },
  }, modelRegistry);
  const runtime = createExtensionRuntime();
  runtime.getThinkingLevel = () => "off";
  const runner = new ExtensionRunner([], runtime, cwd, session, registry);
  return { ...runner.createCommandContext(), mode: "tui", ...fields, ui: { ...runner.getUIContext(), ...ui } };
}

export function asExtensionContext(fields: Overrides): ExtensionContext {
  return asCommandContext(fields);
}

export function asToolContext(fields: Overrides): ExtensionToolContext {
  return { ...asCommandContext(fields), tools: [], executeTool: async () => { throw new Error("Unexpected nested tool call"); } };
}
