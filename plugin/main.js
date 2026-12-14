// Native Bili adapter for Cindy-authorized main chats and individually selected tasks.
const channel=new BroadcastChannel('billion-candy');
const stats={requests:0,received:0,transforms:0,blocks:0,errors:0,state:'waiting'};
// Accumulate diagnostic counters across upgrades of this plugin instance.
// Only static reason codes and counts are exposed, never request text or tool arguments.
const stages = { incremental:0, prewarm:0, rangesOffered:0, nudges:0, unreported:0, submitted:0, applied:0 };
const runtimeStatus = () => ({...stats,scope:'instance-history',historyAvailable:!activityError,stages:{...stages}});
function noteStage(reason) {
  stats.lastReason = reason;
  saveActivity();
  if (reason === 'incremental' || reason === 'prewarm') stages[reason]++;
}
function preparedReason(result, wireName, namespace) {
  if (result.state === 'disabled-by-bili') return 'disabled';
  if (result.request) {
    if (result.ranges?.length) stages.rangesOffered++;
    if (result.nudgeOutcome === 'injected') stages.nudges++;
    if (!result.nudgeOutcome) stages.unreported++;
    if (result.blocks) return 'folded';
    if (result.nudgeOutcome === 'injected') return 'nudged';
    return result.ranges?.length ? 'eligible' : 'no-range';
  }
  if (namespace === undefined) return 'identity';
  const {format,canPrepareResponses,canPrepareGoogle,canPrepareOpenAIChat} = result.receipt;
  if ((format === 'responses' && !canPrepareResponses) || (format === 'google' && !canPrepareGoogle) ||
      (format === 'openai' && !canPrepareOpenAIChat)) return 'unsupported-body';
  return wireName ? 'unsupported-body' : 'no-gateway';
}
const views=new Map();let config,runtimeGeneration,queue=Promise.resolve();
const contextStatusId = 'bili-context';
const usageStatusId = 'bili-usage';
const contextBySession = new Map();
const historyBySession = new Map();
const cindyUsageBySession = new Map();
const companionStatusSessions = new Set();
const loadingCompanionStatus = new Set();
const statusRefreshTimers = new Map();
const activeTurns = new Map();
const receiptCandidates = new Map();
const latestPayloads = new Map();
const listeningSince = Date.now();
const recentSessions = new Map();
const recentEvents = [];
const reportedUsage = {};
const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const hitRate = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const isCount = value => Number.isFinite(value) && value >= 0;
let statusConsumers;
let statusLocale = 'en';

function usageDetails(context, recorded) {
  if (!context && !recorded) return;
  // Cindy's supported harnesses report uncached input separately from
  // cache reads and writes. Match the task chip's denominator.
  const counts = new Map(context?.usage ?? []);
  const { input, output, cached, created } = recorded ?? {
    input: counts.get(0), output: counts.get(1), cached: counts.get(2), created: counts.get(3),
  };
  const measuredInput = isCount(input) && isCount(cached) ? input + cached + (created ?? 0) : undefined;
  return {
    input, output, cached, created,
    total: isCount(measuredInput) && isCount(output) ? measuredInput + output : undefined,
    hitPct: measuredInput > 0 ? 100 * cached / measuredInput : undefined,
    estimatedInput: isCount(input) ? undefined : context?.inputTokens,
  };
}

function routeChanged(previous, next) {
  return ['model', 'providerId', 'agentKind', 'agentDeviceId'].some(key =>
    previous?.[key] && next?.[key] && previous[key] !== next[key]);
}

function currentReply(context, recorded) {
  const reply = recorded?.current;
  if (!reply || (context?.model && context.model !== reply.model) || routeChanged(context, reply)) return;
  if (reply.at >= (context?.requestAt ?? context?.turnStarted ?? 0)) return reply;
}

function turnDetails(context, recorded) {
  if (recorded?.preparing) return;
  // A completed turn can reach the plugin before Cindy persists its reply.
  return usageDetails(context?.requestAt === undefined ? undefined : context,
    context?.usage?.length ? undefined : currentReply(context, recorded)?.counts);
}

function contextDetails(context, recorded) {
  if (recorded?.preparing) return;
  const { window, processingMs } = context ?? {};
  // The host measures occupancy even on routes where Bili never sees a
  // request. Never combine a count from one source with another's limit.
  if (!window && recorded?.hostContext) return recorded.hostContext;
  const latest = currentReply(context, recorded);
  // Repeated sends count the prompt multiple times in turn usage. Only a
  // verified single model request can estimate occupied context this way.
  const estimated = context?.estimatedWindow;
  // Only the same Bili snapshot can attest to both usage and capacity.
  const limit = Number.isSafeInteger(window?.windowLimit) && window.windowLimit > 0 ? window.windowLimit : undefined;
  const used = window?.windowTokens ?? estimated ?? (latest?.singleRequest ? usageDetails(undefined, latest.counts).total : undefined);
  if (![limit, used, processingMs].some(isCount)) return;
  return {
    limit,
    used,
    percent: limit > 0 && isCount(used) ? Math.min(100, Math.round(100 * used / limit)) : undefined,
    source: window ? 'bili' : isCount(estimated) ? 'request-input' : isCount(used) ? 'last-request' : undefined,
    processingMs,
    compressed: window?.compressedTokens,
    folds: window?.foldCount,
    recentFolds: window?.recentFolds,
  };
}

function compressionDetails(sessionId) {
  if (cindyUsageBySession.get(sessionId)?.preparing) return { state: 'waiting', reason: 'waiting-for-payload' };
  const context = contextBySession.get(sessionId);
  if (context?.compressionReason) return { state: 'unavailable', reason: context.compressionReason };
  const view = views.get(sessionId);
  if (context?.requestAt !== undefined) {
    return view && Date.now() - view.created <= 60000 ? { state: 'available' }
      : { state: 'unavailable', reason: 'no-fresh-view' };
  }
  if (cindyUsageBySession.get(sessionId)?.hostCompleted) return { state:'unavailable', reason:'no-fresh-view' };
  return { state: 'waiting', reason: 'waiting-for-payload' };
}

function showHistory(history) {
  if (!history?.turns) return;
  const { total, turns, completeTurns, cacheTurns, cacheInput, cacheHits, input, output, cached, created } = history;
  return {
    turns, cacheTurns, input, output, cached, created,
    total: turns === completeTurns ? total : undefined,
    hitPct: cacheInput > 0 ? 100 * cacheHits / cacheInput : undefined,
  };
}

async function readChatUsagePage(sessionId, args) {
  const result = await cindy.host.call('cindy_helper', 'get_chat_history', {
    session_ids: [sessionId], order: 'desc', include_rewound: false, include_full_history: false, ...args,
  });
  const resultText = result.content?.find(part => part.type === 'text')?.text;
  const page = result.structuredContent ?? JSON.parse(resultText ?? 'null');
  if (result.isError || !page?.ok || !Array.isArray(page.messages))
    throw Object.assign(Error('Cindy history unavailable'), { code: page?.errorCode ?? result.errorCode });
  return page;
}

function historyFailure(state, error) {
  state.historyStatus = ['PERMISSION_DENIED', 'HISTORY_SCOPE_DENIED'].includes(error?.code) ? 'denied' : 'unavailable';
  state.historyExpires = undefined;
  state.current = undefined;
  state.hostContext = undefined;
  state.hostCompleted = false;
  state.liveSample = undefined;
  if (state.historyStatus === 'denied') {
    state.revision = (state.revision ?? 0) + 1;
    state.latest = undefined;
    state.history = undefined;
  }
}

function readRecordedUsage(message, sessionId) {
  if (message.sessionId !== sessionId || message.role !== 'assistant') return;
  const meta = message.agentMeta;
  const usage = meta?.turnUsageDetails;
  if (!usage || meta.failedSamplingAttempt || meta.samplingAttemptPending) return;
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  const counts = { input: count(usage.inputTokens), output: count(usage.outputTokens),
    cached: count(usage.cacheReadTokens), created: count(usage.cacheCreateTokens ?? usage.cacheCreationTokens) };
  if (!Object.values(counts).some(value => isCount(value) && value > 0)) return;
  const id = message.clientId ?? message.id;
  if (typeof id !== 'string' || !id) return;
  return {
    id, at: Date.parse(message.createdAt), counts, model: usage.model, providerId: usage.providerId,
    costUsd: isCount(meta.turnCostUsd) ? meta.turnCostUsd : undefined,
    replyTo: meta.replyToClientId, singleRequest: (usage.trace?.requests ?? usage.steps) === 1 &&
      (usage.steps == null || usage.steps === 1) && (usage.perModelTokens?.length ?? 1) === 1,
  };
}

function latestReply(messages, sessionId, user) {
  // A newer reply can already exist before Cindy saves its usage.
  const reply = messages.find(message => message.sessionId === sessionId && message.role === 'assistant' &&
    (!user?.clientId || !message.agentMeta?.replyToClientId || message.agentMeta.replyToClientId === user.clientId));
  if (reply?.agentMeta?.turnCompleted === false || reply?.agentMeta?.endReason === 'aborted') return;
  return reply && readRecordedUsage(reply, sessionId);
}

function cindyUsage(sessionId) {
  let state = cindyUsageBySession.get(sessionId);
  if (!state) {
    state = {};
    cindyUsageBySession.set(sessionId, state);
    if (cindyUsageBySession.size > 128) cindyUsageBySession.delete(cindyUsageBySession.keys().next().value);
  }
  return state;
}

