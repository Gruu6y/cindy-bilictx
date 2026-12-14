import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHost, payloadEvent } from './harness.mjs';

const bot = { kind:'bot', id:'fixture-bot' };
const sessionId = 'canonical';
const turn = (name, usage) => ({ type:'event', name:'did-turn-' + name, data:{ sessionId, usage } });
const request = { model:'fixture', max_tokens:400, messages:[{ role:'user', content:'synthetic' }],
  tools:[{ name:'mcp__cindy__ghost_call', input_schema:{ properties:{ ghost_id:{}, tool:{} } } }] };
const event = (body=request) => payloadEvent(sessionId, body);
const tool = (tool, args={}) => ({ type:'tool-call', tool, callId:randomUUID(), args:{...args, session_context:{session_id:sessionId}} });
async function read(host, view='history') {
  const msg = tool('read_turn_usage', {view});
  const replies = await host.emit(msg);
  return JSON.parse(replies.find(reply => reply.callId === msg.callId).result.content[0].text);
}
const usage = { inputTokens:100, cacheReadTokens:50, outputTokens:10 };
const page = { structuredContent:{ ok:true, messages:[{ sessionId, role:'assistant', id:'old',
  agentMeta:{ turnUsageDetails:{inputTokens:1, cacheReadTokens:1, outputTokens:1, steps:1} } }] } };
const denied = { isError:true, content:[{ type:'text', text:JSON.stringify({ok:false,errorCode:'PERMISSION_DENIED'}) }] };
function worker(ledger, context={windowTokens:40,windowLimit:100,compressedTokens:0}) {
  return { async request(method, params) {
    if (method === 'runtime/companion-usage') return { result:await ledger?.(params.sample) };
    if (method === 'bridge/prepare') return { result:{ receipt:{format:'anthropic'}, request,
      nativeSessionId:'fixture', processingMs:1, context } };
    return { result:{} };
  } };
}

test('losing the companion binding hides cached metrics and invalidates the prepared offer', async () => {
  let target = bot;
  const host = createHost({ worker:worker(), resolveSession:()=>target, contextStatus:true });
  await host.emit(event());
  assert.equal((await read(host)).context.used,40);
  target = { kind:'task', id:sessionId };
  assert.deepEqual(await read(host),{});
  assert.equal(host.contributions.get(sessionId).visible,false);
  target = undefined;
  assert.equal((await host.emit(event()))[0].action,'allow');
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');
});

test('a denied history read cannot fall back to the local ledger or republish a late page', async () => {
  let now = Date.now(), revoked = false;
  const slow = Promise.withResolvers();
  const host = createHost({ resolveSession:()=>bot, now:()=>now, kv:{_nativeOwnerKey:randomUUID()},
    worker:worker(()=>({turns:1,completeTurns:1,total:999})),
    chatHistory:async (_,__,args)=>args.roles.includes('user') ? (revoked ? denied : page) : slow.promise });
  const pending = read(host);
  await new Promise(setImmediate);
  revoked = true;
  now += 3000;
  const second = await read(host);
  slow.resolve(page);
  const first = await pending;
  assert.deepEqual(second,{historyStatus:'denied'});
  assert.deepEqual(first,{historyStatus:'denied'});
  assert.deepEqual(await read(host),{historyStatus:'denied'});
});

test('a late mount read cannot replace current turn usage in the chip or the popover', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({ contextStatus:true, resolveSession:()=>bot, worker:worker(), chatHistory:()=>slow.promise });
  await new Promise(setImmediate);
  await host.emit(turn('start'));
  await host.emit(event());
  await host.emit(turn('end',usage));
  slow.resolve(page);
  await new Promise(setImmediate);
  assert.match(host.usageContributions.get(sessionId).title,/160 tok/);
  assert.equal((await read(host,'context')).turn.total,160);
  await host.emit(turn('start'));
  assert.equal((await read(host,'context')).turn?.total,undefined);
});

test('incremental requests and prewarm never wait behind a blocked full request', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>slow.promise});
  const blocked = host.emit(event());
  const fast = [{previous_response_id:'resp'}, {conversation:{id:'conv'}}, {type:'response.create',generate:false}]
    .map((body,index)=>host.emit({...event(body),hookId:'fast-'+index}));
  await new Promise(setImmediate);
  const early = host.verdicts.map(v=>[v.hookId,v.action]);
  slow.resolve(undefined);
  await Promise.all([blocked,...fast]);
  assert.deepEqual(early,fast.map((_,i)=>['fast-'+i,'allow']));
  assert.equal(host.nodeCalls.length,0);
});

