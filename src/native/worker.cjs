// Private stdio service. Only browser-dispatched, freshly authorized bodies enter.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {ComponentManager}=require('./component-manager.cjs');
const {atomic,digest:hash,read}=require('./component-store.cjs');
const {readCompressionSettings}=require('./compression-config.cjs');
const {OwnerMigration,ownerKeyPattern}=require('./owner-migration.cjs');
const uploads=new Map();
const usageOffers = new Map();
function scopeKey(sessionId, target, format) {
  return hash(JSON.stringify(target.kind === 'bot'
    ? [lineage, target.id, sessionId, format]
    : {owner:lineage,kind:'task',sessionId,format}));
}

// Verify against the current owner's on-disk bindings before asking Cindy
// for history. Neither a matching display name nor a bot directory entry suffices.
function boundCompanions(candidates) {
  if (!Array.isArray(candidates) || candidates.length > 100) return [];
  return candidates.filter(({sessionId,id}) => {
    if (typeof sessionId !== 'string' || !sessionId || typeof id !== 'string' || !id) return false;
    return ['responses','anthropic','openai','google'].some(format => {
      const key = scopeKey(sessionId,{kind:'bot',id},format);
      const anchor = read(path.join(manager.dataRoot,'anchors',key+'.json'));
      return !!anchor?.generation && Array.isArray(anchor.fingerprints);
    });
  }).map(item => item.sessionId);
}

async function settleUsage({sessionId, requestId, messageId, counts, price}) {
  const offer = usageOffers.get(sessionId);
  if (!offer || offer.requestId !== requestId || offer.epoch !== manager.epoch ||
      typeof messageId !== 'string' || !messageId || !counts) return false;
  usageOffers.delete(sessionId);
  const applied = await api.settleUsage(offer.binding,offer.format,hash(messageId),counts,price);
  if (applied) await api.flush();
  return applied;
}
const initialHome=os.homedir();
const configDirectory=process.env.XDG_CONFIG_HOME||path.join(initialHome,'.config');
const originalDataRoot=process.env.BILLION_CANDY_TEST_ROOT||path.join(initialHome,'.local','share','billion-candy');
let owner,root,namespace,lineage,migration,api,manager,queue=Promise.resolve(),diagnosticQueue=Promise.resolve();
const progress=phase=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'component-progress',params:{phase}})+'\n');
function fingerprints(messages){return messages.map(({cache_control,...m})=>hash(JSON.stringify({...m,
  ...(Array.isArray(m.content)?{content:m.content.map(({cache_control,...part})=>part)}:{})})));}
function selectOwner(key,runtimeNamespace){
  if(!ownerKeyPattern.test(key??''))throw Error('Invalid private owner key');
  if(owner&&owner!==key)throw Error('Owner boundary changed');
  if(runtimeNamespace!==undefined) {
    if(runtimeNamespace!==null&&!/^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/.test(runtimeNamespace))throw Error('Invalid plugin namespace');
    if(namespace!==undefined&&namespace!==runtimeNamespace)throw Error('Plugin boundary changed');
    namespace=runtimeNamespace;
  }
  owner=key;
  if(!migration||migration.namespace!==namespace){
    migration=new OwnerMigration({base:originalDataRoot,owner,nodeDirectory:__dirname,namespace});
    const imported=migration.importedReceipt();
    root=imported?migration.imported:migration.ownerRoot;
    lineage=imported?.sourceOwner??owner;
  }
}
function runtimeConfig() {
  return {compress:readCompressionSettings(configDirectory),storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};
}
function createManager(stateRoot,config) {
  return new ComponentManager({root:stateRoot,bundled:path.join(__dirname,'components/bundled'),
    runner:path.join(__dirname,'engine-runner.cjs'),config,onProgress:progress});
}
async function open(key, runtimeNamespace){
  selectOwner(key,runtimeNamespace);
  if(api)return {ready:true,component:manager.status()};
  // The owner key is held in Cindy's account-partitioned KV; never an account id.
  const config=runtimeConfig();
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  migration.ensureRoot();
  for(const name of ['home','config','data','state','cache','tmp','anchors'])fs.mkdirSync(path.join(root,name),{recursive:true,mode:0o700});
  manager=createManager(root,config);
  await manager.open();
  api=Object.fromEntries(['receive','prepare','rpc','flush','settleUsage'].map(method=>[method,(...args)=>manager.call(method,...args)]));
  return {ready:true,component:manager.status()};
}

