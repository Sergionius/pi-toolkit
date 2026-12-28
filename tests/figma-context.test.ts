import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import { isRecord } from '../extensions/lib/guards.ts';
import extension from '../extensions/figma-context.ts';
import { asToolContext, createTestPi } from './helpers/pi.ts';

type FigmaDetails = { nodeJsonPath: string; screenshotPath?: string };
function details(result: { details: unknown }): FigmaDetails {
 assert.ok(isRecord(result.details));
 const { nodeJsonPath, screenshotPath } = result.details;
 assert.ok(typeof nodeJsonPath === 'string');
 assert.ok(screenshotPath === undefined || typeof screenshotPath === 'string');
 return { nodeJsonPath, screenshotPath };
}

test('Figma cache validates, recovers and refreshes outside repo without replacing good data on errors',async()=>{
 const cwd=await mkdtemp(join(tmpdir(),'figma-repo-')), agent=await mkdtemp(join(tmpdir(),'figma-agent-'));
 const oldFetch=global.fetch, oldDir=process.env.PI_CODING_AGENT_DIR, oldToken=process.env.FIGMA_TOKEN;
 process.env.PI_CODING_AGENT_DIR=agent;process.env.FIGMA_TOKEN='fake-test-token';
 let invalid=false, brokenImage=false, requests=0;
 const pi = createTestPi();
 extension(pi.api);
 const tool = pi.toolDefinitions.find((definition) => definition.name === 'figma_get_screen_context');
 assert.ok(tool);
 global.fetch=async url=>{
  requests++;
  if(String(url).includes('/nodes?')) return Response.json({nodes:invalid?{}:{'1:2':{document:{id:'1:2',name:'Frame',type:'FRAME',absoluteBoundingBox:{width:20,height:30}}}}});
  if(String(url).includes('/images/'))return Response.json({images:{'1:2':'https://example.invalid/image'}});
  if(brokenImage)return new Response('unavailable',{status:503});
  return new Response(new Uint8Array([1,2,3]));
 };
 const run=(params: { scale?: number; format?: string; force?: boolean } = {})=>tool.execute('id',{url:'https://www.figma.com/design/ABC/frame?node-id=1-2',...params},undefined,undefined,asToolContext({cwd}));
 try{
  execFileSync('git',['init','-q'],{cwd});
  invalid=true; await assert.rejects(run(),/node not found/);
  invalid=false; const first=await run(); const firstDetails = details(first); const path=firstDetails.nodeJsonPath;
  assert.ok(path.startsWith(agent));
  const saved=await readFile(path,'utf8');
  const count=requests;await run();assert.equal(requests,count);
  brokenImage=true;await assert.rejects(run({force:true}),/503/);brokenImage=false;
  assert.equal(await readFile(path,'utf8'),saved);
  const cached=await run();assert.equal(details(cached).nodeJsonPath,path);
  const scaled=await run({scale:1});assert.notEqual(details(scaled).screenshotPath,firstDetails.screenshotPath);
  const jpeg=await run({format:'jpg'});assert.notEqual(details(jpeg).screenshotPath,firstDetails.screenshotPath);
  await writeFile(path,'{corrupt'); const repaired=await run();assert.notEqual(details(repaired).nodeJsonPath,path);
  await writeFile(details(repaired).nodeJsonPath,'{"nodes":{}}');assert.ok(details(await run()).screenshotPath);
  const refresh=await run({force:true});assert.notEqual(details(refresh).nodeJsonPath,path);
  assert.equal(execFileSync('git',['status','--porcelain'],{cwd,encoding:'utf8'}),'');
 }finally{
  global.fetch=oldFetch;
  if(oldDir===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=oldDir;
  if(oldToken===undefined)delete process.env.FIGMA_TOKEN;else process.env.FIGMA_TOKEN=oldToken;
  await rm(cwd,{recursive:true,force:true});await rm(agent,{recursive:true,force:true});
 }
});