test('turn ledger persistence does not hold the model request queue', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>bot,worker:worker(()=>slow.promise)});
  await host.emit(turn('start'));
  await host.emit(event());
  const saving = host.emit(turn('end',usage));
  const next = host.emit({...event(),hookId:'next'});
  await new Promise(setImmediate);
  const early = host.verdicts.some(v=>v.hookId==='next' && v.action==='transform');
  slow.resolve(null);
  await Promise.all([saving,next]);
  assert.equal(early,true);
});

test('an expired hook never opens the worker and a late resolve produces a single allow', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>slow.promise,worker:worker()});
  const pending = host.emit({...event(),deadline:Date.now()+100});
  await new Promise(resolve=>setTimeout(resolve,130));
  const early = host.verdicts.length;
  slow.resolve(bot);
  await pending;
  await host.emit({...event(),deadline:Date.now()-1});
  assert.equal(early,1);
  assert.deepEqual(host.verdicts.map(v=>v.action),['allow','allow']);
  assert.equal(host.nodeCalls.length,0);
});

test('short-deadline full requests bypass an occupied queue without late delivery', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>slow.promise,worker:worker()});
  const blocked = host.emit(event());
  const waiting = host.emit({...event(),hookId:'short',deadline:Date.now()+100});
  await new Promise(resolve=>setTimeout(resolve,130));
  const early = host.verdicts.map(v=>v.hookId);
  slow.resolve(bot);
  await Promise.all([blocked,waiting]);
  assert.deepEqual(early,['short']);
  assert.deepEqual(host.verdicts.map(v=>v.action),['allow','transform']);
  assert.equal(host.nodeCalls.filter(c=>c.method==='bridge/prepare').length,1);
});

test('cyclic history pagination stops without publishing partial totals', async () => {
  let calls = 0;
  const host = createHost({resolveSession:()=>bot,chatHistory:async (_,__,args)=>{
    if (args.roles.includes('user')) return page;
    if (++calls > 4) throw Error('unexpected extra page');
    return {structuredContent:{...page.structuredContent,nextCursor:calls%2?'a':'b'}};
  }});
  const details = await read(host);
  assert.equal(calls,3);
  assert.equal(details.history,undefined);
  assert.equal(details.historyStatus,'unavailable');
});

test('dropping lifecycle events invalidates the current offer, including pending content',async()=>{
  const host = createHost({resolveSession:()=>bot,worker:worker()});
  await host.emit(event());
  const submit = async ()=>(await host.emit(tool('compress',{content:'[]'})))[0].result.status;
  assert.equal(await submit(),'pending');
  await host.emit({...turn('end'),dropped:1});
  assert.equal(await submit(),'unavailable');
});

test('status only returns the live context of the bound companion',async()=>{
  let target=bot;
  const host=createHost({resolveSession:()=>target,worker:worker()});
  await host.emit(event());
  const current=async id=>(await host.emit({...tool('status'),args:{session_context:{session_id:id}}}))[0].result.currentContext;
  assert.equal((await current(sessionId)).percent,40);
  assert.equal(await current('other'),undefined);
  target={kind:'task',id:sessionId};
  assert.equal(await current(sessionId),undefined);
  target=bot;
  assert.equal(await current(sessionId),undefined,'a lost binding invalidates the old view');
});