// Control also contains write operations. Restrict this reader to two
// read-only probes, scoped to the companion session resolved by the caller.
async function readHostState(sessionId) {
  if (!cindy.host?.capabilities) return;
  const caps = await cindy.host.capabilities();
  if (!caps?.ok) return;
  async function probe(group, name) {
    if (!caps.hostTools?.some(service => service.group === group && service.server === 'cindy_helper' &&
        service.available && service.tools?.includes(name))) return;
    try {
      const reply = await cindy.host.call('cindy_helper', name, { session_id: sessionId });
      if (reply.isError) return;
      const value = reply.structuredContent ?? JSON.parse(reply.content?.find(part => part.type === 'text')?.text ?? 'null');
      if (value?.ok && value.session_id === sessionId) return value;
    } catch { /* Older hosts may support only a subset of the probes. */ }
  }
  const [digest, runtime, capacity] = await Promise.all([
    probe('history', 'get_task_digest'),
    probe('control', 'get_session_runtime'),
    probe('control', 'get_session_context_window'),
  ]);
  const switchedAt = Math.max(Date.parse(digest?.last_route_change?.at) || 0,
    Date.parse(runtime?.last_route_change?.at) || 0);
  const state = { switchedAt, queued: digest?.queued_count > 0 || digest?.phase === 'provisioning' || !!runtime?.pending };
  const used = runtime?.context_tokens;
  const route = runtime?.effective;
  if (state.queued || !route || !Number.isSafeInteger(used) || used < 0) return state;
  const started = Date.parse(runtime.started_at);
  // A route switch can precede the next turn. Its initial counter may still
  // belong to the previous route, even after the queued input disappears.
  if (switchedAt && !(started >= switchedAt)) return state;
  const limit = capacity?.current_window;
  const matched = capacity?.available === true && Number.isSafeInteger(limit) && limit > 0 &&
    route.model && route.model === capacity.model && route.harness && route.harness === capacity.harness &&
    (route.provider_id ?? null) === (capacity.provider_id ?? null);
  state.measurement = { source:'cindy', used, ...(matched ? {limit, percent:Math.round(100 * used / limit)} : {}) };
  state.route = { model:route.model, providerId:route.provider_id };
  state.started = started;
  state.completed = runtime.phase === 'completed' && !runtime.active;
  state.running = runtime.phase === 'running' && runtime.active && Number.isFinite(started);
  return state;
}

function updateHostContext(state, host, live, user, reply, active) {
  const previous = state.liveSample;
  state.liveSample = undefined;
  state.hostContext = undefined;
  state.hostCompleted = false;
  if (!host?.measurement || state.preparing || routeChanged(host.route, live) ||
      routeChanged(host.route, state.current)) return;
  if (host.running) {
    // Runtime counters have no per-sample timestamp. A new turn can start
    // with the old counter. Require movement within this turn before use.
    const key = JSON.stringify([host.started, host.switchedAt, host.route, user?.clientId]);
    const used = host.measurement.used;
    const fresh = previous?.key === key && (previous.fresh || previous.used !== used);
    state.liveSample = {key, used, fresh};
    if (fresh) state.hostContext = host.measurement;
    return;
  }
  if (!host.completed || active || reply?.agentMeta?.turnCompleted === false ||
      reply?.agentMeta?.endReason === 'aborted' || reply?.agentMeta?.failedSamplingAttempt ||
      reply?.agentMeta?.samplingAttemptPending) return;
  if (user && (!reply || (reply.agentMeta?.replyToClientId && reply.agentMeta.replyToClientId !== user.clientId) ||
      !(Date.parse(reply.createdAt) >= Date.parse(user.createdAt)))) return;
  if (reply && Date.parse(reply.createdAt) < Math.max(host.switchedAt, live?.turnStarted ?? 0)) return;
  state.hostContext = host.measurement;
  state.hostCompleted = true;
}

async function refreshCindyUsage(sessionId, { force = false } = {}) {
  if (!cindy.host?.call) return;
  const state = cindyUsage(sessionId);
  if (!force && state.read && state.readRevision === state.revision) return state.read;
  if (!force && Date.now() - (state.checked ?? 0) < 2500) return state;
  state.checked = Date.now();
  const revision = state.revision;
  state.readRevision = revision;
  const read = (async () => {
    // The host returns complete message records. Retain only usage and
    // identifiers, and leave the paginated read to the history popover.
    const previous = contextBySession.get(sessionId);
    const [page, preparation] = await Promise.all([
      readChatUsagePage(sessionId, { roles: ['user', 'assistant'], limit: 8 }),
      readHostState(sessionId).catch(() => undefined),
    ]);
    if (state.read !== read || state.revision !== revision || state !== cindyUsageBySession.get(sessionId)) return state;
    state.historyStatus = undefined;
    const user = page.messages.find(message => message.role === 'user' && message.sessionId === sessionId);
    const latest = latestReply(page.messages, sessionId, user);
    const snapshot = JSON.stringify([latest?.id, latest?.counts]);
    if (state.snapshot !== snapshot) {
      state.snapshot = snapshot;
      state.history = undefined;
      state.historyExpires = undefined;
    }
    const context = contextBySession.get(sessionId);
    const userAt = Date.parse(user?.createdAt);
    const payload = latestPayloads.get(sessionId);
    const reply = page.messages.find(m => m.sessionId === sessionId && m.role === 'assistant');
    const latestMeasurement = Math.max(context?.requestAt ?? 0, context?.turnStarted ?? 0, latest?.at || 0,
      preparation?.measurement && !context?.requestAt ? Date.parse(reply?.createdAt) || preparation.started || 0 : 0);
    const preparing = preparation?.queued || preparation?.switchedAt > latestMeasurement;
    state.preparing = context === previous && !activeTurns.has(sessionId) && preparing;
    // A delayed reply may be newer than turn-start but answer an older user.
    const previousTurn = payload && userAt <= payload.at && payload.at < context?.turnStarted;
    const answersUser = !user || (latest?.replyTo && user.clientId
      ? latest.replyTo === user.clientId : latest?.at >= userAt);
    // Some routes don't emit turn events. A newer saved user turn supersedes
    // a previous Bili request, even if the model ID stayed the same.
    const lastActivity = context?.requestAt ?? context?.turnStarted;
    const afterPayload = !payload || userAt > payload.at;
    if (afterPayload && userAt > (lastActivity ?? payload?.at)) {
      // Preserve a boundary even while an aborted turn is being retried.
      // A page containing only the previous turn must not repopulate it.
      contextBySession.set(sessionId, { turnStarted: userAt });
      activeTurns.delete(sessionId);
      views.delete(sessionId);
      receiptCandidates.delete(sessionId);
      latestPayloads.delete(sessionId);
    }
    state.latest = latest;
    state.current = !activeTurns.has(sessionId) && !previousTurn && answersUser ? latest : undefined;
    const live = contextBySession.get(sessionId);
    updateHostContext(state, context === previous && !previousTurn ? preparation : undefined,
      live, user, reply, activeTurns.has(sessionId));
    if (!state.preparing && userAt > listeningSince && afterPayload && !live?.compressionReason &&
        live?.requestAt === undefined && currentReply(live, state)) {
      rememberContext(sessionId, { ...live, turnStarted: live?.turnStarted ?? userAt, compressionReason: 'no-payload' });
    } else publishContext(sessionId);
    return state;
  })().catch(error => {
    if (state.read === read && state.revision === revision) historyFailure(state, error);
    publishContext(sessionId);
    return state;
  }).finally(() => {
    if (state.read === read) state.read = undefined;
  });
  state.read = read;
  return read;
}