async function closeRuntime() {
  await manager?.close();
  api=manager=undefined;
}

async function transfer(method,{ownerKey,namespace:runtimeNamespace}) {
  selectOwner(ownerKey,runtimeNamespace);
  const status=migration.status();
  if(method==='runtime/migration-status')return status;
  if(method==='runtime/migration-export') {
    if(status==='exported')return status;
    if(status!=='export')throw Error('Migration source unavailable');
    await open(ownerKey,runtimeNamespace);
    await api.flush();
    await closeRuntime();
    return migration.prepare();
  }
  if(status==='imported')return status;
  if(status!=='import-ready')throw Error('Migration destination unavailable');
  const config=runtimeConfig();
  await closeRuntime();
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  const result=await migration.import(async staged=>{
    const candidate=createManager(staged,config);
    try {await candidate.open({strict:true});}
    finally {await candidate.close();}
  });
  migration=undefined;
  await open(ownerKey,runtimeNamespace);
  return result;
}

// This diagnostic snapshot survives plugin and engine upgrades. Keep it
// outside component checkpoints so rollback cannot rewind the counters.
function activity({ownerKey, namespace:runtimeNamespace, snapshot}) {
  selectOwner(ownerKey,runtimeNamespace);
  const dir = path.join(root,'activity');
  const file = path.join(dir,'history.json');
  const current = read(file);
  if (fs.existsSync(file) && current?.schema !== 1) throw Error('Unreadable activity history');
  if (!snapshot) return current ?? null;
  if (snapshot.schema !== 1 || !Array.isArray(snapshot.events) || snapshot.events.length > 100 ||
      !Array.isArray(snapshot.sessions) || snapshot.sessions.length > 128 ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision !== (current?.revision ?? 0) + 1)
    throw Error('Stale activity snapshot');
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  migration.ensureRoot();
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  atomic(file,snapshot);
  return snapshot.revision;
}