test('a Codex turn without a payload drops old Bili usage and keeps compression separate', async () => {
  let now = Date.now(), messages = [], historyReads = 0;
  const host = createHost({ now:()=>now, resolveSession:()=>bot, contextStatus:true,
    worker:worker(undefined,{windowTokens:84602,windowLimit:200000,compressedTokens:0}),
    modelCatalog:[{id:'astra',agent:'codex',providerId:'openai',contextWindow:414200}],
    chatHistory:async (server, name) => {
      assert.equal(server,'cindy_helper');
      assert.equal(name,'get_chat_history');
      historyReads++;
      return {structuredContent:{ok:true,messages,sessions:{canonical:{agentKind:'codex'}}}};
    },
  });
  const status = async () => (await host.emit(tool('status')))[0].result;
  const sendLocal = () => {
    const msg = event();
    msg.deadline = now + 2000;
    msg.data.route = {agentKind:'codex',model:'terra',providerId:'xd'};
    return host.emit(msg);
  };
  const complete = () => {
    const msg = turn('end',usage);
    msg.data.endReason = 'completed';
    return host.emit(msg);
  };
  const saved = requests => {
    messages = [
      {sessionId,id:'reply',role:'assistant',createdAt:new Date(now).toISOString(),agentMeta:{replyToClientId:'user',
        turnUsageDetails:{inputTokens:98202,outputTokens:10,cacheReadTokens:20,model:'astra',providerId:'openai',trace:{requests}}}},
      {sessionId,id:'user',clientId:'user',role:'user',createdAt:new Date(now-1).toISOString()},
    ];
  };

  await sendLocal();
  assert.equal((await status()).currentContext.used,84602);
  assert.equal((await status()).currentContext.percent,42);
  assert.equal((await status()).currentCompression.state,'available');
  now += 3000;
  await host.emit(turn('start'));
  const readsBeforeStatus = historyReads;
  const waiting = await status();
  assert.equal(waiting.currentContext,undefined);
  assert.equal(waiting.currentCompression.reason,'waiting-for-payload');
  assert.equal(historyReads,readsBeforeStatus);
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');

  now += 3000;
  saved(1);
  await complete();
  const remote = await read(host,'context');
  assert.deepEqual(remote.context,{used:98232,source:'last-request'});
  assert.deepEqual(remote.compression,{state:'unavailable',reason:'no-payload'});
  assert.equal((await status()).currentContext.used,98232);
  assert.equal((await status()).currentCompression.reason,'no-payload');
  assert.match(host.contributions.get(sessionId).title,/98.2K tok · 压缩不可用/);

  // A completed turn's aggregate usage cannot be used as context occupancy.
  now += 3000;
  await host.emit(turn('start'));
  now += 3000;
  saved(2);
  await complete();
  const aggregate = await read(host,'context');
  assert.equal(aggregate.turn.total,98232);
  assert.equal(aggregate.context,undefined);
  assert.equal((await status()).currentContext,undefined);
  assert.equal((await status()).currentCompression.reason,'no-payload');
  await sendLocal();
  assert.equal((await status()).currentContext.source,'bili');
  assert.equal((await status()).currentCompression.state,'available');
});

test('a new saved user turn supersedes Bili metrics even when no turn events arrive', async () => {
  let now = Date.now(), messages = [];
  const host = createHost({ now:()=>now, resolveSession:()=>bot, worker:worker(),
    chatHistory:async () => ({structuredContent:{ok:true,messages}}),
  });
  await host.emit(event());
  assert.equal((await read(host,'context')).context.used,40);
  now += 3000;
  messages = [{sessionId,id:'new',role:'user',createdAt:new Date(now).toISOString()}];
  const updated = await read(host,'context');
  assert.equal(updated.context,undefined);
  assert.equal(updated.compression.state,'waiting');
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');
});

test('an incremental payload on a different provider cannot retain the old Bili window', async () => {
  const host = createHost({resolveSession:()=>bot,worker:worker()});
  const local = event();
  local.data.route = {agentKind:'codex',model:'same-model',providerId:'local'};
  await host.emit(local);
  assert.equal((await read(host,'context')).context.used,40);
  const next = event({...request,previous_response_id:'response'});
  next.data.route = {...local.data.route,providerId:'other'};
  assert.equal((await host.emit(next))[0].action,'allow');
  const switched = await read(host,'context');
  assert.equal(switched.context,undefined);
  assert.deepEqual(switched.compression,{state:'unavailable',reason:'incremental'});
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');
});

test('a late full request cannot restore a Bili view after a provider switch', async () => {
  const preparing = Promise.withResolvers();
  const release = Promise.withResolvers();
  const native = worker();
  const host = createHost({resolveSession:()=>bot, worker:{async request(method, params) {
    if (method === 'bridge/prepare') {
      preparing.resolve();
      await release.promise;
    }
    return native.request(method,params);
  }}});
  const local = event();
  local.data.route = {agentKind:'codex',model:'same',providerId:'local'};
  const pending = host.emit(local);
  await preparing.promise;
  const delta = event({previous_response_id:'resp'});
  delta.hookId = 'incremental';
  delta.data.route = {...local.data.route,providerId:'other'};
  await host.emit(delta);
  release.resolve();
  await pending;
  const status = (await host.emit(tool('status')))[0].result;
  assert.equal(status.currentContext,undefined);
  assert.equal(status.currentCompression.reason,'incremental');
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');
});