async function collectHistory(sessionId, stillCurrent = () => true) {
  const history = { turns: 0, cacheTurns: 0, cacheInput: 0, cacheHits: 0, completeTurns: 0, total: 0 };
  const turns = new Set();
  const cursors = new Set();
  let cursor;
  do {
    const page = await readChatUsagePage(sessionId, { roles: ['assistant'], limit: 50, ...(cursor ? { cursor } : {}) });
    if (!stillCurrent()) return;
    for (const message of page.messages) {
      const entry = readRecordedUsage(message, sessionId);
      const key = entry?.replyTo || entry?.id;
      if (!entry || turns.has(key)) continue;
      turns.add(key);
      history.turns++;
      if (isCount(entry.costUsd)) {
        history.costUsd = (history.costUsd ?? 0) + entry.costUsd;
        history.pricedTurns = (history.pricedTurns ?? 0) + 1;
      }
      for (const [field, value] of Object.entries(entry.counts)) {
        if (isCount(value)) history[field] = (history[field] ?? 0) + value;
      }
      const { total, hitPct, input, cached, created, output } = usageDetails(undefined, entry.counts);
      if (isCount(output)) history.outputTurns = (history.outputTurns ?? 0) + 1;
      if (isCount(hitPct)) {
        history.cacheTurns++;
        history.cacheInput += input + cached + (created ?? 0);
        history.cacheHits += cached;
        if (created > 0) history.cacheWrites = (history.cacheWrites ?? 0) + created;
      }
      if (isCount(total)) {
        history.completeTurns++;
        history.total += total;
      }
    }
    cursor = page.nextCursor;
    if ((page.hasMore && !cursor) || (cursor && (typeof cursor !== 'string' || cursors.has(cursor)))) throw Error('Invalid Cindy history cursor');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return history;
}

// Rebuild from saved replies, never add these totals to the native ledger.
// Multiple Bili lineages can correspond to a single Cindy conversation.
async function measuredOverview() {
  if (!cindy.host?.call) return;
  const cfg = await settings();
  const runtime = await maintenanceRpc('runtime/open', await runtimeParams(cfg));
  const sessions = new Map(), cursors = new Set();
  let cursor;
  do {
    const result = await cindy.host.call('cindy_helper','list_sessions',{
      source:'bot', limit:100, ...(cursor ? {cursor} : {}),
    });
    const page = result.structuredContent ?? JSON.parse(result.content?.find(x=>x.type==='text')?.text ?? 'null');
    if (result.isError || !page?.ok || !Array.isArray(page.sessions)) throw Error('Session directory unavailable');
    const candidates = page.sessions.filter(s=>s.companion?.role==='canonical' && s.companion.id &&
      typeof s.id === 'string' && !s.id.includes('::')).map(s=>({sessionId:s.id,id:s.companion.id}));
    if (candidates.length) {
      const bound = new Set(await maintenanceRpc('runtime/bound-companions',{candidates}));
      for (const {sessionId,id} of candidates) if (bound.has(sessionId)) sessions.set(sessionId,id);
    }
    cursor = page.nextCursor;
    if ((page.hasMore && !cursor) || (cursor && (typeof cursor !== 'string' || cursors.has(cursor)))) throw Error('Invalid directory cursor');
    cursors.add(cursor);
  } while (cursor);
  const totals = { chats:0, turns:0, cacheTurns:0, cacheInput:0, cacheHits:0, pricedTurns:0, outputTurns:0 };
  for (const [sessionId,id] of sessions) {
    const target = await cindy.targets.resolve({session:sessionId}).catch(()=>null);
    if (target?.kind !== 'bot' || target.id !== id) continue;
    const history = await collectHistory(sessionId);
    if (!history.turns) continue;
    totals.chats++;
    for (const k of ['turns','cacheTurns','cacheInput','cacheHits','cacheWrites','output','outputTurns','pricedTurns','costUsd']) {
      if (isCount(history[k])) totals[k] = (totals[k] ?? 0) + history[k];
    }
  }
  const current = await maintenanceRpc('component/status');
  if (current.runtimeId !== runtime.component.runtimeId) throw Error('Component changed');
  return totals;
}

async function readCindyHistory(sessionId, state) {
  if (!state || state.historyStatus) return;
  const snapshot = state.snapshot;
  // The history API does not return a revision. An edit or rewind can
  // change earlier pages without touching the newest assistant reply.
  if (state.historyKey === snapshot && Date.now() < state.historyExpires) return state.history;
  if (state.historyRead) return state.historyRead;
  const revision = state.revision;
  state.historyRead = (async () => {
    const current = () => state.revision === revision && state.snapshot === snapshot && !state.historyStatus;
    const history = await collectHistory(sessionId, current);
    if (!history || !current()) return;
    state.historyKey = snapshot;
    state.historyExpires = Date.now() + 30000;
    state.history = history;
    publishContext(sessionId);
    return history;
  })().catch(error => {
    if (state.revision === revision || error?.code === 'PERMISSION_DENIED') historyFailure(state, error);
    publishContext(sessionId);
    return state.history;
  }).finally(() => { state.historyRead = undefined; });
  return state.historyRead;
}

async function updateUsageHistory(sessionId, sample) {
  const recorded = cindyUsageBySession.get(sessionId);
  const cfg = config ? await config : await (await fetch('/kv')).json();
  if (!/^[a-f0-9-]{36}$/.test(cfg._nativeOwnerKey ?? '')) return;
  const history = await rpc('runtime/companion-usage', { ...await runtimeParams(cfg), sessionId, sample });
  if (recorded && recorded !== cindyUsageBySession.get(sessionId)) return;
  // A read started at mount can finish after a newer turn was recorded.
  if ((history?.turns ?? 0) >= (historyBySession.get(sessionId)?.turns ?? 0)) {
    historyBySession.delete(sessionId);
    historyBySession.set(sessionId, history);
    if (historyBySession.size > 128) historyBySession.delete(historyBySession.keys().next().value);
  }
  return historyBySession.get(sessionId);
}

function forgetCompanion(sessionId) {
  receiptCandidates.delete(sessionId);
  latestPayloads.delete(sessionId);
  if (views.get(sessionId)?.target.kind === 'bot') views.delete(sessionId);
  stopCompanionStatus(sessionId);
  contextBySession.delete(sessionId);
  historyBySession.delete(sessionId);
  cindyUsageBySession.delete(sessionId);
  publishContext(sessionId);
}

function usageHistory(sessionId, recorded) {
  if (recorded?.historyStatus === 'denied') return;
  return recorded?.history ?? historyBySession.get(sessionId);
}

function stopCompanionStatus(sessionId) {
  companionStatusSessions.delete(sessionId);
  clearTimeout(statusRefreshTimers.get(sessionId));
  statusRefreshTimers.delete(sessionId);
}

function loadCompanionStatus(sessionId) {
  if (loadingCompanionStatus.has(sessionId) || statusRefreshTimers.has(sessionId)) return;
  loadingCompanionStatus.add(sessionId);
  void cindy.targets.resolve({ session: sessionId }).then(async target => {
    if (target?.kind !== 'bot' || !target.id) return forgetCompanion(sessionId);
    if (!statusConsumers?.has(sessionId)) return;
    const mounted = companionStatusSessions.has(sessionId);
    companionStatusSessions.add(sessionId);
    if (!mounted) publishContext(sessionId);
    const recorded = await refreshCindyUsage(sessionId);
    if (!mounted && companionStatusSessions.has(sessionId) && !recorded?.latest &&
        recorded?.historyStatus !== 'denied' && !historyBySession.has(sessionId)) {
      await updateUsageHistory(sessionId).then(() => publishContext(sessionId)).catch(() => {});
    }
  }).catch(() => forgetCompanion(sessionId)).finally(() => {
    loadingCompanionStatus.delete(sessionId);
    // Hosted Codex may deliver neither turn events nor a payload. Refresh
    // only while the main chat's status bar is mounted, even with no popover.
    if (!cindy.host?.call || !companionStatusSessions.has(sessionId) ||
        cindyUsageBySession.get(sessionId)?.historyStatus === 'denied') return;
    statusRefreshTimers.set(sessionId, setTimeout(() => {
      statusRefreshTimers.delete(sessionId);
      if (statusConsumers?.has(sessionId)) loadCompanionStatus(sessionId);
    }, 3500));
  });
}

function publishContext(sessionId) {
  if (!statusConsumers?.has(sessionId)) return;
  void cindy.ui.updateContribution(contextStatusId, () => {
    const context = contextDetails(contextBySession.get(sessionId), cindyUsageBySession.get(sessionId));
    if (!context?.source && !companionStatusSessions.has(sessionId)) return { visible: false };
    const chinese = statusLocale === 'zh-CN';
    const label = chinese ? '上下文' : 'Context';
    const percent = isCount(context?.percent) ? `${context.percent}%`
      : isCount(context?.used) ? `${context.source === 'cindy' ? '' : '≈'}${compactTokens.format(context.used)} tok` : '—';
    const unavailable = compressionDetails(sessionId).reason === 'no-payload'
      ? (chinese ? ' · 压缩不可用' : ' · Compression unavailable') : '';
    return { title: `${label} ${percent}${unavailable}`, visible: true };
  }, { sessionId }).catch(() => {});
  void cindy.ui.updateContribution(usageStatusId, () => {
    const recorded = cindyUsageBySession.get(sessionId);
    if (recorded?.preparing) return { visible: false };
    const usage = turnDetails(contextBySession.get(sessionId), recorded);
    const history = showHistory(usageHistory(sessionId, recorded));
    if (!usage && !history && !recorded?.latest && !recorded?.historyStatus) return { visible: false };
    const chinese = statusLocale === 'zh-CN';
    let title = chinese ? 'Token 用量' : 'Token usage';
    if (isCount(usage?.total)) title = compactTokens.format(usage.total) + ' tok';
    else if (isCount(usage?.estimatedInput)) {
      title = (chinese ? '请求输入估算 ≈' : 'Estimated request input ≈') + compactTokens.format(usage.estimatedInput) + ' tok';
    }
    if (isCount(usage?.hitPct)) {
      title += (chinese ? ' · 缓存命中率 ' : ' · Cache hit rate ') + hitRate.format(usage.hitPct) + '%';
    } else if (!usage && isCount(history?.hitPct)) {
      title = (chinese ? '会话累计 · 缓存命中率 ' : 'Session total · Cache hit rate ') + hitRate.format(history.hitPct) + '%';
    }
    return { title, visible: true };
  }, { sessionId }).catch(() => {});
}

function rememberContext(sessionId, context) {
  const hadContext = contextBySession.delete(sessionId);
  if (context) {
    contextBySession.set(sessionId, context);
    if (contextBySession.size > 128) {
      const oldest = contextBySession.keys().next().value;
      contextBySession.delete(oldest);
      publishContext(oldest);
    }
    publishContext(sessionId);
  } else if (hadContext) {
    publishContext(sessionId);
  }
}

function clearTurnMetrics(sessionId, turnStarted, details) {
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) {
    recorded.revision = (recorded.revision ?? 0) + 1;
    recorded.preparing = false;
    recorded.current = undefined;
    recorded.hostContext = undefined;
    recorded.hostCompleted = false;
    recorded.liveSample = undefined;
    recorded.checked = undefined;
  }
  rememberContext(sessionId, { turnStarted, ...details });
}

function rememberBypass(sessionId, payload, route, reason) {
  if (latestPayloads.get(sessionId) !== payload) return;
  clearTurnMetrics(sessionId, payload.at, {
    model: route?.model, providerId: route?.providerId, compressionReason: reason,
  });
}

function rememberResult(sessionId, target, result, route, requestAt, compressionReason, gateway) {
  if (target.kind !== 'bot') return rememberContext(sessionId);
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) recorded.preparing = false;
  const snapshot = result.context;
  const window = snapshot && [snapshot.windowTokens, snapshot.compressedTokens].every(isCount)
    ? snapshot : undefined;
  const priorMs = activeTurns.has(sessionId) ? contextBySession.get(sessionId)?.processingMs : undefined;
  const processingMs = isCount(result.processingMs) ? (priorMs ?? 0) + result.processingMs : undefined;
  // Only a complete, unchanged Responses input measures what was sent.
  // A transformed request may be much smaller than this pre-fold estimate.
  const { inputTokens, canPrepareResponses } = result.receipt;
  const estimatedWindow = !result.request && canPrepareResponses && isCount(inputTokens) ? inputTokens : undefined;
  rememberContext(sessionId, { window, processingMs, inputTokens, estimatedWindow, gateway, requestAt,
    turnStarted: activeTurns.get(sessionId)?.startedAt, model: route?.model, providerId: route?.providerId,
    agentKind: route?.agentKind, agentDeviceId: route?.agentDeviceId, compressionReason });
}

