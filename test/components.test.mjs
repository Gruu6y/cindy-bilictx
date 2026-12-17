import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import * as tar from 'tar';
import {buildComponent} from '../scripts/component.mjs';
import {createHost,startWorker,payloadEvent,root} from './harness.mjs';
import {compressionTuning,textConversation} from './fixtures.mjs';

const require=createRequire(import.meta.url);
const {ComponentManager}=require('../src/native/component-manager.cjs');
const {atomic,read,digest}=require('../src/native/component-store.cjs');
const runner=path.join(root,'plugin/node/engine-runner.cjs');
const expected=directory=>digest(fs.readFileSync(path.join(directory,'component.json')));
const config={compress:compressionTuning,storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};

function editComponent(directory, edit, editManifest = () => {}) {
  const engine = path.join(directory, 'engine.cjs');
  const file = path.join(directory, 'component.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const original = fs.readFileSync(engine, 'utf8');
  const code = edit(original);
  assert.notEqual(code, original);
  fs.writeFileSync(engine, code);
  manifest.files['engine.cjs'] = { bytes: Buffer.byteLength(code), sha256: digest(code) };
  editManifest(manifest);
  fs.writeFileSync(file, JSON.stringify(manifest));
}

// Two REAL upstream releases. No patched version exports, marker-only engines,
// fake compress receipts, network or external credentials in the positive path.
async function fixture(targetTag='v0.1.218') {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bili-components-'));
  try {
    const repository=path.join(root,'upstream/billion-context');
    async function component(tag,out) {
      const upstream=path.join(directory,'source-'+tag);fs.mkdirSync(upstream);
      const commit=execFileSync('git',['-C',repository,'rev-parse',tag+'^{commit}'],{encoding:'utf8'}).trim();
      const archive=path.join(directory,tag+'.tar');
      execFileSync('git',['-C',repository,'archive','-o',archive,tag]);
      await tar.extract({file:archive,cwd:upstream});
      fs.unlinkSync(archive);
      await buildComponent({upstream,out,commit,tag});
    }
    const bundled=path.join(directory,'runtime/components/bundled');
    const current=path.join(directory,'new-component');
    await component('v0.1.216',bundled);
    await component(targetTag,current);
    for(const name of ['worker.cjs','engine-runner.cjs'])fs.copyFileSync(path.join(root,'plugin/node',name),path.join(directory,'runtime',name));
    fs.mkdirSync(path.join(directory,'config/billion-candy'),{recursive:true});
    fs.writeFileSync(path.join(directory,'config/billion-candy/compress.jsonc'),JSON.stringify(compressionTuning));
    return {directory,bundled,current,entry:path.join(directory,'runtime/worker.cjs'),env:{PATH:process.env.PATH,HOME:directory,XDG_CONFIG_HOME:path.join(directory,'config'),BILLION_CANDY_TEST_ROOT:path.join(directory,'owners')}};
  } catch(error) {fs.rmSync(directory,{recursive:true,force:true});throw error;}
}
function request() {
  const raw=textConversation(35);
  raw.tools=[{name:'cindy_mcp_call_tool',input_schema:{type:'object',properties:{server:{type:'string'},tool:{type:'string'},args:{type:'object'}}}},{name:'cindy_mcp_list_tools',input_schema:{type:'object'}}];
  return raw;
}

test('independent components: real 0.1.216 -> 0.1.218 folding, fresh authorization, restart and rollback state',async()=>{
  const f=await fixture(),current=f.current;let worker=startWorker(f.env,{entry:f.entry,timeoutMs:15000});
  const resolveSession=id=>id==='canonical'?{kind:'bot',id:'synthetic-bot'}:undefined;
  let host=createHost({worker,resolveSession});
  const raw=request(),original=JSON.stringify(raw);
  const emit=async body=>(await host.emit(payloadEvent('canonical',body,{deadlineMs:10000})))[0];
  try {
    const first=await emit(raw);assert.equal(first.action,'transform');
    assert.equal((await worker.request('component/status',{})).result.version,'0.1.216');
    const range=host.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result.ranges[0];assert(range);
    const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'REAL_COMPONENT_HISTORY: Generated modules passed their synthetic checks. Continue with the latest messages.'}]);
    const call={type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'canonical'}}};
    assert.equal((await host.emit(call))[0].result.status,'pending');
    const next=structuredClone(raw);next.messages.push({role:'user',content:'Continue synthetic component validation.'});
    const firstFold=await emit(next);
    assert(JSON.stringify(firstFold.request).includes('REAL_COMPONENT_HISTORY'),JSON.stringify(host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1)?.reply.result?.outcome));
    // Leave a browser-side pending call; a component generation change must discard it.
    await host.emit({...call,callId:randomUUID()});
    const ownerRoot=path.join(f.env.BILLION_CANDY_TEST_ROOT,host.kv._nativeOwnerKey);
    const anchors=fs.readdirSync(path.join(ownerRoot,'anchors')).map(name=>[name,fs.readFileSync(path.join(ownerRoot,'anchors',name),'utf8')]);
    const activated=(await worker.request('component/activate',{directory:current,manifestSha256:expected(current)})).result;
    assert.equal(activated.state,'activated');assert.equal(activated.version,'0.1.218');assert.equal(activated.previousVersion,'0.1.216');
    const transformed=await emit(next);assert.equal(transformed.action,'transform');
    assert(JSON.stringify(transformed.request).includes('REAL_COMPONENT_HISTORY'));
    const last=host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
    assert.equal(last.outcome,null,'old-version browser pending call must not be executed');
    for(const [name,bytes]of anchors)assert.equal(fs.readFileSync(path.join(ownerRoot,'anchors',name),'utf8'),bytes);
    const calls=host.nodeCalls.length;
    assert.equal((await host.emit(payloadEvent('unknown',raw)))[0].action,'allow');assert.equal(host.nodeCalls.length,calls);
    await worker.stop();worker=startWorker(f.env,{entry:f.entry});host=createHost({worker,kv:host.kv,resolveSession});
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    assert.equal((await worker.request('component/status',{})).result.version,'0.1.218');
    assert.equal((await worker.request('component/rollback',{})).result.state,'rolled-back');
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    assert.equal((await worker.request('component/activate',{directory:current,manifestSha256:expected(current)})).result.state,'activated');
    const selection=read(path.join(ownerRoot,'components/selection.json'));
    await worker.stop();
    // Corrupt an actually activated component on disk. The next process must
    // restore the old real engine AND its untouched checkpoint, not just a label.
    fs.appendFileSync(path.join(ownerRoot,'components/packages',selection.current.id,'engine.cjs'),'\ncorrupt');
    worker=startWorker(f.env,{entry:f.entry});host=createHost({worker,kv:host.kv,resolveSession});
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    const status=(await worker.request('component/status',{})).result;
    assert.equal(status.version,'0.1.216');assert.equal(status.lastRollback,'COMPONENT_LOAD_FAILED');
    assert.equal((await worker.request('component/activate',{directory:current,manifestSha256:expected(current)})).result.state,'activated');
    assert(JSON.stringify((await emit(next)).request).includes('REAL_COMPONENT_HISTORY'));
    assert.equal(JSON.stringify(raw),original);assert.equal(host.summaries.length,0);
  } finally {await worker.stop();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test('Bili v0.1.219 keeps historical statistics and imports sessions written to its dev directory', async () => {
  const f = await fixture('v0.1.219');
  const ownerKey = randomUUID();
  let worker = startWorker(f.env, {entry:f.entry, timeoutMs:15000});
  const hostFor = () => createHost({worker, kv:{_nativeOwnerKey:ownerKey}, resolveSession:id=>({kind:'task',id})});
  let host = hostFor();
  async function send(id) {
    const [reply] = await host.emit(payloadEvent(id, request(), {deadlineMs:10000}));
    assert.equal(reply.action,'transform');
    return host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result.nativeSessionId;
  }
  async function overview() {
    const [reply] = await host.fromSettings({type:'native-overview', reqId:randomUUID()});
    assert.equal(reply.ok,true);
    return {sessions:reply.overview.sessions, requests:reply.overview.requests};
  }
  try {
    const legacyId = await send('legacy');
    await send('legacy');
    const activated = (await worker.request('component/activate',{directory:f.current,manifestSha256:expected(f.current)})).result;
    assert.equal(activated.state,'activated');
    assert.equal(activated.version,'0.1.219');
    assert.deepEqual(await overview(),{sessions:1, requests:2});

    const data = path.join(f.env.BILLION_CANDY_TEST_ROOT,ownerKey,'components','states',activated.generation,'data');
    const sessions = path.join(data,'billion-context','sessions');
    const devSessions = path.join(data,'billion-context-dev','sessions');
    function snapshot(id) {
      return fs.readdirSync(sessions,{recursive:true}).find(relative=>relative.endsWith('.json')
        && JSON.parse(fs.readFileSync(path.join(sessions,relative),'utf8')).id===id);
    }
    const legacyFile = snapshot(legacyId);
    assert(legacyFile);
    const original = fs.readFileSync(path.join(sessions,legacyFile));
    await send('legacy');
    const devId = await send('while-on-unfixed-component');
    const devFile = snapshot(devId);
    assert(devFile);
    await worker.stop();

    // Model the disk layout left by 0.2.0: a newer version of one session
    // and a brand new session both exist in the dev channel.
    fs.mkdirSync(path.dirname(path.join(devSessions,legacyFile)),{recursive:true});
    fs.renameSync(path.join(sessions,legacyFile),path.join(devSessions,legacyFile));
    fs.renameSync(path.join(sessions,devFile),path.join(devSessions,devFile));
    fs.writeFileSync(path.join(sessions,legacyFile),original);
    fs.utimesSync(path.join(sessions,legacyFile),new Date(0),new Date(0));
    worker = startWorker(f.env, {entry:f.entry, timeoutMs:15000});
    host = hostFor();
    assert.deepEqual(await overview(),{sessions:2, requests:4});
    assert.equal(fs.existsSync(devSessions),false);
    assert.equal(fs.readdirSync(path.dirname(devSessions)).filter(name=>name.startsWith('sessions-backup-')).length,1);
    await worker.stop();

    fs.unlinkSync(path.join(sessions,devFile));
    worker = startWorker(f.env, {entry:f.entry, timeoutMs:15000});
    host = hostFor();
    assert.deepEqual(await overview(),{sessions:1, requests:3});
  } finally {
    await worker.stop();
    fs.rmSync(f.directory,{recursive:true,force:true});
  }
});

test('component failures: reject invalid identities before loading; real thread crash and interrupted commit recover',async()=>{
  const f=await fixture(),current=f.current;let manager;
  const ownerRoot=path.join(f.directory,'private');
  const open=async()=>{manager=new ComponentManager({root:ownerRoot,bundled:f.bundled,runner,config,timeout:10000});await manager.open();};
  const candidate=path.join(f.directory,'candidate');
  const copy=()=>{fs.rmSync(candidate,{recursive:true,force:true});fs.cpSync(current,candidate,{recursive:true});};
  const alter=change=>{const file=path.join(candidate,'component.json'),manifest=JSON.parse(fs.readFileSync(file));change(manifest);fs.writeFileSync(file,JSON.stringify(manifest));};
  try {
    await open();
    const legacy=structuredClone(manager.selection.current);
    const checks=[
      ['MANIFEST_INTEGRITY',()=>{},'0'.repeat(64)],
      ['COMPONENT_INTEGRITY',()=>fs.appendFileSync(path.join(candidate,'engine.cjs'),'bad')],
      ['COMPONENT_INCOMPATIBLE',()=>alter(value=>value.apiVersion=999)],
      ['VERSION_INVALID',()=>alter(value=>{value.version='0.1.219-rc1';value.source.tag='v0.1.219-rc1';})],
      ['VERSION_INVALID',()=>alter(value=>value.source.tag='v0.1.219')],
      ['COMPONENT_FILE_INVALID',()=>{fs.unlinkSync(path.join(candidate,'engine.cjs'));fs.symlinkSync(path.join(current,'engine.cjs'),path.join(candidate,'engine.cjs'));}],
    ];
    for(const [code,change,hash]of checks){copy();change();const result=await manager.activate({directory:candidate,manifestSha256:hash??expected(candidate)});assert.equal(result.state,'rejected');assert.equal(result.error,code);assert.equal(result.version,'0.1.216');}
    assert.equal((await manager.activate({directory:f.bundled,manifestSha256:expected(f.bundled)})).state,'current');
    // A manifest cannot claim a newer version for old executable code. Even a
    // recomputed file hash must fail the isolated engine identity probe.
    copy();alter(value=>{value.version='0.1.219';value.source.tag='v0.1.219';});
    const pkg=path.join(candidate,'package.json');fs.writeFileSync(pkg,JSON.stringify({name:'billion-context',version:'0.1.219'}));
    alter(value=>{const bytes=fs.readFileSync(pkg);value.files['package.json']={bytes:bytes.length,sha256:digest(bytes)};});
    assert.equal((await manager.activate({directory:candidate,manifestSha256:expected(candidate)})).state,'rejected');
    assert.equal(manager.status().version,'0.1.216');
    // Fault injection only: retain the real engine but make its second start
    // fail after the synthetic probe. Activation must undo its durable journal.
    copy();
    const executable=path.join(candidate,'engine.cjs');
    const code=fs.readFileSync(executable,'utf8');
    const injected=code.replace('async function createNativeEngine() {',"async function createNativeEngine() { if(!process.env.HOME.includes('probes'))throw Error('injected startup failure');");
    assert.notEqual(injected,code);fs.writeFileSync(executable,injected);
    alter(value=>{const bytes=fs.readFileSync(executable);value.files['engine.cjs']={bytes:bytes.length,sha256:digest(bytes)};});
    const epoch=manager.status().runtimeId;
    const rejected=await manager.activate({directory:candidate,manifestSha256:expected(candidate)});
    assert.equal(rejected.state,'rejected');assert.equal(rejected.lastRollback,'ACTIVATION_FAILED');assert.equal(rejected.version,'0.1.216');
    assert.notEqual(manager.status().runtimeId,epoch,'restarted old engine must invalidate the browser view');
    assert.equal(read(path.join(ownerRoot,'components/selection.json')).pending,undefined);
    assert.equal(fs.readdirSync(path.join(ownerRoot,'components/states')).length,0);
    assert.equal((await manager.activate({directory:current,manifestSha256:expected(current)})).state,'activated');
    assert.equal((await manager.activate({directory:f.bundled,manifestSha256:expected(f.bundled)})).error,'VERSION_NOT_NEWER');
    assert.equal((await manager.call('receive',{request:request()})).format,'anthropic');
    await manager.actor.worker.terminate();
    await assert.rejects(manager.call('receive',{request:request()}));
    assert.equal(manager.status().version,'0.1.216');assert.equal(manager.status().lastRollback,'ENGINE_RUNTIME_FAILED');
    assert.equal((await manager.call('receive',{request:request()})).format,'anthropic');
    assert.equal((await manager.activate({directory:current,manifestSha256:expected(current)})).state,'activated');
    const pending=structuredClone(manager.selection.current);
    await manager.close();
    atomic(path.join(ownerRoot,'components/selection.json'),{schemaVersion:1,current:legacy,pending});
    await open();assert.equal(manager.status().version,'0.1.216');assert.equal(manager.status().lastRollback,'INTERRUPTED_SWITCH');
    await manager.close();
    fs.writeFileSync(path.join(ownerRoot,'components/selection.json'),'{broken');
    await open();assert.equal(manager.status().version,'0.1.216');assert.equal(manager.status().lastRollback,'SELECTION_CORRUPT');
    assert.equal((await manager.call('receive',{request:request()})).received,true);
    await manager.close();
    atomic(path.join(ownerRoot,'components/selection.json'),{schemaVersion:999,current:legacy});
    await open();assert.equal(manager.status().lastRollback,'SELECTION_CORRUPT');
    assert.equal(read(path.join(ownerRoot,'components/selection.json')).schemaVersion,1);
    await manager.close();
    manager=new ComponentManager({root:ownerRoot,bundled:current,runner,config});await manager.open();
    assert.equal(manager.status().version,'0.1.216','a newer plugin bundle must preserve the local selection');
    assert.equal((await manager.call('receive',{request:request()})).received,true);
    const another=new ComponentManager({root:path.join(f.directory,'another-owner'),bundled:f.bundled,runner,config});
    try {await another.open();assert.equal(another.status().version,'0.1.216');assert.equal(another.status().previousVersion,null);}
    finally {await another.close();}
  } finally {await manager?.close();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test('plugin updates preserve local Bili and fresh installs use the included engine',async()=>{
  const f=await fixture();
  const ownerKey=randomUUID();
  const env=f.env;
  let worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
  let releaseTag='v0.1.219';
  const hostFor=()=>createHost({worker,kv:{_nativeOwnerKey:ownerKey},latestRelease:()=>({tag_name:releaseTag})});
  try {
    const original=await worker.request('runtime/open',{ownerKey});
    assert.equal(original.result.component.version,'0.1.216');
    const initialPackage=path.join(env.BILLION_CANDY_TEST_ROOT,ownerKey,'components/packages',original.result.component.componentId);
    assert.equal(expected(initialPackage),expected(f.bundled),'first start must durably cache the bundled build');
    await worker.stop();
    // Repacking the Cindy adapter alone must leave the local Bili release selected.
    const manifestPath=path.join(f.bundled,'component.json');
    const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
    const enginePath=path.join(f.bundled,'engine.cjs');
    fs.appendFileSync(enginePath,'\n// Rebuilt Cindy adapter\n');
    const engineBytes=fs.readFileSync(enginePath);
    manifest.files['engine.cjs']={bytes:engineBytes.length,sha256:digest(engineBytes)};
    fs.writeFileSync(manifestPath,JSON.stringify(manifest));
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const first=await worker.request('runtime/open',{ownerKey});
    assert.equal(first.result.component.version,original.result.component.version);
    assert.equal(first.result.component.componentId,original.result.component.componentId);
    assert.equal(first.result.component.generation,original.result.component.generation);
    assert.equal(first.result.component.bundled,false);
    const sameVersion=await worker.request('component/activate-bundled',{tag:'v0.1.216'});
    assert.equal(sameVersion.result.state,'current');
    const cachedPath=path.join(env.BILLION_CANDY_TEST_ROOT,ownerKey,'components/packages');
    assert.deepEqual(fs.readdirSync(cachedPath),[original.result.component.componentId]);
    // Older installations can contain unreferenced adapter snapshots.
    const staleId=digest(fs.readFileSync(manifestPath));
    fs.cpSync(f.bundled,path.join(cachedPath,staleId),{recursive:true});
    const versions=await worker.request('component/versions',{});
    assert.deepEqual(versions.result.map(item=>item.id),[original.result.component.componentId]);
    assert(fs.existsSync(path.join(cachedPath,staleId)));
    const repeated=await worker.request('component/activate-bundled',{tag:'v0.1.216'});
    assert.equal(repeated.result.componentId,original.result.component.componentId);
    assert(!fs.existsSync(path.join(cachedPath,staleId)),'same-release activation should prune its duplicate');
    fs.cpSync(f.bundled,path.join(cachedPath,staleId),{recursive:true});
    const ownerRoot=path.join(env.BILLION_CANDY_TEST_ROOT,ownerKey);
    const selectionPath=path.join(ownerRoot,'components/selection.json');
    const checkpoint={id:staleId,version:'0.1.216',state:randomUUID()};
    const checkpointPath=path.join(ownerRoot,'components/states',checkpoint.state);
    fs.mkdirSync(checkpointPath,{recursive:true});
    // Even a duplicate build must survive while it backs a checkpoint.
    atomic(selectionPath,{...read(selectionPath),previous:checkpoint});
    const duplicateManifest=JSON.stringify({...manifest,cacheFixture:'unreferenced'});
    const duplicateId=digest(duplicateManifest);
    fs.cpSync(f.bundled,path.join(cachedPath,duplicateId),{recursive:true});
    fs.writeFileSync(path.join(cachedPath,duplicateId,'component.json'),duplicateManifest);
    await worker.stop();
    fs.rmSync(f.bundled,{recursive:true});
    fs.cpSync(f.current,f.bundled,{recursive:true});
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const host=hostFor();
    const updated=(await host.fromSettings({type:'maintenance-status',reqId:'new-build'})).at(-1);
    assert.equal(updated.maintenance.component.version,'0.1.216');
    assert.equal(updated.maintenance.component.componentId,first.result.component.componentId);
    assert.equal(updated.maintenance.component.generation,first.result.component.generation);
    assert.equal(updated.maintenance.component.bundledUpdate,true);
    assert(!fs.existsSync(path.join(cachedPath,duplicateId)),'initialization should prune idle same-release copies');
    assert(fs.existsSync(path.join(cachedPath,staleId)));
    assert(updated.maintenance.versions.find(item=>item.id===staleId).restorable);
    await worker.request('component/remove',{id:staleId});
    assert(fs.existsSync(checkpointPath),'component cache cleanup must leave state directories alone');
    assert(!host.nodeCalls.some(value=>value.method.startsWith('bridge/')));
    const future=(await host.fromSettings({type:'check-upstream',reqId:'check-future'})).at(-1);
    assert(future.updateAvailable);
    assert.equal(future.installable,false);
    const unavailable=(await host.fromSettings({type:'update-component',reqId:'update-future',id:releaseTag})).at(-1);
    assert.equal(unavailable.ok,false);
    assert.equal(unavailable.maintenance.component.version,'0.1.216');

    releaseTag='v0.1.218';
    const check=(await host.fromSettings({type:'check-upstream',reqId:'check-bundled'})).at(-1);
    assert(check.installable);
    assert.equal((await worker.request('component/status',{})).result.version,'0.1.216');
    // A verified local copy of the target release takes priority over the bundle.
    const manifestCopy=JSON.parse(fs.readFileSync(path.join(f.current,'component.json'),'utf8'));
    const bytes=Buffer.concat([fs.readFileSync(path.join(f.current,'engine.cjs')),Buffer.from('\n// Cached adapter\n')]);
    manifestCopy.files['engine.cjs']={bytes:bytes.length,sha256:digest(bytes)};
    const cachedManifest=JSON.stringify(manifestCopy);
    const cachedId=digest(cachedManifest);
    const cachedRelease=path.join(cachedPath,cachedId);
    fs.cpSync(f.current,cachedRelease,{recursive:true});
    fs.writeFileSync(path.join(cachedRelease,'engine.cjs'),bytes);
    fs.writeFileSync(path.join(cachedRelease,'component.json'),cachedManifest);
    const applied=(await host.fromSettings({type:'update-component',reqId:'update-bundled',id:check.tag})).at(-1);
    assert(applied.ok);
    assert.equal(applied.maintenance.phase,'updated');
    const installed=applied.maintenance.component;
    assert.equal(installed.version,'0.1.218');
    assert.equal(installed.componentId,cachedId);
    const current=(await host.fromSettings({type:'check-upstream',reqId:'check-current'})).at(-1);
    assert.equal(current.updateAvailable,false);
    assert.equal(current.installable,false);
    const listed=(await host.fromSettings({type:'maintenance-status',reqId:'list-versions'})).at(-1);
    assert.deepEqual(listed.maintenance.versions.map(({version,active,restorable})=>({version,active,restorable})),[
      {version:'0.1.218',active:true,restorable:false},
      {version:'0.1.216',active:false,restorable:true},
    ]);
    assert((await worker.request('component/remove',{id:installed.componentId})).error,'active component must be protected by the worker');
    assert((await worker.request('component/remove',{id:'../states'})).error);
    const reverted=(await host.fromSettings({type:'rollback-component',reqId:'rollback',id:first.result.component.componentId})).at(-1);
    assert.equal(reverted.maintenance.component.version,'0.1.216');
    assert(reverted.maintenance.versions.find(item=>item.id===installed.componentId).restorable);
    const removed=(await host.fromSettings({type:'remove-component',reqId:'delete',id:installed.componentId})).at(-1);
    assert.equal(removed.maintenance.phase,'removed');
    assert.equal(removed.maintenance.component.previousVersion,null);
    assert.equal(removed.maintenance.versions.length,1);
    assert(fs.existsSync(path.join(env.BILLION_CANDY_TEST_ROOT,ownerKey,'components/states',installed.generation)));
    await worker.stop();
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const restarted=await worker.request('runtime/open',{ownerKey});
    assert.equal(restarted.result.component.version,'0.1.216');
    assert.equal(restarted.result.component.lastRollback,'MANUAL_ROLLBACK');
    assert.deepEqual((await worker.request('component/versions',{})).result.map(item=>item.version),['0.1.216']);
    await worker.stop();
    worker=startWorker(env,{entry:f.entry,timeoutMs:15000});
    const fresh=await worker.request('runtime/open',{ownerKey:randomUUID()});
    assert.equal(fresh.result.component.version,'0.1.218');
  } finally {await worker.stop();fs.rmSync(f.directory,{recursive:true,force:true});}
});

test('a damaged bundle or selection sidecar cannot displace a working private Bili', async t => {
  const f=await fixture();
  const ownerRoot=path.join(f.directory,'preserve-private');
  let manager;
  const open=async bundled=>{
    await manager?.close();
    manager=new ComponentManager({root:ownerRoot,bundled,runner,config});
    return manager.open();
  };
  t.after(async()=>{await manager?.close();fs.rmSync(f.directory,{recursive:true,force:true});});
  const original=await open(f.bundled);
  const selectionFile=path.join(ownerRoot,'components/selection.json');
  const originalSelection=read(selectionFile);
  const legacyAnchor=path.join(ownerRoot,'anchors','marker');
  fs.writeFileSync(legacyAnchor,'untouched old state');
  fs.rmSync(selectionFile);
  fs.rmSync(path.join(ownerRoot,'components/selection-recovery.json'));
  const orphanedSelection=await open(f.current);
  assert.equal(orphanedSelection.componentId,original.componentId);
  assert.equal(orphanedSelection.bundledUpdate,true,'the only verified legacy cache takes precedence over a new bundle');
  atomic(selectionFile,{...originalSelection,previous:{broken:true}});
  fs.appendFileSync(path.join(f.current,'engine.cjs'),'invalid bundled build');
  const intact=await open(f.current);
  assert.equal(intact.componentId,original.componentId);
  assert.equal(intact.bundledUpdate,false);
  const cached=path.join(ownerRoot,'components/packages',original.componentId,'engine.cjs');
  fs.appendFileSync(cached,'invalid cached build');
  const repaired=await open(f.bundled);
  assert.equal(repaired.componentId,original.componentId);
  assert.equal(repaired.generation,original.generation);
  assert.equal(digest(fs.readFileSync(cached)),digest(fs.readFileSync(path.join(f.bundled,'engine.cjs'))));
  fs.writeFileSync(selectionFile,'truncated selection');
  const recovered=await open(f.current);
  assert.equal(recovered.componentId,original.componentId);
  assert.equal(recovered.lastRollback,'SELECTION_CORRUPT');
  assert.equal(fs.readFileSync(legacyAnchor,'utf8'),'untouched old state');
});

test('account-scoped migration preserves the selected Bili, rollback, folding lineage and ledger', async t => {
  const f=await fixture('v0.1.219');
  const children=[];
  t.after(async()=>{await Promise.all(children.map(worker=>worker.stop()));fs.rmSync(f.directory,{recursive:true,force:true});});
  const oldOwner=randomUUID(), otherOwner=randomUUID(), hostRoot=path.join(f.directory,'desktop');
  const accountA='a'.repeat(20), accountB='b'.repeat(20);
  const sourceDirectory=path.join(f.env.BILLION_CANDY_TEST_ROOT,oldOwner);
  const start=(account, channel, bundled, kv)=>{
    const entry=path.join(hostRoot,'owners',account,'cindy-brain','_ns',channel,'billion-candy/node/worker.cjs');
    if(!fs.existsSync(entry)){
      const node=path.dirname(entry);
      fs.mkdirSync(path.join(node,'components'),{recursive:true});
      for(const name of ['worker.cjs','engine-runner.cjs'])fs.copyFileSync(path.join(path.dirname(f.entry),name),path.join(node,name));
      fs.cpSync(bundled,path.join(node,'components/bundled'),{recursive:true});
    }
    const worker=startWorker(f.env,{entry,timeoutMs:15000});
    children.push(worker);
    return {worker,host:createHost({worker,kv,instanceId:channel==='local'?'_ns__local__billion-candy':'_root__billion-candy',
      resolveSession:()=>({kind:'bot',id:'synthetic-bot'})})};
  };
  const local=start(accountA,'local',f.bundled,{_nativeOwnerKey:oldOwner});
  const otherLocal=start(accountB,'local',f.bundled,{_nativeOwnerKey:otherOwner});
  const market=start(accountA,'_root',f.current,{});
  const otherMarket=start(accountB,'_root',f.current,{});
  const ask=async(instance,type,id)=>{
    const replies=await instance.host.fromSettings({type,reqId:randomUUID(),id});
    return replies.at(-1);
  };
  const send=async(instance,body)=>(await instance.host.emit(payloadEvent('canonical',body,{deadlineMs:10000})))[0];
  const prepared=instance=>instance.host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
  const raw=request();
  assert.equal((await send(local,raw)).action,'transform');
  const first=prepared(local);
  const [range]=first.ranges;
  const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'MIGRATED_FOLD: The synthetic migration fixture was verified.'}]);
  await local.host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'canonical'}}});
  const next=structuredClone(raw);
  next.messages.push({role:'user',content:'Continue the migration test.'});
  assert.match(JSON.stringify((await send(local,next)).request),/MIGRATED_FOLD/);
  assert.equal((await local.worker.request('component/activate',{directory:f.current,manifestSha256:expected(f.current)})).result.state,'activated');
  const active=(await local.worker.request('component/rollback',{})).result;
  assert.equal(active.version,'0.1.216');
  assert.equal(active.previousVersion,'0.1.219');
  const ledgerParams={ownerKey:oldOwner,namespace:'local',sessionId:'canonical',sample:{input:40,cached:10,output:5}};
  const usage=(await local.worker.request('runtime/companion-usage',ledgerParams)).result;
  await ask(otherLocal,'maintenance-status');
  fs.writeFileSync(path.join(f.env.BILLION_CANDY_TEST_ROOT,otherOwner,'anchors','unrelated'),'different Cindy account');
  const readState=()=>{
    const entries=['components/selection.json','components/selection-recovery.json','anchors','companion-usage','data'];
    const result={};
    const visit=relative=>{
      const file=path.join(sourceDirectory,relative);
      if(fs.statSync(file).isDirectory())for(const name of fs.readdirSync(file))visit(path.join(relative,name));
      else result[relative]=digest(fs.readFileSync(file));
    };
    entries.forEach(visit);
    return result;
  };
  const oldState=readState();
  assert.equal((await ask(market,'maintenance-status')).maintenance.migration,'import-waiting');
  assert.equal((await ask(local,'export-local-state')).maintenance.migration,'exported');
  assert.equal((await ask(local,'export-local-state')).maintenance.migration,'exported');
  assert.deepEqual(readState(),oldState);
  assert.equal((await ask(otherMarket,'maintenance-status')).maintenance.migration,'import-waiting');
  assert.equal((await ask(otherMarket,'import-local-state')).ok,false);
  assert.equal((await ask(otherMarket,'maintenance-status')).maintenance.component.version,'0.1.219');
  assert.equal((await ask(market,'maintenance-status')).maintenance.migration,'import-ready');
  const usedMarket=start(accountA,'_root',f.current,{});
  assert.equal((await send(usedMarket,raw)).action,'transform');
  const retained=(await ask(usedMarket,'import-local-state')).maintenance;
  assert.equal(retained.migration,'in-use');
  assert.equal(retained.component.version,'0.1.219');
  const marketOwner=market.host.kv._nativeOwnerKey;
  assert.notEqual(marketOwner,oldOwner);
  const transfers=path.join(f.env.BILLION_CANDY_TEST_ROOT,'.transfers');
  const [scope]=fs.readdirSync(transfers);
  const snapshot=path.join(transfers,scope,'local-state');
  const cached=path.join(snapshot,'components/packages',active.componentId,'engine.cjs');
  const intact=fs.readFileSync(cached);
  fs.appendFileSync(cached,'damaged snapshot');
  const failed=await ask(market,'import-local-state');
  assert.equal(failed.ok,false);
  assert.equal(failed.maintenance.component.version,'0.1.219');
  assert(!fs.existsSync(path.join(f.env.BILLION_CANDY_TEST_ROOT,marketOwner,'imported')));
  assert(!fs.readdirSync(path.join(f.env.BILLION_CANDY_TEST_ROOT,marketOwner)).some(name=>name.startsWith('.import-')));
  fs.writeFileSync(cached,intact);
  const imported=await ask(market,'import-local-state');
  assert.equal(imported.ok,true);
  assert.equal(imported.maintenance.migration,'imported');
  assert.equal(imported.maintenance.component.version,'0.1.216');
  assert.equal(imported.maintenance.component.componentId,active.componentId);
  assert.equal(imported.maintenance.component.bundledUpdate,true);
  assert(imported.maintenance.versions.some(version=>version.version==='0.1.219'&&version.restorable));
  assert.deepEqual(readState(),oldState);
  assert.equal((await ask(market,'import-local-state')).maintenance.migration,'imported');
  assert(!fs.existsSync(snapshot));
  await market.worker.stop();
  const restarted=start(accountA,'_root',f.current,market.host.kv);
  assert.match(JSON.stringify((await send(restarted,next)).request),/MIGRATED_FOLD/);
  assert.equal(prepared(restarted).nativeSessionId,first.nativeSessionId);
  const marketUsage={ownerKey:marketOwner,namespace:null,sessionId:'canonical'};
  assert.deepEqual((await restarted.worker.request('runtime/companion-usage',marketUsage)).result,usage);
  await restarted.worker.request('runtime/companion-usage',{...marketUsage,sample:{input:10}});
  assert.deepEqual((await local.worker.request('runtime/companion-usage',{...ledgerParams,sample:undefined})).result,usage);
  assert.deepEqual(readState(),oldState);
  const upgraded=await ask(restarted,'update-component','v0.1.219');
  assert.equal(upgraded.maintenance.component.version,'0.1.219');
  const restored=await ask(restarted,'rollback-component',active.componentId);
  assert.equal(restored.maintenance.component.version,'0.1.216');
});

