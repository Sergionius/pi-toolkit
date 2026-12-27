import assert from 'node:assert/strict';
import test from 'node:test';
import later from '../extensions/later.ts';
import { createTestPi, asCommandContext } from './helpers/pi.ts';
import type { ExtensionCommandContext, ExtensionEvent } from '@earendil-works/pi-coding-agent';
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function harness(t: { after(callback: () => void): void }) {
  const events = new Map<string, () => void>(), commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }>(), sent: string[][] = [], statuses: Array<string | undefined> = [], notices: string[] = [], compact: Array<{ customInstructions?: string; onComplete: () => void }> = [];
  let idle = false;
  const ctx = {
    ui: { notify: (message: string) => notices.push(message), setStatus: (_: string, text?: string) => statuses.push(text) },
    isIdle: () => idle, hasPendingMessages: () => false,
    compact: (options: { customInstructions?: string; onComplete: () => void }) => compact.push(options),
  };
  const pi = createTestPi();
  pi.api.on = ((name: string, handler: () => void) => { events.set(name, handler); return () => {}; }) as typeof pi.api.on;
  pi.api.registerCommand = (name, command) => { commands.set(name, command); };
  pi.api.getCommands = () => [{ name: 'probe', source: 'extension', sourceInfo: { path: 'test', source: 'test', scope: 'user', origin: 'package' } }];
  pi.api.sendUserMessage = (content) => sent.push([typeof content === 'string' ? content : '']);
  later(pi.api);
  t.after(() => {
    const shutdown = events.get('session_shutdown');
    assert.ok(shutdown);
    shutdown();
  });
  return { ctx, sent, statuses, notices, compact, events,
    run: (args: string) => { const command = commands.get('later'); if (!command) throw new Error('later command missing'); return command.handler(args, asCommandContext(ctx)); },
    idle: () => { idle = true; },
  };
}

test('expired commands wait for idle and remain cancellable', async t => {
  const h = harness(t);
  await h.run('1s /probe cancelled');
  await h.run('1s /probe execute');
  await sleep(1200);
  assert.equal(h.sent.length, 0);
  await h.run('list');
  const notice = h.notices.at(-1);
  assert.ok(notice);
  assert.match(notice, /#1/);
  await h.run('cancel 1');
  h.idle();
  await sleep(400);
  assert.deepEqual(h.sent.map(([text]) => text), ['/probe execute']);
});

test('countdown updates and shutdown cancels overdue work', async t => {
  const h = harness(t);
  await h.run('1s /probe never');
  await sleep(1200);
  assert.ok(h.statuses.some(text => text?.includes('waiting for idle')));
  const shutdown = h.events.get('session_shutdown');
  assert.ok(shutdown);
  shutdown();
  h.idle();
  await sleep(400);
  assert.equal(h.sent.length, 0);
  assert.equal(h.statuses.at(-1), undefined);
});

test('compact uses its API, unsupported builtins never become prompts', async t => {
  const h = harness(t);
  h.idle();
  await h.run('1s /quit');
  const notice = h.notices.at(-1);
  assert.ok(notice);
  assert.match(notice, /Unsupported command/);
  await h.run('1s /compact preserve decisions');
  await sleep(1200);
  assert.equal(h.sent.length, 0);
  assert.equal(h.compact.length, 1);
  const compact = h.compact[0];
  assert.ok(compact);
  assert.equal(compact.customInstructions, 'preserve decisions');
  compact.onComplete();
});
