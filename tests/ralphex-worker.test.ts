import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, stat, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { runPiWorker, runOpenCodeWorker, taskFailures, workerDiagnostic } from '../extensions/ralphex/process.ts';
import type { ProcessResult, WorkerOptions } from '../extensions/ralphex/process.ts';
type WorkerEvent = Record<string, unknown>;
type WorkerOverrides = Partial<Omit<WorkerOptions, 'invocation'>>;
const message = (stopReason: string, errorMessage: string | undefined, text = ''): WorkerEvent => ({type:'message_end',message:{role:'assistant',stopReason,errorMessage,content:[{type:'text',text}]}});
async function worker(events: WorkerEvent[], extra = '', options: WorkerOverrides = {}): Promise<ProcessResult> {
  return runPiWorker({cwd:process.cwd(),prompt:'test',idleTimeoutMs:2000,...options,invocation:{command:process.execPath,args:['-e', events.map((e: WorkerEvent) => `console.log(${JSON.stringify(JSON.stringify(e))});`).join('\n') + extra]}});
}
function opencodeEvent(event: WorkerEvent): string { return `console.log(${JSON.stringify(JSON.stringify(event))});`; }
async function opencodeWorker(events: WorkerEvent[], extra = '', options: WorkerOverrides = {}): Promise<ProcessResult> {
  return runOpenCodeWorker({cwd:process.cwd(),prompt:'test',model:'opencode/synthetic-model',idleTimeoutMs:2000,...options,invocation:{command:process.execPath,args:['-e', events.map(opencodeEvent).join('\n') + extra]}});
}
function requiredLogPath(result: ProcessResult): string {
  assert.ok(result.logPath);
  return result.logPath;
}
async function cleanup(result: ProcessResult): Promise<void> { await rm(dirname(requiredLogPath(result)), {recursive:true,force:true}); }
for (const reason of ['error','aborted']) test(`${reason} JSON with exit zero is a worker failure`, async () => {
  const result = await worker([message(reason, 'real failure')]);
  try {
    assert.equal(result.code,0);
    assert.equal(result.workerError,'real failure');
    assert.match(workerDiagnostic(result),/real failure/);
    assert.match(taskFailures(result,0,'a','b',[]).join(),/worker error/);
  } finally { await cleanup(result); }
});
test('malformed worker records do not discard valid text or clear a failure', async () => {
  const result = await worker([
    {type:'agent_end', messages:[null, {role:'assistant', content:[null, {type:'text', text:'done'}]}]},
    {type:'message_end', message:{role:'assistant',content:'invalid'}},
  ]);
  try { assert.equal(result.assistantText,'done'); } finally { await cleanup(result); }
  const failed = await worker([message('error','provider failed'), {type:'message_end',message:{role:'assistant',content:{}}}]);
  try { assert.equal(failed.workerError,'provider failed'); } finally { await cleanup(failed); }
});
test('intermediate error followed by successful response is recovered',async()=>{
  const result = await worker([message('error','temporary'),{type:'auto_retry_start'},message('stop',undefined,'done'),{type:'auto_retry_end',success:true}]);
  try { assert.equal(result.workerError,undefined); assert.deepEqual(taskFailures(result,0,'a','b',[]),[]); }
  finally {await cleanup(result);}
});
test('empty response reports all unmet completion conditions',async()=>{
  const result = await worker([]);
  try {
    assert.deepEqual(taskFailures(result,2,'a','a',['plan.md']),['unclosed checkboxes: 2','no new commit','dirty tree: plan.md']);
    assert.match(workerDiagnostic(result,taskFailures(result,2,'a','a',[])),/empty assistant response/);
    assert.deepEqual(taskFailures(result,0,'a','b',[]),[]);
    assert.deepEqual(taskFailures(result,undefined,'a','b',[]),['task section missing']);
  } finally {await cleanup(result);}
});
test('retry diagnostic includes the failed validation command and output, not just the final marker', async()=>{
  const result = await worker([
    {type:'tool_execution_start',toolCallId:'validation',toolName:'bash',args:{command:'flutter analyze'}},
    {type:'tool_execution_end',toolCallId:'validation',toolName:'bash',isError:true,result:{content:[{type:'text',text:'error: const_with_non_const in scan_entry_test.dart'}]}},
    message('stop',undefined,'<<<RALPHEX:TASK_FAILED>>>'),
  ]);
  try {
    const diagnostic = workerDiagnostic(result, ['unclosed checkboxes: 3']);
    assert.match(diagnostic,/flutter analyze/);
    assert.match(diagnostic,/const_with_non_const/);
    assert.match(diagnostic,/unclosed checkboxes: 3/);
  } finally {await cleanup(result);}
});
test('both attempts retain private redacted logs',async()=>{
  process.env.RALPHEX_TEST_SECRET='sensitive-value-123';
  const first=await worker([message('error','sensitive-value-123')]);
  const second=await worker([message('stop',undefined,'done')]);
  try {
    assert.notEqual(first.logPath,second.logPath);
    for(const result of [first,second]) {
      const log=await readFile(requiredLogPath(result),'utf8');
      const parsed: unknown = JSON.parse(log);
      assert.ok(typeof parsed === 'object' && parsed !== null && 'stdout' in parsed);
      assert.ok(parsed.stdout);
      assert.ok(!log.includes('sensitive-value-123'));
      if(process.platform!=='win32') {
        assert.equal((await stat(requiredLogPath(result))).mode & 0o777,0o600);
        assert.equal((await stat(dirname(requiredLogPath(result)))).mode & 0o777,0o700);
      }
    }
  } finally {delete process.env.RALPHEX_TEST_SECRET; await cleanup(first); await cleanup(second);}
});
test('watchdog kills detached tool descendants too', {skip:process.platform==='win32'}, async()=>{
  const result=await worker([], `
    const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{}); setInterval(()=>{},1000)"],{detached:true,stdio:'ignore'});
    console.log('child-pid:'+child.pid);
    setInterval(()=>{},1000);
  `,{idleTimeoutMs:300,killGraceMs:50});
  const pid=Number(result.stdout.match(/child-pid:(\d+)/)?.[1]);
  try {
    assert.ok(pid);
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.throws(()=>process.kill(pid,0));
    assert.match(result.workerError ?? '',/watchdog/);
  } finally {try {process.kill(pid,'SIGKILL');} catch {} await cleanup(result);}
});
test('retry exhaustion and aborted without a message retain their cause',async()=>{
  for(const events of [
    [message('aborted', undefined)],
    [message('error','temporary'),{type:'auto_retry_end',success:false,finalError:'retry exhausted'}],
    [{type:'message_update',assistantMessageEvent:{type:'error',reason:'error',error:{errorMessage:'stream failure'}}}],
  ]) {
    const result=await worker(events);
    try {assert.match(result.workerError ?? '',/aborted|retry exhausted|stream failure/);} finally {await cleanup(result);}
  }
});
test('watchdog kills silent worker',async()=>{
  const result=await worker([], 'setInterval(()=>{},1000)',{idleTimeoutMs:100,killGraceMs:50});
  try {assert.match(result.workerError ?? '',/watchdog.*inactivity/);} finally {await cleanup(result);}
});
test('silent active tool is not idle, but separate tool deadline is enforced',async()=>{
  const start={type:'tool_execution_start',toolCallId:'1',toolName:'bash',args:{command:'sleep'}};
  // Allow slow CI process startup; verify the active tool outlives the idle window.
  const result=await worker([start],`setTimeout(()=>console.log(JSON.stringify({type:'tool_execution_end',toolCallId:'1'})),1250)`,{idleTimeoutMs:1000});
  const timed=await worker([start],'setInterval(()=>{},1000)',{idleTimeoutMs:1000,toolTimeoutMs:1500,killGraceMs:50});
  try { assert.equal(result.workerError,undefined); assert.match(timed.workerError ?? '',/tool execution timeout/); }
  finally {await cleanup(result); await cleanup(timed);}
});

