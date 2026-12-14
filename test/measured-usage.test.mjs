import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createHost, startWorker, payloadEvent } from './harness.mjs';
import {textConversation} from './fixtures.mjs';

const sid='canonical', target={kind:'bot',id:'companion'};
const model='synthetic-model';
const event=(name,data={})=>({type:'event',name:'did-turn-'+name,data:{sessionId:sid,...data}});
const user={sessionId:sid,role:'user',clientId:'u',createdAt:new Date(Date.now()-60000).toISOString()};
const reply=(id,requests=1,usage={})=>({
  role:'assistant',sessionId:sid,clientId:id,createdAt:new Date(Date.now()+1000).toISOString(),
  content:'Private text never enters statistics',
  agentMeta:{replyToClientId:'u',turnCostUsd:0.1,turnUsageDetails:{
    trace:{requests},model,inputTokens:2500,cacheReadTokens:7500,outputTokens:200,...usage,
  }},
});
function setup(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'candy-usage-'));
  const kv={_nativeOwnerKey:randomUUID()};
  let worker;
  t.after(async()=>{await worker?.stop();fs.rmSync(home,{recursive:true,force:true});});
  const state={messages:[],historyCalls:[],target};
  async function open() {
    await worker?.stop();
    worker=startWorker({HOME:home,XDG_CONFIG_HOME:home,PATH:process.env.PATH,BILLION_CANDY_TEST_ROOT:path.join(home,'owners')});
    const host=createHost({worker,kv,resolveSession:()=>state.target,
      capabilities:async()=>({ok:true,features:{'models.publicPrices':true}}),
      chatHistory:async(server,tool,args)=>{
      if(server==='model-prices')return {structuredContent:{ok:true,quotes:[{model,quotes:state.quotes??[]}]}};

      if(tool==='list_sessions')return {structuredContent:{ok:true,sessions:[
        {id:sid,companion:{id:target.id,role:'canonical'}},
        {id:'unbound',companion:{id:target.id,role:'canonical'}},
      ]}};
      assert.equal(tool,'get_chat_history');
      state.historyCalls.push(args.session_ids[0]);
      if(state.denied)return {isError:true,structuredContent:{errorCode:'PERMISSION_DENIED'}};
      return {structuredContent:{ok:true,messages:state.messages}};
    }});
    const send=async(body=textConversation(2))=>{
      if(!body.input)body.tools=[{name:'mcp__cindy__ghost_call',input_schema:{properties:{ghost_id:{},tool:{}}}}];
      const ev=payloadEvent(sid,body,{deadlineMs:5000});
      ev.data.route={agentKind:body.input?'codex':'pi',model,providerId:'fixture'};
      const [v]=await host.emit(ev);
      assert.equal(v.action,'transform');
    };
    const ask=async type=>(await host.fromSettings({type,reqId:randomUUID()}))[0];
    const overview=async()=>(await ask('native-overview')).overview;
    const measured=async()=>(await ask('measured-overview')).usage;
    return {host,send,ask,overview,measured};
  }
  return {open,state};
}

for(const protocol of ['responses','anthropic'])test(protocol+' settles a confirmed single request once and persists the ledger',async t=>{
  const {open,state}=setup(t);
  const {host,send,overview}=await open();
  await host.emit(event('start'));
  const request=protocol==='responses'
    ? {model,input:[{type:'message',role:'user',content:'Synthetic test'}],tools:[{type:'function',name:'mcp__cindy__ghost_call',parameters:{properties:{ghost_id:{},tool:{}}}}]}
    : textConversation(2);
  await send(request);
  state.messages=[reply('a'),user];
  const end=event('end',{endReason:'completed',usage:{inputTokens:2500,outputTokens:200,cacheReadTokens:7500}});
  await host.emit(end);
  await host.emit(end);
  const o=await overview();
  assert.equal(o.inputTokens,10000);
  assert.equal(o.cachedTokens,7500);
  assert.equal(o.hitPct,75);
  assert.equal(o.outputTokens,200);
  assert.equal((await overview()).requests,1);
  const restored=await open();
  assert.equal((await restored.overview()).inputTokens,10000);
  assert.equal((await restored.measured()).cacheInput,10000);
});

