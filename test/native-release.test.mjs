import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {createHost,startWorker,payloadEvent} from './harness.mjs';
import {compressionTuning,invokeGhost,piMcpTools,textConversation} from './fixtures.mjs';

test('formal package: native folding in main chats and individually selected tasks',async()=>{
  const directory=fs.mkdtempSync(path.join(tmpdir(),'billion-candy-test-'));
  fs.mkdirSync(path.join(directory,'config/billion-candy'),{recursive:true});
  fs.writeFileSync(path.join(directory,'config/billion-candy/compress.jsonc'),'// Compression only\n'+JSON.stringify(compressionTuning));
  const env={PATH:process.env.PATH,HOME:directory,XDG_CONFIG_HOME:path.join(directory,'config'),BILLION_CANDY_TEST_ROOT:path.join(directory,'data')};
  let worker=startWorker(env);
  const resolveSession=id=>id==='canonical'?{kind:'bot',id:'synthetic-bot',label:'Synthetic Companion'}:id==='unknown'?undefined:{kind:'task',id};
  const host=createHost({worker,kv:{legacyPreference:'preserved'},resolveSession,contextStatus:true});
  const selectedTasks=new Set(['selected-task']);
  // Mirror Cindy's dispatch boundary: an unselected task's body never reaches the plugin.
  const sendTask=async(id,request)=>selectedTasks.has(id)
    ? (await host.emit(payloadEvent(id,request,{deadlineMs:5000})))[0]
    : {action:'allow',request};
  const raw=textConversation(35);
  raw.tools=[{name:'cindy_mcp_call_tool',input_schema:{type:'object',properties:{server:{type:'string'},tool:{type:'string'},args:{type:'object'}}}},{name:'cindy_mcp_list_tools',input_schema:{type:'object'}}];
  const original=JSON.stringify(raw);
  const startTurn = (sessionId='canonical') => ({ type:'event', name:'did-turn-start', data:{sessionId} });
  const endTurn = (usage, sessionId='canonical', dropped=0) => ({
    type:'event', name:'did-turn-end', data:{sessionId,usage}, dropped,
  });
  const readUsage = async (host, sessionId='canonical') => {
    const [reply] = await host.emit({
      type:'tool-call', tool:'read_turn_usage', callId:randomUUID(), args:{session_context:{session_id:sessionId}},
    });
    return JSON.parse(reply.result.content[0].text);
  };
  try{
    await host.emit({type:'ui-consumers',consumers:['canonical','ordinary-task','unknown']
      .map(sessionId=>({id:'bili-context',sessionId}))});
    await new Promise(setImmediate);
    assert.equal(host.contributions.get('canonical').title,'上下文 —');
    assert.equal(host.contributions.get('ordinary-task').visible,false);
    assert.equal(host.contributions.get('unknown').visible,false);
    assert.deepEqual(await readUsage(host),{});
    assert.equal(host.nodeCalls.length,0);
    assert.equal((await host.emit(payloadEvent('unknown',raw)))[0].action,'allow');assert.equal(host.nodeCalls.length,0);
    await host.emit(startTurn());
    const first=(await host.emit(payloadEvent('canonical',raw,{deadlineMs:5000})))[0];assert.equal(first.action,'transform');
    assert.equal(host.kv.legacyPreference,'preserved');assert.match(host.kv._nativeOwnerKey,/^[a-f0-9-]{36}$/);
    const refs=JSON.stringify(first.request).match(/m\d{5,}/g);assert(refs?.length);
    // Use the actual native offer from the real prepared body.
    const prepared=host.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result;
    const range=prepared.ranges[0];
    assert(range,'Native range not offered');
    assert(prepared.context.windowTokens>0);
    assert(prepared.context.windowLimit>0);
    assert.equal(prepared.context.compressedTokens,0);
    assert.deepEqual(prepared.context.recentFolds,[]);
    const initialStatus=host.contributions.get('canonical');
    assert.equal(initialStatus.visible,true);
    assert.match(initialStatus.title,/^上下文 \d+%$/);
    const initialContext = (await readUsage(host)).context;
    assert.equal(initialContext.used, prepared.context.windowTokens);
    assert.equal(initialContext.limit, prepared.context.windowLimit);
    assert.equal(initialContext.compressed, 0);
    const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'FORMAL_NATIVE_SUMMARY: Artificial modules were reviewed and their generated checks completed. Preserve the latest exchange and continue.'}]);
    const before=host.nodeCalls.length;
    const pending=(await host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'canonical'}}}))[0];
    assert.equal(pending.result.status,'pending');assert.equal(host.nodeCalls.length,before);
    assert.equal(host.contributions.get('canonical'),initialStatus);
    const next=structuredClone(raw);next.messages.push({role:'user',content:'Continue the synthetic task'});
    const folded=(await host.emit(payloadEvent('canonical',next,{deadlineMs:5000})))[0];assert.equal(folded.action,'transform');
    assert(JSON.stringify(folded.request).includes('FORMAL_NATIVE_SUMMARY'));assert(!JSON.stringify(folded.request).includes(raw.messages[1].content));
    assert.equal(JSON.stringify(raw),original);assert.equal(host.summaries.length,0);
    const foldedReply=host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
    const foldedContext=foldedReply.context;
    assert(foldedContext.compressedTokens>0);
    assert(foldedContext.windowTokens<prepared.context.windowTokens);
    assert.equal(foldedContext.foldCount,1);
    assert.equal(foldedContext.recentFolds.length,1);
    const [fold]=foldedContext.recentFolds;
    assert(fold.at>0);
    assert(fold.originalTokens>fold.summaryTokens && fold.summaryTokens>0);
    const liveOverview=(await host.fromSettings({type:'native-overview',reqId:'live-overview'}))[0];
    assert.equal(liveOverview.ok,true);
    assert.equal(liveOverview.overview.sessions,1);
    assert.equal(liveOverview.overview.live,1);
    assert.equal(liveOverview.overview.requests,2);
    assert.equal(liveOverview.overview.foldsTotal,1);
    assert.equal(liveOverview.overview.hasFoldData,false);
    assert.equal(liveOverview.overview.hitPct,null);
    assert(!JSON.stringify(liveOverview).includes('FORMAL_NATIVE_SUMMARY'));
    const foldedStatus=host.contributions.get('canonical');
    const foldedMetrics = (await readUsage(host)).context;
    assert.equal(foldedStatus.title, `上下文 ${foldedMetrics.percent}%`);
    assert.equal(foldedMetrics.processingMs, prepared.processingMs + foldedReply.processingMs);
    assert.equal(foldedMetrics.compressed, foldedContext.compressedTokens);
    assert.deepEqual(foldedMetrics.recentFolds, [fold]);
    const usage={inputTokens:12000,outputTokens:450,cacheReadTokens:8000,cacheCreationTokens:200};
    await host.emit(endTurn(usage,'another-chat'));
    assert.equal(host.contributions.get('canonical'),foldedStatus);
    await host.emit(endTurn(usage));
    assert.equal(host.usageContributions.get('canonical').title,'20.7K tok · 缓存命中率 39.6%');
    const measuredTurn = {input:12000,output:450,cached:8000,created:200,total:20650,hitPct:100*8000/20200};
    assert.deepEqual((await readUsage(host)).turn,measuredTurn);
    assert.deepEqual((await readUsage(host)).history,{ ...measuredTurn, turns: 1, cacheTurns: 1 });
    await host.emit(endTurn(usage));
    assert.equal((await readUsage(host)).history.turns,1);
    assert.deepEqual(await readUsage(host,'another-chat'),{});
    await host.emit(startTurn());
    assert.equal((await readUsage(host)).context?.processingMs,undefined);
    await host.emit({type:'ui-consumers',consumers:[{id:'bili-context',sessionId:'canonical'},{id:'bili-context',sessionId:'another-chat'},{id:'bili-context',sessionId:'selected-task'}]});
    assert.equal(host.contributions.get('another-chat').visible,false);

    const taskView=await sendTask('selected-task',raw);
    assert.equal(taskView.action,'transform');
    assert(!JSON.stringify(taskView.request).includes('FORMAL_NATIVE_SUMMARY'));
    assert.equal(host.contributions.get('selected-task').visible,false);
    const taskRange=host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result.ranges[0];
    assert(taskRange,'Native range not offered in selected task');
    const taskContent=JSON.stringify([{startId:taskRange.startRef,endId:taskRange.endRef,
      summary:'TASK_NATIVE_SUMMARY: Synthetic project records were reviewed. Keep the latest exchange and continue.'}]);
    const compressTask=id=>host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content:taskContent,session_context:{session_id:id}}});
    assert.equal((await compressTask('unselected-task'))[0].result.status,'unavailable');
    assert.equal((await compressTask('selected-task'))[0].result.status,'pending');
    const taskFold=await sendTask('selected-task',next);
    assert.equal(taskFold.action,'transform');
    assert(JSON.stringify(taskFold.request).includes('TASK_NATIVE_SUMMARY'));
    assert(!JSON.stringify(taskFold.request).includes(raw.messages[1].content));
    assert.equal(JSON.stringify(raw),original);
    const beforeDisabled=host.nodeCalls.length;
    selectedTasks.delete('selected-task');
    assert.equal((await sendTask('selected-task',next)).request,next);
    assert.equal((await sendTask('unselected-task',next)).request,next);
    assert.equal(host.nodeCalls.length,beforeDisabled);
    const dashboard=(await host.fromSettings({type:'dashboard',reqId:'dashboard'}))[0];
    assert.deepEqual(Array.from(dashboard.sessions, item=>item.id),['selected-task','canonical']);
    assert.equal(dashboard.sessions[1].context.foldCount,1);
    assert.equal(dashboard.stats.transforms,4);
    assert.equal(dashboard.stats.stages.submitted,2);
    assert.equal(dashboard.stats.stages.applied,2);
    assert.equal(dashboard.stats.inputTokens,12000);
    assert.equal(dashboard.stats.cacheReadTokens,8000);
    assert.equal(dashboard.protocols[0].requests,4);
    assert.equal(dashboard.protocols[0].folds,2);
    assert(dashboard.stats.recentRecovered>0);
    assert.equal(dashboard.sessions[1].usage.outputTokens,450);
    assert(dashboard.events.some(event=>event.state==='folded' && event.sessionId==='canonical'));
    assert(!JSON.stringify(dashboard).includes('FORMAL_NATIVE_SUMMARY'));
    assert(!JSON.stringify(dashboard).includes(raw.messages[1].content));
    assert(host.nodeCalls.slice(beforeDisabled).every(call=>call.method==='runtime/activity'));
    // A new worker and browser instance must restore only this owner's lineage.
    await worker.stop();worker=startWorker(env);
    const restored=createHost({worker,kv:host.kv,resolveSession,contextStatus:true,modelCatalog:[
      {id:'synthetic',agent:'codex',providerId:'fixture-a',contextWindow:272000},
      {id:'synthetic',agent:'codex',providerId:'fixture-b',contextWindow:270000},
    ]});
    const savedDashboard=(await restored.fromSettings({type:'dashboard',reqId:'saved'}))[0];
    assert.deepEqual(JSON.parse(JSON.stringify(savedDashboard.stats.stages)),JSON.parse(JSON.stringify(dashboard.stats.stages)));
    assert.equal(savedDashboard.stats.inputTokens,12000);
    assert.equal(savedDashboard.stats.requests,dashboard.stats.requests);
    assert.equal(JSON.stringify(savedDashboard.events),JSON.stringify(dashboard.events));
    assert.equal(JSON.stringify(savedDashboard.sessions),JSON.stringify(dashboard.sessions));
    const restoredUsage = await readUsage(restored);
    assert.equal(restoredUsage.turn,undefined);
    assert.deepEqual(restoredUsage.history,{ ...measuredTurn, turns: 1, cacheTurns: 1 });
    assert(!restored.nodeCalls.some(call => call.method === 'runtime/open'));
    const diskOverview=(await restored.fromSettings({type:'native-overview',reqId:'disk-overview'}))[0];
    assert.equal(diskOverview.ok,true);
    assert.equal(diskOverview.overview.sessions,2);
    assert.equal(diskOverview.overview.live,0);
    assert.equal(diskOverview.overview.requests,4);
    assert.equal(diskOverview.overview.foldsTotal,2);
    const history = (await restored.fromSettings({type:'native-sessions',reqId:'history',query:{state:'history'}}))[0];
    assert.equal(history.ok,true);
    assert.equal(history.result.total,2);
    const companion = history.result.sessions.find(session=>session.label==='Synthetic Companion');
    assert(companion);
    assert.equal(companion.live,false);
    assert.equal(companion.requests,2);
    assert.equal(companion.id,foldedReply.nativeSessionId);
    const byName = (await restored.fromSettings({type:'native-sessions',reqId:'by-name',query:{q:'Synthetic Companion'}}))[0];
    assert.equal(byName.result.total,1);
    const detail = (await restored.fromSettings({type:'native-session-detail',reqId:'history-detail',id:companion.id}))[0];
    assert.equal(detail.ok,true);
    assert.equal(detail.result.id,companion.id);
    assert.equal(detail.result.compressionBlocks.length,1);
    assert(detail.result.compressionBlocks[0].compressedTokens>detail.result.compressionBlocks[0].summaryTokens);
    assert(!JSON.stringify(detail).includes('FORMAL_NATIVE_SUMMARY'));
    assert(!JSON.stringify(detail).includes(raw.messages[1].content));
    const again=(await restored.emit(payloadEvent('canonical',next,{deadlineMs:5000})))[0];assert.equal(again.action,'transform');assert(JSON.stringify(again.request).includes('FORMAL_NATIVE_SUMMARY'));
    const restoredContext=restored.nodeReplies.find(r=>r.method==='bridge/prepare').reply.result.context;
    assert.equal(restoredContext.compressedTokens,foldedContext.compressedTokens);
    assert.deepEqual(restoredContext.recentFolds,foldedContext.recentFolds);
    assert.equal(restored.contributions.get('canonical').visible,true);
    await restored.emit(endTurn(usage));
    assert.doesNotMatch(restored.contributions.get('canonical').title,/本轮/);
    await restored.emit(startTurn());
    assert(!JSON.stringify(again.request).includes('TASK_NATIVE_SUMMARY'));
    const reenabled=(await restored.emit(payloadEvent('selected-task',next,{deadlineMs:5000})))[0];
    assert.equal(reenabled.action,'transform');assert(JSON.stringify(reenabled.request).includes('TASK_NATIVE_SUMMARY'));
    const edited=structuredClone(next);edited.messages[0].content+=' HISTORICAL_REVISION';
    const rebuilt=(await restored.emit(payloadEvent('canonical',edited,{deadlineMs:5000})))[0];assert.equal(rebuilt.action,'transform');assert(!JSON.stringify(rebuilt.request).includes('FORMAL_NATIVE_SUMMARY'));
    assert.equal((await readUsage(restored)).context.compressed,0);
    assert.deepEqual((await readUsage(restored)).context.recentFolds,[]);
    await restored.emit(endTurn(usage,'canonical',1));
    assert.equal((await readUsage(restored)).context?.processingMs,undefined);
    assert.equal((await readUsage(restored)).history.turns,1);
    // Other protocols really enter the native decoder, but never masquerade as folding.
    const responses={model:'synthetic',input:[{role:'user',content:[{type:'input_text',text:'Synthetic Responses receipt'}]}]};
    const originalResponses=JSON.stringify(responses);
    await restored.emit(startTurn());
    const responsesEvent=payloadEvent('canonical',responses,{deadlineMs:5000});
    responsesEvent.data.route={agentKind:'codex',providerId:'fixture-a',model:'synthetic'};
    assert.equal((await restored.emit(responsesEvent))[0].action,'allow');
    await new Promise(setImmediate);
    assert.equal(JSON.stringify(responses),originalResponses);
    const fallback=(await readUsage(restored)).context;
    assert.equal(fallback.limit,undefined);
    assert.equal(fallback.source,'request-input');
    assert.ok(fallback.used>0);
    assert.equal(fallback.percent,undefined);
    assert.match(restored.contributions.get('canonical').title,/^上下文 ≈[1-9]\d* tok$/);
    assert.match(restored.usageContributions.get('canonical').title,/^请求输入估算 ≈[1-9]\d* tok$/);
    await restored.emit(endTurn({ inputTokens:500, outputTokens:20 }));
    assert.deepEqual((await readUsage(restored)).turn,{input:500,output:20});
    assert.deepEqual((await readUsage(restored)).history,{
      input:12500,output:470,cached:8000,created:200,turns:2,cacheTurns:1,hitPct:measuredTurn.hitPct,
    });
    assert.equal(restored.usageContributions.get('canonical').title,'Token 用量');
    await restored.emit(startTurn());
    assert.equal(restored.contributions.get('canonical').title,'上下文 —');
    await restored.emit(endTurn(usage));
    assert.equal((await readUsage(restored)).history.turns,2);
    await restored.emit(startTurn());
    assert.equal((await restored.emit(responsesEvent))[0].action,'allow');
    await restored.emit(endTurn({inputTokens:2000,outputTokens:30,cacheReadTokens:8000}));
    assert.deepEqual((await readUsage(restored)).history,{
      input:14500,output:500,cached:16000,created:200,turns:3,cacheTurns:2,hitPct:100*16000/30200,
    });
    const changedModel=payloadEvent('canonical',responses,{deadlineMs:5000});
    changedModel.data.route={agentKind:'codex',providerId:'fixture-a',model:'unlisted'};
    assert.equal((await restored.emit(changedModel))[0].action,'allow');
    await new Promise(setImmediate);
    assert.equal((await readUsage(restored)).context.limit,undefined);
    const status=(await restored.fromSettings({type:'status',reqId:'status'}))[0].stats;
    assert.equal(status.format,'responses');assert.equal(status.state,'received');

    const withImage = structuredClone(raw);
    const last = withImage.messages.at(-1);
    last.content = [
      {type:'text',text:last.content},
      {type:'image',source:{type:'base64',media_type:'image/png',
        data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII='}},
    ];
    for (const [id, body] of [['text-only', raw], ['with-image', withImage]]) {
      const [verdict] = await restored.emit(payloadEvent(id, body, {deadlineMs:5000}));
      assert.equal(verdict.action,'transform');
    }
    const [textReply, imageReply] = restored.nodeReplies.filter(r=>r.method==='bridge/prepare')
      .slice(-2).map(r=>r.reply.result);
    assert(imageReply.context.windowTokens > textReply.context.windowTokens);
    const imageDetail = (await restored.fromSettings({
      type:'native-session-detail', reqId:'image-detail', id:imageReply.nativeSessionId,
    }))[0].result;
    assert.equal(imageDetail.context.tokens,imageReply.context.windowTokens);
  }finally{await worker.stop();fs.rmSync(directory,{recursive:true,force:true});}
});