function companionUsage({ownerKey, namespace:runtimeNamespace, sessionId, sample}) {
  selectOwner(ownerKey,runtimeNamespace);
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) throw Error('Invalid companion session');
  const directory = path.join(root, 'companion-usage');
  const file = path.join(directory, hash(sessionId) + '.json');
  const history = read(file) ?? { turns: 0, cacheTurns: 0, cacheInput: 0, cacheHits: 0, completeTurns: 0, total: 0 };
  if (!sample) return history.turns ? history : null;

  const fields = ['input', 'cached', 'created', 'output'];
  const measured = value => Number.isSafeInteger(value) && value >= 0;
  if (!fields.some(field => measured(sample[field]))) return history.turns ? history : null;
  if(namespace===null) {
    fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
    migration.ensureRoot();
  }
  migration.markUsed();
  history.turns++;
  for (const field of fields) {
    if (measured(sample[field])) history[field] = (history[field] ?? 0) + sample[field];
  }
  if (measured(sample.input) && measured(sample.cached)) {
    const input = sample.input + sample.cached + (measured(sample.created) ? sample.created : 0);
    if (input > 0) {
      history.cacheTurns++;
      history.cacheInput += input;
      history.cacheHits += sample.cached;
    }
    if (measured(sample.output)) {
      history.completeTurns++;
      history.total += input + sample.output;
    }
  }
  // This ledger belongs to Cindy's conversation, independent of Bili's
  // protocol, compression lineage, and active component version.
  fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  atomic(file, history);
  return history;
}
function ghostTarget(args) {
  return {ghost_id:'billion-candy',namespace,tool:'compress',args};
}
function rename(body,from,to,unwrap,pi,gateway,original){
  for(const message of body.messages??[])for(const part of Array.isArray(message.content)?message.content:[]){
    if(part.type!=='tool_use'||part.name!==from)continue;
    const args=unwrap?(pi||gateway?unwrapCompression(part.input,pi):part.input?.args):part.input;
    if(args===undefined)continue;
    if(unwrap&&part.id!==undefined)original.set(part.id,part.input);
    const prior=!unwrap&&part.id!==undefined?original.get(part.id):undefined;
    const target=ghostTarget(args);
    part.name=to;
    part.input=unwrap?args:prior??(pi?{server:'cindy',tool:'ghost_call',args:target}:gateway?target:{args});
  }
}
function renameResponses(body, gateway, unwrap, original) {
  const from = unwrap ? gateway : { name: 'mcp__bili__compress' };
  const to = unwrap ? { name: 'mcp__bili__compress' } : gateway;
  for (const item of body.input) {
    if (gateway.name === 'exec' && item?.type === 'custom_tool_call' && item.name === from.name &&
        item.namespace === from.namespace && typeof item.input === 'string' && item.call_id) {
      // Parse only the literal Cindy wrapper. Never evaluate historical JS.
      if (unwrap) {
        const args = compressionArguments(JSON.stringify({input:item.input}), true, 'exec');
        if (args === undefined) continue;
        original.set(item.call_id, item.input);
        item.input = args;
      } else {
        if (!original.has(item.call_id)) throw Error('Cannot restore Codex tool call');
        item.input = original.get(item.call_id);
      }
      item.name = to.name;
      if (to.namespace) item.namespace = to.namespace;
      else delete item.namespace;
      continue;
    }
    if (item?.type !== 'function_call' || item.name !== from.name || item.namespace !== from.namespace ||
      typeof item.arguments !== 'string') continue;
    const prior = !unwrap && item.call_id !== undefined ? original.get(item.call_id) : undefined;
    const args = prior ?? compressionArguments(item.arguments, unwrap, gateway.name);
    if (args === undefined) continue;
    if (unwrap && item.call_id !== undefined) original.set(item.call_id, item.arguments);
    item.name = to.name;
    if (to.namespace) item.namespace = to.namespace;
    else delete item.namespace;
    item.arguments = args;
  }
}
function unwrapCompression(input, pi) {
  if (pi && (input?.server !== 'cindy' || input?.tool !== 'ghost_call')) return;
  const target = pi ? input.args : input;
  if (target?.ghost_id === 'billion-candy' && target.tool === 'compress' &&
      (target.namespace == null || target.namespace === 'local' || target.namespace === namespace)) {
    return target.args ?? {};
  }
}
function compressionArguments(raw, unwrap, wireName) {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const pi = wireName === 'cindy_mcp_call_tool';
  const grok = wireName === 'use_tool';
  const codex = wireName === 'exec';
  if (unwrap) {
    if (grok && (input.tool_name !== 'cindy__ghost_call' || input.file !== undefined || input.tool_input_file !== undefined)) return;
    if (codex) {
      const args = typeof input.input === 'string' && /^\s*text\(\s*await\s+tools\.mcp__cindy__ghost_call\(\s*([\s\S]+?)\s*\)\s*\)\s*;?\s*$/.exec(input.input);
      if (!args) return;
      try { input = JSON.parse(args[1]); } catch { return; }
    }
    return JSON.stringify(unwrapCompression(grok ? input.tool_input : input, pi));
  }
  const target = ghostTarget(input);
  if (grok) return JSON.stringify({ tool_name: 'cindy__ghost_call', tool_input: target });
  if (codex) return JSON.stringify({ input: `text(await tools.mcp__cindy__ghost_call(${JSON.stringify(target)}));` });
  return JSON.stringify(pi ? { server: 'cindy', tool: 'ghost_call', args: target } : target);
}
function renameChat(body, wireName, unwrap, original) {
  const from = unwrap ? wireName : 'mcp__bili__compress';
  const to = unwrap ? 'mcp__bili__compress' : wireName;
  for (const message of body.messages) {
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      if (call?.type !== 'function' || call.function?.name !== from) continue;
      const prior = !unwrap && call.id !== undefined ? original.get(call.id) : undefined;
      const args = prior ?? compressionArguments(call.function.arguments, unwrap, wireName);
      if (args === undefined) continue;
      if (unwrap && call.id !== undefined) original.set(call.id, call.function.arguments);
      call.function.name = to;
      call.function.arguments = args;
    }
  }
}
function rewriteGooglePairs(contents, from, to, argumentsFor) {
  const calls = [];
  for (const content of contents) {
    for (const part of content.parts ?? []) {
      const call = part.functionCall;
      if (call?.name === from) {
        const args = argumentsFor(call, part.thoughtSignature);
        calls.push({ id: call.id, rewritten: args !== undefined });
        if (args !== undefined) part.functionCall = { ...call, name: to, args };
      }
      const response = part.functionResponse;
      if (response?.name !== from) continue;
      const index = response.id === undefined ? (calls.length ? 0 : -1) : calls.findIndex(call => call.id === response.id);
      if (index >= 0 && calls.splice(index, 1)[0].rewritten) response.name = to;
    }
  }
}

