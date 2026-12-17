'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {Worker} = require('node:worker_threads');
const {atomic,digest,read,syncDirectory,syncFile} = require('./component-store.cjs');

const API_VERSION=1, STATE_SCHEMA=1;
const FILES=['engine.cjs','package.json','licenses/billion-context-LICENSE.txt','licenses/acp-kernel-LICENSE.txt'];
const STATE_DIRS=['home','config','data','state','anchors'];
const stable=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
function fail(code) { throw Object.assign(Error(code),{code}); }
function compare(a,b) {
  if (!stable.test(a)||!stable.test(b)) fail('VERSION_INVALID');
  const x=a.split('.').map(BigInt), y=b.split('.').map(BigInt);
  for(let i=0;i<3;i++) if(x[i]!==y[i]) return x[i]>y[i]?1:-1;
  return 0;
}
function plain(file,max) {
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>max) fail('COMPONENT_FILE_INVALID');
  return fs.readFileSync(file);
}
function inspect(directory, expected, verifyFiles=true) {
  if(fs.lstatSync(directory).isSymbolicLink()) fail('COMPONENT_PATH_INVALID');
  const bytes=plain(path.join(directory,'component.json'),16384), id=digest(bytes);
  if(expected!==undefined&&(!/^[a-f0-9]{64}$/.test(expected)||expected!==id)) fail('MANIFEST_INTEGRITY');
  const manifest=JSON.parse(bytes);
  if(manifest.schemaVersion!==1||manifest.kind!=='billion-candy-bili'||manifest.apiVersion!==API_VERSION||manifest.stateSchema!==STATE_SCHEMA) fail('COMPONENT_INCOMPATIBLE');
  if(!stable.test(manifest.version)||!stable.test(manifest.kernelVersion)||manifest.source?.repository!=='ranxianglei/billion-context'||manifest.source.tag!=='v'+manifest.version||!/^[a-f0-9]{40}$/.test(manifest.source.commit)) fail('VERSION_INVALID');
  if(manifest.minNodeVersion!=='22.13.0'||compare(process.versions.node,'22.13.0')<0) fail('NODE_INCOMPATIBLE');
  if(JSON.stringify(Object.keys(manifest.files??{}).sort())!==JSON.stringify([...FILES].sort())) fail('COMPONENT_FILE_INVALID');
  if(verifyFiles)for(const name of FILES) {
    const parent=path.dirname(path.join(directory,name));
    if(fs.lstatSync(parent).isSymbolicLink()) fail('COMPONENT_PATH_INVALID');
    const content=plain(path.join(directory,name),32*1024*1024), record=manifest.files[name];
    if(record?.bytes!==content.length||record.sha256!==digest(content)) fail('COMPONENT_INTEGRITY');
  }
  if(verifyFiles){
    const pkg=JSON.parse(plain(path.join(directory,'package.json'),16384));
    if(pkg.name!=='billion-context'||pkg.version!==manifest.version) fail('VERSION_INVALID');
  }
  const {apiVersion,stateSchema,adapterVersion,version,kernelVersion,source}=manifest;
  if(adapterVersion!==undefined&&(!Number.isSafeInteger(adapterVersion)||adapterVersion<1))fail('COMPONENT_INCOMPATIBLE');
  return {id,directory,manifest,info:{apiVersion,stateSchema,version,kernelVersion,source,...(adapterVersion===undefined?{}:{adapterVersion})}};
}

function sameRelease(a, b) {
  return a.version===b.version&&a.kernelVersion===b.kernelVersion&&isDeepStrictEqual(a.source,b.source);
}

function newer(offered, current) {
  const order=compare(offered.version,current.version);
  if(order!==0)return order>0;
  return sameRelease(offered,current)&&(offered.adapterVersion??0)>(current.adapterVersion??0);
}

