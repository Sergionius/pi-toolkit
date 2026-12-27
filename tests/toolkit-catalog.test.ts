import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { ExtensionFactory, SlashCommandInfo, SourceInfo } from "@earendil-works/pi-coding-agent";
import { createTestPi, registerExtensions } from "./helpers/pi.ts";
import { loadExtension } from "./helpers/load-extension.ts";
import { buildAvailableCatalog, isToolkitSource, searchCatalog, toolkitCatalog, TOOLKIT_CATEGORIES } from "../extensions/lib/toolkit-catalog.ts";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));


const source = (value: string): SourceInfo => ({ source: value, scope: "user", origin: "package", path: "extensions/test.ts" });
const command = (name: string, kind: SlashCommandInfo["source"] = "extension", sourceString = "git:github.com/Sergionius/pi-toolkit", description?: string): SlashCommandInfo => ({
  name,
  description: description ?? `${name} description`,
  source: kind,
  sourceInfo: source(sourceString),
});

async function entryPoints() {
  const topLevel = (await readdir(join(root, "extensions"))).filter((name) => name.endsWith(".ts")).map((name) => `extensions/${name}`);
  const directories = (await readdir(join(root, "extensions"), { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const nested = [];
  for (const directory of directories) {
    if ((await readdir(join(root, "extensions", directory.name))).includes("index.ts")) {
      nested.push(`extensions/${directory.name}/index.ts`);
    }
  }
  return [...topLevel, ...nested].sort();
}

async function registeredCommands(): Promise<string[]> {
  const pi = createTestPi();
  const factories: ExtensionFactory[] = [];
  for (const path of await entryPoints()) factories.push(await loadExtension(join(root, path)));
  await registerExtensions(pi, factories);
  return pi.commands.sort();
}

async function packageResourceNames() {
  const prompts = (await readdir(join(root, "prompts"))).filter((name) => name.endsWith(".md")).map((name) => name.replace(/\.md$/, ""));
  const skillNames = [];
  for (const entry of await readdir(join(root, "skills"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = join(root, "skills", entry.name, "SKILL.md");
    const frontmatter = await readFile(skillFile, "utf8");
    const nameMatch = frontmatter.match(/^name:\s*(\S+)/m);
    skillNames.push(nameMatch ? nameMatch[1] : entry.name);
  }
  return { prompts: prompts.sort(), skills: skillNames.sort() };
}

test("catalog is English-only", () => {
  const text = JSON.stringify(toolkitCatalog);
  assert.doesNotMatch(text, /[А-Яа-яЁё]/);
});

test("catalog entries have valid structure and categories", () => {
  for (const entry of toolkitCatalog) {
    assert.ok(TOOLKIT_CATEGORIES.includes(entry.category), `unknown category: ${entry.category}`);
    assert.ok(["extension", "prompt", "skill"].includes(entry.resource));
    assert.match(entry.syntax, /^\//, `syntax must start with a slash: ${entry.name}`);
    assert.ok(entry.description.length > 0);
    assert.ok(entry.examples.length >= 1, `entry needs at least one example: ${entry.name}`);
    assert.ok(entry.synonyms.length >= 1, `entry needs search synonyms: ${entry.name}`);
    for (const example of entry.examples) assert.match(example, /^\//, `examples are not executable actions: ${example}`);
  }
});

test("catalog has no duplicate names or aliases", () => {
  const seen = new Map();
  for (const entry of toolkitCatalog) {
    for (const name of [entry.name, ...(entry.aliases ?? [])]) {
      assert.ok(!seen.has(name), `duplicate catalog name: ${name}`);
      seen.set(name, entry.name);
    }
  }
});

test("internal tools are never presented as slash commands", () => {
  const names = toolkitCatalog.map((entry) => entry.name);
  for (const tool of ["backlog_choice", "figma_get_screen_context"]) {
    assert.ok(!names.includes(tool), `${tool} is a tool, not a command`);
    assert.ok(!toolkitCatalog.some((entry) => (entry.aliases ?? []).includes(tool)));
  }
});

test("catalog covers every registered command, prompt, and skill of the package", async () => {
  const known = new Set();
  for (const entry of toolkitCatalog) {
    known.add(entry.name);
    for (const alias of entry.aliases ?? []) known.add(alias);
  }
  for (const registered of await registeredCommands()) {
    assert.ok(known.has(registered), `registered command missing from catalog: ${registered}`);
  }
  const { prompts, skills } = await packageResourceNames();
  for (const prompt of prompts) assert.ok(known.has(prompt), `prompt template missing from catalog: ${prompt}`);
  for (const skill of skills) assert.ok(known.has(`skill:${skill}`), `skill missing from catalog: skill:${skill}`);
  assert.equal(toolkitCatalog.filter((entry) => entry.resource === "prompt").length, prompts.length);
  assert.equal(toolkitCatalog.filter((entry) => entry.resource === "skill").length, skills.length);
});

test("the /toolkit help command and its /help alias resolve to one searchable card", () => {
  const catalog = buildAvailableCatalog([
    command("toolkit"),
    command("help"),
    command("help", "extension", "npm:some-other-package"),
  ]);
  const cards = catalog.filter((card) => card.entry.name === "toolkit");
  assert.equal(cards.length, 1, "help must not duplicate the toolkit card");
  assert.equal(cards[0].name, "toolkit");
  assert.deepEqual([...cards[0].aliases], ["help"]);
  assert.ok(!catalog.some((card) => card.name === "help"), "the foreign /help must not appear");
  assert.deepEqual(searchCatalog(catalog, "help").map((card) => card.entry.name), ["toolkit"]);
  assert.deepEqual(searchCatalog(catalog, "/help").map((card) => card.entry.name), ["toolkit"]);
});

test("isToolkitSource accepts npm, Git, and local directory installs of this package", () => {
  assert.equal(isToolkitSource("npm:@sergionius/pi-toolkit"), true);
  assert.equal(isToolkitSource("git:github.com/Sergionius/pi-toolkit"), true);
  assert.equal(isToolkitSource("/Users/dev/Developer/pi-toolkit"), true);
  assert.equal(isToolkitSource("C:\\dev\\pi-toolkit"), true);
  assert.equal(isToolkitSource("npm:@sergionius/pi-toolkit@0.4.0"), true);
  assert.equal(isToolkitSource("git:github.com/Sergionius/pi-toolkit@main"), true);
  assert.equal(isToolkitSource("git:github.com/other/pi-toolkit"), false);
  assert.equal(isToolkitSource("npm:@other/pi-toolkit"), false);
  assert.equal(isToolkitSource("npm:@sergionius/pi-toolkit-extra"), false);
  assert.equal(isToolkitSource("npm:other-package"), false);
  assert.equal(isToolkitSource("git:github.com/other/toolbox"), false);
  assert.equal(isToolkitSource("/Users/dev/other-project"), false);
  assert.equal(isToolkitSource(undefined), false);
  assert.equal(isToolkitSource(""), false);
});

test("buildAvailableCatalog filters foreign, disabled, and unknown resources", () => {
  const commands = [
    command("btw"),
    command("commit"),
    command("help", "extension", "npm:some-other-package"),
    command("duo", "prompt", "git:github.com/other/toolbox"),
    command("backlog", "skill", "/Users/dev/other-project"),
    command("unknown-future"),
  ];
  const catalog = buildAvailableCatalog(commands);
  assert.deepEqual(catalog.map((card) => card.name), ["btw", "commit"]);
  assert.ok(!catalog.some((card) => card.entry.name === "help"));
  assert.ok(!catalog.some((card) => card.entry.name === "duo"));
  assert.ok(!catalog.some((card) => card.entry.name === "skill:backlog"));
});

test("buildAvailableCatalog keeps the actual invocation name after Pi conflict resolution", () => {
  const commands = [command("btw", "extension", "npm:other-package"), command("btw:2"), command("ship")];
  const catalog = buildAvailableCatalog(commands);
  const btw = catalog.find((card) => card.entry.name === "btw");
  assert.ok(btw);
  assert.equal(btw.name, "btw:2");
  const ship = catalog.find((card) => card.entry.name === "ship");
  assert.ok(ship);
  assert.equal(ship.name, "ship");
});

test("buildAvailableCatalog merges aliases into one card", () => {
  const both = buildAvailableCatalog([command("codex-usage"), command("codex-status"), command("codex-reset"), command("codex-reset-limit")]);
  const status = both.find((card) => card.entry.name === "codex-status");
  assert.ok(status);
  assert.equal(status.name, "codex-status");
  assert.deepEqual([...status.aliases].sort(), ["codex-usage"]);
  const reset = both.find((card) => card.entry.name === "codex-reset-limit");
  assert.ok(reset);
  assert.deepEqual([...reset.aliases].sort(), ["codex-reset"]);
  assert.equal(both.filter((card) => card.entry.name === "codex-status").length, 1);

  const aliasOnly = buildAvailableCatalog([command("codex-usage")]);
  assert.equal(aliasOnly.length, 1);
  assert.equal(aliasOnly[0].name, "codex-usage", "an alias-only card keeps a callable invocation name");

  const aliasFirst = buildAvailableCatalog([command("codex-reset"), command("codex-reset-limit")]);
  assert.equal(aliasFirst[0].name, "codex-reset-limit", "canonical name wins regardless of order");
  assert.deepEqual([...aliasFirst[0].aliases].sort(), ["codex-reset"]);
});

test("buildAvailableCatalog matches prompt and skill resources with conflict suffixes", () => {
  const commands = [
    command("simplify", "prompt"),
    command("skill:simplify", "skill"),
    command("skill:backlog:2", "skill"),
  ];
  const catalog = buildAvailableCatalog(commands);
  assert.deepEqual(catalog.map((card) => card.entry.name), ["simplify", "skill:simplify", "skill:backlog"]);
  assert.equal(catalog[2].name, "skill:backlog:2");
});

test("search is case-insensitive and slash-agnostic with multi-word queries", () => {
  const catalog = buildAvailableCatalog([command("ship"), command("rewind"), command("ralphex-review"), command("later")]);
  assert.deepEqual(searchCatalog(catalog, "ship").map((card) => card.name), ["ship"]);
  assert.deepEqual(searchCatalog(catalog, "/ship").map((card) => card.name), ["ship"]);
  assert.deepEqual(searchCatalog(catalog, "SHIP").map((card) => card.name), ["ship"]);
  assert.deepEqual(searchCatalog(catalog, "ralphex review").map((card) => card.name), ["ralphex-review"]);
  assert.deepEqual(searchCatalog(catalog, "delivery push").map((card) => card.name), ["ship"]);
});

test("search matches descriptions, categories, and synonyms", () => {
  const catalog = buildAvailableCatalog([command("ship"), command("rewind"), command("later"), command("codex-status"), command("insights")]);
  assert.deepEqual(searchCatalog(catalog, "undo").map((card) => card.entry.name), ["rewind"]);
  assert.deepEqual(searchCatalog(catalog, "rollback").map((card) => card.entry.name), ["rewind"]);
  assert.deepEqual(searchCatalog(catalog, "publish").map((card) => card.entry.name), ["ship"]);
  assert.deepEqual(searchCatalog(catalog, "remind").map((card) => card.entry.name), ["later"]);
  assert.ok(searchCatalog(catalog, "quota").some((card) => card.entry.name === "codex-status"));
  assert.ok(searchCatalog(catalog, "usage").some((card) => card.entry.name === "codex-status"));
  assert.ok(searchCatalog(catalog, "usage").some((card) => card.entry.name === "insights"));
  assert.ok(searchCatalog(catalog, "accounts").every((card) => card.entry.category === "Accounts & Usage"));
});

test("search ranks exact names above prefixes above keyword matches with stable ties", () => {
  const catalog = buildAvailableCatalog([
    command("commit"),
    command("ship"),
    command("skill:backlog"),
    command("ralphex-review"),
    command("rewind"),
    command("recap"),
  ]);
  // "review": ralphex-review name substring (tier 2) beats keyword-tier matches, which stay
  // in stable catalog order: skill:backlog via its category, rewind via its synonym.
  assert.deepEqual(searchCatalog(catalog, "review").map((card) => card.entry.name), ["ralphex-review", "skill:backlog", "rewind"]);
  // "com": commit name prefix wins; skill:backlog follows only through keywords.
  const com = searchCatalog(catalog, "com");
  assert.equal(com[0].entry.name, "commit");
  // Equal relevance keeps stable catalog order: both recap and rewind match "restore"
  // as tier-3 synonyms, and the earlier catalog entry (recap) comes first.
  assert.deepEqual(searchCatalog(catalog, "restore").map((card) => card.entry.name), ["recap", "rewind"]);
  // Multi-word queries require every word to match the same command: commit and ship
  // both match "git push" (tier 3, stable catalog order), rewind matches only "rewind".
  assert.deepEqual(searchCatalog(catalog, "git push").map((card) => card.entry.name), ["commit", "ship"]);
  assert.deepEqual(searchCatalog(catalog, "rewind ship"), []);
});

test("search finds commands through every registered alias", () => {
  const catalog = buildAvailableCatalog([command("codex-status"), command("codex-usage"), command("codex-reset-limit"), command("codex-reset")]);
  assert.deepEqual(searchCatalog(catalog, "codex-usage").map((card) => card.entry.name), ["codex-status"]);
  assert.deepEqual(searchCatalog(catalog, "codex-reset").map((card) => card.entry.name), ["codex-reset-limit"]);
});

test("search returns the full catalog for an empty query and nothing for unknown words", () => {
  const catalog = buildAvailableCatalog([command("btw"), command("commit"), command("ship")]);
  assert.deepEqual(searchCatalog(catalog, ""), catalog);
  assert.deepEqual(searchCatalog(catalog, "   "), catalog);
  assert.deepEqual(searchCatalog(catalog, "zzznonexistent"), []);
  assert.deepEqual(searchCatalog(catalog, "commit zzznonexistent"), []);
});

test("required task synonyms resolve to the intended commands", () => {
  const catalog = buildAvailableCatalog([command("rewind"), command("ship"), command("later"), command("recap"), command("zai-usage")]);
  const top = (query: string) => searchCatalog(catalog, query)[0]?.entry.name;
  for (const [query, expected] of [
    ["undo", "rewind"],
    ["rollback", "rewind"],
    ["publish", "ship"],
    ["push", "ship"],
    ["schedule", "later"],
    ["remind", "later"],
    ["summarize", "recap"],
    ["quota", "zai-usage"],
  ]) {
    assert.equal(top(query), expected, `synonym '${query}' should find ${expected}`);
  }
  // "restore" matches both recap and rewind synonyms at the same tier; both must be findable.
  const restore = searchCatalog(catalog, "restore").map((card) => card.entry.name);
  assert.ok(restore.includes("rewind") && restore.includes("recap"));
});