function prepareGoogleCalls(body, wireName, pi, agy) {
  const original = [];
  rewriteGooglePairs(body.contents, wireName, 'mcp__bili__compress', (call, signature) => {
    const input = call.args;
    let target = input;
    if (agy) {
      if (input?.ServerName !== 'cindy' || input?.ToolName !== 'ghost_call') return;
      target = input.Arguments;
      if (typeof target === 'string') {
        try { target = JSON.parse(target); } catch { return; }
      }
    }
    const args = unwrapCompression(target, pi);
    if (args === undefined) return;
    original.push({ id: call.id, signature, normalized: JSON.stringify(args), input });
    return args;
  });
  return original;
}
// The Gemini SDK accepts a ContentUnion for systemInstruction: Content, a
// single Part, a Part[] or text, where list items may also be plain strings.
// Normalize it to the wire Content shape the native decoder reads.
function geminiSystemContent(instruction) {
  if (instruction === undefined || instruction === null) return undefined;
  const part = value => {
    if (typeof value === 'string') return { text: value };
    if (value && typeof value === 'object' && !Array.isArray(value) && !('parts' in value)) return value;
    throw Error('Unsupported Gemini system instruction');
  };
  if (Array.isArray(instruction)) return { parts: instruction.map(part) };
  if (instruction && typeof instruction === 'object' && 'parts' in instruction) {
    if (!Array.isArray(instruction.parts)) throw Error('Unsupported Gemini system instruction');
    return instruction;
  }
  return { parts: [part(instruction)] };
}
function geminiSdkWireRequest(request) {
  const { tools, systemInstruction, cachedContent, maxOutputTokens } = request.config;
  const system = geminiSystemContent(systemInstruction);
  return { model: request.model, contents: request.contents, tools, cachedContent, systemInstruction: system,
    generationConfig: { maxOutputTokens } };
}