test('opencode worker refuses to run without an explicit model',async()=>{
  await assert.rejects(()=>runOpenCodeWorker({cwd:process.cwd(),prompt:'x'}),/requires --model opencode\//);
});

test('opencode error JSON with exit zero is a worker failure',async()=>{
  const result=await opencodeWorker([{type:'error',error:{type:'provider.no-route',message:'Model unavailable: opencode/missing'}}]);
  try {
    assert.equal(result.code,0);
    assert.equal(result.workerError,'Model unavailable: opencode/missing');
    assert.match(workerDiagnostic(result),/Model unavailable: opencode\/missing/);
    assert.match(taskFailures(result,0,'a','b',[]).join(),/worker error/);
  } finally {await cleanup(result);}
});

test('opencode text and tool events feed progress, activity, and recover transient errors',async()=>{
  const events=[
    {type:'step_start',part:{type:'step-start'}},
    {type:'error',error:{message:'temporary failure'}},
    {type:'tool_use',part:{id:'t1',type:'tool',tool:'bash',state:{status:'running',input:{command:'npm test'}}}},
    {type:'tool_use',part:{id:'t1',type:'tool',tool:'bash',state:{status:'completed',input:{command:'npm test'},output:'ok'}}},
    {type:'text',part:{id:'p1',type:'text',text:'<<<RALPHEX:PROGRESS>>>\n{"stage":"validation","text":"npm test"}\n<<<RALPHEX:END>>>'}},
    {type:'step_finish',part:{type:'step-finish',reason:'stop'}},
  ];
  const texts: string[] = []; const activities: string[] = [];
  const result=await opencodeWorker(events,'',{onText:(t: string)=>texts.push(t),onActivity:(a: string)=>activities.push(a)});
  try {
    assert.equal(result.workerError,undefined,'a later text part must recover from an earlier error event');
    assert.match(result.assistantText,/RALPHEX:PROGRESS/);
    assert.match(texts.at(-1) ?? '',/RALPHEX:PROGRESS/);
    assert.deepEqual(activities,['bash: npm test']);
    assert.deepEqual(taskFailures(result,0,'a','b',[]),[]);
  } finally {await cleanup(result);}
});

test('opencode repeated text part ids replace earlier streaming text',async()=>{
  const result=await opencodeWorker([
    {type:'text',part:{id:'p1',type:'text',text:'partial'}},
    {type:'text',part:{id:'p1',type:'text',text:'final answer'}},
  ]);
  try { assert.equal(result.assistantText,'final answer'); } finally {await cleanup(result);}
});

test('opencode run without assistant text is not a success',async()=>{
  const result=await opencodeWorker([{type:'tool_use',part:{id:'t1',type:'tool',tool:'read',state:{status:'completed',input:{path:'x'},output:'data'}}}]);
  try {
    assert.equal(result.code,0);
    assert.match(result.workerError ?? '',/no assistant text/);
    assert.match(taskFailures(result,0,'a','b',[]).join(),/worker error/);
  } finally {await cleanup(result);}
});

test('opencode failed tool output reaches the retry diagnostic',async()=>{
  const result=await opencodeWorker([
    {type:'tool_use',part:{id:'t1',type:'tool',tool:'bash',state:{status:'error',input:{command:'flutter analyze'},output:'error: compilation failed'}}},
  ]);
  try {
    const diagnostic=workerDiagnostic(result,['no new commit']);
    assert.match(diagnostic,/flutter analyze/);
    assert.match(diagnostic,/compilation failed/);
    assert.match(diagnostic,/diagnostic log:/);
  } finally {await cleanup(result);}
});

test('opencode watchdog kills a silent worker and keeps its private log',async()=>{
  const result=await opencodeWorker([],'setInterval(()=>{},1000)',{idleTimeoutMs:100,killGraceMs:50});
  try { assert.match(result.workerError ?? '',/watchdog.*inactivity/); assert.ok(result.logPath); } finally {await cleanup(result);}
});