function savedTurn(id, userAt, replyAt, providerId='remote') {
  return [
    {sessionId,id:'reply-'+id,role:'assistant',createdAt:new Date(replyAt).toISOString(),
      agentMeta:{replyToClientId:id,turnUsageDetails:{...usage,model:'fixture',providerId,steps:1}}},
    {sessionId,clientId:id,role:'user',createdAt:new Date(userAt).toISOString()},
  ];
}

test('late saved usage cannot replace a newer turn or a different provider', async () => {
  let now = Date.now();
  let messages = savedTurn('first',now-500,now);
  const host = createHost({resolveSession:()=>bot,now:()=>now,
    chatHistory:async()=>({structuredContent:{ok:true,messages}}),
    worker:{async request(method) {
      return {result:method==='bridge/prepare' ? {receipt:{format:'anthropic'},processingMs:1} : {}};
    }},
  });
  assert.equal((await read(host,'context')).context.source,'last-request');
  const msg = event();
  msg.data.route = {agentKind:'codex',model:'fixture',providerId:'local'};
  await host.emit(msg);
  now += 3000;
  messages = savedTurn('first',now-4000,now);
  const mismatch = await read(host,'context');
  assert.equal(mismatch.turn?.total,undefined);
  assert.equal(mismatch.context?.source,undefined);
  await host.emit(turn('start'));
  now += 3000;
  await host.emit(turn('end',usage));
  messages = savedTurn('first',now-7000,now);
  const old = await read(host,'context');
  assert.equal(old.turn,undefined);
  assert.equal(old.context,undefined);
  now += 3000;
  messages = savedTurn('second',now-1000,now);
  const fresh = await read(host,'context');
  assert.equal(fresh.turn.total,160);
  assert.deepEqual(fresh.context,{source:'last-request',used:160});
  assert.equal(fresh.compression.reason,'no-payload');
  now += 3000;
  messages.unshift({sessionId,role:'assistant',id:'incomplete',createdAt:new Date(now).toISOString()});
  assert.equal((await read(host,'context')).context,undefined);
  now += 3000;
  messages.unshift({sessionId,role:'user',clientId:'next',createdAt:new Date(now).toISOString()});
  assert.equal((await read(host,'context')).compression.state,'waiting');
});

test('a pending mount read cannot swallow the completed turn or its delayed receipt', async () => {
  let now = Date.now(), reads = 0;
  const mount = Promise.withResolvers();
  const retry = Promise.withResolvers();
  const host = createHost({resolveSession:()=>bot,contextStatus:true,now:()=>now,
    chatHistory:async()=>{
      if (++reads === 1) return mount.promise;
      if (reads === 2) return {structuredContent:{ok:true,messages:[]}};
      retry.resolve();
      return {structuredContent:{ok:true,messages:savedTurn('new',now-10,now)}};
    },
  });
  await new Promise(setImmediate);
  now += 3000;
  await host.emit(turn('start'));
  now += 100;
  const end = turn('end',usage);
  end.data.endReason = 'completed';
  await host.emit(end);
  assert.equal(reads,2);
  mount.resolve({structuredContent:{ok:true,messages:savedTurn('old',now-6000,now-5000)}});
  await new Promise(setImmediate);
  assert.equal((await host.emit(tool('status')))[0].result.currentContext,undefined);
  const timeout = setTimeout(()=>retry.reject(Error('missing delayed receipt read')),2000);
  try { await retry.promise; } finally { clearTimeout(timeout); }
  await new Promise(setImmediate);
  assert.equal(reads,3,'mount, completed turn and one receipt retry');
  const status = (await host.emit(tool('status')))[0].result;
  assert.equal(status.currentContext.used,160);
  assert.equal(status.currentContext.source,'last-request');
  assert.equal(status.currentCompression.reason,'no-payload');
  assert.equal(reads,4,'status rechecks the saved estimate before returning it');
});

