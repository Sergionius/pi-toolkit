import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {codexRequest,DEFAULT_CODEX_USER_AGENT,parseUsage} from '../extensions/codex-status.ts';
import type { ProcessResult } from '../extensions/ralphex/process.ts';

type Runner = NonNullable<Parameters<typeof codexRequest>[2]>;
test('usage/reset bridge passes configurable UA and secrets only through env',async()=>{
 const previous=process.env.PI_CODEX_USER_AGENT;
 try {
  delete process.env.PI_CODEX_USER_AGENT;
  const calls: Parameters<Runner>[0][]=[];
  const runner: Runner = async options => { calls.push(options); return {code:0,stdout:'{}',stderr:'',assistantText:''} satisfies ProcessResult; };
  await codexRequest('script',{PI_CODEX_ACCESS_TOKEN:'fake-token',PI_CODEX_USAGE_URL:'usage'},runner);
  process.env.PI_CODEX_USER_AGENT='codex-cli/test';
  await codexRequest('script',{PI_CODEX_ACCESS_TOKEN:'fake-token',PI_CODEX_RESET_URL:'reset'},runner);
  const firstCall = calls[0];
  const secondCall = calls[1];
  assert.ok(firstCall);
  assert.ok(secondCall);
  assert.equal(firstCall.env?.PI_CODEX_USER_AGENT,DEFAULT_CODEX_USER_AGENT);
  assert.equal(secondCall.env?.PI_CODEX_USER_AGENT,'codex-cli/test');
  assert.ok(!JSON.stringify(firstCall.args).includes('fake-token'));
  assert.equal(firstCall.timeoutMs,25000);
 } finally {if(previous===undefined)delete process.env.PI_CODEX_USER_AGENT;else process.env.PI_CODEX_USER_AGENT=previous;}
});
test('HTTP/timeout failures redact credentials and are never retried',async()=>{
 for(const code of [1,124]){
  let calls=0;
  await assert.rejects(codexRequest('script',{PI_CODEX_ACCESS_TOKEN:'fake-sensitive'},async(): Promise<ProcessResult> => { calls++; return {code,stderr:'HTTP failure fake-sensitive',stdout:'',assistantText:''}; }), (error: unknown) => error instanceof Error && !error.message.includes('fake-sensitive') && error.message.includes('[REDACTED]'));
  assert.equal(calls,1);
 }
 assert.throws(()=>parseUsage('secret not valid json'),/invalid JSON/);
 assert.throws(()=>parseUsage('null'),/invalid JSON/);
 assert.deepEqual(parseUsage('{"plan":"test"}'),{plan:'test'});
 const source=await readFile(new URL('../extensions/codex-status.ts',import.meta.url),'utf8');
 assert.equal((source.match(/"User-Agent": os.environ\["PI_CODEX_USER_AGENT"\]/g)||[]).length,2);
});