// Persist diagnostics separately from live views. Never restore a pending
// compression, active turn, request body, message reference or permission.
const activityCounts = ['requests','received','transforms','errors'];
const usageFields = ['inputTokens','outputTokens','cacheReadTokens','cacheCreationTokens'];
let activityRevision = 0, activityReady, activityWrite, activityTimer;
let activityDirty = false, activityError = false;

function addCounters(dest, source, fields) {
  for (const key of fields) {
    const value = source?.[key];
    if (Number.isSafeInteger(value) && value >= 0) dest[key] = (dest[key] ?? 0) + value;
  }
}

function restoreActivity() {
  activityReady ??= (async () => {
    const params = await runtimeParams(await settings());
    const saved = await maintenanceRpc('runtime/activity',params);
    if (saved?.schema === 1) {
      if (!Number.isSafeInteger(saved.revision) || !Array.isArray(saved.sessions) || !Array.isArray(saved.events))
        throw Error('Invalid activity history');
      // New hooks can finish before this read returns. Merge that prefix
      // exactly once and give the new session details precedence.
      const merged = new Map(saved.sessions.map(session => [session.id,session]));
      for (const [id,session] of recentSessions) {
        const older = merged.get(id);
        merged.delete(id);
        merged.set(id,{...session, requests:session.requests + (older?.requests ?? 0)});
      }
      recentSessions.clear();
      for (const [id,session] of [...merged].slice(-128)) recentSessions.set(id,session);
      recentEvents.push(...saved.events.slice(0,100-recentEvents.length));
      addCounters(stats,saved.counters,activityCounts);
      addCounters(stages,saved.stages,Object.keys(stages));
      addCounters(reportedUsage,saved.usage,usageFields);
      stats.lastReason ??= saved.lastReason;
      activityRevision = saved.revision;
    }
    activityError = false;
    return params;
  })().catch(() => { activityReady = undefined; activityError = true; });
  return activityReady;
}

async function flushActivity() {
  if (activityWrite) return activityWrite;
  activityWrite = (async () => {
    const params = await restoreActivity();
    if (!params) return;
    while (activityDirty) {
      activityDirty = false;
      const snapshot = {
        schema:1, revision:activityRevision + 1, lastReason:stats.lastReason,
        counters:Object.fromEntries(activityCounts.map(key => [key,stats[key]])),
        stages:{...stages}, usage:{...reportedUsage},
        sessions:[...recentSessions.values()], events:recentEvents.slice(),
      };
      const revision = await maintenanceRpc('runtime/activity',{...params,snapshot});
      if (revision !== snapshot.revision) throw Error('Activity checkpoint failed');
      activityRevision = revision;
      activityError = false;
    }
  })().catch(() => {
    activityDirty = true;
    activityError = true;
  }).finally(() => { activityWrite = undefined; });
  return activityWrite;
}

function saveActivity() {
  activityDirty = true;
  // Never start a worker or wait on disk in the request verdict path.
  activityTimer ??= setTimeout(() => {
    activityTimer = undefined;
    void flushActivity();
  }, 50);
}

function recordEvent(event) {
  recentEvents.unshift({ at: Date.now(), ...event });
  if (recentEvents.length > 100) recentEvents.pop();
  saveActivity();
}

function recordRequest(sessionId, target, request, result, state) {
  const previous = recentSessions.get(sessionId);
  const session = {
    id: sessionId,
    label: typeof target.label === 'string' ? target.label.slice(0, 96) : undefined,
    kind: target.kind,
    model: typeof request?.model === 'string' ? request.model.slice(0, 96) : undefined,
    format: result?.receipt.format,
    requests: (previous?.requests ?? 0) + 1,
    at: Date.now(),
    state,
    reason: stats.lastReason,
    processingMs: result?.processingMs,
    inputTokens: result?.receipt.inputTokens,
    context: result?.context,
    nativeSessionId: result?.nativeSessionId,
  };
  recentSessions.delete(sessionId);
  recentSessions.set(sessionId, session);
  if (recentSessions.size > 128) recentSessions.delete(recentSessions.keys().next().value);
  const turn = activeTurns.get(sessionId);
  if (result && turn) turn.kind = target.kind;
  recordEvent({ state, sessionId, reason:session.reason, format: session.format, processingMs: session.processingMs });
}

function selectPrice(snapshot, candidate, latest) {
  const {model,providerId,agentKind,priority} = candidate;
  const provider = latest.providerId || providerId;
  if (!snapshot?.ok || !provider || typeof model !== 'string' || !agentKind) return;
  const quotes = snapshot.quotes?.find(entry => entry.model === model)?.quotes;
  if (!Array.isArray(quotes)) return;
  const matches = quotes.filter(q => q.currency === 'USD' && q.source === 'provider-reference' &&
    q.providerId?.toLowerCase() === provider.toLowerCase());
  const agent = agentKind === 'cc' ? 'claude-code' : agentKind;
  const exact = matches.filter(q => q.agents?.includes(agent));
  const eligible = exact.length ? exact : matches.filter(q => q.agents?.includes('pi'));
  if (eligible.length !== 1) return;
  const tariff = priority ? eligible[0].priority : eligible[0];
  if (!tariff) return;
  const {input,cached,created=0} = latest.counts;
  const total = input + cached + created;
  const bands = (tariff.inputTokenPriceBands ?? []).filter(b => total >= b.minInputTokens &&
    (b.maxInputTokens == null || total < b.maxInputTokens));
  if (bands.length > 1) return;
  const rate = key => bands[0]?.[key] ?? tariff[key];
  const price = {input:rate('inputPerMtok'),output:rate('outputPerMtok'),
    cacheRead:rate('cacheReadPerMtok'),cacheWrite:rate('cacheCreatePerMtok')};
  if (![price.input,price.cacheRead,price.output].every(isCount) || !price.input ||
      (created && !isCount(price.cacheWrite))) return;
  return price;
}

async function receiptPrice(candidate, latest) {
  if (!cindy.host?.capabilities) return;
  const caps = await cindy.host.capabilities();
  if (!caps?.ok || !caps.features?.['models.publicPrices']) return;
  const result = await cindy.host.call('model-prices','quote',{models:[candidate.model]});
  if (result.isError) return;
  const snapshot = result.structuredContent ?? JSON.parse(result.content?.find(x => x.type === 'text')?.text ?? 'null');
  return selectPrice(snapshot,candidate,latest);
}

// Usage is reported by turn. Only a fresh single-request reply with a
// matching user message, model, target and prepared view can enter Bili.
async function settleReply(candidate, eventCounts) {
  const { sessionId, target, model, requestId, at } = candidate;
  const current = () => receiptCandidates.get(sessionId) === candidate && !maintenance.active && Date.now()-at < 300000;
  if (!current()) return;
  const resolved = await cindy.targets.resolve({session:sessionId});
  if (!current() || resolved?.kind !== target.kind || resolved.id !== target.id) return;
  const page = await readChatUsagePage(sessionId, {roles:['user','assistant'],limit:8});
  if (!current()) return;
  const user = page.messages.find(m => m.role === 'user' && m.sessionId === sessionId);
  const latest = latestReply(page.messages, sessionId, user);
  if (!latest || !(latest.at >= at) || !user?.clientId || latest.replyTo !== user.clientId) return;
  if (!(Date.parse(user.createdAt) <= at) || !latest.singleRequest || latest.model !== model || routeChanged(candidate, latest)) return;
  const counts = latest.counts;
  if (eventCounts && Object.keys(counts).some(k => isCount(eventCounts[k]) && eventCounts[k] !== (counts[k] ?? 0))) return;
  if (![counts.input,counts.cached,counts.output].every(isCount)) return;
  // Resolve optional reference rates outside the hook. A slow or missing
  // quote must not prevent the token receipt from reaching the ledger.
  const price = await Promise.race([receiptPrice(candidate,latest).catch(()=>undefined),
    new Promise(resolve=>setTimeout(resolve,1500))]);
  if (!current()) return;
  receiptCandidates.delete(sessionId);
  await rpc('runtime/settle-usage',{sessionId,requestId,messageId:latest.id,counts,price});
}

function checkReceipt(candidate, counts) {
  // A saved reply may arrive shortly after the turn-end event. The next
  // payload invalidates this check even if its own hook is bypassed.
  if (!candidate || !cindy.host?.call) return;
  const check = async attempt => {
    try { await settleReply(candidate,counts); }
    catch { if (receiptCandidates.get(candidate.sessionId) === candidate) receiptCandidates.delete(candidate.sessionId); }
    if (receiptCandidates.get(candidate.sessionId) !== candidate) return;
    const delays = counts ? [500,2000] : [8000,16000,32000];
    if (attempt < delays.length) setTimeout(() => void check(attempt+1),delays[attempt]);
    else receiptCandidates.delete(candidate.sessionId);
  };
  return check(0);
}

async function refreshCompletedTurn(sessionId) {
  // On routes without payloads, the saved reply can arrive after turn-end.
  // Retry once while the same turn is still on screen.
  if (!cindy.host?.call) return;
  const state = cindyUsage(sessionId);
  const revision = state.revision;
  await refreshCindyUsage(sessionId);
  if (revision !== state.revision || state.historyStatus || currentReply(contextBySession.get(sessionId), state)) return;
  setTimeout(() => {
    if (state !== cindyUsageBySession.get(sessionId) || revision !== state.revision ||
        !companionStatusSessions.has(sessionId) || state.historyStatus || activeTurns.has(sessionId)) return;
    state.checked = undefined;
    void refreshCindyUsage(sessionId);
  }, 500);
}