class Engine {
  constructor(runner, component, stateRoot, config, probe=false, timeout=5000, diagnostics=false) {
    this.waiting=new Map(); this.next=0; this.timeout=timeout;
    const env={};
    for(const key of ['PATH','SystemRoot','WINDIR']) if(process.env[key]) env[key]=process.env[key];
    this.worker=new Worker(runner,{workerData:{directory:component.directory,info:component.info,stateRoot,config,probe,diagnostics},env,execArgv:[],stdout:true,stderr:true});
    this.worker.stdout.resume(); this.worker.stderr.resume();
    this.ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('ENGINE_START_TIMEOUT')),timeout);
      this.onReady=value=>{clearTimeout(timer); value?.ready?resolve(value):reject(Error('ENGINE_START_FAILED'));};
    });
    this.worker.on('message', message=>{
      if(message.ready||message.failed) {this.onReady(message);return;}
      const pending=this.waiting.get(message.id); if(!pending)return;
      this.waiting.delete(message.id); clearTimeout(pending.timer);
      message.error?pending.reject(Error('ENGINE_CALL_FAILED')):pending.resolve(message.result);
    });
    const dead=()=>{
      this.dead=true; this.onReady({failed:true});
      for(const pending of this.waiting.values()){clearTimeout(pending.timer);pending.reject(Error('ENGINE_EXITED'));}
      this.waiting.clear();
    };
    this.worker.on('error',dead);this.worker.on('exit',dead);
  }
  call(method,...args) {
    if(this.dead) return Promise.reject(Error('ENGINE_EXITED'));
    return new Promise((resolve,reject)=>{
      const id=++this.next, timer=setTimeout(()=>{this.waiting.delete(id);reject(Error('ENGINE_CALL_TIMEOUT'));},this.timeout);
      this.waiting.set(id,{resolve,reject,timer});
      this.worker.postMessage({id,method,args});
    });
  }
  async stop() {await this.worker.terminate();}
}

