'use strict';

// A separate JS isolate per engine: Bili's module singletons, timers and config
// never coexist with another version. No Cindy bridge or provider secrets here.
const {parentPort, workerData} = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');

function mergeSessionFiles(from, into) {
  fs.mkdirSync(into, {recursive: true, mode: 0o700});
  if (!fs.lstatSync(into).isDirectory()) throw Error('Invalid sessions directory');
  for (const entry of fs.readdirSync(from, {withFileTypes: true})) {
    if (entry.name.startsWith('.')) continue;
    const source = path.join(from, entry.name);
    const destination = path.join(into, entry.name);
    if (entry.isDirectory()) {
      mergeSessionFiles(source, destination);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const existing = fs.lstatSync(destination, {throwIfNoEntry: false});
    if (existing && !existing.isFile()) throw Error('Invalid session file');
    const {atime, mtime, mtimeMs} = fs.statSync(source);
    if (existing && existing.mtimeMs >= mtimeMs) continue;
    const temporary = path.join(into, '.tmp-candy-' + randomUUID());
    try {
      fs.copyFileSync(source, temporary, fs.constants.COPYFILE_EXCL);
      fs.utimesSync(temporary, atime, mtime);
      fs.renameSync(temporary, destination);
    } finally {
      fs.rmSync(temporary, {force: true});
    }
  }
}

function recoverChannelSessions(dataHome, sessions) {
  const devSessions = path.join(dataHome, 'billion-context-dev', 'sessions');
  const source = fs.lstatSync(devSessions, {throwIfNoEntry: false});
  if (!source) return;
  if (!source.isDirectory()) throw Error('Invalid development sessions directory');
  mergeSessionFiles(devSessions, sessions);
  // Retire the source only after all files are imported. Interrupted starts
  // can retry, and deleted sessions won't be reimported on future starts.
  fs.renameSync(devSessions, path.join(path.dirname(devSessions), 'sessions-backup-' + randomUUID()));
}

async function smoke(api) {
  const request = {model:'synthetic', max_tokens:1000, system:'Synthetic component compatibility check.', messages:[]};
  for (let i=0; i<40; i++) request.messages.push({role:i%2?'assistant':'user', content:`Synthetic record ${i}: ` + 'Generated material for the isolated compatibility check. '.repeat(80)});
  const original = JSON.stringify(request);
  const first = await api.prepare({sessionId:'component-probe', request});
  const range = first.ranges[0];
  if (!range) throw Error('Native range missing');
  const summary = 'BILI_COMPONENT_PROBE: Forty synthetic records were reviewed. Continue with the latest exchange.';
  const result = await api.rpc('tools/call', {name:'compress', arguments:{content:JSON.stringify([{startId:range.startRef, endId:range.endRef, summary}])}}, 'component-probe');
  if (result.isError) throw Error('Native tool rejected');
  const next = structuredClone(request);
  next.messages.push({role:'user', content:'Continue the synthetic component check.'});
  const folded = await api.prepare({sessionId:'component-probe', request:next});
  if (!folded.blocks || !JSON.stringify(folded.request).includes(summary) || JSON.stringify(folded.request).includes(request.messages[1].content) || JSON.stringify(request)!==original) throw Error('Native folding failed');
  await api.flush();
  return {folded:true, originalPreserved:true};
}

async function main() {
  const {directory, info, stateRoot, config, probe, diagnostics} = workerData;
  const configFile = path.join(stateRoot,'native-config.json');
  const dataHome = path.join(stateRoot, 'data');
  // Both isolates use the same private directory across upstream build channels.
  const sessions = path.join(dataHome, 'billion-context', 'sessions');
  if (diagnostics) {
    // Raw disk reads remain available with persistence disabled. This also
    // prevents detail lookups from taking the native load-and-rewrite path.
    process.env.BILI_PERSIST = '0';
    process.env.BILI_STORAGE_UNIFIED = 'legacy';
  } else {
    for (const name of ['home','config','data','state','cache','tmp','anchors']) fs.mkdirSync(path.join(stateRoot,name),{recursive:true,mode:0o700});
    recoverChannelSessions(dataHome, sessions);
    fs.writeFileSync(configFile, JSON.stringify(config), {mode:0o600});
  }
  Object.assign(process.env, {HOME:path.join(stateRoot,'home'), XDG_CONFIG_HOME:path.join(stateRoot,'config'), XDG_DATA_HOME:dataHome, XDG_STATE_HOME:path.join(stateRoot,'state'), XDG_CACHE_HOME:path.join(stateRoot,'cache'), TMPDIR:path.join(stateRoot,'tmp'), BILI_CONFIG_FILE:configFile, BILI_SESSIONS_DIR:sessions});
  const module = require(path.join(directory,'engine.cjs'));
  if (!isDeepStrictEqual(module.componentInfo, info)) throw Error('Component identity mismatch');
  const api = diagnostics ? module.createDiagnostics() : await module.createNativeEngine();
  const methods = diagnostics ? ['overview','sessions','sessionDetail'] : ['receive','prepare','rpc','flush'];
  if (!diagnostics && info.adapterVersion >= 6) methods.push('settleUsage');
  for (const name of methods) if (typeof api[name]!=='function') throw Error('Engine ABI mismatch');
  if (!diagnostics) {
    const tools = await api.rpc('tools/list');
    if (!tools.tools?.some(tool=>tool.name==='compress'&&tool.inputSchema)) throw Error('Native tools missing');
    if (info.adapterVersion && typeof module.createDiagnostics !== 'function') throw Error('Diagnostics ABI mismatch');
  }
  const checked = probe ? await smoke(api) : undefined;
  let queue=Promise.resolve();
  parentPort.on('message', ({id,method,args}) => {
    queue=queue.then(async()=>{
      try {
        if (!methods.includes(method)) throw Error('Unknown engine method');
        parentPort.postMessage({id,result:await api[method](...args)});
      } catch { parentPort.postMessage({id,error:true}); }
    });
  });
  parentPort.postMessage({ready:true,checked});
}
main().catch(()=>{parentPort.postMessage({failed:true}); process.exitCode=1;});