function handleTurn(msg) {
  if (msg.dropped) {
    views.clear();
    activeTurns.clear();
    receiptCandidates.clear();
    for (const id of new Set([...contextBySession.keys(), ...cindyUsageBySession.keys()])) clearTurnMetrics(id, Date.now());
  }
  const { sessionId, usage, model } = msg.data ?? {};
  if (!sessionId) return;
  if (msg.name === 'did-turn-start') {
    activeTurns.delete(sessionId);
    receiptCandidates.delete(sessionId);
    const startedAt = Date.now();
    activeTurns.set(sessionId, {requests:0, startedAt});
    if (activeTurns.size > 128) activeTurns.delete(activeTurns.keys().next().value);
    clearTurnMetrics(sessionId, startedAt, { model });
    return;
  }
  const turn = activeTurns.get(sessionId);
  activeTurns.delete(sessionId);
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) {
    recorded.revision = (recorded.revision ?? 0) + 1;
    recorded.checked = undefined;
    recorded.history = undefined;
    recorded.historyExpires = undefined;
  }
  if (!turn?.kind) {
    if (msg.data?.endReason && msg.data.endReason !== 'completed') receiptCandidates.delete(sessionId);
    if (routeChanged(contextBySession.get(sessionId), { model })) {
      views.delete(sessionId);
      receiptCandidates.delete(sessionId);
      clearTurnMetrics(sessionId, turn?.startedAt ?? Date.now(), { model });
    }
    if (turn?.requests === 0 && msg.data?.endReason === 'completed' && usageFields.some(field => usage?.[field] > 0)) {
      views.delete(sessionId);
      rememberContext(sessionId, { turnStarted: turn.startedAt, model: model ?? contextBySession.get(sessionId)?.model,
        compressionReason: 'no-payload' });
    }
    if (companionStatusSessions.has(sessionId)) {
      if (turn && msg.data?.endReason === 'completed') void refreshCompletedTurn(sessionId);
      else void refreshCindyUsage(sessionId);
    }
    return;
  }
  // Keep the host's separate uncached, cache-read, and cache-write counts.
  const fields = usageFields;
  const entries = fields.flatMap((field, index) => isCount(usage?.[field]) ? [[index, usage[field]]] : []);
  const session = recentSessions.get(sessionId);
  if (entries.length) {
    const sample = {};
    for (const [index, value] of entries) {
      const field = fields[index];
      sample[field] = value;
      reportedUsage[field] = (reportedUsage[field] ?? 0) + value;
    }
    if (session) session.usage = sample;
    saveActivity();
  }
  const context = contextBySession.get(sessionId);
  if (isCount(context?.processingMs)) rememberContext(sessionId, { ...context, usage: entries });
  const { input, output, cached, created } = usageDetails({usage:entries});
  const counts = { input, output, cached, created };
  if (turn.requests !== 1 || msg.data.endReason !== 'completed') receiptCandidates.delete(sessionId);
  const settle = checkReceipt(receiptCandidates.get(sessionId), counts);
  const save = turn.kind === 'bot' && entries.length
    ? updateUsageHistory(sessionId, counts).then(() => publishContext(sessionId)).catch(() => {}) : undefined;
  return Promise.all([save,settle]);
}

function clearContext() {
  contextBySession.clear();
  statusConsumers?.forEach(publishContext);
}

function syncStatusConsumers(consumers = []) {
  statusConsumers = new Set(consumers.filter(item =>
    [contextStatusId, usageStatusId].includes(item.id) && item.sessionId)
    .map(item => item.sessionId));
  for (const sessionId of companionStatusSessions) {
    if (!statusConsumers.has(sessionId)) stopCompanionStatus(sessionId);
  }
  for (const sessionId of statusConsumers) {
    publishContext(sessionId);
    loadCompanionStatus(sessionId);
  }
}

function setStatusLocale(context) {
  statusLocale = (context?.uiLocale ?? context?.locale) === 'zh-CN' ? 'zh-CN' : 'en';
  statusConsumers?.forEach(publishContext);
}