const instances = [
  { instanceId: '_ns__local__billion-candy', wireTarget: /namespace"?:"local"/, historyNamespace: false },
  { instanceId: '_root__billion-candy', wireTarget: /namespace"?:null/, historyNamespace: 'local' },
];
const assertWireTarget = (history, expected) => assert.match(JSON.stringify(history).replaceAll('\\', ''), expected);

for (const {instanceId, wireTarget, historyNamespace} of instances) {
  test(`${instanceId}: Anthropic preserves historical Cindy calls while targeting the running instance`, async t => {
    const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-anthropic-'));
    const config = path.join(directory, 'config');
    fs.mkdirSync(path.join(config, 'billion-candy'), { recursive: true });
    fs.writeFileSync(path.join(config, 'billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
    const worker = startWorker({ PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: config,
      BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
    t.after(async () => { await worker.stop(); fs.rmSync(directory, { recursive: true, force: true }); });
    const gateway = 'mcp__cindy__ghost_call';
    const request = { ...textConversation(), tools: [{ name: gateway, input_schema: {
      type: 'object', properties: { ghost_id: { type: 'string' }, tool: { type: 'string' } },
    } }] };
    const host = createHost({worker,instanceId,resolveSession:id=>({kind:'task',id})});
    const send = async body => (await host.emit(payloadEvent('anthropic-task',body,{deadlineMs:5000})))[0];
    const first = await send(request);
    assert.equal(first.action,'transform');
    assertWireTarget(first.request.system,wireTarget);
    const [range] = host.nodeReplies.at(-1).reply.result.ranges;
    const content = JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'NAMESPACE_FOLD checks passed.'}]);
    await host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:'anthropic-task'}}});
    const historical = {type:'tool_use',id:'toolu_history',name:gateway,input:invokeGhost(content,false,historyNamespace)};
    const folded = await send({...request,messages:[...request.messages,
      {role:'assistant',content:[historical]},
      {role:'user',content:[{type:'tool_result',tool_use_id:historical.id,content:'Pending'}]},
    ]});
    assert.equal(folded.action,'transform');
    assert.match(JSON.stringify(folded.request.messages),/NAMESPACE_FOLD/);
    assert.deepEqual(folded.request.messages.flatMap(message=>message.content).find(part=>part?.id===historical.id),historical);
  });
}

