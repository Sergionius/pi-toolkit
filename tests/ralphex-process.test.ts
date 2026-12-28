import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { runCommand } from "../extensions/ralphex/process.ts";

const root = resolve(import.meta.dirname, "..");

test("runCommand handles commands that close stdin immediately", async () => {
  const options = { command: process.execPath, args: ["-e", "process.exit(0)"], cwd: root };
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await runCommand(options)).code, 0);
  }
  assert.equal((await runCommand({ ...options, stdin: "x".repeat(1024 * 1024) })).code, 0);
});
