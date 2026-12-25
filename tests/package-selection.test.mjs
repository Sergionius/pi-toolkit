import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const jiti = createJiti(import.meta.url);
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const example = JSON.parse(await readFile(join(root, "config/package-selection.example.json"), "utf8"));
const packageConfig = example.packages[0];

async function entryPoints() {
  const topLevel = (await readdir(join(root, "extensions"))).filter((name) => name.endsWith(".ts"))
    .map((name) => `extensions/${name}`);
  const directories = (await readdir(join(root, "extensions"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory());
  const nested = [];
  for (const directory of directories) {
    if ((await readdir(join(root, "extensions", directory.name))).includes("index.ts")) {
      nested.push(`extensions/${directory.name}/index.ts`);
    }
  }
  return [...topLevel, ...nested].sort();
}

async function registrations(paths) {
  const commands = [];
  const tools = [];
  const pi = {
    on() {},
    events: { on() {}, emit() {} },
    registerCommand(name) { commands.push(name); },
    registerTool(tool) { tools.push(tool.name); },
  };
  for (const path of paths) {
    const extension = await jiti.import(join(root, path));
    await extension.default(pi);
  }
  return { commands, tools };
}

test("selection example names real entry points exposed by the package manifest", async () => {
  assert.deepEqual(manifest.pi.extensions, ["./extensions/*.ts", "./extensions/*/index.ts"]);
  assert.equal(example.packages.length, 1);
  assert.equal(packageConfig.source, "git:github.com/Sergionius/pi-toolkit");
  assert.deepEqual(packageConfig.skills, []);
  assert.deepEqual(packageConfig.prompts, []);
  const readme = await readFile(join(root, "README.md"), "utf8");
  assert.match(readme, /optional CDT/i);
  assert.match(readme, /missing optional UI, CDT, Orca/i);
  const selected = packageConfig.extensions.map((path) => {
    assert.match(path, /^\+extensions\/[\w/-]+\.ts$/);
    return path.slice(1);
  });
  assert.equal(new Set(selected).size, selected.length);
  assert.deepEqual(selected.sort(), [
    "extensions/backlog-choice.ts",
    "extensions/commit.ts",
    "extensions/later.ts",
  ]);
  const all = await entryPoints();
  assert.ok(!all.some((path) => path.startsWith("extensions/lib/")), "shared libraries must not be package entry points");
  assert.deepEqual(all, [
    "extensions/backlog-choice.ts",
    "extensions/btw/index.ts",
    "extensions/codex-accounts.ts",
    "extensions/codex-status.ts",
    "extensions/commit.ts",
    "extensions/context/index.ts",
    "extensions/figma-context.ts",
    "extensions/focus.ts",
    "extensions/insights/index.ts",
    "extensions/later.ts",
    "extensions/orca-ralphex-status.ts",
    "extensions/pi-fleet.ts",
    "extensions/plan/index.ts",
    "extensions/ralphex/index.ts",
    "extensions/recap.ts",
    "extensions/rewind/index.ts",
    "extensions/ship/index.ts",
    "extensions/toolkit.ts",
    "extensions/zai-status.ts",
  ]);
  assert.ok(selected.every((path) => all.includes(path)));
});

test("base selection registers only the base commands and backlog tool", async () => {
  const selected = packageConfig.extensions.map((path) => path.slice(1));
  const { commands, tools } = await registrations(selected);
  assert.deepEqual(commands.sort(), ["commit", "later"]);
  assert.deepEqual(tools, ["backlog_choice"]);
  assert.ok(!commands.includes("toolkit"), "the minimal config must not gain /toolkit automatically");
  assert.ok(!commands.includes("help"), "the minimal config must not gain /help automatically");
  assert.ok(!commands.includes("pi-toolkit-doctor"), "the minimal config must not gain the doctor automatically");
  assert.ok(!selected.includes("extensions/toolkit.ts"), "the example stays minimal without the help extension");
});

test("package resources have no duplicate commands or prompt template names", async () => {
  const promptFiles = (await readdir(join(root, "prompts"))).filter((name) => name.endsWith(".md"));
  assert.equal(new Set(promptFiles).size, promptFiles.length);
  assert.equal(new Set(manifest.pi.prompts).size, manifest.pi.prompts.length);

  const { commands } = await registrations(await entryPoints());
  assert.equal(new Set(commands).size, commands.length, "entry points must not register duplicate commands");
});

test("toolkit help catalog knows exactly the commands the package registers", async () => {
  const { toolkitCatalog } = await jiti.import(join(root, "extensions/lib/toolkit-catalog.ts"));
  const known = new Set();
  for (const entry of toolkitCatalog) {
    known.add(entry.name);
    for (const alias of entry.aliases ?? []) known.add(alias);
  }
  const { commands, tools } = await registrations(await entryPoints());
  for (const registered of commands) {
    assert.ok(known.has(registered), `registered command missing from the help catalog: ${registered}`);
  }
  const extensionEntries = toolkitCatalog.filter((entry) => entry.resource === "extension");
  const catalogCommands = [...new Set(extensionEntries.flatMap((entry) => [entry.name, ...(entry.aliases ?? [])]))].sort();
  assert.deepEqual(catalogCommands, commands.sort(), "catalog must not invent command registrations");
  for (const tool of tools) {
    assert.ok(!known.has(tool), `internal tool must not be listed as a command: ${tool}`);
  }
});

test("public README stays English-only and documents only real entry points", async () => {
  const readme = await readFile(join(root, "README.md"), "utf8");
  assert.doesNotMatch(readme, /[А-Яа-яЁё]/);
  const all = await entryPoints();
  const documented = [...readme.matchAll(/\+extensions\/[\w/-]+\.ts/g)].map((match) => match[0].slice(1));
  assert.ok(documented.length > 0);
  for (const path of new Set(documented)) {
    assert.ok(all.includes(path), `README documents unknown extension path: ${path}`);
  }
});

test("planning selection adds planning commands without other integrations", async () => {
  const selected = [
    ...packageConfig.extensions.map((path) => path.slice(1)),
    "extensions/plan/index.ts",
    "extensions/ralphex/index.ts",
  ];
  const { commands, tools } = await registrations(selected);
  for (const name of ["ralphex-plan", "ralphex-exec", "ralphex-auto", "ralphex-review", "ralphex-loop"]) {
    assert.equal(commands.filter((command) => command === name).length, 1);
  }
  assert.ok(!commands.includes("codex-status"));
  assert.ok(!commands.includes("pi-toolkit-doctor"));
  assert.ok(!tools.includes("figma_get_screen_context"));
  assert.equal(new Set(commands).size, commands.length);
});