function restoreGoogleCalls(body, wireName, original) {
  const name = 'mcp__bili__compress';
  rewriteGooglePairs(body.contents, name, wireName, (call, signature) => {
    const normalized = JSON.stringify(call.args ?? {});
    const index = original.findIndex(item => item.id === call.id && item.signature === signature && item.normalized === normalized);
    if (index < 0) throw Error('Cannot restore Gemini tool call');
    return original.splice(index, 1)[0].input;
  });
  if (body.contents.some(content => content.parts?.some(part => part.functionResponse?.name === name))) {
    throw Error('Cannot restore Gemini tool response');
  }
}
async function dispatch(method,params){
  if(method==='initialize')return {protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'billion-candy',version:__CANDY_PLUGIN_VERSION__}};
  if(method==='tools/list')return {tools:[]};
  if(method==='runtime/open')return open(params.ownerKey,params.namespace);
  if(method==='runtime/activity')return activity(params);
  if(method==='runtime/companion-usage')return companionUsage(params);
  if(['runtime/migration-status','runtime/migration-export','runtime/migration-import'].includes(method))return transfer(method,params);
  if(!api)throw Error('Runtime not open');
  if(['component/remove','component/activate-bundled','component/activate','component/rollback'].includes(method))migration.markUsed();
  // Settings can select the verified bundled release by tag. Component paths
  // stay private to the worker and are never supplied by the settings page.
  if(method==='component/status')return manager.status();
  if(method==='runtime/bound-companions')return boundCompanions(params.candidates);
  if(method==='runtime/settle-usage')return settleUsage(params);
  if(method==='runtime/overview')return manager.diagnose('overview');
  if (method === 'runtime/sessions') {
    const q = typeof params.q === 'string' ? params.q.slice(0, 160) : '';
    const state = ['live', 'history'].includes(params.state) ? params.state : undefined;
    const page = Number.isSafeInteger(params.page) ? Math.max(1, Math.min(params.page, 100000)) : 1;
    return manager.diagnose('sessions', { q, state, page, pageSize: 20 });
  }
  if (method === 'runtime/session-detail') {
    if (typeof params.id !== 'string' || !/^cindy-[a-f0-9]{64}$/.test(params.id)) throw Error('Invalid Bili session');
    return manager.diagnose('sessionDetail', params.id);
  }
  if(method==='component/versions')return manager.versions();
  if(method==='component/remove')return manager.removeVersion(params.id);
  if(method==='component/activate-bundled')return manager.activateBundled(params.tag);
  if(method==='component/activate')return manager.activate(params);
  if(method==='component/rollback')return manager.rollback(params.id);
  if(method==='bridge/upload'){
    for(const [key,value]of uploads)if(Date.now()-value.created>5000)uploads.delete(key);
    if(typeof params.id!=='string'||!Number.isInteger(params.offset)||params.offset<0||typeof params.text!=='string'||params.text.length>16000)throw Error('Invalid upload');
    if(params.offset===0&&uploads.size<8)uploads.set(params.id,{text:'',created:Date.now()});
    const upload=uploads.get(params.id);if(!upload||upload.text.length!==params.offset||upload.text.length+params.text.length>1100000)throw Error('Invalid upload sequence');
    upload.text+=params.text;return true;
  }
  if(method!=='bridge/prepare')throw Error('Unknown method');
  const upload=uploads.get(params.id);uploads.delete(params.id);if(!upload)throw Error('Missing upload');
  const {sessionId,target,wireName,wireNamespace,wireCustom,wireToolSummary,deferredGateway,googleSdk,request,pending}=JSON.parse(upload.text);
  if(typeof sessionId!=='string'||!sessionId||typeof target?.id!=='string'||!target.id||
    (target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId)))throw Error('Invalid session binding');
  usageOffers.delete(sessionId);
  const startedAt = performance.now();
  const nativeRequest=googleSdk?geminiSdkWireRequest(request):request;
  const receipt=await api.receive({request:nativeRequest,estimateInput:true});
  const observed = (state, blocks) => ({receipt,state,blocks,processingMs:performance.now()-startedAt});
  const responses=receipt.format==='responses'&&receipt.canPrepareResponses===true;
  const chat=receipt.format==='openai'&&receipt.canPrepareOpenAIChat===true;
  const google=receipt.format==='google'&&receipt.canPrepareGoogle===true;
  if((receipt.format!=='anthropic'&&!responses&&!chat&&!google)||!wireName||namespace===undefined)return observed('received',0);
  if(request.previous_response_id||request.conversation)return observed('received',0);
  // Keep the existing canonical keys and store individually enabled tasks separately.
  const scope=scopeKey(sessionId,target,receipt.format);
  const file=path.join(manager.dataRoot,'anchors',scope+'.json');
  const conversation=google?request.contents:responses?request.input:undefined;
  const prints=conversation?conversation.map(item=>hash(JSON.stringify(item))):fingerprints(request.messages);
  const prior=read(file);
  const same=prior?.fingerprints?.every((value,i)=>value===prints[i]);
  const generation=same?prior.generation:randomUUID();
  const binding='cindy-'+hash(JSON.stringify([scope,generation]));
  let outcome;
  // The persisted fingerprints already cover the whole offered prefix.
  // Check both its length and its exact engine binding before consuming it.
  if (same && pending?.binding === binding && pending.count === prior.fingerprints.length) {
    try {
      outcome = await api.rpc('tools/call',{name:'compress',arguments:{content:pending.content}},binding);
    } catch {
      outcome = {isError:true,content:[{type:'text',text:'Pending compression was discarded after the prepared view expired.'}]};
    }
  }
  const body=structuredClone(nativeRequest),pi=wireName==='cindy_mcp_call_tool',gateway=/(?:^|_)ghost_call$/.test(wireName);
  const responseGateway={name:wireName,namespace:wireNamespace};
  const native=(await api.rpc('tools/list')).tools.find(t=>t.name==='compress');
  if(!native)return observed('disabled-by-bili',0);
  const agy=google&&wireName==='call_mcp_tool';
  const historicalCalls=new Map();
  let originalGoogleCalls;
  // Use the native declaration in the private prepare call. Declaring an MCP
  // server here makes Bili tell the model to call a nonexistent public tool.
  // Keep historical aliases internal and restore the original wire tools.
  if(google){
    body.tools=[{functionDeclarations:[{name:native.name,description:native.description,parametersJsonSchema:native.inputSchema}]}];
    originalGoogleCalls=prepareGoogleCalls(body,wireName,pi,agy);
  }else if(responses){
    body.tools=[{type:'function',name:native.name,description:native.description,parameters:native.inputSchema}];
    renameResponses(body,responseGateway,true,historicalCalls);
  }else if(chat){
    body.tools=[{type:'function',function:{name:native.name,description:native.description,parameters:native.inputSchema}}];
    renameChat(body,wireName,true,historicalCalls);
  }else{
    body.tools=[{name:native.name,description:native.description,input_schema:native.inputSchema}];
    rename(body,wireName,'mcp__bili__compress',true,pi,gateway,historicalCalls);
  }
  const example=ghostTarget({content:'<Bili ranges as a JSON string>'});
  const toolTarget='{ghost_id:"billion-candy",namespace:'+JSON.stringify(example.namespace)+',tool:"compress",args:{content:...}}';
  const grok=responses&&wireName==='use_tool';
  const codex=responses&&wireName==='exec';
  const execExample='text(await tools.mcp__cindy__ghost_call('+JSON.stringify(example)+'));';
  const rawArgs=codex?(wireCustom?execExample:JSON.stringify({input:execExample})):grok?'{tool_name:"cindy__ghost_call",tool_input:'+toolTarget+'}':
    agy?'{ServerName:"cindy",ToolName:"ghost_call",Arguments:'+toolTarget+'}':
    pi?'{server:"cindy",tool:"ghost_call",args:'+toolTarget+'}':gateway?toolTarget:'{args:{content:...}}';
  const args=google&&wireToolSummary?rawArgs.slice(0,-1)+',toolSummary:"Compact conversation"}':rawArgs;
  const inspect=codex&&wireCustom?'Check that tools.mcp__cindy__ghost_call is available in exec before submitting a summary. If unavailable, continue normally. Pass raw JavaScript to exec. ':
    deferredGateway?'First load the Cindy MCP gateway with ToolSearch using {query:"select:mcp__cindy__ghost_call"}. If it is unavailable, continue normally. ':
    grok?'First find the Cindy MCP gateway with search_tool using {query:"cindy__ghost_call"}. If it is unavailable, continue normally. ':
    pi?'First inspect cindy/ghost_call using cindy_mcp_list_tools with {server:"cindy",tool:"ghost_call"}. ':'';
  const note=inspect+
    'Cindy transport: all instructions to call compress refer only to this gateway. Use the already registered tool '+(wireNamespace?wireNamespace+'.':'')+wireName+' with '+args+' for native Bili compress. The current model writes the summary. This tool returns pending, not success; the next freshly authorized unchanged-history request commits it. Do not repeat a pending call. Only compress is available through this adapter; do not call unregistered context tools.'+
    (outcome?'\nNative compression outcome: '+JSON.stringify(outcome):'');
  const transport={tools:nativeRequest.tools,note};
  if(responses)body.instructions=[body.instructions,note].filter(Boolean).join('\n\n');
  if(chat)body.messages.unshift({role:'system',content:note});
  if(google)body.systemInstruction={...body.systemInstruction,parts:[...(body.systemInstruction?.parts??[]),{text:note}]};
  const label=typeof target.label==='string'?target.label.trim().slice(0,96):undefined;
  migration.markUsed();
  const view=await api.prepare({sessionId:binding,request:body,transport,label,format:receipt.format});
  if(google){
    restoreGoogleCalls(view.request,wireName,originalGoogleCalls);
    view.request={...request,contents:view.request.contents,...(googleSdk
      ? { config:{...request.config,systemInstruction:view.request.systemInstruction} }
      : { systemInstruction:view.request.systemInstruction })};
  }else if(responses){
    renameResponses(view.request,responseGateway,false,historicalCalls);
    view.request={...request,input:view.request.input};
    delete view.request.instructions;
  }else if(chat){
    renameChat(view.request,wireName,false,historicalCalls);
    view.request={...request,messages:view.request.messages};
  }else{
    view.request.tools=request.tools;
    rename(view.request,'mcp__bili__compress',wireName,false,pi,gateway,historicalCalls);
    view.request.system=Array.isArray(view.request.system)?[...view.request.system,{type:'text',text:note}]:[{type:'text',text:view.request.system??''},{type:'text',text:note}];
  }
  await api.flush();atomic(file,{generation,fingerprints:prints});
  if(manager.status().adapterVersion >= 6) {
    usageOffers.set(sessionId,{binding,format:receipt.format,requestId:params.id,epoch:manager.epoch});
    if(usageOffers.size>128)usageOffers.delete(usageOffers.keys().next().value);
    view.usageRequestId=params.id;
  }
  return {...view,...observed(view.blocks?'folded':'prepared',view.blocks),nativeSessionId:binding,outcome:outcome??null};
}
createInterface({input:process.stdin}).on('line',line=>{
  let message;
  try {message=JSON.parse(line);} catch {return;}
  if(message?.id===undefined)return;
  const run=async()=>{try{
    const result=await dispatch(message.method,message.params??{});process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
  }catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'Bili unavailable; original request preserved'}})+'\n');}};
  if(['runtime/overview','runtime/sessions','runtime/session-detail'].includes(message.method)) {
    diagnosticQueue=diagnosticQueue.then(run);
  } else {
    queue=queue.then(run);
  }
});
