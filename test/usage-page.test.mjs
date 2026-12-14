import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

// Run the page's own refresh and tab handlers with a synthetic MCP host.
test('an open usage popover clears measurements when its app call loses access', async () => {
  const html = fs.readFileSync(new URL('../plugin/ui/usage.html',import.meta.url),'utf8');
  const script = html.split('<script type="module">')[1].split('</script>')[0].replace(/import .*?;/,'');
  const nodes = new Map();
  const document = {documentElement:{style:{}},getElementById(id) {
    if (!nodes.has(id)) nodes.set(id,{style:{},dataset:{},setAttribute(){},addEventListener(event,fn){this[event]=fn;}});
    return nodes.get(id);
  }};
  let instance, denied = false;
  class App {
    constructor(){instance=this;}
    async connect(){}
    getHostContext(){return {locale:'en',theme:'dark'};}
    async callServerTool({name}){
      assert.equal(name,'read_turn_usage');
      if (denied) return {isError:true};
      return {structuredContent:{turn:{total:160},history:{turns:1,total:160}}};
    }
  }
  try {
    await vm.runInNewContext('(async()=>{'+script+'})()',{App,document,setTimeout,clearTimeout,AbortController});
    await tick();
    assert.equal(nodes.get('total').textContent,'160 tok');
    denied=true;
    nodes.get('history-tab').click();
    await tick();
    assert.equal(nodes.get('total').textContent,'—');
    assert.match(nodes.get('usage-note').textContent,/unavailable/);
  } finally { await instance?.onteardown(); }
});

for (const [locale,theme,inputLabel,savedLabel,unavailable] of [
  ['zh-CN','light','输入估算','Cindy 单次请求估算',/Bili 压缩不可用/],
  ['en','dark','Input estimate','Cindy single-request estimate',/Bili compression is unavailable/],
]) {
  test('context popover updates source, window and compression status, '+locale+' '+theme, async()=>{
    const html=fs.readFileSync(new URL('../plugin/ui/usage.html',import.meta.url),'utf8');
    const script=html.split('<script type="module">')[1].split('</script>')[0].replace(/import .*?;/,'');
    const nodes=new Map();
    const document={documentElement:{style:{}},getElementById(id) {
      if (!nodes.has(id)) nodes.set(id,{style:{},dataset:{},setAttribute(){},addEventListener(){},replaceChildren(){}});
      return nodes.get(id);
    }};
    let instance, refresh;
    let details = {context:{used:42000,limit:200000,percent:21,source:'request-input'}};
    class App {
      constructor(){instance=this;}
      async connect(){}
      getHostContext(){return {locale,theme,cindy:{input:{view:'context'}}};}
      async callServerTool({arguments:args}){
        assert.equal(args.view,'context');
        return {structuredContent:details};
      }
    }
    try {
      await vm.runInNewContext('(async()=>{'+script+'})()',{
        App, document, AbortController, setTimeout: fn => { refresh = fn; }, clearTimeout() {},
      });
      await tick();
      assert.equal(document.documentElement.style.colorScheme,theme);
      assert.equal(nodes.get('source-pill').textContent,inputLabel);
      assert.equal(nodes.get('percent').textContent,'≈21%');
      assert.equal(nodes.get('used').textContent,'≈ 42,000 tok');
      assert.equal(nodes.get('compressed-row').hidden,true);
      details = {context:{used:98232,source:'last-request'},compression:{state:'unavailable',reason:'no-payload'}};
      await refresh();
      assert.equal(nodes.get('source-pill').textContent,savedLabel);
      assert.equal(nodes.get('used').textContent,'≈ 98,232 tok');
      assert.equal(nodes.get('capacity').hidden,true);
      assert.equal(nodes.get('percent').textContent,'—');
      assert.equal(nodes.get('limit-row').hidden,true);
      assert.match(nodes.get('context-note').textContent,unavailable);
      details.context={source:'cindy',used:350000};
      await refresh();
      assert.equal(nodes.get('source-pill').textContent,locale==='en'?'Cindy host':'Cindy 宿主');
      assert.equal(nodes.get('used').textContent,'350,000 tok');
      assert.equal(nodes.get('capacity').hidden,true);
      assert.equal(nodes.get('limit-row').hidden,true);
      assert.match(nodes.get('context-note').textContent,unavailable);
      details.context={...details.context,limit:500000,percent:70};
      await refresh();
      assert.equal(nodes.get('percent').textContent,'70%');
      assert.equal(nodes.get('capacity-fraction').textContent,'350K / 500K tok');
      assert.equal(nodes.get('limit-row').hidden,false);
      details={compression:{state:'waiting'}};
      await refresh();
      assert.equal(nodes.get('source-pill').hidden,true);
      assert.equal(nodes.get('capacity').hidden,true);
      assert.equal(nodes.get('used').textContent,'—');
    } finally { await instance?.onteardown(); }
  });
}