let maintenance={active:false,phase:'idle',component:null,versions:[],migration:null,error:null};
const maintenanceResults=new Map();
let maintenanceStatusRequest;
const publishMaintenance=reqId=>channel.postMessage({from:'brain',type:'maintenance-state',...(reqId?{reqId}:{}),ok:true,maintenance:{...maintenance}});
let namespaceRequest;
async function pluginNamespace() {
  // Cindy's ping id is the installed storage part, including its namespace.
  if (typeof cindy.ping !== 'function') return;
  namespaceRequest ??= cindy.ping().then(({id}) => {
    if (id === 'billion-candy' || id === '_root__billion-candy') return null;
    const match = /^_ns__([a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?)__billion-candy$/.exec(id);
    if (match) return match[1];
    throw Error('Plugin instance identity unavailable');
  }).catch(() => { namespaceRequest=undefined; });
  return namespaceRequest;
}
async function runtimeParams(cfg) {
  return {ownerKey:cfg._nativeOwnerKey,namespace:await pluginNamespace()};
}
async function settings(){
  config ??= (async () => {
    const saved = await (await fetch('/kv')).json();
    if (/^[a-f0-9-]{36}$/.test(saved._nativeOwnerKey ?? '')) return saved;
    const next = { ...saved, _nativeOwnerKey: crypto.randomUUID() };
    const reply = await fetch('/kv', { method: 'PUT', body: JSON.stringify(next) });
    if (reply.ok === false) throw Error('Unable to save the engine owner key');
    return next;
  })().catch(error => { config = undefined; throw error; });
  return config;
}
const allow=hookId=>cindy.send({type:'event-verdict',hookId,action:'allow'});
const answer=(msg,result)=>cindy.send({type:'tool-result',callId:msg.callId,ok:true,result});
function piBinding(tools, schemaOf) {
  const calls = tools.filter(tool => tool?.name === 'cindy_mcp_call_tool');
  const lists = tools.filter(tool => tool?.name === 'cindy_mcp_list_tools');
  const call = calls[0];
  const properties = schemaOf(call)?.properties;
  return calls.length === 1 && lists.length === 1 && properties?.server && properties?.tool && properties?.args
    && schemaOf(lists[0])?.properties?.server ? call : undefined;
}
// Only Cindy's own MCP server names may carry the compression summary; another
// server can expose a tool with the same ghost_call suffix and arguments.
const cindyGatewayName = /^(?:mcp__cindy(?:_ghosts)?__ghost_call|mcp_cindy(?:_ghosts)?_ghost_call)$/;
function binding(request){
  const gateway=request.tools?.filter(t=>cindyGatewayName.test(t.name??'')&&t.input_schema?.properties?.ghost_id&&t.input_schema?.properties?.tool);
  if(gateway?.length===1)return gateway[0].name;
  const pi=request.tools?.find(t=>t.name==='cindy_mcp_call_tool'&&t.input_schema?.properties?.server&&t.input_schema?.properties?.args);
  return pi&&request.tools?.some(t=>t.name==='cindy_mcp_list_tools')?pi.name:undefined;
}
function claudeDeferredBinding(request, route) {
  if (route?.agentKind !== 'cc' && route?.agentKind !== 'claude-code') return;
  const search = request.tools?.find(tool => tool?.name === 'ToolSearch');
  if (search?.input_schema?.properties?.query?.type !== 'string') return;
  const first = request.messages?.[0];
  if (first?.role !== 'user' || !Array.isArray(first.content)) return;
  const inventory = first.content.find(block => block?.type === 'text' &&
    block.text?.startsWith('<system-reminder>\nThe following deferred tools are now available via ToolSearch.'));
  const names = inventory?.text.split('</system-reminder>', 1)[0].split('\n');
  return names?.includes('mcp__cindy__ghost_call') ? 'mcp__cindy__ghost_call' : undefined;
}
function codexBinding(tools, input, diagnostic) {
  // Only counts and fixed result codes leave this function in diagnostics.
  const catalogs = [tools];
  diagnostic.match = 'invalid';
  for (const item of input) {
    if (item?.type !== 'additional_tools' || item.role !== 'developer') continue;
    if (!Array.isArray(item.tools)) return;
    catalogs.push(item.tools);
  }
  diagnostic.catalogs = catalogs.length - 1;
  diagnostic.topLevelTools = tools.length;
  diagnostic.groups = 0;
  diagnostic.execs = 0;
  diagnostic.waits = 0;
  let selected, signature, execContract;
  let refreshed = false;
  for (const [index, catalog] of catalogs.entries()) {
    const groups = [{tools:catalog}];
    for (const tool of catalog) {
      if (tool?.type !== 'namespace' || tool.name !== 'functions') continue;
      if (tool.namespace || !Array.isArray(tool.tools)) return;
      groups.push({tools:tool.tools, namespace:'functions'});
    }
    const candidates = groups.filter(group => group.tools.some(t => t?.name === 'exec' || t?.name === 'wait'));
    if (!candidates.length) continue;
    diagnostic.groups += candidates.length;
    for (const candidate of candidates) {
      diagnostic.execs += candidate.tools.filter(t => t?.name === 'exec').length;
      diagnostic.waits += candidate.tools.filter(t => t?.name === 'wait').length;
    }
    if (candidates.length !== 1) return;
    const group = candidates[0];
    const pair = group.tools.filter(t => t?.name === 'exec' || t?.name === 'wait');
    // A hosted round trip can append a developer delta with just the
    // updated functions.exec description. It cannot establish a binding.
    if (pair.length === 1 && pair[0].name === 'exec' && diagnostic.source === 'developer' &&
        selected?.namespace === 'functions' && group.namespace === 'functions' && !selected.custom) {
      if (execSignature(pair[0]) !== execContract) {
        diagnostic.match = 'conflict';
        return;
      }
      refreshed = true;
      continue;
    }
    const binding = codexPair(group);
    if (!binding) return;
    // Complete replays must be identical. Never merge partial pairs or
    // mix a top-level declaration with a developer catalog.
    const contract = JSON.stringify([group.namespace, pair]);
    if (selected && (diagnostic.source === 'top-level' || contract !== signature)) {
      diagnostic.match = 'conflict';
      return;
    }
    selected = binding;
    signature = contract;
    execContract = execSignature(pair.find(tool => tool.name === 'exec'));
    diagnostic.source = index === 0 ? 'top-level' : 'developer';
    diagnostic.namespaced = !!group.namespace;
    diagnostic.custom = !!binding.custom;
  }
  if (refreshed) diagnostic.match = 'exec-refresh';
  else diagnostic.match = !selected ? 'absent' : diagnostic.groups > 1 ? 'repeated' : 'unique';
  return selected;
}

function execSignature(tool) {
  const { description, ...contract } = tool;
  return JSON.stringify(contract);
}

function codexPair(group) {
  const execs = group.tools.filter(t => t?.name === 'exec');
  const waits = group.tools.filter(t => t?.name === 'wait');
  const exec = execs[0], wait = waits[0];
  if (execs.length !== 1 || waits.length !== 1 || wait.type !== 'function' || exec.namespace || wait.namespace) return;
  const binding = { name:'exec', namespace:group.namespace };
  if (exec.type === 'function' && exec.parameters?.properties?.input?.type === 'string') return binding;
  if (exec.type === 'custom' && exec.format?.type === 'grammar' && exec.format.syntax === 'lark' &&
      typeof exec.format.definition === 'string' && exec.format.definition.includes('pragma_source') &&
      exec.format.definition.includes('@exec:') && wait.parameters?.properties?.cell_id?.type === 'string')
    return { ...binding, custom:true };
}
function responsesBinding(request, route, diagnostic) {
  const tools = request.tools ?? [];
  if (!Array.isArray(tools)) return;
  const isGateway = tool => tool?.type === 'function' &&
    tool.parameters?.properties?.ghost_id && tool.parameters?.properties?.tool;
  const gateways = [];
  for (const tool of tools) {
    if (isGateway(tool) && cindyGatewayName.test(tool.name ?? '')) {
      gateways.push({ name: tool.name });
    }
    if (tool?.type !== 'namespace' || !/^mcp__cindy(?:_ghosts)?$/.test(tool.name ?? '') || !Array.isArray(tool.tools)) continue;
    for (const nested of tool.tools) {
      if (nested?.name === 'ghost_call' && isGateway(nested)) {
        gateways.push({ name: nested.name, namespace: tool.name });
      }
    }
  }
  if (gateways.length === 1) return gateways[0];
  if (!gateways.length) {
    const functions = tools.filter(tool => tool?.type === 'function');
    const pi = piBinding(functions, tool => tool?.parameters);
    if (pi) return { name: pi.name };
    if (route?.agentKind === 'codex') return codexBinding(tools, request.input, diagnostic);
    if (route?.agentKind !== 'acp' || !/^(?:_root__|_ns__local__)grok-acp:grok$/.test(route.harnessId)) return;
    const search = functions.filter(tool => tool.name === 'search_tool');
    const use = functions.filter(tool => tool.name === 'use_tool');
    const properties = use[0]?.parameters?.properties;
    if (search.length === 1 && search[0].parameters?.properties?.query?.type === 'string' &&
      use.length === 1 && properties?.tool_name?.type === 'string' && properties?.tool_input?.type === 'object') {
      return { name: 'use_tool' };
    }
  }
}
function openAIChatBinding(request) {
  if (!Array.isArray(request.tools)) return;
  const gateways = request.tools.filter(tool => tool?.type === 'function' &&
    cindyGatewayName.test(tool.function?.name ?? '') &&
    tool.function?.parameters?.properties?.ghost_id && tool.function?.parameters?.properties?.tool);
  if (gateways.length === 1) return gateways[0].function.name;
  if (!gateways.length) return piBinding(request.tools.filter(tool => tool?.type === 'function').map(tool => tool.function),
    tool => tool?.parameters)?.name;
}
function googleBinding(tools, route) {
  if (!Array.isArray(tools)) return;
  const declarations = tools.flatMap(tool => Array.isArray(tool?.functionDeclarations) ? tool.functionDeclarations : []);
  const schemaOf = tool => tool?.parametersJsonSchema ?? tool?.parameters;
  const gateways = declarations
    .filter(tool => {
      const properties = schemaOf(tool)?.properties;
      return cindyGatewayName.test(tool?.name ?? '') &&
        properties?.ghost_id && properties?.tool;
    });
  if (gateways.length === 1) return gateways[0];
  if (gateways.length > 1) return;
  const pi = piBinding(declarations, schemaOf);
  if (pi) return pi;
  if (route?.agentKind !== 'acp' || !/(?:^|__|:)(?:cindy-antigravity-acp|agy-acp):agy$/.test(route.harnessId ?? '')) return;
  return declarations.find(tool => {
    const schema = schemaOf(tool);
    const fields = schema?.properties;
    return tool?.name === 'call_mcp_tool' && fields?.ServerName?.type === 'string' &&
      fields?.ToolName?.type === 'string' && fields?.Arguments &&
      Array.isArray(schema.required) && ['ServerName', 'ToolName', 'Arguments'].every(field => schema.required.includes(field));
  });
}
async function rpc(method,params){
  const reply=await cindy.node.request({method,params,timeoutMs:1000});
  if(!reply.ok)throw Error('Native worker unavailable');return reply.result;
}
async function handle(msg, payload){
  if(msg.type==='tool-call'){
    if (msg.tool === 'status') {
      const sessionId = msg.args?.session_context?.session_id;
      await flushActivity();
      const target = sessionId
        ? await cindy.targets.resolve({session:sessionId}).catch(() => undefined) : undefined;
      const status = runtimeStatus();
      if (target?.kind === 'bot' && target.id) {
        // A hosted retry can start inside the popover cache interval. Verify
        // a cached measurement against this session before returning it.
        const prior = contextBySession.get(sessionId);
        const recorded = cindyUsageBySession.get(sessionId);
        if (cindy.host?.capabilities || prior?.requestAt !== undefined || recorded?.current || (prior?.compressionReason === 'no-payload' && recorded?.latest)) {
          await refreshCindyUsage(sessionId, { force: true });
        }
        const live = contextBySession.get(sessionId);
        const refreshed = cindyUsageBySession.get(sessionId);
        const context = contextDetails(live, refreshed);
        const expired = live?.requestAt !== undefined && Date.now() - live.requestAt > 60000;
        if (context?.source && (!expired || context.source === 'cindy') && (!refreshed?.historyStatus || activeTurns.has(sessionId))) {
          status.currentContext = context;
        }
        if (live?.gateway && !expired && !refreshed?.preparing) status.currentGateway = live.gateway;
        status.currentCompression = compressionDetails(sessionId);
      } else if (sessionId && (views.get(sessionId)?.target.kind === 'bot' || cindyUsageBySession.has(sessionId) ||
          contextBySession.get(sessionId)?.requestAt !== undefined)) {
        forgetCompanion(sessionId);
      }
      return answer(msg,status);
    }
    if (msg.tool === 'read_turn_usage') {
      // Cindy supplies this session context for the bound App view.
      const sessionId = msg.args?.session_context?.session_id;
      const empty = () => answer(msg, {content:[{type:'text',text:'{}'}]});
      if (!sessionId) return empty();
      const target = await cindy.targets.resolve({session:sessionId}).catch(() => undefined);
      if (target?.kind !== 'bot' || !target.id) {
        forgetCompanion(sessionId);
        return empty();
      }
      const recorded = await refreshCindyUsage(sessionId);
      if (msg.args?.view === 'history') await readCindyHistory(sessionId, recorded);
      if (!usageHistory(sessionId, recorded) && msg.args?.view !== 'context' &&
          !recorded?.latest && recorded?.historyStatus !== 'denied') {
        await updateUsageHistory(sessionId).catch(() => {});
      }
      if (recorded !== cindyUsageBySession.get(sessionId)) return empty();
      const context = contextBySession.get(sessionId);
      const details = { turn: turnDetails(context, recorded), context: contextDetails(context, recorded),
        history: showHistory(usageHistory(sessionId, recorded)), historyStatus: recorded?.historyStatus,
        compression: msg.args?.view === 'context' ? compressionDetails(sessionId) : undefined };
      return answer(msg, { content: [{ type: 'text', text: JSON.stringify(details) }] });
    }
    const sessionId = msg.args?.session_context?.session_id;
    const view = views.get(sessionId);
    if (msg.tool !== 'compress' || !view || Date.now() - view.created > 60000 ||
        (view.target.kind === 'bot' && compressionDetails(sessionId).state !== 'available') ||
        typeof msg.args?.content !== 'string' || msg.args.content.length > 128000)
      return answer(msg,{status:'unavailable',applied:false,message:'No fresh authorized Bili view for this conversation. Continue normally.'});
    stages.submitted++;
    saveActivity();
    view.pending={content:msg.args.content,binding:view.binding,count:view.count};
    return answer(msg,{status:'pending',applied:false,message:'Queued only. The next freshly authorized unchanged-history request commits native compression. Continue normally; do not repeat this call.'});
  }
  if (msg.type !== 'event') return;
  if(msg.name!=='will-model-request'||!msg.hookId)return;
  const {sessionId, request} = msg.data;
  const started = Date.now();
  let submitted = false;
  let bypassReason;
  let target, timer;
  // Bound host and worker waits as well as the upload loop. Late replies
  // cannot resume this request after its allow verdict.
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Deadline')), msg.deadline - Date.now() - 20);
  });
  const wait = operation => Promise.race([operation, timeout]);
  try{
    if (Date.now()+40 >= msg.deadline) { noteStage('deadline'); return allow(msg.hookId); }
    const route=msg.data.route;
    if (route?.agentKind && !['pi','cc','claude-code','codex'].includes(route.agentKind) &&
      !(route.agentKind==='acp' && typeof route.harnessId==='string' && route.harnessId)) { noteStage('route'); return allow(msg.hookId); }
    // With no defaultOn, Cindy dispatches payloads only for a task selection
    // or a companion grant. Resolve the storage boundary for this session.
    target=await wait(cindy.targets.resolve({session:sessionId}));
    if (Date.now()+40 >= msg.deadline) throw Error('Deadline');
    if(!target?.id||(target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId))) { noteStage('target'); return allow(msg.hookId); }
    const serialized = msg.data.retained?.length ? undefined : JSON.stringify(request);
    if(!serialized || serialized.length>950000){
      bypassReason = msg.data.retained?.length ? 'retained' : 'oversized';
      noteStage(bypassReason);
      stats.state='oversized';
      recordRequest(sessionId, target, request, undefined, stats.state);
      return allow(msg.hookId);
    }
    const cfg=await wait(settings());
    const params=await wait(runtimeParams(cfg));
    if (Date.now()+40 >= msg.deadline) throw Error('Deadline');
    const runtime=await wait(rpc('runtime/open',params));
    const generation=runtime.component?.componentId+':'+runtime.component?.generation+':'+runtime.component?.runtimeId;
    if(runtimeGeneration!==generation){views.clear();clearContext();runtimeGeneration=generation;}
    stats.engineVersion=runtime.component?.version;
    stats.lastRollback=runtime.component?.lastRollback??null;
    const chatGateway=openAIChatBinding(request);
    const google = Array.isArray(request.contents);
    const format=google?'google':Array.isArray(request.input)?'responses':chatGateway?'openai':'anthropic';
    const history=google?request.contents:format==='responses'?request.input:request.messages;
    const diagnostic = format === 'responses' && route?.agentKind === 'codex' ? {} : undefined;
    const responseGateway=format==='responses'?responsesBinding(request,route,diagnostic):undefined;
    if (diagnostic && !diagnostic.match) diagnostic.match = responseGateway ? 'direct' : 'invalid';
    const googleSdk = google && route?.agentKind === 'pi' && request.tools === undefined && Array.isArray(request.config?.tools);
    const googleGateway=google?googleBinding(googleSdk?request.config.tools:request.tools,route):undefined;
    const anthropicGateway=format==='anthropic'&&Array.isArray(history)&&request.max_tokens?binding(request):undefined;
    const deferredGateway=format==='anthropic'&&Array.isArray(history)&&request.max_tokens&&!anthropicGateway
      ?claudeDeferredBinding(request,route):undefined;
    const wireName=params.namespace===undefined?undefined:google?googleGateway?.name:format==='responses'?responseGateway?.name:
      format==='openai'?chatGateway:anthropicGateway??deferredGateway;
    const googleSchema=googleGateway?.parametersJsonSchema??googleGateway?.parameters;
    const wireToolSummary=googleSchema?.required?.includes('toolSummary')===true;
    const prior=views.get(sessionId);
    const match = prior?.target.kind === target.kind && prior.target.id === target.id && !routeChanged(prior.route, route);
    const pending = wireName && match && prior.format === format && Date.now()-prior.created < 60000
      ? prior.pending : undefined;
    if (wireName || !match) views.delete(sessionId);
    const label = typeof target.label === 'string' ? target.label.slice(0, 96) : undefined;
    const id = crypto.randomUUID();
    const metadata = JSON.stringify({sessionId,target:{kind:target.kind,id:target.id,label},wireName,
      wireNamespace:responseGateway?.namespace,wireCustom:responseGateway?.custom,wireToolSummary,deferredGateway,googleSdk,pending});
    // Both fragments are JSON.stringify output. Reuse the size-checked body.
    const text = metadata.slice(0,-1) + ',"request":' + serialized + '}';
    for(let offset=0;offset<text.length;offset+=16000){
      if(Date.now()+40>=msg.deadline)throw Error('Deadline');
      await wait(rpc('bridge/upload',{id,offset,text:text.slice(offset,offset+16000)}));
    }
    if(Date.now()+40>=msg.deadline)throw Error('Deadline');
    const result=await wait(rpc('bridge/prepare',{id}));
    const reason = preparedReason(result, wireName, params.namespace);
    noteStage(reason);
    stats.nudgeOutcome = result.nudgeOutcome;
    stats.growthThreshold = result.growthThreshold;
    stats.received++;stats.format=result.receipt.format;stats.messageCount=result.receipt.messageCount;
    stats.state=result.state;stats.blocks=result.blocks??0;
    stats.ranges=(result.ranges??[]).map(({startRef,endRef,count})=>({startRef,endRef,count}));
    if (result.request) {
      if(Date.now()+20>=msg.deadline)throw Error('Deadline');
      // This diagnostic contains only the native apply flag/count, no summary text.
      if(result.outcome){try{const outcome=JSON.parse(result.outcome.content[0].text);stats.lastApplied=outcome.outcome==='applied';if(stats.lastApplied)stages.applied++;}catch{stats.lastApplied=false;}}
      stats.transforms++;
    }
    const verdict = result.request
      ? cindy.send({type:'event-verdict',hookId:msg.hookId,action:'transform',request:result.request})
      : allow(msg.hookId);
    submitted = true;
    void Promise.resolve(verdict).then(
      () => {
        recordRequest(sessionId, target, request, result, result.state);
        if (latestPayloads.get(sessionId) !== payload) return;
        if (result.request && result.nativeSessionId) {
          for (const [key,view] of views) if (Date.now()-view.created >= 60000) views.delete(key);
          views.set(sessionId,{target:{kind:target.kind,id:target.id},format,created:Date.now(),route,
            binding:result.nativeSessionId,count:history.length});
        }
        if (result.request && result.usageRequestId && cindy.host?.call) {
          const candidate = {sessionId,target,model:request.model,requestId:result.usageRequestId,at:started,
            agentKind:route?.agentKind,providerId:route?.providerId,
            priority:request.service_tier === 'priority' || Boolean(route?.fastMode)};
          receiptCandidates.set(sessionId,candidate);
          if (receiptCandidates.size>128) receiptCandidates.delete(receiptCandidates.keys().next().value);
          // Some companion routes omit lifecycle events. Still require
          // explicit single-request proof from the persisted turn.
          if (!activeTurns.has(sessionId)) {
            setTimeout(() => void checkReceipt(candidate), 8000);
          }
        }
        rememberResult(sessionId, target, result, route, started, result.request ? undefined : reason, diagnostic);
      },
      () => rememberBypass(sessionId, payload, route, 'failed'),
    );
    return verdict;
  }catch(error){
    bypassReason = error?.message === 'Deadline' ? 'deadline' : 'failed';
    noteStage(bypassReason);
    stats.errors++;
    stats.state='bypassed';
    if (target) recordRequest(sessionId, target, request, undefined, stats.state);
    return allow(msg.hookId);
  }
  finally {
    clearTimeout(timer);
    if (!submitted && latestPayloads.get(sessionId) === payload) {
      views.delete(sessionId);
      if (!target?.id) forgetCompanion(sessionId);
      else if (target.kind === 'bot' && bypassReason) rememberBypass(sessionId, payload, msg.data.route, bypassReason);
      else rememberContext(sessionId);
    }
  }
}
cindy.onHostMessage(msg=>{
  if (msg.type === 'ui-consumers' && cindy.ui) return syncStatusConsumers(msg.consumers);
  if (msg.type === 'host-context-changed') return setStatusLocale(msg.context);
  if(msg.type==='event'&&msg.name==='node-notification'&&msg.method==='component-progress'){
    if(maintenance.active&&['validating','probing','preparing-state','activating','rolling-back','failed'].includes(msg.params?.phase)){
      maintenance.phase=msg.params.phase;publishMaintenance();
    }
    return;
  }
  if (msg.type === 'event' && msg.name === 'will-model-request' && msg.hookId) {
    if (maintenance.active || msg.data?.phase !== 'payload') return allow(msg.hookId);
    const { sessionId, request, route } = msg.data;
    if (request?.type === 'response.create' && request.generate === false) {
      noteStage('prewarm');
      return allow(msg.hookId);
    }
    stats.requests++;
    const context = contextBySession.get(sessionId);
    const payload = { at: Date.now() };
    const switched = routeChanged(context, route) || routeChanged(views.get(sessionId)?.route, route);
    if (switched) views.delete(sessionId);
    latestPayloads.delete(sessionId);
    latestPayloads.set(sessionId, payload);
    if (latestPayloads.size>128) latestPayloads.delete(latestPayloads.keys().next().value);
    receiptCandidates.delete(sessionId);
    const turn = activeTurns.get(sessionId);
    if (turn) turn.requests++;
    const bypass = reason => {
      rememberBypass(sessionId, payload, route, reason);
      noteStage(reason);
      return allow(msg.hookId);
    };
    if (request?.previous_response_id || request?.conversation) {
      return bypass('incremental');
    }
    if (!Number.isFinite(msg.deadline) || Date.now()+40 >= msg.deadline) {
      return bypass('deadline');
    }
    if (switched) clearTurnMetrics(sessionId, payload.at);
    // A shorter budget may expire before another session releases the queue.
    let waiting = true, timer;
    const expired = new Promise(resolve => {
      timer = setTimeout(() => {
        waiting = false;
        resolve(bypass('deadline'));
      }, msg.deadline - Date.now() - 40);
    });
    const next = queue.then(() => {
      clearTimeout(timer);
      if (waiting) return handle(msg, payload);
    });
    queue = next.catch(() => {});
    return Promise.race([next, expired]);
  }
  if (msg.type === 'event' && (msg.name === 'did-turn-start' || msg.name === 'did-turn-end')) {
    // Order turn bookkeeping with payloads. The caller may await the ledger
    // write, but the next model request does not depend on it.
    let write;
    const applied = queue.then(() => { write = handleTurn(msg); });
    queue = applied.catch(() => {});
    return applied.then(() => write);
  }
  if (msg.type !== 'tool-call') return;
  if (msg.tool === 'read_turn_usage' || msg.tool === 'status') return handle(msg);
  const next=queue.then(()=>handle(msg));queue=next.catch(()=>{});return next;
});
if (cindy.ui) {
  void cindy.ping().then(reply => {
    if (!statusConsumers) syncStatusConsumers(reply.nativeUiConsumers);
  }).catch(() => {});
  void cindy.request({ kind: 'app-context' }).then(reply => setStatusLocale(reply.context)).catch(() => {});
}

