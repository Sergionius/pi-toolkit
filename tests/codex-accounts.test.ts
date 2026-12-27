import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as authModule from "../extensions/lib/codex-auth.ts";
import extension from "../extensions/codex-accounts.ts";
import { asCommandContext, createTestPi } from "./helpers/pi.ts";
import type { CodexAccountPaths, CodexOAuthCredential } from "../extensions/lib/codex-auth.ts";

function credential(accountId: string, marker: string, expires = Date.now() + 3_600_000): CodexOAuthCredential {
  return {
    type: "oauth" as const,
    access: `fixture-access-${marker}`,
    refresh: `fixture-refresh-${marker}`,
    expires,
    accountId,
  };
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected object");
  return value as Record<string, unknown>;
}

async function writeAuth(paths: CodexAccountPaths, codexCredential: CodexOAuthCredential, extra: { type: string; key: string } = { type: "api_key", key: "fixture-other-provider" }): Promise<void> {
  await writeFile(paths.authPath, `${JSON.stringify({ anthropic: extra, "openai-codex": codexCredential }, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(paths.authPath, 0o600);
}

test("Codex profiles save, sync refreshed credentials, switch safely, and roll back", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "pi-toolkit-codex-"));
  const paths = authModule.getCodexAccountPaths(temporary);
  try {
    await authModule.ensurePrivateAgentDir(paths);
    const primary = credential("account-primary", "primary");
    const secondary = credential("account-secondary", "secondary");
    await writeAuth(paths, primary);
    await authModule.saveCurrentCodexProfile("primary", paths);
    await writeAuth(paths, secondary);
    await authModule.saveCurrentCodexProfile("secondary", paths);

    assert.equal((await stat(paths.agentDir)).mode & 0o777, 0o700);
    assert.equal((await stat(paths.vaultPath)).mode & 0o777, 0o600);

    let vault = await authModule.readCodexAccountsVault(paths);
    assert.equal(Object.keys(vault.profiles).length, 2);
    assert.equal(vault.activeProfile, "secondary");
    assert.equal(authModule.findCurrentProfile(vault, secondary), "secondary");

    const refreshedSecondary = { ...secondary, access: "fixture-access-secondary-refreshed", expires: secondary.expires + 60_000 };
    await writeAuth(paths, refreshedSecondary);
    const switched = await authModule.switchCodexProfile("primary", { paths });
    assert.deepEqual(switched, { changed: true, profile: "primary" });

    const authAfterSwitch = record(JSON.parse(await readFile(paths.authPath, "utf8")));
    assert.deepEqual(authAfterSwitch["openai-codex"], primary);
    assert.deepEqual(authAfterSwitch.anthropic, { type: "api_key", key: "fixture-other-provider" });
    assert.equal((await stat(paths.authPath)).mode & 0o777, 0o600);
    assert.equal((await stat(paths.backupPath)).mode & 0o777, 0o600);

    vault = await authModule.readCodexAccountsVault(paths);
    assert.equal(vault.profiles.secondary.credential.access, "fixture-access-secondary-refreshed");
    assert.equal(vault.activeProfile, "primary");

    const noOp = await authModule.switchCodexProfile("primary", { paths });
    assert.deepEqual(noOp, { changed: false, profile: "primary" });

    await assert.rejects(
      authModule.switchCodexProfile("secondary", {
        paths,
        afterAuthWrite: () => { throw new Error("fixture post-write failure"); },
      }),
      /auth\.json restored/,
    );
    const authAfterRollback = record(JSON.parse(await readFile(paths.authPath, "utf8")));
    assert.deepEqual(authAfterRollback["openai-codex"], primary);

    const mismatched = credential("account-untracked", "untracked");
    await writeAuth(paths, mismatched);
    assert.equal(await authModule.syncActiveCodexProfile(paths), false);
    vault = await authModule.readCodexAccountsVault(paths);
    assert.deepEqual(vault.profiles.primary.credential, primary);

    const summary = await authModule.getCodexAccountsSummary(paths);
    assert.equal(summary.count, 2);
    assert.equal(summary.currentProfile, undefined);
    const summaryText = JSON.stringify(summary);
    assert.doesNotMatch(summaryText, /fixture-access|fixture-refresh/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("invalid names and corrupted vaults are rejected", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "pi-toolkit-codex-invalid-"));
  const paths = authModule.getCodexAccountPaths(temporary);
  try {
    assert.throws(() => authModule.validateProfileName("bad profile"), /letters, digits/);
    await authModule.ensurePrivateAgentDir(paths);
    await writeFile(paths.vaultPath, "{broken", { encoding: "utf8", mode: 0o600 });
    await assert.rejects(authModule.readCodexAccountsVault(paths), /invalid JSON/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("account commands redact tokens and removal requires confirmation", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "pi-toolkit-codex-commands-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = temporary;
  const paths = authModule.getCodexAccountPaths(temporary);
  try {
    await authModule.ensurePrivateAgentDir(paths);
    await writeAuth(paths, credential("account-command", "command-secret"));
    await authModule.saveCurrentCodexProfile("primary", paths);

    const pi = createTestPi();
    extension(pi.api);
    const commands = pi.commandDefinitions;

    const notifications: Array<{ message: string; level: string }> = [];
    const context = asCommandContext({
      ui: {
        notify(message: string, level?: "info" | "warning" | "error") { notifications.push({ message, level: level ?? "info" }); },
        confirm: async () => false,
      },
    });
    const listCommand = commands.get("codex-account-list");
    assert.ok(listCommand);
    await listCommand.handler("", context);
    const output = notifications.map(({ message }) => message).join("\n");
    assert.match(output, /primary/);
    assert.doesNotMatch(output, /fixture-access|fixture-refresh|command-secret/);

    const removeCommand = commands.get("codex-account-remove");
    assert.ok(removeCommand);
    await removeCommand.handler("primary", context);
    assert.ok((await authModule.readCodexAccountsVault(paths)).profiles.primary, "cancelled removal must keep profile");

    context.ui.confirm = async () => true;
    await removeCommand.handler("primary", context);
    assert.equal((await authModule.readCodexAccountsVault(paths)).profiles.primary, undefined);
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    await rm(temporary, { recursive: true, force: true });
  }
});

test("switch command waits, confirms, and requests shutdown after changing account", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "pi-toolkit-codex-switch-command-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = temporary;
  const paths = authModule.getCodexAccountPaths(temporary);
  try {
    await authModule.ensurePrivateAgentDir(paths);
    await writeAuth(paths, credential("account-primary", "switch-primary"));
    await authModule.saveCurrentCodexProfile("primary", paths);
    await writeAuth(paths, credential("account-secondary", "switch-secondary"));
    await authModule.saveCurrentCodexProfile("secondary", paths);

    const pi = createTestPi();
    extension(pi.api);
    const commands = pi.commandDefinitions;

    let waited = false;
    let confirmed = false;
    let shutdown = false;
    const notifications: Array<{ message: string; level: string }> = [];
    const switchCommand = commands.get("codex-account-switch");
    assert.ok(switchCommand);
    await switchCommand.handler("primary", asCommandContext({
      waitForIdle: async () => { waited = true; },
      shutdown: () => { shutdown = true; },
      ui: {
        confirm: async () => { confirmed = true; return true; },
        select: async () => undefined,
        notify: (message: string, level?: "info" | "warning" | "error") => notifications.push({ message, level: level ?? "info" }),
      },
    }));

    assert.equal(waited, true);
    assert.equal(confirmed, true);
    assert.equal(shutdown, true);
    const lastNotification = notifications.at(-1);
    assert.ok(lastNotification);
    assert.match(lastNotification.message, /switched to 'primary'/);
    assert.equal((await authModule.readCurrentCodexCredential(paths)).accountId, "account-primary");
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    await rm(temporary, { recursive: true, force: true });
  }
});

test("removing a profile leaves auth.json unchanged", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "pi-toolkit-codex-remove-"));
  const paths = authModule.getCodexAccountPaths(temporary);
  try {
    await authModule.ensurePrivateAgentDir(paths);
    const primary = credential("account-primary", "remove");
    await writeAuth(paths, primary);
    await authModule.saveCurrentCodexProfile("primary", paths);
    const before = await readFile(paths.authPath, "utf8");
    assert.equal(await authModule.removeCodexProfile("primary", paths), true);
    assert.equal(await readFile(paths.authPath, "utf8"), before);
    assert.equal((await authModule.readCodexAccountsVault(paths)).activeProfile, undefined);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
