import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createHost, startWorker, payloadEvent} from './harness.mjs';

function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'candy-activity-'));
  const env={HOME:home,PATH:process.env.PATH,XDG_CONFIG_HOME:home,BILLION_CANDY_TEST_ROOT:home};
  const owner=randomUUID();
  let worker;
  t.after(async()=>{await worker?.stop();fs.rmSync(home,{recursive:true,force:true});});
  return {
    file:path.join(home,owner,'activity/history.json'),
    async open(key=owner) {
      await worker?.stop();
      worker=startWorker(env);
      return createHost({worker,kv:{_nativeOwnerKey:key},resolveSession:id=>({kind:'task',id})});
    }
  };
}
const dashboard=async host=>(await host.fromSettings({type:'dashboard',reqId:randomUUID()}))[0];
const send=async host=>host.emit(payloadEvent('selected',{model:'fixture',input:[
  {role:'user',content:'synthetic private message'}]}, {deadlineMs:5000}));

test('autosave survives a cold restart without opening settings, keeps counts once and isolates owners',async t=>{
  const f=fixture(t);
  const host=await f.open();
  await send(host);
  for(let i=0;i<100&&!fs.existsSync(f.file);i++)await delay(20);
  assert(fs.existsSync(f.file));
  assert(!fs.readFileSync(f.file,'utf8').includes('synthetic private message'));
  const restored=await f.open();
  // The first post-upgrade request can precede dashboard hydration.
  await send(restored);
  const first=await dashboard(restored);
  assert.equal(first.stats.requests,2);
  assert.equal(first.sessions[0].requests,2);
  assert.equal(first.events.length,2);
  assert.equal((await dashboard(restored)).stats.requests,2);
  const other=await f.open(randomUUID());
  assert.equal((await dashboard(other)).stats.requests,0);
  assert.equal((await dashboard(other)).events.length,0);
  assert.equal((await dashboard(await f.open())).stats.requests,2);
});

test('a damaged snapshot is not replaced by a new empty or partial history',async t=>{
  const f=fixture(t);
  const host=await f.open();
  await send(host);
  await dashboard(host);
  const next=await f.open();
  fs.writeFileSync(f.file,'damaged snapshot');
  await send(next);
  const view=await dashboard(next);
  assert.equal(view.stats.historyAvailable,false);
  assert.equal(view.stats.requests,1);
  assert.equal(fs.readFileSync(f.file,'utf8'),'damaged snapshot');
});