class ComponentManager {
  constructor({root,bundled,runner,config,timeout=5000,onProgress=()=>{}}) {
    this.root=root; this.bundled=bundled; this.runner=runner; this.config=config; this.timeout=timeout;
    this.progress=onProgress;
    this.base=path.join(root,'components');this.file=path.join(this.base,'selection.json');
    this.recoveryFile=path.join(this.base,'selection-recovery.json');
    for(const name of ['packages','states','probes'])fs.mkdirSync(path.join(this.base,name),{recursive:true,mode:0o700});
    this.lock=Promise.resolve();
  }
  serial(fn) {const next=this.lock.then(fn);this.lock=next.catch(()=>{});return next;}
  descriptor(component,state) {return {id:component.id,version:component.info.version,state};}
  stateRoot(descriptor) {return descriptor.state==='legacy'?this.root:path.join(this.base,'states',descriptor.state);}
  get dataRoot() {return this.stateRoot(this.selection.current);}
  valid(descriptor) {return descriptor&&/^[a-f0-9]{64}$/.test(descriptor.id)&&stable.test(descriptor.version)&&(descriptor.state==='legacy'||/^[a-f0-9-]{36}$/.test(descriptor.state));}
  component(descriptor, repair=true) {
    if(!this.valid(descriptor))fail('SELECTION_INVALID');
    let component;
    try { component=inspect(path.join(this.base,'packages',descriptor.id),descriptor.id); }
    catch(error) {
      if(!repair||descriptor.id!==this.default?.id)throw error;
      component=this.cache(this.default);
    }
    if(component.info.version!==descriptor.version)fail('VERSION_INVALID');
    return component;
  }
  spawn(component,descriptor,config=this.config,probe=false) {return new Engine(this.runner,component,this.stateRoot(descriptor),config,probe,this.timeout);}
  save(selection) {
    atomic(this.file,selection);this.selection=selection;
    if(!selection.pending) {
      try {atomic(this.recoveryFile,selection);} catch {}
    }
  }
  cache(component) {
    const destination=path.join(this.base,'packages',component.id);
    if(fs.existsSync(destination)) {
      try {inspect(destination,component.id);return {...component,directory:destination};} catch {}
      // Only inactive cached code is replaced. No checkpoint or installed
      // plugin file is removed; a fresh verified copy repairs a failed download.
      if(this.selection?.current.id===component.id&&component.directory!==this.bundled)fail('ACTIVE_COMPONENT_DAMAGED');
      fs.rmSync(destination,{recursive:true,force:true});
    }
    const stage=fs.mkdtempSync(path.join(this.base,'packages','.stage-'));
    try {
      fs.mkdirSync(path.join(stage,'licenses'));
      for(const name of ['component.json',...FILES])fs.copyFileSync(path.join(component.directory,name),path.join(stage,name),fs.constants.COPYFILE_EXCL);
      inspect(stage,component.id);
      for(const name of ['component.json',...FILES]) syncFile(path.join(stage,name));
      syncDirectory(path.join(stage,'licenses'));
      syncDirectory(stage);
      fs.renameSync(stage,destination);
      syncDirectory(path.dirname(destination));
      return {...component,directory:destination};
    } finally {fs.rmSync(stage,{recursive:true,force:true});}
  }
  async open({strict=false}={}) {
    try {this.default=inspect(this.bundled);} catch {}
    const usable=selection=>selection?.schemaVersion===1&&this.valid(selection.current);
    const saved=read(this.file), recovery=read(this.recoveryFile);
    const exists=fs.existsSync(this.file)||fs.existsSync(this.recoveryFile);
    let selection;
    if(usable(saved)) {
      selection={...saved};
      if(!this.valid(saved.previous))delete selection.previous;
      if(saved.pending)selection={...selection,pending:undefined,lastRollback:'INTERRUPTED_SWITCH'};
    } else if(!strict&&usable(recovery)) {
      selection={...recovery,lastRollback:'SELECTION_CORRUPT'};
    } else if(!strict) {
      const packages=[...this.verifiedPackages()];
      // Without a selection or its recovery copy, only an unambiguous
      // legacy checkpoint can be paired with cached code.
      if(fs.readdirSync(path.join(this.base,'states')).length||packages.length>1)fail('SELECTION_UNRECOVERABLE');
      const component=packages[0]??(this.default&&this.cache(this.default));
      if(!component)fail('BUNDLED_ENGINE_UNAVAILABLE');
      selection={schemaVersion:1,current:this.descriptor(component,'legacy'),...(exists&&{lastRollback:'SELECTION_CORRUPT'})};
    } else fail('SELECTION_INVALID');
    this.selection=selection;
    await this.restore({strict});
    if(!isDeepStrictEqual(this.selection,saved))this.save(this.selection);
    else if(!isDeepStrictEqual(recovery,this.selection)) {
      try {atomic(this.recoveryFile,this.selection);} catch {}
    }
    this.pruneReleaseDuplicates();
    return this.status();
  }
  pruneReleaseDuplicates() {
    // Run only after a verified component starts and its selection is
    // committed. Keep every candidate that still has a rollback reference.
    const selected=this.selection;
    if(selected.pending)return;
    const protectedIds=new Set([selected.current,selected.previous,...this.savedVersions()].filter(Boolean).map(item=>item.id));
    const unchanged=()=>JSON.stringify(read(this.file))===JSON.stringify(selected);
    try {
      if(!unchanged())return;
      const active=this.component(selected.current);
      const packages=path.join(this.base,'packages');
      if(fs.lstatSync(packages).isSymbolicLink())return;
      for(const entry of fs.readdirSync(packages,{withFileTypes:true})) {
        if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name)||protectedIds.has(entry.name))continue;
        const directory=path.join(packages,entry.name);
        let candidate;
        try { candidate=inspect(directory,entry.name,false); } catch { continue; }
        if(!isDeepStrictEqual(candidate.info,active.info))continue;
        if(!unchanged())return;
        try { fs.rmSync(directory,{recursive:true,force:true}); } catch {
          // Retry a busy or unreadable cache on the next initialization.
        }
      }
    } catch {
      // Cache maintenance must not interrupt a working engine.
    }
  }
  *verifiedPackages(info) {
    const packages=path.join(this.base,'packages');
    const entries=fs.readdirSync(packages,{withFileTypes:true});
    for(const entry of entries) {
      if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))continue;
      const directory=path.join(packages,entry.name);
      try {
        const candidate=inspect(directory,entry.name,false);
        if(!info||isDeepStrictEqual(candidate.info,info))yield inspect(directory,entry.name);
      } catch {
        // Reuse only a complete, verified copy of the same upstream release.
      }
    }
  }
  cachedBundledRelease() {
    return this.default&&this.verifiedPackages(this.default.info).next().value;
  }
  async restore({strict=false}={}) {
    const selected=this.selection;
    const saved=this.savedVersions().filter(item=>item.id!==selected.current.id);
    const candidates=strict?[selected.current]:[selected.current,...saved];
    for(const descriptor of candidates) {
      let actor;
      try {
        const component=this.component(descriptor,!strict);
        if(!fs.lstatSync(this.stateRoot(descriptor),{throwIfNoEntry:false})?.isDirectory())fail('STATE_MISSING');
        actor=this.spawn(component,descriptor);await actor.ready;
        if(descriptor!==selected.current)this.save({...selected,current:descriptor,previous:undefined,
          history:[selected.current,...saved.filter(item=>item.id!==descriptor.id)],lastRollback:'COMPONENT_LOAD_FAILED'});
        this.setActor(actor,component);return;
      } catch {
        await actor?.stop();
      }
    }
    if(strict||!this.default||selected.current.id===this.default.id)fail('BUNDLED_ENGINE_UNAVAILABLE');
    // A different engine gets an isolated state directory. Keep all old
    // checkpoints available if their matching packages can be repaired.
    const component=this.cache(this.default);
    const current=this.descriptor(component,randomUUID());
    const state=this.stateRoot(current);
    const actor=this.spawn(component,current);
    try {
      await actor.ready;
      this.save({...selected,current,previous:undefined,history:[selected.current,...saved]
        .filter(item=>item.id!==current.id),lastRollback:'COMPONENT_LOAD_FAILED'});
      this.setActor(actor,component);
    } catch(error) {
      await actor.stop();fs.rmSync(state,{recursive:true,force:true});throw error;
    }
  }
  setActor(actor,component) {
    void this.reader?.stop();
    this.reader=undefined;
    this.liveIds=new Set();
    this.actor=actor;
    this.activeComponent=component;
    this.epoch=randomUUID();
  }
  diagnosticsComponent() {
    if(this.activeComponent.info.adapterVersion)return this.activeComponent;
    // Older adapters can use the same release's read-only reader against
    // their current state directory without replacing the compression engine.
    if(this.default?.info.adapterVersion&&sameRelease(this.default.info,this.activeComponent.info))return this.default;
  }
  status() {
    const {info}=this.activeComponent;
    return {version:this.selection.current.version,componentId:this.selection.current.id,generation:this.selection.current.state,runtimeId:this.epoch,
      bundled:this.selection.current.id===this.default?.id,bundledVersion:this.default?.info.version??null,
      adapterVersion:info.adapterVersion??0, bundledUpdate:Boolean(this.default&&newer(this.default.info,info)),
      diagnostics:Boolean(this.diagnosticsComponent()),
      previousVersion:this.selection.previous?.version??null,lastRollback:this.selection.lastRollback??null};
  }
  savedVersions() {
    const {previous, history}=this.selection;
    const saved=new Map();
    for(const item of [previous,...(Array.isArray(history)?history:[])]) {
      if(this.valid(item)&&!saved.has(item.id))saved.set(item.id,item);
    }
    return [...saved.values()];
  }
  cachedVersions() {
    const current=this.selection.current;
    const saved=new Map(this.savedVersions().map(item=>[item.id,item]));
    const packages=path.join(this.base,'packages');
    if(!fs.lstatSync(packages).isDirectory())fail('COMPONENT_PATH_INVALID');
    const versions=fs.readdirSync(packages,{withFileTypes:true})
      .filter(entry=>entry.isDirectory()&&/^[a-f0-9]{64}$/.test(entry.name))
      .map(({name:id})=>{
        let version=null;
        try {version=inspect(path.join(packages,id),id).info.version;} catch {}
        const checkpoint=saved.get(id);
        return {id,version,active:id===current.id,rollback:id===this.selection.previous?.id,
          restorable:Boolean(version&&checkpoint?.version===version&&fs.existsSync(this.stateRoot(checkpoint)))};
      });
    return versions.sort((a,b)=>Number(b.active)-Number(a.active)||
      (a.version&&b.version?compare(b.version,a.version):Number(Boolean(b.version))-Number(Boolean(a.version))));
  }
  versions() {
    const versions=this.cachedVersions();
    const represented=new Set(versions.filter(item=>item.active||item.restorable).map(item=>item.version));
    return versions.filter(item=>{
      if(item.active||item.restorable||!item.version)return true;
      if(represented.has(item.version))return false;
      represented.add(item.version);
      return true;
    });
  }
  removeVersion(id) {
    return this.serial(()=>{
      if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))fail('COMPONENT_ID_INVALID');
      if(id===this.selection.current.id||id===this.selection.pending?.id)fail('COMPONENT_IN_USE');
      if(!this.cachedVersions().some(version=>version.id===id))return this.status();
      const before=this.selection;
      const history=this.savedVersions().filter(item=>item.id!==id);
      const previous=before.previous?.id===id?undefined:before.previous;
      // Save selection first so a crash leaves at worst an unreferenced cache.
      this.save({...before,previous,history});
      fs.rmSync(path.join(this.base,'packages',id),{recursive:true});
      return this.status();
    });
  }
  async probe(component) {
    const state=randomUUID(), stateRoot=path.join(this.base,'probes',state);
    const config={compress:{nudgeGrowthTokens:1000,preserveRecentMessages:2,preserveRecentTokens:200,minCompressRangeChars:1000,maxSummaryLength:3000,messageTimestamps:false},storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};
    const actor=new Engine(this.runner,component,stateRoot,config,true,this.timeout);
    try {const result=await actor.ready;if(!result.checked?.folded)fail('COMPONENT_PROBE_FAILED');}
    finally {await actor.stop();fs.rmSync(stateRoot,{recursive:true,force:true});}
  }
  activateBundled(tag) {
    if(tag!==this.default?.info.source.tag)fail('BUNDLED_VERSION_MISMATCH');
    return this.activate({directory:this.bundled,manifestSha256:this.default.id},true);
  }
  activate({directory,manifestSha256},preferLocal=false) {
    return this.serial(async()=>{
      let staged, nextActor, uncommittedState, oldStopped=false;
      const before=this.selection, oldActor=this.actor;
      try {
        this.progress('validating');
        if(!/^[a-f0-9]{64}$/.test(manifestSha256??''))fail('MANIFEST_INTEGRITY');
        const offered=preferLocal?(this.cachedBundledRelease()??this.default):inspect(directory,manifestSha256);
        if(offered.id===before.current.id||(preferLocal&&isDeepStrictEqual(offered.info,this.activeComponent.info))) {
          this.pruneReleaseDuplicates();
          return {state:'current',...this.status()};
        }
        if(!newer(offered.info,this.activeComponent.info))fail('VERSION_NOT_NEWER');
        // Copy only declared regular files, then verify the private copy again.
        staged=fs.mkdtempSync(path.join(this.base,'packages','.stage-'));
        fs.mkdirSync(path.join(staged,'licenses'));
        for(const name of ['component.json',...FILES])fs.copyFileSync(path.join(offered.directory,name),path.join(staged,name),fs.constants.COPYFILE_EXCL);
        const candidate=inspect(staged,offered.id);
        this.progress('probing');await this.probe(candidate);
        const cached=this.cache(candidate);
        fs.rmSync(staged,{recursive:true,force:true});staged=undefined;
        candidate.directory=cached.directory;
        this.progress('preparing-state');
        await oldActor.call('flush');
        // No old-engine timer or module may keep writing while we copy the
        // checkpoint. If activation fails, restore it in a fresh isolate.
        await oldActor.stop();oldStopped=true;
        const next=this.descriptor(candidate,randomUUID()), nextRoot=this.stateRoot(next);
        uncommittedState=nextRoot;
        fs.mkdirSync(nextRoot,{recursive:true,mode:0o700});
        for(const name of STATE_DIRS) {
          const from=path.join(this.dataRoot,name);
          if(fs.existsSync(from))fs.cpSync(from,path.join(nextRoot,name),{recursive:true,preserveTimestamps:true,filter:source=>{
            if(fs.lstatSync(source).isSymbolicLink())fail('STATE_PATH_INVALID');
            return true;
          }});
        }
        // A restart before commit always returns to before.current and its
        // untouched state; a new engine can never migrate the rollback copy.
        this.save({...before,pending:next});
        this.progress('activating');nextActor=this.spawn(candidate,next);await nextActor.ready;
        this.save({...before,current:next,previous:before.current,history:this.savedVersions()
          .filter(item=>item.id!==next.id&&item.id!==before.current.id),lastRollback:undefined});
        uncommittedState=undefined;
        this.setActor(nextActor,candidate);nextActor=undefined;
        this.pruneReleaseDuplicates();
        this.progress('completed');return {state:'activated',...this.status()};
      } catch(error) {
        await nextActor?.stop();
        if(this.selection.pending)this.save({...before,lastRollback:'ACTIVATION_FAILED'});
        if(oldStopped||oldActor.dead)await this.restore();
        this.progress('failed');
        return {state:'rejected',error:error.code??'COMPONENT_ACTIVATION_FAILED',...this.status()};
      } finally {
        if(staged)fs.rmSync(staged,{recursive:true,force:true});
        if(uncommittedState)fs.rmSync(uncommittedState,{recursive:true,force:true});
      }
    });
  }
  rollback(id) {return this.serial(()=>this.restorePrevious('MANUAL_ROLLBACK',id));}
  async restorePrevious(reason,id) {
    const before=this.selection;
    const previous=id===undefined?before.previous:this.savedVersions().find(item=>item.id===id);
    if(!previous||previous.id===before.current.id)return {state:'unchanged',...this.status()};
    if(reason==='MANUAL_ROLLBACK'){
      // Validate before stopping the active engine. Missing or corrupt
      // rollback artifacts leave the active selection untouched.
      this.component(previous);
      if(!fs.existsSync(this.stateRoot(previous)))fail('STATE_MISSING');
    }
    this.progress('rolling-back');
    try {await this.actor.call('flush');} catch {}
    await this.actor.stop();
    const history=this.savedVersions().filter(item=>item.id!==previous.id&&item.id!==before.current.id);
    this.save({...before,current:previous,previous:reason==='MANUAL_ROLLBACK'?before.current:undefined,history,lastRollback:reason});
    await this.restore();
    if(this.selection.current.id!==previous.id)fail('COMPONENT_LOAD_FAILED');
    this.progress('completed');
    return {state:'rolled-back',...this.status()};
  }
  call(method,...args) {
    return this.serial(async()=>{
      try {
        const result=await this.actor.call(method,...args);
        if(method==='flush'&&Array.isArray(result))this.liveIds=new Set(result);
        // Legacy adapters flush snapshots without returning resident IDs.
        if(method==='prepare'&&!this.activeComponent.info.adapterVersion)this.liveIds.add(args[0].sessionId);
        return result;
      }
      catch(error) {
        if(this.selection.previous)await this.restorePrevious('ENGINE_RUNTIME_FAILED');
        else if(this.actor.dead)await this.restore();
        throw error;
      }
    });
  }
  async diagnose(method,...args) {
    const component=this.diagnosticsComponent();
    if(!component)return null;
    const reader=this.reader??=new Engine(this.runner,component,this.dataRoot,this.config,false,45000,true);
    try {
      await reader.ready;
      const result=await reader.call(method,[...this.liveIds],...args);
      return reader===this.reader?result:null;
    } catch {
      if(reader===this.reader){
        this.reader=undefined;
        await reader.stop();
      }
      return null;
    }
  }
  async close() {await this.lock;await Promise.all([this.actor?.stop(),this.reader?.stop()]);}
}
module.exports={ComponentManager,inspect,compare};
