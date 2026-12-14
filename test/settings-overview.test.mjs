import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

const script = fs.readFileSync(new URL('../plugin/settings.js', import.meta.url), 'utf8');

async function openSettings(locale, overview, usage, session) {
  const nodes = new Map();
  const element = id => ({
    id, style: {}, dataset: {}, children: [], attrs: {}, value: '',
    get childNodes() {return this.children;},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, handler) { this[type] = handler; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    getAttribute(key) { return this.attrs[key]; },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    querySelectorAll() { return []; },
  });
  const find = id => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  const document = {
    documentElement: {}, createElement: element, querySelector: find, getElementById: find,
    querySelectorAll: selector => selector === '[role="tab"]' ? ['tab-overview','tab-sessions','tab-logs','tab-releases'].map(find) : [],
  };
  class BroadcastChannel {
    postMessage({type,reqId}) {
      const reply = type === 'native-sessions'
        ? {ok:true,result:{total:1,unfilteredTotal:1,pageSize:20,sessions:[session]}}
        : type === 'native-session-detail' ? {ok:true,result:session}
        : type === 'measured-overview' ? {ok:!!usage,usage} : type === 'native-overview' ? {ok:!!overview, overview}
        : {ok:true, stats:{stages:{}}, sessions:[], protocols:[], events:[]};
      queueMicrotask(() => this.onmessage({data:{from:'brain',reqId,...reply}}));
    }
  }
  vm.runInNewContext(script, {
    document, BroadcastChannel, crypto, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async () => ({json: async () => ({context:{locale}})}),
  });
  await tick();
  return find;
}

for (const locale of ['zh-CN','en']) {
  test(locale + ' overview renders saved folds even without billing receipts', async () => {
    const find = await openSettings(locale, {sessions:2,live:0,requests:20,foldsTotal:16,
      savedEstimated:209609,grossSavedTotal:209609,hasFoldData:false,hitPct:null});
    assert.equal(find('#global-error').hidden,true);
    const tiles = find('#global-metrics').children;
    assert.equal(tiles.length,5);
    assert.equal(tiles[2].children[1].textContent,'209.6K');
    assert.equal(tiles[3].children[1].textContent,'2');
    assert.equal(tiles[4].children[1].textContent,'20');
    assert.match(tiles[4].children[2].textContent,/16/);
  });
}
test('empty overview and missing response have different states', async () => {
  const empty = await openSettings('zh-CN',{sessions:0,live:0,requests:0,foldsTotal:0});
  assert.equal(empty('#global-error').hidden,true);
  assert.equal(empty('#global-metrics').children[4].children[1].textContent,'0');
  const missing = await openSettings('zh-CN',null);
  assert.equal(missing('#global-error').hidden,false);
});

test('measured totals remain distinct from the native sample and preserve zero values',async()=>{
  const find=await openSettings('zh-CN',{sessions:1,foldsTotal:0,requests:1,hitPct:75},
    {chats:1,turns:2,cacheHits:7500,cacheInput:20000,cacheTurns:2,outputTurns:2,output:0,pricedTurns:1,costUsd:0.2});
  const measured=find('#measured-metrics').children;
  assert.equal(measured[0].children[1].textContent,'37.5%');
  assert.match(measured[1].children[1].textContent,/0.20/);
  assert.equal(measured[4].children[1].textContent,'0');
  const ledger=find('#global-metrics').children;
  const labels=[...measured,...ledger].map(tile=>tile.children[0].textContent);
  assert.equal(new Set(labels).size,labels.length);
  assert(!ledger.some(tile=>tile.children[1].textContent==='75%'));
  const html=fs.readFileSync(new URL('../plugin/settings.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/data-count="(?:inputTokens|outputTokens|cacheReadTokens|requests|tracked)"/);
  assert.equal(find('#measured-status').textContent,'1 个主对话 · 2 轮 · 费用覆盖 1 轮');
});

test('fold economics distinguish missing receipts, missing quotes and a negative balance',async()=>{
  const zero=await openSettings('zh-CN',{foldReceipts:0,pricedFoldReceipts:0});
  assert.match(zero('#global-metrics').children[0].children[2].textContent,/等待压缩后/);
  const data={foldReceipts:2,pricedFoldReceipts:1,measuredGross:610,hasFoldData:true,netSavedTotal:-50,repayTotal:600,summaryCostTotal:60};
  const partial=await openSettings('en',data);
  assert.equal(partial('#global-metrics').children[0].children[1].textContent,'—');
  assert.equal(partial('#global-metrics').children[1].children[1].textContent,'-50');
  const complete=await openSettings('zh-CN',{...data,pricedFoldReceipts:2,paybackUsdTotal:{saved:0.02,spent:0.03}});
  assert.match(complete('#global-metrics').children[0].children[1].textContent,/-\$0\.01/);
});

for (const locale of ['zh-CN','en']) {
  test(locale+' coverage only calls out incomplete data',async()=>{
    const usage={chats:1,turns:325,cacheTurns:325,outputTurns:325,pricedTurns:325};
    const full=await openSettings(locale,{},usage);
    const text=full('#measured-status').textContent;
    assert.equal(text.split('325').length,2);
    const partial=await openSettings(locale,{},{...usage,pricedTurns:302});
    assert.equal(partial('#measured-status').textContent.split('325').length,2);
    assert.match(partial('#measured-status').textContent,/302/);
  });
}

for (const locale of ['zh-CN','en']) {
  test(locale+' overview, session cards and request table share metric names',async()=>{
    const find=await openSettings(locale,{requests:1,foldsTotal:0},
      {chats:1,turns:1,cacheTurns:1,outputTurns:1,pricedTurns:1,cacheInput:20,cacheHits:10,output:3,costUsd:1},
      {id:'fixture',requests:1,blocks:0,inputTokens:20,cachedTokens:10,outputTokens:3,cacheHitPct:50,
        usageSamples:[{seq:1,input:20,cached:10,output:3}]});
    find('tab-sessions').click();
    await tick();
    const row=find('#native-session-list').children[0];
    row.open=true;
    await row.toggle();
    const [metrics,table]=row.children[1].children[1].children;
    const headers=table.children[1].children[0].children.slice(1).map(cell=>cell.textContent);
    const cards=find('#measured-metrics').children.map(tile=>tile.children[0].textContent);
    assert.deepEqual(headers,cards.slice(2));
    const names=metrics.children.map(el=>el.children[0].textContent);
    for (const label of [cards[0],...headers,find('#global-metrics').children[4].children[0].textContent])
      assert(names.includes(label),label);
  });
}
