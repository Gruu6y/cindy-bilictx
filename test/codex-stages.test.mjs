import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHost, payloadEvent, startWorker } from './harness.mjs';

// Codex CLI 0.177.1 code mode uses raw JS, not a function taking {input}.
const exec = {type:'custom',name:'exec',format:{type:'grammar',syntax:'lark',
  definition:'start: pragma_source | plain_source\npragma_source: PRAGMA_LINE NEWLINE SOURCE\nplain_source: SOURCE\nPRAGMA_LINE: / @exec:.*/'}};
const wait = {type:'function',name:'wait',parameters:{type:'object',properties:{cell_id:{type:'string'}},required:['cell_id']}};
const tools = [exec,wait];
const model = 'gpt-6.3-astra';
const request = n => ({model,stream:true,tools,input:Array.from({length:n},(_,i)=>({
  type:'message',role:i%2?'assistant':'user',content:[{type:i%2?'output_text':'input_text',
    text:'Synthetic record '+i+' '+('alpha beta gamma delta 1234 ').repeat(34)}],
}))});
const resolveSession = () => ({kind:'bot',id:'synthetic'});
const send = async (host,body,agentKind='codex') => {
  const event=payloadEvent('canonical',body,{deadlineMs:5000});
  event.data.route={agentKind,providerId:'fixture',model};
  return (await host.emit(event))[0];
};
const settings = async (host,type) => (await host.fromSettings({type,reqId:randomUUID()}))[0];
const status = async host => (await settings(host,'status')).stats;
const overview = async host => (await settings(host,'native-overview')).overview;

function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'candy-code-mode-'));
  let worker;
  t.after(async()=>{await worker?.stop();fs.rmSync(home,{recursive:true,force:true});});
  return async kv=>{
    await worker?.stop();
    worker=startWorker({HOME:home,XDG_CONFIG_HOME:home,PATH:process.env.PATH,BILLION_CANDY_TEST_ROOT:path.join(home,'data')});
    return createHost({worker,resolveSession,kv});
  };
}