test('multi-request turns are weighted by input and deduplicated, never settled as a single request',async t=>{
  const {open,state}=setup(t);
  const {host,send,overview,measured}=await open();
  await host.emit(event('start'));
  await send();await send();
  const older=reply('b',2,{inputTokens:8000,cacheReadTokens:0,cacheCreateTokens:2000});
  older.agentMeta.replyToClientId='different';
  state.messages=[reply('a',3),reply('duplicate',3),older,user];
  await host.emit(event('end',{endReason:'completed'}));
  assert.equal((await overview()).inputTokens,0);
  const usage=await measured();
  assert.deepEqual({...usage},{turns:2,chats:1,cacheInput:20000,cacheHits:7500,cacheWrites:2000,cacheTurns:2,output:400,outputTurns:2,pricedTurns:2,costUsd:0.2});
  assert.deepEqual(await measured(),usage);
  assert.equal((await overview()).inputTokens,0);
  assert.deepEqual(state.historyCalls,[sid,sid]);
  state.denied=true;
  assert.equal(await measured(),null);
});

test('conflicting, unconfirmed or stale turn usage cannot modify the ledger',async t=>{
  const {open,state}=setup(t);
  const {host,send,overview}=await open();
  for(const message of [reply('multi',3),reply('conflict',1,{steps:3}),reply('model',1,{model:'unrelated'}),
      reply('provider',1,{providerId:'another-provider'}),
      {...reply('stale'),createdAt:user.createdAt},reply('partial',1,{cacheReadTokens:undefined})]) {
    await host.emit(event('start'));await send();
    state.messages=[message,user];
    await host.emit(event('end',{endReason:'completed'}));
  }
  assert.equal((await overview()).inputTokens,0);
});

for (const quoted of [true,false]) test('post-fold receipts settle once, with '+(quoted?'tiered prices':'no price'),async t=>{
  const {open,state}=setup(t);
  const {host,send,overview}=await open();
  const quote={providerId:'fixture',modelId:model,agents:['pi'],source:'provider-reference',currency:'USD',
    inputPerMtok:1,cacheReadPerMtok:0.1,outputPerMtok:8,
    inputTokenPriceBands:[{minInputTokens:10000,maxInputTokens:12000,inputPerMtok:5,cacheReadPerMtok:0.5}]};
  state.quotes=[quoted?quote:{...quote,providerId:'wrong'}];
  const body=textConversation(35);
  const latest=()=>host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
  await host.emit(event('start'));
  await send(body);
  const range=latest().ranges[0];
  const content=JSON.stringify([{startId:range.startRef,endId:range.endRef,
    summary:'Synthetic: the old examples have been reviewed. Preserve the current task and recent discussion.'}]);
  const [res]=await host.emit({type:'tool-call',tool:'compress',callId:randomUUID(),args:{content,session_context:{session_id:sid}}});
  assert.equal(res.result.status,'pending');
  body.messages.push({role:'user',content:'Continue the synthetic check.'});
  await send(body);
  const view=latest();
  assert.equal(view.blocks,1);
  state.messages=[reply('multi',2),user];
  await host.emit(event('end',{endReason:'completed'}));
  assert.equal((await overview()).foldReceipts,0);
  const {originalTokens:S,summaryTokens:sigma}=view.context.recentFolds[0];
  const settle=async id=>{
    await host.emit(event('start'));
    await send(body);
    state.messages=[reply(id),user];
    await host.emit(event('end',{endReason:'completed'}));
    return overview();
  };
  const one=await settle('first');
  assert.equal(one.foldReceipts,1);
  assert.equal(one.netSavedTotal,S-sigma-one.repayTotal-sigma);
  assert.equal(one.pricedFoldReceipts,quoted?1:0);
  if(quoted) {
    const net=((S-sigma)*0.5-4.5*one.repayTotal-8*sigma+0.5*S)/1e6;
    assert.ok(Math.abs(one.savedUsdTotal-net)<1e-10);
    assert.ok(Math.abs(one.costUsdTotal-(2500*5+7500*0.5+200*8)/1e6)<1e-8);
    state.quotes=[{...quote,inputTokenPriceBands:null}];
  } else assert.equal(one.paybackUsdTotal,undefined);
  const two=await settle('next');
  assert.equal(two.foldReceipts,2);
  assert.equal(two.summaryCostTotal,sigma);
  assert.equal(two.netSavedTotal,2*(S-sigma)-two.repayTotal-sigma);
  if(quoted) assert.ok(Math.abs(two.savedUsdTotal-one.savedUsdTotal-
    ((S-sigma)*0.1-0.9*(two.repayTotal-one.repayTotal))/1e6)<1e-10);
  const detail=await host.fromSettings({type:'native-session-detail',reqId:randomUUID(),id:view.nativeSessionId});
  assert.equal(detail[0].result.netSaved,two.netSavedTotal);
  assert.equal(detail[0].result.paybackUsd,two.savedUsdTotal);
  const after=(await (await open()).overview());
  assert.equal(after.netSavedTotal,two.netSavedTotal);
  assert.equal(after.savedUsdTotal,two.savedUsdTotal);
});