test('same-source adapter upgrade preserves the rollback checkpoint and isolates slow diagnostics', async () => {
  const f = await fixture();
  const ownerKey = randomUUID();
  const marker = path.join(f.directory, 'reader-started');
  const runner = path.join(path.dirname(f.entry), 'engine-runner.cjs');
  const revised = path.join(f.directory, 'revised');
  fs.cpSync(f.bundled, revised, {recursive:true});
  const adapterVersion = JSON.parse(fs.readFileSync(path.join(revised, 'component.json'), 'utf8')).adapterVersion;
  editComponent(f.bundled, code => code.replace(`adapterVersion: ${adapterVersion}, `, '')
    .replace('  createDiagnostics: () => createDiagnostics,\n', '')
    .replace(/\n    async flush\(\) \{[^}]+\},/, '\n    flush: flushAllSessions,'),
    manifest => { delete manifest.adapterVersion; });
  let worker = startWorker(f.env, {entry:f.entry, timeoutMs:15000});
  const hostFor = () => createHost({
    worker, kv:{_nativeOwnerKey:ownerKey}, resolveSession:id=>({kind:'task',id}),
  });
  const raw = request();
  try {
    const legacy = (await worker.request('runtime/open',{ownerKey})).result.component;
    assert.equal(legacy.diagnostics,false);
    assert.equal((await hostFor().emit(payloadEvent('task',raw)))[0].action,'transform');
    await worker.stop();

    fs.cpSync(revised, f.bundled, {recursive:true});
    const code = fs.readFileSync(runner,'utf8');
    const delayed = code.replace('parentPort.postMessage({ id, result: await api[method](...args) });',
      `if (diagnostics && method === 'overview') {
        require('node:fs').writeFileSync(${JSON.stringify(marker)}, '');
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      parentPort.postMessage({ id, result: await api[method](...args) });`);
    assert.notEqual(delayed,code);
    fs.writeFileSync(runner,delayed);
    worker = startWorker(f.env, {entry:f.entry, timeoutMs:15000});
    const host = hostFor();
    const state = (await host.fromSettings({type:'maintenance-status',reqId:'local-status'})).at(-1).maintenance;
    assert.equal(state.component.componentId,legacy.componentId);
    assert.equal(state.component.bundledUpdate,true);
    assert.equal(state.component.adapterVersion,0);
    assert.equal(state.component.diagnostics,true);

    const pending = host.fromSettings({type:'native-overview',reqId:'slow-overview'});
    for (let i=0; i<200 && !fs.existsSync(marker); i++) await delay(10);
    assert(fs.existsSync(marker));
    assert.equal((await host.emit(payloadEvent('task',raw,{deadlineMs:1000})))[0].action,'transform');
    const overview = (await pending).find(message=>message.reqId==='slow-overview');
    assert.equal(overview.ok,true);
    assert.equal(overview.overview.sessions,1);
    const [sessions] = await host.fromSettings({type:'native-sessions',reqId:'local-sessions',query:{state:'live'}});
    assert.equal(sessions.ok,true);
    assert.equal(sessions.result.sessions.length,1);
    const id = sessions.result.sessions[0].id;
    const [detail] = await host.fromSettings({type:'native-session-detail',reqId:'local-detail',id});
    assert.equal(detail.ok,true);
    assert.equal(detail.result.id,id);
    const local = (await worker.request('component/status',{})).result;
    assert.equal(local.componentId,legacy.componentId);
    assert.equal(local.generation,legacy.generation);

    const upgraded = (await host.fromSettings({type:'update-component',reqId:'refresh-adapter',id:'v0.1.216'})).at(-1);
    assert.equal(upgraded.ok,true);
    assert.equal(upgraded.maintenance.component.adapterVersion,adapterVersion);
    assert.equal(upgraded.maintenance.component.bundledUpdate,false);
    assert.notEqual(upgraded.maintenance.component.generation,legacy.generation);

    assert.equal((await worker.request('component/rollback',{})).result.componentId,legacy.componentId);
    assert.equal((await worker.request('runtime/overview',{})).result.sessions,1);
    const current = (await worker.request('component/status',{})).result;
    assert.equal(current.generation,legacy.generation);
    assert.equal(current.bundledUpdate,true);

    await worker.stop();
    fs.cpSync(f.current,f.bundled,{recursive:true});
    worker = startWorker(f.env,{entry:f.entry,timeoutMs:15000});
    const differentRelease = (await worker.request('runtime/open',{ownerKey})).result.component;
    assert.equal(differentRelease.componentId,legacy.componentId);
    assert.equal(differentRelease.diagnostics,false);
    assert.equal((await worker.request('runtime/overview',{})).result,null);
  } finally {
    await worker.stop();
    fs.rmSync(f.directory,{recursive:true,force:true});
  }
});