async function maintenanceRpc(method,params={}){
  const reply=await cindy.node.request({method,params,timeoutMs:60000,maxTotalMs:180000});
  if(!reply.ok)throw Error('COMPONENT_WORKER_UNAVAILABLE');return reply.result;
}
async function maintain(data){
  if(maintenanceResults.has(data.reqId)){
    channel.postMessage({from:'brain',reqId:data.reqId,...maintenanceResults.get(data.reqId)});return;
  }
  if(maintenance.active){publishMaintenance(data.reqId);return;}
  if(data.type==='maintenance-status'){
    try {
      maintenanceStatusRequest ??= (async () => {
        const cfg=await settings();
        const params=await runtimeParams(cfg);
        await maintenanceRpc('runtime/open',params);
        const [component,versions,migration]=await Promise.all([
          maintenanceRpc('component/status'),maintenanceRpc('component/versions'),maintenanceRpc('runtime/migration-status',params),
        ]);
        if(!maintenance.active)maintenance={...maintenance,component,versions,migration};
      })().finally(() => { maintenanceStatusRequest=undefined; });
      await maintenanceStatusRequest;
      publishMaintenance(data.reqId);
    } catch {
      channel.postMessage({from:'brain',reqId:data.reqId,type:'maintenance-state',ok:false,
        maintenance:{...maintenance,error:'COMPONENT_WORKER_UNAVAILABLE'}});
    }
    return;
  }
  maintenance={...maintenance,active:true,phase:'opening',error:null};publishMaintenance();
  try{
    // Existing payload processing drains first. New payloads bypass immediately
    // while explicit maintenance owns the engine; no chat enters a half-switch.
    await queue;
    const cfg=await settings();
    const params=await runtimeParams(cfg);
    const runtime=await maintenanceRpc('runtime/open',params);
    maintenance.component=runtime.component;
    maintenance.phase='idle';
    try{
      if(data.type==='export-local-state'||data.type==='import-local-state'){
        const importing=data.type==='import-local-state';
        maintenance.phase=importing?'importing':'exporting';
        publishMaintenance();
        const method=importing?'runtime/migration-import':'runtime/migration-export';
        await flushActivity();
        maintenance.migration=await maintenanceRpc(method,params);
        if(importing){
          activityReady=undefined;
          activityRevision=0;
          views.clear();
          clearContext();
          historyBySession.clear();
          runtimeGeneration=undefined;
        }
        maintenance.phase='idle';
      }
      if(data.type==='update-component'){
        const result=await maintenanceRpc('component/activate-bundled',{tag:data.id});
        if(result.state!=='activated'&&result.state!=='current')throw Error(result.error);
        views.clear();
        clearContext();
        runtimeGeneration=undefined;
        maintenance.phase='updated';
      }
      if(data.type==='rollback-component'){
        views.clear();
        clearContext();
        runtimeGeneration=undefined;
        await maintenanceRpc('component/rollback',{id:data.id});
      }
      if(data.type==='remove-component'){
        await maintenanceRpc('component/remove',{id:data.id});
        maintenance.phase='removed';
      }
    }catch{
      maintenance.error=['export-local-state','import-local-state'].includes(data.type)?'MIGRATION_OPERATION_FAILED':'COMPONENT_OPERATION_FAILED';
    }
    await maintenanceRpc('runtime/open',params);
    maintenance.component=await maintenanceRpc('component/status');
    maintenance.versions=await maintenanceRpc('component/versions');
    maintenance.migration=await maintenanceRpc('runtime/migration-status',params);
    stats.engineVersion=maintenance.component.version;
    stats.lastRollback=maintenance.component.lastRollback;
  }catch{
    maintenance.phase='failed';maintenance.error='COMPONENT_WORKER_UNAVAILABLE';maintenance.component=null;maintenance.versions=[];
  }finally{
    maintenance.active=false;
    recordEvent({ state: maintenance.error ? 'maintenance-failed' : data.type });
    const result={ok:!maintenance.error,type:'maintenance-state',maintenance:{...maintenance}};
    maintenanceResults.set(data.reqId,result);
    if(maintenanceResults.size>64)maintenanceResults.delete(maintenanceResults.keys().next().value);
    channel.postMessage({from:'brain',reqId:data.reqId,...result});
  }
}