for (const {instanceId, wireTarget, historyNamespace} of instances)
for (const { namespace, pi, grok, exec } of [{}, { namespace: 'mcp__cindy' }, { pi: true }, { grok: true }, { exec: true }]) test(`${instanceId}: Responses folds ${grok ? 'Grok' : pi ? 'Pi' : 'Codex'} history with ${exec ? 'exec' : namespace ? 'a namespaced gateway' : 'a flat gateway'}`, async () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-responses-'));
  const config = path.join(directory, 'config');
  fs.mkdirSync(path.join(config, 'billion-candy'), { recursive: true });
  fs.writeFileSync(path.join(config, 'billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
  const worker = startWorker({ PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: config,
    BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
  const host = createHost({ worker, instanceId, resolveSession: () => ({ kind: 'bot', id: 'codex-bot' }) });
  const { model, messages } = textConversation(35);
  const gateway = exec ? 'exec' : grok ? 'use_tool' : pi ? 'cindy_mcp_call_tool' : namespace ? 'ghost_call' : 'mcp__cindy__ghost_call';
  const gatewayTool = { type: 'function', name: gateway, parameters: { type: 'object', properties: {
    ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' },
  } } };
  const grokTools = [
    { type: 'function', name: 'search_tool', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
    { type: 'function', name: 'use_tool', parameters: { type: 'object', properties: { tool_name: { type: 'string' }, tool_input: { type: 'object' } } } },
  ];
  const execTools = [
    { type: 'function', name: 'exec', parameters: { type: 'object', properties: { input: { type: 'string' } } } },
    { type: 'function', name: 'wait', parameters: { type: 'object' } },
  ];
  const tools = [
    ...(exec ? execTools : grok ? grokTools : pi ? piMcpTools.map(tool => ({ ...tool, type: 'function' })) : [namespace ? { type: 'namespace', name: namespace, tools: [gatewayTool] } : gatewayTool]),
    { type: 'function', name: 'fixture_tool', parameters: { type: 'object' } },
  ];
  const request = { ...(exec ? { type: 'response.create' } : { stream: true }), model,
    instructions: 'Keep these fixture instructions.', tools, store: false,
    input: messages.map(({ role, content }) => ({ type: 'message', role, content: [{
      type: role === 'assistant' ? 'output_text' : 'input_text', text: content,
    }] })) };
  const send = async (body, { harnessId = '_root__grok-acp:grok' } = {}) => {
    const event = payloadEvent('codex-main', body, { deadlineMs: 5000 });
    event.data.route = { agentKind: grok ? 'acp' : pi ? 'pi' : 'codex', ...(grok && { harnessId }), model, providerId: 'fixture' };
    return (await host.emit(event))[0];
  };
  try {
    assert.equal((await send({ ...request, previous_response_id: 'resp_fixture' })).action, 'allow');
    assert.equal((await send({ ...request, previous_response_id: 'resp_fixture', input: undefined })).action, 'allow');
    assert.equal(host.nodeCalls.length, 0);
    if (grok) assert.equal((await send(request, { harnessId: 'fixture:unknown' })).action, 'allow');
    const first = await send(request);
    assert.equal(first.action, 'transform');
    assert.deepEqual(first.request.tools, tools);
    assert.equal(first.request.store, false);
    assert.equal(first.request.stream, request.stream);
    assert.match(JSON.stringify(first.request.input), /Keep these fixture instructions/);
    assert.match(JSON.stringify(first.request.input), /Cindy transport/);
    assertWireTarget(first.request.input,wireTarget);
    const prepared = host.nodeReplies.filter(r => r.method === 'bridge/prepare').at(-1).reply.result;
    const range = prepared.ranges[0];
    assert(range, 'Native Responses compression range not offered');
    const content = JSON.stringify([{ startId: range.startRef, endId: range.endRef, summary: 'RESPONSES_NATIVE_FOLD: Earlier synthetic work was completed and verified.' }]);
    const pending = (await host.emit({ type: 'tool-call', tool: 'compress', callId: randomUUID(),
      args: { content, session_context: { session_id: 'codex-main' } } }))[0];
    assert.equal(pending.result.status, 'pending');
    if (grok) assert.equal((await send({ ...request, tools: [] })).action, 'allow');
    const target = invokeGhost(content, pi, historyNamespace);
    const args = exec ? { input: `text(await tools.mcp__cindy__ghost_call(${JSON.stringify(target)}));` }
      : grok ? { tool_name: 'cindy__ghost_call', tool_input: target } : target;
    const other = { type: 'function_call', name: 'exec', call_id: 'call_other', arguments: JSON.stringify({input:'text("other fixture")'}) };
    const output = { type: 'function_call_output', call_id: 'call_fixture', output: JSON.stringify(pending.result) };
    if (exec) {
      const workerCalls = host.nodeCalls.length;
      const warmup = await send({ ...request, generate: false, input: [] });
      assert.equal(warmup.action, 'allow');
      assert.equal(host.nodeCalls.length, workerCalls);
    }
    const beforeDelta = host.nodeCalls.length;
    for (const continuation of [{ previous_response_id: 'resp_fixture' }, { conversation: 'conv_fixture' }]) {
      const delta = { ...request, ...continuation, input: [output] };
      const originalDelta = JSON.stringify(delta);
      const decision = await send(delta);
      assert.equal(decision.action, 'allow');
      assert.equal(decision.request, undefined);
      assert.equal(JSON.stringify(delta), originalDelta);
    }
    assert.equal(host.nodeCalls.length, beforeDelta);
    const folded = await send({ ...request, input: [...request.input,
      ...(exec ? [other, { type: 'function_call_output', call_id: other.call_id, output:'other fixture' }] : []),
      { type: 'function_call', name: gateway, ...(namespace && { namespace }), call_id: 'call_fixture', arguments: JSON.stringify(args) },
      output,
    ] });
    assert.equal(folded.action, 'transform');
    if (exec) assert.equal(folded.request.type, 'response.create');
    assert.match(JSON.stringify(folded.request.input), /RESPONSES_NATIVE_FOLD/);
    assert(!JSON.stringify(folded.request.input).includes(messages[1].content));
    const call = folded.request.input.find(item => item.type === 'function_call' && item.call_id === 'call_fixture');
    assert.equal(call?.name, gateway);
    assert.equal(call?.namespace, namespace);
    assert.deepEqual(JSON.parse(call.arguments), args);
    if (exec) assert.deepEqual(folded.request.input.find(item => item.call_id === other.call_id && item.type==='function_call'), other);
    assert(folded.request.input.some(item => item.type === 'function_call_output' && item.call_id === call.call_id));
    assert.equal(request.input.length, messages.length);
    assert.equal(host.summaries.length, 0);
  } finally {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Claude ToolSearch can offer compression before the Cindy gateway is loaded', async () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-claude-deferred-'));
  const config = path.join(directory, 'config');
  fs.mkdirSync(path.join(config, 'billion-candy'), { recursive: true });
  fs.writeFileSync(path.join(config, 'billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
  const worker = startWorker({ PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: config,
    BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
  const host = createHost({ worker, resolveSession: () => ({ kind: 'bot', id: 'claude-bot' }) });
  const body = textConversation();
  const inventory = { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nThe following deferred tools are now available via ToolSearch.\n\nmcp__cindy__ghost_call\n</system-reminder>' }] };
  const search = { name: 'ToolSearch', input_schema: { type: 'object', properties: { query: { type: 'string' } } } };
  const request = { ...body, tools: [search], messages: [inventory, ...body.messages] };
  const send = async (request, agentKind = 'claude-code') => {
    const event = payloadEvent('claude-main', request, { deadlineMs: 5000 });
    event.data.route = { agentKind, model: body.model, providerId: 'fixture' };
    return (await host.emit(event))[0];
  };
  try {
    assert.equal((await send(request, 'pi')).action, 'allow');
    assert.equal((await send({ ...body, tools: [search] })).action, 'allow');
    const first = await send(request);
    assert.equal(first.action, 'transform');
    assert.match(JSON.stringify(first.request.system), /select:mcp__cindy__ghost_call/);
    assert.deepEqual(first.request.tools, [search]);
    assert.match(JSON.stringify(first.request.messages), /The following deferred tools are now available via ToolSearch/);
  } finally {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

for (const {instanceId, wireTarget, historyNamespace} of instances)
for (const pi of [false, true]) test(`${instanceId}: ${pi ? 'Pi' : 'Managed ACP'} companions fold OpenAI Chat histories with an authorized gateway`, async () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-acp-chat-'));
  const config = path.join(directory, 'config');
  fs.mkdirSync(path.join(config, 'billion-candy'), { recursive: true });
  fs.writeFileSync(path.join(config, 'billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
  const worker = startWorker({ PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: config,
    BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
  const host = createHost({ worker, instanceId, resolveSession: () => ({ kind: 'bot', id: 'acp-bot' }) });
  const { model, messages } = textConversation();
  const gateway = pi ? 'cindy_mcp_call_tool' : 'mcp__cindy__ghost_call';
  const declarations = pi ? piMcpTools : [{ name: gateway, parameters: { type: 'object',
    properties: { ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' } } } }];
  const tools = declarations.map(fn => ({ type: 'function', function: fn }));
  const request = { model, messages, tools, stream: true };
  const send = async body => {
    const event = payloadEvent('acp-main', body, { deadlineMs: 5000 });
    event.data.route = { agentKind: pi ? 'pi' : 'acp', harnessId: 'fixture:engine', model, providerId: 'fixture' };
    return (await host.emit(event))[0];
  };
  try {
    const first = await send(request);
    assert.equal(first.action, 'transform');
    assert.match(JSON.stringify(first.request.messages), /Cindy transport/);
    assertWireTarget(first.request.messages,wireTarget);
    assert.deepEqual(first.request.tools, tools);
    const prepared = host.nodeReplies.filter(r => r.method === 'bridge/prepare').at(-1).reply.result;
    const range = prepared.ranges[0];
    assert(range, 'Native Chat compression range not offered');
    const content = JSON.stringify([{ startId: range.startRef, endId: range.endRef, summary: 'CHAT_NATIVE_FOLD: Earlier synthetic changes were checked and verified.' }]);
    const pending = (await host.emit({ type: 'tool-call', tool: 'compress', callId: randomUUID(),
      args: { content, session_context: { session_id: 'acp-main' } } }))[0];
    assert.equal(pending.result.status, 'pending');
    const folded = await send({ ...request, messages: [...messages,
      { role: 'assistant', content: null, tool_calls: [{ id: 'chat_fixture', type: 'function',
        function: { name: gateway, arguments: JSON.stringify(invokeGhost(content, pi, historyNamespace)) } }] },
      { role: 'tool', tool_call_id: 'chat_fixture', content: JSON.stringify(pending.result) },
    ] });
    assert.equal(folded.action, 'transform');
    assert.match(JSON.stringify(folded.request.messages), /CHAT_NATIVE_FOLD/);
    assert(!JSON.stringify(folded.request.messages).includes(messages[1].content));
    const call = folded.request.messages.flatMap(message => message.tool_calls ?? []).find(call => call.id === 'chat_fixture');
    assert.equal(call?.function.name, gateway);
    assert.deepEqual(JSON.parse(call.function.arguments), invokeGhost(content, pi, historyNamespace));
    assert(folded.request.messages.some(message => message.role === 'tool' && message.tool_call_id === 'chat_fixture'));
    assert.equal(host.summaries.length, 0);
  } finally {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

for (const {instanceId, wireTarget, historyNamespace} of instances)
for (const { withIds, pi, agy } of [{ withIds: false }, { withIds: true }, { withIds: true, pi: true }, { withIds: true, agy: true }]) {
  test(`${instanceId}: Gemini folds an authorized ${pi ? 'Pi SDK' : agy ? 'Antigravity lazy MCP' : 'ACP'} request with ${withIds ? 'explicit' : 'implicit'} tool pairing`, async () => {
    const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-acp-gemini-'));
    const config = path.join(directory, 'config');
    fs.mkdirSync(path.join(config, 'billion-candy'), { recursive: true });
    fs.writeFileSync(path.join(config, 'billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
    const worker = startWorker({ PATH: process.env.PATH, XDG_CONFIG_HOME: config,
      BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
    const host = createHost({ worker, instanceId, resolveSession: () => ({ kind: 'bot', id: 'gemini-bot' }) });
    const { messages } = textConversation();
    const model = 'gemini-fixture';
    const gateway = pi ? 'cindy_mcp_call_tool' : agy ? 'call_mcp_tool' : 'mcp_cindy_ghost_call';
    const tools = [{ functionDeclarations: pi ? piMcpTools.map(({name,parameters}) => ({name,parametersJsonSchema:parameters})) : [{ name: gateway, parametersJsonSchema: agy ? {
      type: 'object', required: ['ServerName', 'ToolName', 'Arguments'], properties: {
        ServerName: { type: 'string' }, ToolName: { type: 'string' }, Arguments: {},
      },
    } : {
      type: 'object', required: ['ghost_id', 'tool', 'toolSummary'], properties: {
        ghost_id: { type: 'string' }, namespace: { type: 'string' }, tool: { type: 'string' },
        args: { type: 'object' }, toolSummary: { type: 'string' },
      },
    } }] }];
    const generationConfig = { maxOutputTokens: 8192, thinkingConfig: { includeThoughts: true } };
    const systemInstruction = 'Keep the Gemini fixture instructions.';
    const contents = messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] }));
    const sdkConfig = { ...generationConfig, tools, systemInstruction, toolConfig: { functionCallingConfig: { mode: 'AUTO' } } };
    const request = pi ? { model, contents, config: sdkConfig }
      : { model, contents, tools, generationConfig, systemInstruction: { parts: [{ text: systemInstruction }] } };
    const send = async (body, harnessId = '_root__cindy-antigravity-acp:agy') => {
      const event = payloadEvent('gemini-main', body, { deadlineMs: 5000 });
      event.data.route = { agentKind: pi ? 'pi' : 'acp', harnessId, model, providerId: 'fixture' };
      return (await host.emit(event))[0];
    };
    try {
      assert.equal((await send(pi ? { ...request, config: { ...sdkConfig, cachedContent: 'cachedContents/fixture' } }
        : { ...request, cachedContent: 'cachedContents/fixture' })).action, 'allow');
      assert.equal((await send(pi ? { ...request, config: { ...sdkConfig, maxOutputTokens: 60 } }
        : { ...request, generationConfig: { maxOutputTokens: 60 } })).action, 'allow');
      if (agy) assert.equal((await send(request, 'fixture:other')).action, 'allow');
      const first = await send(request);
      assert.equal(first.action, 'transform');
      const system = pi ? first.request.config.systemInstruction : first.request.systemInstruction;
      assert.match(JSON.stringify(system), /Keep the Gemini fixture instructions/);
      assertWireTarget(system,wireTarget);
      assert.match(JSON.stringify(system), pi ? /cindy_mcp_list_tools/ : agy ? /call_mcp_tool.*ServerName/ : /toolSummary/);
      if (pi) {
        assert.deepEqual({ ...first.request.config, systemInstruction }, sdkConfig);
        assert.equal(first.request.tools, undefined);
      } else {
        assert.deepEqual(first.request.tools, tools);
        assert.deepEqual(first.request.generationConfig, generationConfig);
      }
      const preparation = host.nodeReplies.filter(r => r.method === 'bridge/prepare').at(-1).reply.result;
      const range = preparation.ranges[0];
      assert(range, 'Native Gemini compression range not offered');
      const content = JSON.stringify([{ startId: range.startRef, endId: range.endRef,
        summary: 'GEMINI_NATIVE_FOLD: Earlier synthetic work was completed and verified.' }]);
      const pending = (await host.emit({ type: 'tool-call', tool: 'compress', callId: randomUUID(),
        args: { content, session_context: { session_id: 'gemini-main' } } }))[0];
      assert.equal(pending.result.status, 'pending');
      const compressArgs = agy ? { ServerName: 'cindy', ToolName: 'ghost_call', Arguments: JSON.stringify(invokeGhost(content,null,historyNamespace)) }
        : { ...invokeGhost(content, pi,historyNamespace), ...(!pi && { toolSummary: 'Compact fixture context' }) };
      const otherCall = { name: gateway, ...(withIds && { id: 'gemini-other' }),
        args: agy ? { ...compressArgs, ServerName: 'another-server' }
          : { ghost_id: 'another-plugin', namespace: 'local', tool: 'report', toolSummary: 'Read fixture metadata' } };
      const otherResponse = { name: gateway, ...(withIds && { id: 'gemini-other' }), response: { output: 'fixture response' } };
      const after = await send({ ...request, contents: [...request.contents,
        { role: 'model', parts: [
          { functionCall: otherCall, thoughtSignature: 'signed-fixture-unrelated' },
          { functionCall: { name: gateway, ...(withIds && { id: 'gemini-fold' }), args: compressArgs } },
        ] },
        { role: 'user', parts: [
          { functionResponse: otherResponse },
          { functionResponse: { name: gateway, ...(withIds && { id: 'gemini-fold' }), response: { output: JSON.stringify(pending.result) } } },
        ] },
      ] });
      assert.equal(after.action, 'transform');
      assert.match(JSON.stringify(after.request.contents), /GEMINI_NATIVE_FOLD/);
      assert(!JSON.stringify(after.request.contents).includes(messages[1].content));
      const parts = after.request.contents.flatMap(item => item.parts);
      assert.deepEqual(parts.find(part => part.thoughtSignature === 'signed-fixture-unrelated')?.functionCall, otherCall);
      assert.deepEqual(parts.find(part => part.functionResponse?.response?.output === 'fixture response')?.functionResponse, otherResponse);
      const restored = parts.find(part => part.functionCall?.id === 'gemini-fold' ||
        (pi ? part.functionCall?.args?.args : part.functionCall?.args)?.tool === 'compress');
      if (restored) assert.deepEqual(restored.functionCall.args, compressArgs);
      assert(!parts.some(part => part.functionCall?.name === 'mcp__bili__compress' ||
        part.functionResponse?.name === 'mcp__bili__compress'));
      assert.equal(request.contents.length, messages.length);
      assert.equal(host.summaries.length, 0);
    } finally {
      await worker.stop();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('companion popovers use saved Cindy usage without a turn-end event', async () => {
  let now = Date.now();
  let recent;
  let older;
  let historyDenied = false;
  const message = (id, clientId, agentMeta) => ({
    id, sessionId:'canonical', clientId, role:agentMeta ? 'assistant' : 'user',
    createdAt:new Date(now).toISOString(), agentMeta, content:'private chat text stays in Cindy',
  });
  const first = message('s1','a1',{
    turnCompleted:true, replyToClientId:'u1',
    turnUsageDetails:{inputTokens:253,outputTokens:6,cacheReadTokens:96512,cacheCreateTokens:0,
      model:'synthetic',providerId:'test-provider',trace:{requests:1}},
  });
  const second = message('s2','a2',{
    turnCompleted:true, replyToClientId:'u2',
    turnUsageDetails:{inputTokens:800,outputTokens:400,cacheReadTokens:400,cacheCreateTokens:20,
      model:'synthetic',providerId:'test-provider',trace:{requests:2}},
  });
  recent = [first,message('r1','u1')];
  older = [first];
  const queries = [];
  const host = createHost({ contextStatus:true, now:()=>now,
    resolveSession:id=>id==='canonical'?{kind:'bot',id:'synthetic-bot'}:{kind:'task',id},
    modelCatalog:[{id:'synthetic',agent:'codex',providerId:'test-provider',contextWindow:500000}],
    async chatHistory(server, tool, args) {
      assert.equal(server,'cindy_helper');
      assert.equal(tool,'get_chat_history');
      assert.deepEqual(Array.from(args.session_ids),['canonical']);
      queries.push(args);
      if (historyDenied) return {isError:true,content:[{
        type:'text',text:JSON.stringify({ok:false,errorCode:'PERMISSION_DENIED'}),
      }]};
      const messages = args.roles.includes('user') ? recent
        : args.cursor ? older : [second, {...second, id:'dup', clientId:'duplicate'}];
      const nextCursor = !args.roles.includes('user') && !args.cursor ? 'older' : null;
      return {content:[{type:'text',text:JSON.stringify({ok:true,messages,nextCursor,sessions:{canonical:{agentKind:'codex'}}})}]};
    },
  });
  const read = async (view, sessionId='canonical') => {
    const [reply] = await host.emit({type:'tool-call',tool:'read_turn_usage',callId:randomUUID(),args:{
      view, session_context:{session_id:sessionId},
    }});
    assert(!JSON.stringify(reply).includes('private chat text'));
    return JSON.parse(reply.result.content[0].text);
  };
  await new Promise(setImmediate);
  assert.equal(queries.length,1,'mount only reads the recent page');
  assert.equal(host.usageContributions.get('canonical').visible,true,'saved usage appears before opening a popover');
  assert.deepEqual(await read('history','unrelated'),{});
  const settled = await read();
  assert.equal(settled.turn.total,96771);
  assert.equal(settled.turn.cached,96512);
  assert.equal(settled.turn.hitPct,100*96512/96765);
  assert.equal(host.usageContributions.get('canonical').title,'96.8K tok · 缓存命中率 99.7%');
  assert.deepEqual(settled.context,{used:96771,source:'last-request'});
  assert.equal(host.contributions.get('canonical').title,'上下文 ≈96.8K tok');
  assert.equal((await read('context')).compression.state,'waiting','saved history alone cannot diagnose hook delivery');
  recent = [second,message('r2','u2'),...recent];
  now += 3500;
  const history = await read('history');
  assert.equal(history.turn.total,1620);
  assert.equal(history.context,undefined);
  assert.deepEqual(history.history,{
    total:98391,turns:2,cacheTurns:2,input:1053,output:406,cached:96912,created:20,hitPct:100*96912/97985,
  });
  assert(queries.some(args=>args.cursor==='older'));
  const beforeEdit = queries.filter(args=>args.cursor==='older').length;
  older = [];
  now += 31000;
  const afterEdit = await read('history');
  assert.equal(afterEdit.turn.total,1620,'the newest reply is unchanged');
  assert.equal(afterEdit.history.turns,1);
  assert.equal(afterEdit.history.total,1620);
  assert.equal(queries.filter(args=>args.cursor==='older').length,beforeEdit+1);
  historyDenied = true;
  now += 3500;
  assert.deepEqual(await read('history'),{historyStatus:'denied'});
  assert.equal(host.usageContributions.get('canonical').visible,true);
  assert.equal(queries.filter(args=>args.cursor==='older').length,beforeEdit+1);
});

test('the native worker never opens the standalone Bili config or its credentials', async t => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-config-'));
  const configHome = path.join(directory, 'config');
  const legacyConfig = path.join(configHome, 'billion-context', 'billion-context.json');
  const credentialFile = `${legacyConfig}.summary-credentials.json`;
  const standaloneData = path.join(directory, '.local/share/billion-context');
  const standaloneState = path.join(standaloneData, 'sessions', 'legacy-session.json');
  const compressionFile = path.join(configHome, 'billion-candy', 'compress.jsonc');
  fs.mkdirSync(path.dirname(legacyConfig), { recursive: true });
  fs.mkdirSync(path.dirname(compressionFile), { recursive: true });
  fs.mkdirSync(path.dirname(standaloneState), { recursive: true });
  const withProvider = JSON.stringify({
    providers: { synthetic: { apiKey: 'synthetic-provider-credential' } },
    compress: { injectTool: false },
  });
  fs.writeFileSync(legacyConfig, withProvider);
  fs.writeFileSync(credentialFile, JSON.stringify({ synthetic: 'synthetic-summary-credential' }));
  fs.writeFileSync(standaloneState, '{"source":"standalone fixture"}');

  // A real file-access tripwire for the bundled worker and a conflicting
  // environment override to exercise isolation of the engine isolate.
  const guard = path.join(directory, 'guard.cjs');
  const attempts = path.join(directory, 'credential-config-opens');
  fs.writeFileSync(guard, `
    const fs = require('node:fs');
    const forbidden = new Set(${JSON.stringify([legacyConfig, credentialFile, standaloneData, standaloneState])});
    for (const method of ['openSync', 'readFileSync', 'readdirSync', 'writeFileSync']) {
      const original = fs[method];
      fs[method] = (file, ...args) => {
        if (forbidden.has(file)) {
          fs.appendFileSync(${JSON.stringify(attempts)}, method + '\\n');
          throw new Error('Attempt to access standalone Bili configuration');
        }
        return original(file, ...args);
      };
    }
  `);
  const dataRoot = path.join(directory, 'data');
  const ownerKey = randomUUID();
  const worker = startWorker({
    PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: configHome,
    BILLION_CANDY_TEST_ROOT: dataRoot, BILI_CONFIG_FILE: legacyConfig,
    OPENAI_API_KEY: 'synthetic-environment-credential', NODE_OPTIONS: `--require=${JSON.stringify(guard)}`,
  });
  t.after(async () => {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const open = () => worker.request('runtime/open', { ownerKey });

  for (const contents of [withProvider, '{"externalSummary":{"apiKey":"synthetic"}}', '{"preserveRecentMessages":{"apiKey":"synthetic"}}']) {
    fs.writeFileSync(compressionFile, contents);
    assert.equal((await open()).error?.code, -32603);
    assert.equal(fs.existsSync(path.join(dataRoot, ownerKey)), false);
  }
  fs.unlinkSync(compressionFile);

  fs.linkSync(legacyConfig, compressionFile);
  assert.equal((await open()).error?.code, -32603);
  fs.unlinkSync(compressionFile);
  if (process.platform !== 'win32') {
    fs.symlinkSync(legacyConfig, compressionFile);
    assert.equal((await open()).error?.code, -32603);
    fs.unlinkSync(compressionFile);
  }

  // Missing compression file uses defaults, even with both legacy files present.
  const opened = await open();
  assert.equal(opened.result?.ready, true, JSON.stringify(opened.error));
  assert.equal(fs.existsSync(attempts), false);
  assert.equal(fs.readFileSync(standaloneState,'utf8'),'{"source":"standalone fixture"}');
  const isolated = JSON.parse(fs.readFileSync(path.join(dataRoot, ownerKey, 'native-config.json'), 'utf8'));
  assert.deepEqual(isolated, {
    compress: {}, providers: {}, storage: { unified: 'legacy', sqliteAutoDownload: false },
  });
});