test('hosted input estimates cannot borrow the local catalog window', async () => {
  const host = createHost({resolveSession:()=>bot,
    modelCatalog:[{agent:'codex',id:'fixture',providerId:'same',contextWindow:414200}],
    worker:{async request(method) {
      const receipt = {format:'responses',canPrepareResponses:true,inputTokens:98232};
      return {result:method === 'bridge/prepare' ? {receipt,processingMs:1} : {}};
    }},
  });
  const msg = event({model:'fixture',input:[]});
  msg.data.route = {agentKind:'codex',model:'fixture',providerId:'same',agentDeviceId:'remote'};
  await host.emit(msg);
  const remote = await read(host,'context');
  assert.equal(remote.context.source,'request-input');
  assert.equal(remote.context.used,98232);
  assert.equal(remote.context.percent,undefined);
  assert.equal(remote.context.limit,undefined);
  msg.data.retained = [{token:'placeholder'}];
  await host.emit(msg);
  const retained = await read(host,'context');
  assert.equal(retained.context,undefined);
  assert.equal(retained.compression.reason,'retained');
});

test('first hosted Codex retry invalidates the local chip and status without any turn events or popover', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let now = Date.now();
  const localWindow = {windowTokens:26976,windowLimit:200000,compressedTokens:0};
  const local = savedTurn('terra',now-100,now,'xd');
  Object.assign(local[0].agentMeta.turnUsageDetails,{inputTokens:90240,steps:3});
  let messages = local, reads = 0;
  const host = createHost({resolveSession:()=>bot,contextStatus:true,now:()=>now,worker:worker(undefined,localWindow),
    chatHistory:async (_,name,args)=>{
      assert.equal(name,'get_chat_history');
      assert.deepEqual([...args.session_ids],[sessionId]);
      reads++;
      return {structuredContent:{ok:true,messages}};
    },
  });
  const sendLocal = async () => {
    const msg = event();
    msg.deadline = now + 3000;
    msg.data.route = {agentKind:'codex',providerId:'xd',model:'fixture'};
    await host.emit(msg);
  };
  const status = async () => (await host.emit(tool('status')))[0].result;
  const advance = async ms => {
    now += ms;
    t.mock.timers.tick(ms);
    await new Promise(setImmediate);
  };
  await new Promise(setImmediate);
  await sendLocal();
  assert.equal((await status()).currentContext.used,26976);
  assert.match(host.usageContributions.get(sessionId).title,/90.3K/);

  // The user record survives an aborted send. The retry reuses that record.
  now += 100;
  const remote = savedTurn('astra',now,now+4000,'openai');
  const aborted = {...remote[0],id:'aborted',agentMeta:{replyToClientId:'astra',failedSamplingAttempt:true}};
  messages = [aborted,remote[1],...local];
  const retry = await status();
  assert.equal(retry.currentContext,undefined);
  assert.equal(retry.currentCompression.reason,'waiting-for-payload');
  assert.doesNotMatch(host.contributions.get(sessionId).title,/%/);
  assert.doesNotMatch(host.usageContributions.get(sessionId).title ?? '',/90.3K/);
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');

  Object.assign(remote[0].agentMeta.turnUsageDetails,{
    model:'gpt-6.3-astra',inputTokens:98040,steps:3,maxRequestInputTokens:32914,
  });
  messages.unshift(remote[0]);
  await advance(5000);
  assert.match(host.usageContributions.get(sessionId).title,/98.1K tok/);
  assert.equal(host.contributions.get(sessionId).title,'上下文 — · 压缩不可用');
  const completed = await status();
  assert.equal(completed.currentContext,undefined);
  assert.equal(completed.currentCompression.reason,'no-payload');
  localWindow.windowTokens = 28809;
  await sendLocal();
  const restored = await status();
  assert.equal(restored.currentContext.percent,14);
  assert.equal(restored.currentCompression.state,'available');
  await host.emit({type:'ui-consumers',consumers:[]});
  const before = reads;
  await advance(10000);
  assert.equal(reads,before);
});

test('status supersedes an in-flight history read and never replays an expired Bili window', async () => {
  let now = Date.now(), messages = [];
  const slow = Promise.withResolvers();
  let first = true;
  const host = createHost({resolveSession:()=>bot,now:()=>now,worker:worker(),
    chatHistory:async()=>{
      if (first) { first=false; return slow.promise; }
      return {structuredContent:{ok:true,messages}};
    },
  });
  await host.emit(event());
  const pending = read(host,'context');
  await new Promise(setImmediate);
  now += 180000;
  messages = [savedTurn('remote',now,now)[1]];
  const status = (await host.emit(tool('status')))[0].result;
  slow.resolve({structuredContent:{ok:true,messages:savedTurn('local',now-185000,now-180000)}});
  assert.equal(status.currentContext,undefined);
  assert.equal(status.currentCompression.state,'waiting');
  assert.equal((await pending).context,undefined);
  messages = savedTurn('local',now-185000,now-180000);
  now += 3000;
  assert.equal((await read(host,'context')).context,undefined);
});

