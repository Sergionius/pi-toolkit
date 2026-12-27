import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { createTestPi, registerExtensions } from "./helpers/pi.ts";
import { loadExtension } from "./helpers/load-extension.ts";

interface PackageManifest { pi: { extensions: string[]; prompts: string[] }; files: string[] }
interface SelectionConfig { packages: Array<{ source: string; skills: string[]; prompts: string[]; extensions: string[] }> }

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as PackageManifest;
const example = JSON.parse(await readFile(join(root, "config/package-selection.example.json"), "utf8")) as SelectionConfig;
const packageConfig = example.packages[0];

const PUBLIC_DOCS = ["README.md", "docs/commands.md", "docs/ralphex.md", "docs/configuration.md"];
const REPO_BLOB = "https://github.com/Sergionius/pi-toolkit/blob/main/";

async function publicDoc(name: string): Promise<string> {
  return readFile(join(root, name), "utf8");
}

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

async function registrations(paths: readonly string[]) {
  const pi = createTestPi();
  const factories: ExtensionFactory[] = [];
  for (const path of paths) factories.push(await loadExtension(join(root, path)));
  await registerExtensions(pi, factories);
  return { commands: pi.commands, tools: pi.tools };
}

test("selection example names real entry points exposed by the package manifest", async () => {
  assert.deepEqual(manifest.pi.extensions, ["./extensions/*.ts", "./extensions/*/index.ts"]);
  assert.equal(example.packages.length, 1);
  assert.equal(packageConfig.source, "git:github.com/Sergionius/pi-toolkit");
  assert.deepEqual(packageConfig.skills, []);
  assert.deepEqual(packageConfig.prompts, []);
  const commandsDoc = await publicDoc("docs/commands.md");
  assert.match(commandsDoc, /optional CDT/i);
  assert.match(commandsDoc, /missing optional UI, CDT, Orca/i);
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
  const { toolkitCatalog } = await import("../extensions/lib/toolkit-catalog.ts");
  const known = new Set<string>();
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

test("public documentation stays English-only and advertises /toolkit and /help", async () => {
  for (const doc of PUBLIC_DOCS) {
    assert.doesNotMatch(await publicDoc(doc), /[А-Яа-яЁё]/, `${doc} must stay English-only`);
  }
  const readme = await publicDoc("README.md");
  assert.ok(readme.includes("/toolkit"), "README must advertise /toolkit");
  assert.ok(readme.includes("/help"), "README must advertise /help");
});

test("public documentation links only to files that exist in the repository", async () => {
  for (const doc of PUBLIC_DOCS) {
    const text = await publicDoc(doc);
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      let path;
      if (target.startsWith(REPO_BLOB)) path = target.slice(REPO_BLOB.length).split("#")[0];
      else if (/^(https?:|#|mailto:)/.test(target)) continue;
      else path = posix.join(posix.dirname(doc), target.split("#")[0]);
      if (!path) continue;
      assert.ok(existsSync(join(root, path)), `${doc} links to a missing file: ${target}`);
    }
  }
});

test("public documentation documents only real entry points", async () => {
  const all = await entryPoints();
  const documented = new Set<string>();
  for (const doc of PUBLIC_DOCS) {
    for (const match of (await publicDoc(doc)).matchAll(/\+extensions\/[\w/-]+\.ts/g)) {
      documented.add(match[0].slice(1));
    }
  }
  assert.ok(documented.size > 0);
  for (const path of documented) {
    assert.ok(all.includes(path), `documentation documents unknown extension path: ${path}`);
  }
});

test("the npm package ships exactly the three public docs and no internal plans", () => {
  const docsFiles = manifest.files.filter((entry) => entry.startsWith("docs/"));
  assert.deepEqual(docsFiles, ["docs/commands.md", "docs/ralphex.md", "docs/configuration.md"]);
  assert.ok(!manifest.files.some((entry) => entry.includes("plans")), "internal plans must not ship");
});

test("the command reference stays consistent with the actual help catalog", async () => {
  const { toolkitCatalog } = await import("../extensions/lib/toolkit-catalog.ts");
  // Table cells escape pipes in Markdown; the reference must still quote each catalog syntax.
  const reference = ((await publicDoc("docs/commands.md")) + "\n" + (await publicDoc("docs/ralphex.md"))).replaceAll("\\|", "|");
  const names = new Set();
  for (const entry of toolkitCatalog) {
    names.add(entry.name);
    for (const alias of entry.aliases ?? []) names.add(alias);
    assert.ok(reference.includes(entry.syntax), `documentation must document the ${entry.name} syntax: ${entry.syntax}`);
  }
  // Pi built-ins mentioned as context are not part of this catalog; numeric suffixes
  // like /btw:2 are real conflict-resolved names of catalog commands.
  const piBuiltins = new Set(["reload", "compact"]);
  for (const match of reference.matchAll(/`\/([\w:-]+)/g)) {
    const name = match[1].replace(/:\d+$/, "");
    assert.ok(names.has(name) || piBuiltins.has(name), `documentation mentions unsupported command /${match[1]}`);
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