const pendingChecks = new Set();
const pendingSessionReads = new Set();
let overviewRequest, measuredRequest;
async function readNative(method, params) {
  const cfg = await settings();
  await maintenanceRpc('runtime/open', await runtimeParams(cfg));
  return maintenanceRpc(method, params);
}
const stableTag = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

channel.onmessage = async ({ data }) => {
  if (data?.from !== 'settings' || typeof data.reqId !== 'string') return;
  if(['rollback-component','remove-component'].includes(data.type)&&
    (typeof data.id!=='string'||!/^[a-f0-9]{64}$/.test(data.id)))return;
  if(data.type==='update-component'&&(typeof data.id!=='string'||!stableTag.test(data.id)))return;
  if(['maintenance-status','update-component','rollback-component','remove-component','export-local-state','import-local-state'].includes(data.type))return maintain(data);
  if (data.type === 'status' || data.type === 'dashboard') await flushActivity();
  if (data.type === 'status') {
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: true, stats: runtimeStatus() });
    return;
  }
  if (data.type === 'measured-overview') {
    if (pendingSessionReads.has(data.reqId)) return;
    pendingSessionReads.add(data.reqId);
    measuredRequest ??= measuredOverview().catch(()=>null).finally(()=>{ measuredRequest = undefined; });
    const usage = await measuredRequest;
    pendingSessionReads.delete(data.reqId);
    channel.postMessage({from:'brain',reqId:data.reqId,ok:!!usage,usage});
    return;
  }
  if (data.type === 'native-overview') {
    overviewRequest ??= readNative('runtime/overview').catch(() => null)
      .finally(() => { overviewRequest = undefined; });
    const overview = await overviewRequest;
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: overview !== null, overview });
    return;
  }
  if (data.type === 'native-sessions' || data.type === 'native-session-detail') {
    if (pendingSessionReads.has(data.reqId)) return;
    pendingSessionReads.add(data.reqId);
    try {
      const result = data.type === 'native-sessions'
        ? await readNative('runtime/sessions', data.query ?? {})
        : await readNative('runtime/session-detail', { id: data.id });
      channel.postMessage({ from: 'brain', reqId: data.reqId, ok: result != null, result });
    } catch {
      channel.postMessage({ from: 'brain', reqId: data.reqId, ok: false });
    } finally {
      pendingSessionReads.delete(data.reqId);
    }
    return;
  }
  if (data.type === 'dashboard') {
    const sessions = [...recentSessions.values()].reverse();
    const compressed = sessions.map(session => session.context?.compressedTokens).filter(isCount);
    const protocols = new Map();
    let recentRecovered = null;
    for (const session of sessions) {
      const format = session.format ?? '';
      const protocol = protocols.get(format) ?? { format, sessions: 0, requests: 0, folds: null };
      protocol.sessions++;
      protocol.requests += session.requests;
      if (isCount(session.context?.foldCount)) protocol.folds = (protocol.folds ?? 0) + session.context.foldCount;
      protocols.set(format, protocol);
      for (const fold of session.context?.recentFolds ?? []) {
        recentRecovered = (recentRecovered ?? 0) + Math.max(0, fold.originalTokens - fold.summaryTokens);
      }
    }
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: true, stats: {
      requests: stats.requests, received: stats.received, transforms: stats.transforms,
      stages:{...stages}, lastReason:stats.lastReason,
      errors: stats.errors, engineVersion: stats.engineVersion, tracked: sessions.length, historyAvailable:!activityError,
      recentCompressed: compressed.length ? compressed.reduce((sum, count) => sum + count, 0) : null,
      recentRecovered, ...reportedUsage,
    }, protocols: [...protocols.values()], sessions, events: recentEvents.slice() });
    return;
  }
  if (data.type !== 'check-upstream') return;
  if (pendingChecks.has(data.reqId)) return;
  pendingChecks.add(data.reqId);
  const respond = result => channel.postMessage({ from: 'brain', reqId: data.reqId, ...result });
  try {
    const reply = await cindy.fetch({
      url: 'https://api.github.com/repos/ranxianglei/billion-context/releases/latest',
      headers: { Accept: 'application/vnd.github+json' },
      timeoutMs: 10000,
    });
    if (!reply.ok || reply.status !== 200) throw new Error('GitHub HTTP ' + (reply.status ?? 'unknown'));
    const release = JSON.parse(reply.body);
    if (release.draft || release.prerelease || !stableTag.test(release.tag_name)) {
      throw new Error('Expected an official stable release');
    }
    const { version: activeVersion, bundledVersion } = maintenance.component ?? {};
    const latest = release.tag_name.slice(1).split('.').map(BigInt);
    const active = activeVersion?.split('.').map(BigInt);
    const differing = active ? latest.findIndex((part, index) => part !== active[index]) : -1;
    const updateAvailable = differing >= 0 && latest[differing] > active[differing];
    respond({ ok: true, tag: release.tag_name, updateAvailable,
      publishedAt: typeof release.published_at === 'string' ? release.published_at : undefined,
      notes: typeof release.body === 'string' ? release.body.trim().slice(0, 2400) : undefined,
      installable: updateAvailable && release.tag_name === 'v' + bundledVersion });
  } catch (error) {
    respond({ ok: false, error: String(error?.message || error) });
  } finally {
    pendingChecks.delete(data.reqId);
  }
};