test('a queued route change hides both chips before history receives the next user message', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let now = Date.now();
  const messages = savedTurn('a',now-500,now,'xd');
  const digest = {ok:true,session_id:sessionId,queued_count:0,phase:'finished',last_user_ask:'not a metric'};
  const host = createHost({resolveSession:()=>bot,contextStatus:true,now:()=>now,worker:worker(),
    capabilities:async()=>({ok:true,hostTools:[
      {group:'history',server:'cindy_helper',available:true,tools:['get_task_digest']},
    ]}),
    chatHistory:async (_,name,args)=>{
      if (name==='get_task_digest') {
        assert.equal(args.session_id,sessionId);
        return {structuredContent:digest};
      }
      return {structuredContent:{ok:true,messages}};
    },
  });
  await new Promise(setImmediate);
  await host.emit(event());
  assert.equal(host.contributions.get(sessionId).title,'上下文 40%');
  assert.match(host.usageContributions.get(sessionId).title,/160 tok/);
  digest.queued_count = 1;
  now += 4000;
  t.mock.timers.tick(4000);
  await new Promise(setImmediate);
  assert.equal(host.contributions.get(sessionId).title,'上下文 —');
  assert.equal(host.usageContributions.get(sessionId).visible,false);
  digest.last_route_change = {at:new Date(now).toISOString()};
  digest.queued_count = 0;
  const status = (await host.emit(tool('status')))[0].result;
  assert.equal(status.currentContext,undefined);
  assert.equal(status.currentCompression.state,'waiting');
  assert.doesNotMatch(JSON.stringify(status),/not a metric/);
  now += 4000;
  messages.unshift(...savedTurn('b',now-1000,now));
  t.mock.timers.tick(4000);
  await new Promise(setImmediate);
  assert.equal(host.contributions.get(sessionId).title,'上下文 ≈160 tok · 压缩不可用');
});

function hostMetrics(harness = 'acp', options = {}) {
  const now = Date.now();
  const route = { harness, model:'fixture', provider_id:'remote' };
  const base = {ok:true,session_id:sessionId};
  const runtime = {...base, phase:'completed', active:false, effective:route, context_tokens:350000,
    started_at:new Date(now-800).toISOString(), current_action_summary:'private'};
  const capacity = {...base, ...route, current_window:410000, available:false};
  const digest = {...base, queued_count:0};
  const messages = savedTurn('sample',now-900,now-200);
  messages[0].agentMeta.turnUsageDetails.steps = 3;
  const calls = [];
  const host = createHost({resolveSession:()=>bot, worker:worker(),
    capabilities:async()=>({ok:true,hostTools:[
      {group:'history',server:'cindy_helper',available:true,tools:['get_task_digest']},
      {group:'control',server:'cindy_helper',available:true,tools:['get_session_runtime','get_session_context_window']},
    ]}),
    chatHistory:async(server,name,args)=>{
      calls.push([server,name,args.session_id]);
      if (name === 'get_chat_history') return {structuredContent:{ok:true,messages}};
      if (name === 'get_task_digest') return {structuredContent:digest};
      if (name === 'get_session_runtime') return {structuredContent:{...runtime}};
      if (name === 'get_session_context_window') return {structuredContent:{...capacity}};
      throw Error('unexpected tool');
    }, ...options});
  return {host,messages,runtime,capacity,digest,calls,status:async()=>(await host.emit(tool('status')))[0].result};
}

for (const engine of ['acp','codex','cc','pi']) test(engine+' reads host occupancy without a Bili payload or open popover',async()=>{
  const {host,status,capacity,calls}=hostMetrics(engine);
  const result=await status();
  assert.deepEqual(JSON.parse(JSON.stringify(result.currentContext)),{source:'cindy',used:350000});
  assert.equal(result.currentCompression.state,'unavailable');
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.deepEqual((await read(host,'context')).context,{source:'cindy',used:350000});
  capacity.available=true;
  assert.equal((await status()).currentContext.percent,85);
  assert.equal((await read(host,'context')).context.limit,410000);
  assert.deepEqual([...new Set(calls.map(c=>c[1]))].sort(),
    ['get_chat_history','get_session_context_window','get_session_runtime','get_task_digest']);
  assert.ok(calls.every(([server,name,id])=>server==='cindy_helper' && (name==='get_chat_history'||id===sessionId)));
});

