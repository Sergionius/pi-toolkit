import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionToolContext,
  ExtensionContext,
  ExtensionEvent,
  ExtensionFactory,
  ExtensionHandler,
  EventBus,
  ToolDefinition,
  RegisteredCommand,
} from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";

type RegisteredEvent = { [E in ExtensionEvent as E["type"]]: { event: E["type"]; handler: ExtensionHandler<E> } }[ExtensionEvent["type"]];

export interface TestPiOptions {
  getCommands?: () => ReturnType<ExtensionAPI["getCommands"]>;
  onUserMessage?: (content: string, options?: Parameters<ExtensionAPI["sendUserMessage"]>[1]) => void;
  onMessage?: (message: Parameters<ExtensionAPI["sendMessage"]>[0], options?: Parameters<ExtensionAPI["sendMessage"]>[1]) => void;
}

export interface TestPi {
  api: ExtensionAPI;
  commands: string[];
  commandDefinitions: Map<string, Omit<RegisteredCommand, "name" | "sourceInfo">>;
  tools: string[];
  toolDefinitions: ToolDefinition[];
  handlers: Array<{ event: string; handler: (event: unknown, ctx: ExtensionContext) => unknown }>;
  userMessages: Array<{ message: string; options?: unknown }>;
  customMessages: Array<{ message: { content: string }; options?: unknown }>;
  emittedEvents: Array<{ name: string; payload: unknown }>;
  eventHandlers: Map<string, (event: unknown) => void>;
  modelChanges: unknown[];
}

const unsupported = (name: string): never => {
  throw new Error(`Test Pi adapter does not support ${name}`);
};

export function createTestPi(factoryOptions: TestPiOptions = {}): TestPi {
  const commands: string[] = [];
  const commandDefinitions = new Map<string, Omit<RegisteredCommand, "name" | "sourceInfo">>();
  const tools: string[] = [];
  const toolDefinitions: ToolDefinition[] = [];
  const handlers: TestPi["handlers"] = [];
  const userMessages: TestPi["userMessages"] = [];
  const customMessages: TestPi["customMessages"] = [];
  const emittedEvents: TestPi["emittedEvents"] = [];
  const eventHandlers = new Map<string, (event: unknown) => void>();
  const modelChanges: unknown[] = [];

  const eventBus: EventBus = {
    on: (name, handler) => {
      eventHandlers.set(name, (event) => handler(event as never));
      return () => { eventHandlers.delete(name); };
    },
    emit: (name, payload) => emittedEvents.push({ name, payload }),
  };

  const api = {
    on(event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) {
      handlers.push({ event, handler });
      return () => {};
    },
    registerCommand(name: string, definition: Omit<RegisteredCommand, "name" | "sourceInfo">) {
      commands.push(name);
      commandDefinitions.set(name, definition);
    },
    registerTool<TParams extends TSchema, TDetails = unknown, TState = unknown>(definition: ToolDefinition<TParams, TDetails, TState>) {
      tools.push(definition.name);
      toolDefinitions.push(definition as ToolDefinition);
    },
    setModel: async (model: unknown) => {
      modelChanges.push(model);
      return true;
    },
    sendUserMessage(content: string, options?: Parameters<ExtensionAPI["sendUserMessage"]>[1]) {
      userMessages.push({ message: content, options });
      factoryOptions.onUserMessage?.(content, options);
    },
    sendMessage(message: Parameters<ExtensionAPI["sendMessage"]>[0], options?: Parameters<ExtensionAPI["sendMessage"]>[1]) {
      if (typeof message.content !== "string") throw new Error("Test adapter only supports string custom messages");
      customMessages.push({ message: { content: message.content }, options });
      factoryOptions.onMessage?.(message, options);
    },
    exec: async () => ({ stdout: "", stderr: "", code: 0, killed: false, truncated: false }),
    events: eventBus,
    registerShortcut: () => unsupported("registerShortcut"),
    registerFlag: () => unsupported("registerFlag"),
    getFlag: () => undefined,
    registerMessageRenderer: () => unsupported("registerMessageRenderer"),
    registerMarkdownTransformer: () => unsupported("registerMarkdownTransformer"),
    registerEntryRenderer: () => unsupported("registerEntryRenderer"),
    registerToolRenderer: () => unsupported("registerToolRenderer"),
    appendEntry: () => unsupported("appendEntry"),
    appendUsage: () => unsupported("appendUsage"),
    setSessionName: () => unsupported("setSessionName"),
    getSessionName: () => undefined,
    setLabel: () => unsupported("setLabel"),
    getActiveTools: () => [],
    getAllTools: () => [],
    registerPendingNamespace: () => unsupported("registerPendingNamespace"),
    getPendingNamespaces: () => [],
    getSettings: () => unsupported("getSettings"),
    setActiveTools: () => unsupported("setActiveTools"),
    getCommands: () => factoryOptions.getCommands?.() ?? [],
    getThinkingLevel: () => unsupported("getThinkingLevel"),
    setThinkingLevel: () => unsupported("setThinkingLevel"),
    registerProvider: () => unsupported("registerProvider"),
    unregisterProvider: () => unsupported("unregisterProvider"),
    registerMcpServer: () => unsupported("registerMcpServer"),
    unregisterMcpServer: () => unsupported("unregisterMcpServer"),
    getMcpServers: () => [],
    registerVirtualModel: () => unsupported("registerVirtualModel"),
    unregisterVirtualModel: () => unsupported("unregisterVirtualModel"),
  };

  return { api: api as ExtensionAPI, commands, commandDefinitions, tools, toolDefinitions, handlers, userMessages, customMessages, emittedEvents, eventHandlers, modelChanges };
}

export function createCommandContext(root: string, inputAnswer?: string): {
  ctx: ExtensionCommandContext;
  notifications: Array<{ message: string; level: string }>;
  inputCalls: Array<{ title: string; placeholder?: string }>;
} {
  const notifications: Array<{ message: string; level: string }> = [];
  const inputCalls: Array<{ title: string; placeholder?: string }> = [];
  return {
    notifications,
    inputCalls,
    ctx: asCommandContext({
      cwd: root,
      isProjectTrusted: () => false,
      model: { provider: "test", id: "current" } as never,
      modelRegistry: {
        find: (provider: string, id: string) => ({ provider, id }),
        getProviderAuthStatus: () => ({ configured: true }),
      } as never,
      sessionManager: { getSessionFile: () => "/tmp/ralphex-plan-test/session.jsonl" } as never,
      waitForIdle: async () => {},
      isIdle: () => true,
      ui: {
        input: async (title: string, placeholder?: string) => {
          inputCalls.push({ title, placeholder });
          return inputAnswer;
        },
        notify: (message: string, level?: "info" | "warning" | "error") => notifications.push({ message, level: level ?? "info" }),
      },
    }),
  };
}

export function asCommandContext(value: unknown): ExtensionCommandContext {
  return value as ExtensionCommandContext;
}

export function asExtensionContext(value: unknown): ExtensionContext {
  return value as ExtensionContext;
}

export function asToolContext(value: unknown): ExtensionToolContext {
  return value as ExtensionToolContext;
}

export async function registerExtensions(pi: TestPi, factories: readonly ExtensionFactory[]): Promise<void> {
  for (const factory of factories) await factory(pi.api);
}