test('default policy: growing Codex history reaches a nudge without invoking compress',async t=>{
  const open=fixture(t);
  const host=await open();
  const counts=[2,40,80,140,200,250,300,356];
  let nudges=0;
  for (const n of counts) {
    const body=request(n);
    const original=JSON.stringify(body);
    const v=await send(host,body);
    assert.equal(v.action,'transform');
    assert.equal(JSON.stringify(body),original);
    assert.deepEqual(v.request.tools,tools);
    assert.doesNotMatch(JSON.stringify(v.request.input),/mcp__bili__compress/);
    assert.match(JSON.stringify(v.request.input),/exec with text\(await tools\.mcp__cindy__ghost_call/);
    const s=await status(host);
    if(n===2)assert.equal(s.lastReason,'no-range');
    if(s.nudgeOutcome==='injected'){
      nudges++;
      assert(s.ranges.length>0);
      assert.equal(v.request.input.at(-1).role,'user');
      assert.match(JSON.stringify(v.request.input.at(-1)),/compress/i);
    }
  }
  const s=await status(host);
  assert.equal(s.messageCount,356);
  assert(nudges>0 && nudges<s.stages.rangesOffered);
  assert.equal(s.stages.nudges,nudges);
  assert.equal(s.stages.submitted,0);
  assert.equal(s.stages.applied,0);
  assert.equal(s.blocks,0);
  assert.equal(s.transforms,counts.length);
  const global=await overview(host);
  assert.equal(global.sessions,1);
  assert.equal(global.requests,counts.length);
  assert.equal(global.foldsTotal,0);
  assert.equal(global.hitPct,null);
  assert.equal((await overview(host)).requests,counts.length);
  const restored=await open(host.kv);
  assert.equal((await status(restored)).requests,counts.length);
  assert.deepEqual({...((await status(restored)).stages)}, {...s.stages});
  assert.equal((await status(restored)).ranges,undefined);
  assert.equal((await overview(restored)).requests,counts.length);
});

test('Codex code mode requires an unambiguous native tool pair and reports bypasses',async t=>{
  const host=await fixture(t)();
  const body=request(2);
  for (const candidates of [[exec],[exec,wait,wait],[exec,exec,wait],[{...exec,namespace:'other'},wait],
      [{...exec,format:{type:'text'}},wait],[exec,{...wait,parameters:{}}]]) {
    assert.equal((await send(host,{...body,tools:candidates})).action,'allow');
    assert.equal((await status(host)).lastReason,'no-gateway');
  }
  assert.equal((await send(host,body,'pi')).action,'allow');
  assert.equal((await send(host,{...body,input:[{type:'compaction_trigger'}]})).action,'allow');
  assert.equal((await status(host)).lastReason,'unsupported-body');
  const calls=host.nodeCalls.length;
  for(const extra of [{previous_response_id:'fixture'},{conversation:'conv'},{type:'response.create',generate:false}])
    assert.equal((await send(host,{...body,...extra})).action,'allow');
  assert.equal(host.nodeCalls.length,calls);
  const s=await status(host);
  assert.equal(s.stages.incremental,2);
  assert.equal(s.stages.prewarm,1);
  assert.equal(s.transforms,0);
  assert.equal((await overview(host)).requests,0);
});

test('historical raw JS calls survive without executing or rewriting other tools',async t=>{
  const host=await fixture(t)();
  const body=request(10);
  const target={ghost_id:'billion-candy',namespace:'local',tool:'compress',args:{content:'[]'}};
  const calls=[`text(await tools.mcp__cindy__ghost_call(${JSON.stringify(target)}));`,'text("synthetic")'];
  calls.forEach((input,i)=>body.input.push({type:'custom_tool_call',name:'exec',call_id:'c'+i,input,status:'completed'},
    {type:'custom_tool_call_output',call_id:'c'+i,output:'synthetic'}));
  const v=await send(host,body);
  assert.equal(v.action,'transform');
  assert.deepEqual(v.request.input.filter(i=>i.type==='custom_tool_call').map(i=>[i.name,i.input]),calls.map(input=>['exec',input]));
  assert.equal((await status(host)).stages.submitted,0);
});

// With the model catalog enabled, Codex 0.177.1 emits this developer item
// instead of a top-level tools array. The items recur in the full prefix.
const preamble = {type:'additional_tools',role:'developer',id:'at_fixture',
  tools:[{type:'namespace',name:'functions',tools},{type:'namespace',name:'clock',tools:[]}]};
function catalogRequest(n) {
  const {input,...rest}=request(n);
  delete rest.tools;
  return {...rest,input:[preamble,{type:'message',role:'developer',
    content:[{type:'input_text',text:'Keep the original developer instructions.'}]},...input]};
}

test('Codex can replay a complete developer catalog after a hosted turn',async t=>{
  const host=await fixture(t)();
  const inspect=async()=> (await host.emit({type:'tool-call',tool:'status',callId:randomUUID(),
    args:{session_context:{session_id:'canonical'}}}))[0].result;
  const body=catalogRequest(4);
  assert.equal((await send(host,body)).action,'transform');
  const first=await inspect();
  assert.equal(first.currentContext.source,'bili');
  const repeated={...preamble,id:'at_replay'};
  const replay={...body,input:[...body.input.slice(0,-1),repeated,body.input.at(-1)]};
  const result=await send(host,replay);
  assert.equal(result.action,'transform');
  assert.deepEqual(result.request.input.filter(item=>item.type==='additional_tools'),[preamble,repeated]);
  const resumed=await inspect();
  assert.equal(resumed.currentContext.source,'bili');
  assert.equal(resumed.currentCompression.state,'available');
  assert.equal(first.currentGateway.catalogs,1);
  assert.equal(resumed.currentGateway.catalogs,2);
  assert.equal(resumed.currentGateway.match,'repeated');
  assert.doesNotMatch(JSON.stringify(resumed.currentGateway),/at_replay|pragma_source|Synthetic/);
  const conflicting={...repeated,tools:[{...preamble.tools[0],tools:[
    {...exec,format:{...exec.format,definition:exec.format.definition+'\nother: SOURCE'}},wait]}]};
  for (const [items,match] of [
    [[preamble,conflicting],'conflict'],[[preamble,{...repeated,tools:[exec]}],'invalid'],
    [[preamble,{...repeated,tools}],'conflict'],[[],'absent'],
  ]) {
    const decision=await send(host,{...body,input:[...items,...body.input.slice(1)]});
    assert.equal(decision.action,'allow');
    const current=await inspect();
    assert.equal(current.currentGateway.match,match);
    assert.equal(current.currentCompression.reason,'no-gateway');
    assert.equal(current.currentContext.source,'request-input');
    assert.equal(current.currentContext.limit,undefined);
    assert.equal(current.currentContext.percent,undefined);
  }
});

test('a hosted round trip can refresh functions.exec after a complete developer pair', async t=>{
  const host = await fixture(t)();
  const inspect = async () => (await host.emit({type:'tool-call',tool:'status',callId:randomUUID(),
    args:{session_context:{session_id:'canonical'}}}))[0].result;
  const typed = {type:'function',name:'exec',description:'Initial synthetic tool directory',
    parameters:{type:'object',properties:{input:{type:'string'}},required:['input'],additionalProperties:false}};
  const catalog = (id, entries) => ({type:'additional_tools',role:'developer',id,
    tools:[{type:'namespace',name:'functions',tools:entries}]});
  const initial = catalog('initial',[typed,wait]);
  const update = catalog('refresh',[{...typed,description:'Updated synthetic tool directory'}]);
  const body = catalogRequest(4);
  body.input[0] = initial;
  assert.equal((await send(host,body)).action,'transform');
  assert.equal((await inspect()).currentGateway.match,'unique');
  const resumed = {...body,input:[...body.input.slice(0,-1),update,body.input.at(-1)]};
  const decision = await send(host,resumed);
  assert.equal(decision.action,'transform');
  assert.deepEqual(decision.request.input.filter(item=>item.type==='additional_tools'),[initial,update]);
  const status = await inspect();
  const {catalogs,groups,execs,waits,match} = status.currentGateway;
  assert.deepEqual([catalogs,groups,execs,waits,match],[2,2,2,1,'exec-refresh']);
  assert.equal(status.currentContext.source,'bili');
  assert.equal(status.currentCompression.state,'available');
  assert.doesNotMatch(JSON.stringify(status),/synthetic tool directory/);

  const changed = {...typed,parameters:{...typed.parameters,required:['input','other']}};
  for (const declarations of [
    [update], [update,initial], [catalog('partial',[typed]),catalog('other',[wait])],
    [initial,catalog('different',[changed])], [initial,catalog('custom',[exec])],
    [initial,catalog('duplicate',[typed,typed])], [initial,catalog('wait-only',[wait])],
    [initial,{...update,tools:[typed]}], [initial,catalog('nested',[{...typed,namespace:'other'}])],
  ]) {
    const rejected = await send(host,{...body,input:[...declarations,...body.input.slice(1)]});
    assert.equal(rejected.action,'allow');
    const current = await inspect();
    assert.equal(current.currentCompression.reason,'no-gateway');
    assert.equal(current.currentContext.source,'request-input');
    assert.equal(current.currentContext.percent,undefined);
  }
});

test('Codex developer tool catalog reaches a native nudge and applies a namespaced exec summary',async t=>{
  const host=await fixture(t)();
  let body, offer;
  for (const n of [2,80,140,200,300,356]) {
    body=catalogRequest(n);
    const v=await send(host,body);
    assert.equal(v.action,'transform');
    assert.equal(v.request.tools,undefined);
    assert.deepEqual(v.request.input.filter(i=>i.type==='additional_tools'),[preamble]);
    assert.match(JSON.stringify(v.request.input),/Keep the original developer instructions/);
    assert.match(JSON.stringify(v.request.input),/functions\.exec with text\(await tools\.mcp__cindy__ghost_call/);
    const s=await status(host);
    if(s.nudgeOutcome==='injected' && s.ranges.length) { offer=s.ranges[0]; break; }
  }
  assert.ok(offer);
  const summary='SYNTHETIC_CATALOG_SUMMARY: Older records have been reviewed and the recent exchange remains active.';
  const content=JSON.stringify([{startId:offer.startRef,endId:offer.endRef,summary}]);
  const target={ghost_id:'billion-candy',namespace:'local',tool:'compress',args:{content}};
  const [reply]=await host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),
    args:{content,session_context:{session_id:'canonical'}}});
  assert.equal(reply.result.status,'pending');
  const call={type:'custom_tool_call',namespace:'functions',name:'exec',call_id:'call_summary',
    input:'text(await tools.mcp__cindy__ghost_call('+JSON.stringify(target)+'));',status:'completed'};
  const other={...call,call_id:'call_other',input:'text("synthetic")'};
  const next={...body,input:[...body.input,...[call,other].flatMap(item=>[
    item,{type:'custom_tool_call_output',call_id:item.call_id,output:'synthetic'}])]};
  const original=JSON.stringify(next);
  const folded=await send(host,next);
  assert.equal(folded.action,'transform');
  assert.equal(JSON.stringify(next),original);
  assert.deepEqual(folded.request.input.filter(i=>i.type==='additional_tools'),[preamble]);
  assert.deepEqual(folded.request.input.filter(i=>i.type==='custom_tool_call'),[call,other]);
  assert.ok(folded.request.input.some(i=>i.type==='message' && JSON.stringify(i).includes(summary)));
  assert.ok(folded.request.input.length<next.input.length);
  const stats=await status(host);
  assert.equal(stats.stages.submitted,1);
  assert.equal(stats.stages.applied,1);
  assert.equal(stats.blocks,1);
});

test('Codex ignores untrusted, mixed and ambiguous catalog entries',async t=>{
  const host=await fixture(t)();
  const body=catalogRequest(2);
  const nested=preamble.tools[0];
  for (const item of [{...preamble,role:'user'},{...preamble,type:'message'},
      {...preamble,tools:[{...nested,name:'other'}]}, {...preamble,tools:[nested,nested]},
      {...preamble,tools:[{...nested,tools:[exec]},wait]}, {...preamble,tools:[{...nested,tools:[exec,wait,wait]}]}]) {
    assert.equal((await send(host,{...body,input:[item,...body.input.slice(1)]})).action,'allow');
  }
  assert.equal((await send(host,{...body,tools})).action,'allow');
  assert.equal((await send(host,body,'pi')).action,'allow');
  assert.equal((await status(host)).transforms,0);
});