test('host counters can stand alone and cannot borrow another route or session’s window',async()=>{
  const {runtime,capacity,messages,status}=hostMetrics();
  delete messages[0].agentMeta.turnUsageDetails;
  capacity.available=true;
  for (const field of ['session_id','model','provider_id','harness','current_window']) {
    const original=capacity[field];
    capacity[field]=field==='current_window'?0:'other';
    const {currentContext}=await status();
    assert.equal(currentContext.used,350000);
    assert.equal(currentContext.percent,undefined);
    assert.equal(currentContext.limit,undefined);
    capacity[field]=original;
  }
  runtime.session_id='wrong';
  assert.equal((await status()).currentContext,undefined);
  runtime.session_id=sessionId;
  for(const used of [-1,1.5,Infinity,null,'350000',undefined]){
    runtime.context_tokens=used;
    assert.equal((await status()).currentContext,undefined);
  }
  runtime.context_tokens=0;
  assert.equal((await status()).currentContext.used,0);
});

test('host usage updates the mounted indicator, clears on queue and does not replay an aborted turn',async()=>{
  const {host,messages,runtime,digest,status}=hostMetrics('acp',{contextStatus:true});
  await new Promise(setImmediate);
  assert.match(host.contributions.get(sessionId).title,/350K tok/);
  digest.queued_count=1;
  assert.equal((await status()).currentContext,undefined);
  digest.queued_count=0;
  runtime.pending={source:'user'};
  assert.equal((await status()).currentContext,undefined);
  runtime.pending=null;
  runtime.last_route_change={at:new Date().toISOString()};
  assert.equal((await status()).currentContext,undefined);
  runtime.started_at=new Date(Date.now()+10).toISOString();
  messages.unshift(...savedTurn('next',Date.now()+5,Date.now()+30));
  messages[0].agentMeta.endReason='aborted';
  assert.equal((await status()).currentContext,undefined);
  runtime.phase='running';
  runtime.active=true;
  await host.emit(turn('start'));
  assert.equal((await status()).currentContext,undefined);
  runtime.context_tokens=98000;
  assert.equal((await status()).currentContext.used,98000);
  runtime.phase='completed';
  runtime.active=false;
  messages[0].agentMeta.endReason='completed';
  await host.emit({...turn('end',usage),data:{sessionId,usage,endReason:'completed'}});
  assert.equal((await status()).currentContext.used,98000);
  assert.equal(host.contributions.get(sessionId).title,'上下文 98K tok · 压缩不可用');
});

test('a Bili snapshot keeps its own limit when host usage is also available',async()=>{
  const {host,capacity,status}=hostMetrics('pi');
  capacity.available=true;
  await host.emit(event());
  const result=await status();
  assert.equal(result.currentContext.source,'bili');
  assert.equal(result.currentContext.limit,100);
  assert.equal(result.currentCompression.state,'available');
});

test('a late host counter cannot replace a newer read or survive loss of the runtime capability', async()=>{
  const first = Promise.withResolvers(), entered = Promise.withResolvers();
  let available = true, calls = 0;
  const {host, status} = hostMetrics('acp',{
    capabilities:async()=>({ok:true,hostTools:[
      {group:'control',server:'cindy_helper',available,tools:['get_session_runtime']},
    ]}),
    chatHistory:async(_,name)=>{
      if(name==='get_chat_history') return {structuredContent:{ok:true,messages:[]}};
      assert.equal(name,'get_session_runtime');
      const runtime={ok:true,session_id:sessionId,effective:{model:'fixture',harness:'acp'},phase:'completed',
        context_tokens:++calls===1?81000:43000};
      if(calls===1){entered.resolve();await first.promise;}
      return {content:[{type:'text',text:JSON.stringify(runtime)}]};
    },
  });
  const old=status();
  await entered.promise;
  assert.equal((await status()).currentContext.used,43000);
  first.resolve();
  assert.equal((await old).currentContext.used,43000);
  available=false;
  assert.equal((await status()).currentContext,undefined);
  assert.equal((await read(host,'context')).context,undefined);
  assert.equal(calls,2);
});
