// Synthetic host boundary; Node calls use the real bundled Bili worker.
import { webcrypto } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function startWorker(env, {entry=path.join(root,'plugin/node/worker.cjs'),timeoutMs=5000} = {}) {
  const child = spawn(process.execPath, [entry], {
    stdio: ['pipe', 'pipe', 'pipe'], env,
  });
  let stopped = false;
  const waiting = new Map();
  const notifications = new Set();
  let sequence = 0;
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if(message.method&&message.id===undefined)for(const listener of notifications)listener(message);
    waiting.get(message.id)?.(message);
  });
  child.stderr.resume();
  child.on('exit', () => {
    for (const resolve of [...waiting.values()]) resolve({ error: { message: 'Worker exited' } });
  });
  return {
    onNotification(listener){notifications.add(listener);return()=>notifications.delete(listener);},
    request(method, params) {
      if (stopped) return Promise.resolve({error:{message:'Worker stopped'}});
      const id = ++sequence;
      return new Promise(resolve => {
        const done = message => { clearTimeout(timer); waiting.delete(id); resolve(message); };
        const timer = setTimeout(() => done({ error: { message: 'Worker timed out' } }), timeoutMs);
        waiting.set(id, done);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    },
    async stop() {
      stopped = true;
      if (child.exitCode !== null || child.signalCode !== null) return;
      await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
    },
  };
}

export function createHost({ kv = {}, resolveSession = () => { throw Error('Unavailable target'); }, worker,
  latestRelease = () => ({ tag_name: 'v9.9.9' }), contextStatus = false, modelCatalog = [], chatHistory, capabilities, now = Date.now,
  instanceId = '_ns__local__billion-candy' } = {}) {
  let listener, channel;
  const host = { kv: { ...kv }, verdicts: [], nodeCalls: [], nodeReplies: [], summaries: [], posts: [] };
  const cindy = {
    ping: async () => ({ok:true,id:instanceId}),
    onHostMessage(fn) { listener = fn; },
    async send(message) {
      if (message.type === 'cindy-request') { host.summaries.push(message); throw Error('Unexpected model request'); }
      host.verdicts.push(message);
    },
    targets: { resolve: async ({ session }) => resolveSession(session) },
    node: { async request({ method, params }) {
      host.nodeCalls.push({ method });
      if (!worker) return { ok: false };
      const reply = await worker.request(method, params);
      host.nodeReplies.push({ method, reply });
      return reply.error ? { ok: false } : { ok: true, result: reply.result };
    } },
    fetch: async () => ({ ok: true, status: 200, body: JSON.stringify(latestRelease()) }),
  };
  if (chatHistory) cindy.host = { call: chatHistory, capabilities };
  if (contextStatus) {
    host.contributions = new Map();
    host.usageContributions = new Map();
    cindy.ping = async () => ({
      ok: true, id: instanceId,
      nativeUiConsumers: ['bili-context', 'bili-usage'].map(id => ({ id, sessionId: 'canonical' })),
    });
    cindy.request = async () => ({ context: { locale: 'zh-CN' } });
    cindy.ui = {
      async updateContribution(id, build, { sessionId }) {
        const output = id === 'bili-usage' ? host.usageContributions : host.contributions;
        output.set(sessionId, build());
      },
    };
  }
  class Channel {
    constructor() { channel = this; }
    postMessage(message) { host.posts.push(message); }
  }
  vm.runInNewContext(readFileSync(path.join(root, 'plugin/main.js'), 'utf8'), {
    cindy, crypto: webcrypto, BroadcastChannel: Channel,
    Date: class extends Date { static now() { return now(); } },
    clearTimeout, setTimeout: (callback, ms) => setTimeout(callback, ms).unref(),
    fetch: async (url, options) => {
      if (url === '/agent-models') return { json: async () => ({ ok: true, models: modelCatalog }) };
      if (url === '/kv') {
        if (options?.method === 'PUT') host.kv = JSON.parse(options.body);
        return { json: async () => structuredClone(host.kv) };
      }
      if (url === '/upstream.json') return { json: async () => JSON.parse(readFileSync(path.join(root, 'plugin/upstream.json'), 'utf8')) };
      throw Error('Unexpected endpoint');
    },
  });
  worker?.onNotification?.(message=>listener({type:'event',name:'node-notification',method:message.method,params:message.params}));
  host.emit = async message => {
    const start = host.verdicts.length;
    await listener(message);
    return host.verdicts.slice(start);
  };
  host.fromSettings = async message => {
    const start = host.posts.length;
    await channel.onmessage({ data: { from: 'settings', ...message } });
    return host.posts.slice(start);
  };
  return host;
}

export function payloadEvent(sessionId, request, { deadlineMs = 2000 } = {}) {
  return { type: 'event', name: 'will-model-request', hookId: 'synthetic-hook', deadline: Date.now() + deadlineMs,
    data: { sessionId, phase: 'payload', route: { agentKind: 'pi' }, request } };
}
