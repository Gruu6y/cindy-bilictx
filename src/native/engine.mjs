// Unmodified upstream prepare/tool APIs; no provider forwarding or summary model calls.
import { beforeReceipt, stampPrice, settleEconomics, receiptTotals, readEconomics } from './economics.mjs';
import { countSystemAndToolsTokens, createEngineContext } from '../../upstream/billion-context/src/server.ts';
import { loadOptions } from '../../upstream/billion-context/src/config.ts';
import { estimateCoreMessages } from '../../upstream/billion-context/src/preflight.ts';
import { countLoadedToolTokens } from '../../upstream/billion-context/src/server/budget.ts';
import { buildSessionCacheReport, recordCacheFoldsFromBlocks, recordContextObservation } from '../../upstream/billion-context/src/cache-ledger.ts';
import { buildContextView } from '../../upstream/billion-context/src/context-view.ts';
import { buildOverview, buildSessionDetail, buildSessionList } from '../../upstream/billion-context/src/web/sessions-data.ts';
import { resolveCompress, resolveCompressPrompts, resolveCompressSurfaceDetailed, resolveRequestConfig } from '../../upstream/billion-context/src/compress-settings.ts';
import { prepareAnthropic } from '../../upstream/billion-context/src/server/prepare-anthropic.ts';
import { prepareResponses } from '../../upstream/billion-context/src/server/prepare-responses.ts';
import { prepareGoogle } from '../../upstream/billion-context/src/server/prepare-google.ts';
import { prepareOpenai } from '../../upstream/billion-context/src/server/prepare-openai.ts';
import { hasCompactionPrompt, hasCompactionTrigger } from '../../upstream/billion-context/src/codex-compact.ts';
import { applyUsageSample, handlePluginManifest, handlePluginTool, preparePluginWireMetadata, recordPluginSession, rememberPluginMessages } from '../../upstream/billion-context/src/plugin.ts';
import { flushAllSessions, getSessionAsync, listSessions, markDirty, storeEffectiveConfig, withSessionLock } from '../../upstream/billion-context/src/session.ts';
import { detectWireFormat, anthropicToCore, openaiToCore, responsesToCore, googleToCore, extractSystem } from 'acp-kernel/wire';

// The build injects the identity of the exact source used for this component.
// The loader checks it against the hashed manifest before creating the engine.
export const componentInfo = __BILI_COMPONENT_INFO__;

function capture() {
  return { statusCode: 200, setHeader() {}, writeHead(status) { this.statusCode = status; },
    end(text) { this.value = JSON.parse(String(text)); } };
}

function sessionSummary(session, live) {
  const { id, label, model, protocol, requests, lastSeen, contextBest, contextWindow,
    contextTokens, contextTokensSource, blocks, tokensSaved } = session;
  return {
    id, label, model, protocol, requests, lastSeen, blocks, tokensSaved,
    live,
    context: contextBest ?? (contextTokens > 0
      ? { tokens: contextTokens, kind: contextTokensSource ?? 'estimate' } : undefined),
    contextWindow,
  };
}

export async function createNativeEngine() {
  const engine = await createEngineContext(loadOptions());
  const active = new Set();
  const globalSettings = resolveCompress(engine.opts.routes, undefined, undefined, engine.opts.compress);
  const globalConfig = resolveRequestConfig(engine.config, engine.opts.routes, undefined, undefined, undefined, engine.opts.compress, engine.opts.namedProviders);
  return {
    receive({ request, estimateInput }) {
      const format=detectWireFormat(request);
      const decode={anthropic:anthropicToCore,openai:openaiToCore,responses:responsesToCore,google:googleToCore}[format];
      if(!decode)throw new Error('Unsupported native Bili wire format');
      const decoded=decode(structuredClone(request));
      const inputTokens = estimateInput && format === 'responses'
        ? estimateCoreMessages(decoded.msgs)
          + countSystemAndToolsTokens(decoded.systemParts.join('\n'), request.tools ?? [])
          + countLoadedToolTokens(request)
        : undefined;
      const canPrepareResponses = format === 'responses' && Array.isArray(request.input) &&
        !request.previous_response_id && !request.conversation &&
        !hasCompactionTrigger(request.input) && !hasCompactionPrompt(request.input);
      const canPrepareOpenAIChat = format === 'openai' && Array.isArray(request.messages);
      const canPrepareGoogle = format === 'google' && !request.cachedContent &&
        typeof request.model === 'string' && request.model.length > 0 &&
        !(Number.isFinite(request.generationConfig?.maxOutputTokens) && request.generationConfig.maxOutputTokens <= 200);
      return {received:true,format,messageCount:decoded.msgs.length,nativeParser:'acp-kernel/wire',applied:false,inputTokens,
        canPrepareResponses,canPrepareOpenAIChat,canPrepareGoogle};
    },
    async prepare({ sessionId, request, transport, label, format = 'anthropic' }) {
      const parsed = structuredClone(request);
      const model = parsed.model;
      const settings = resolveCompress(engine.opts.routes, undefined, model, engine.opts.compress);
      const config = resolveRequestConfig(engine.config, engine.opts.routes, undefined, model, undefined, engine.opts.compress, engine.opts.namedProviders);
      const surface = resolveCompressSurfaceDetailed(settings);
      const session = await getSessionAsync(sessionId, { protocol: format, label: 'Cindy authorized companion' });
      session.metadata.pluginAgent = 'cindy';
      recordPluginSession(sessionId, sessionId);
      const metadata = preparePluginWireMetadata(Buffer.from(JSON.stringify(request)), request);
      const view = await withSessionLock(session, async () => {
        if (label) session.meta.label = label;
        storeEffectiveConfig(session, config);
        const headers = { headers: { 'x-bili-plugin': 'cindy' } };
        const prompts = resolveCompressPrompts(settings);
        let result;
        switch (format) {
          case 'google':
            result = await prepareGoogle(parsed, engine.opts, engine.core, config, prompts, surface.surface, engine.log, session,
              true, config.modelContextLimit, model, true, settings.visibilityMarkers ?? true, 'https://upstream.invalid', headers);
            break;
          case 'responses':
            result = await prepareResponses(parsed, headers, engine.opts, engine.core, config, prompts, surface.surface, engine.log, session,
              { value: sessionId, source: 'header', clientProvided: false }, true, 'https://upstream.invalid',
              config.modelContextLimit, settings.reasoning, settings.visibilityMarkers ?? true);
            break;
          case 'openai':
            result = await prepareOpenai(parsed, headers, engine.opts, engine.core, config, prompts, surface.surface, engine.log, session,
              true, 'https://upstream.invalid', config.modelContextLimit, settings.reasoning, settings.visibilityMarkers ?? true);
            break;
          default:
            result = await prepareAnthropic(parsed, headers, engine.opts, engine.core, config, prompts, surface.surface, engine.log, session,
              true, 'https://upstream.invalid', settings.reasoning, settings.visibilityMarkers ?? true);
        }
        rememberPluginMessages(session.id, result.processedMessages, result.originalMessages, result.nudge, metadata);
        const outgoing = result.parsedBody ?? JSON.parse(result.body);
        let context;
        const estimate = session.stats.lastLocalTextEstimate;
        if (transport && result.parsedBody && Number.isFinite(estimate)) {
          // Keep Bili's post-fold estimate, including its image reserve. The
          // adapter swaps the injected tool definition and appends a system note.
          const system = format === 'responses' ? responsesToCore(outgoing).systemParts.join('\n')
            : format === 'openai' ? openaiToCore(outgoing).systemText
              : format === 'google' ? googleToCore(outgoing).systemText : extractSystem(outgoing.system);
          const before = countSystemAndToolsTokens(system, outgoing.tools);
          const servedSystem = format === 'anthropic' ? system + '\n\n' + transport.note : system;
          const after = countSystemAndToolsTokens(servedSystem, transport.tools);
          context = {
            windowTokens: Math.max(0, estimate - before + after),
            windowLimit: config.modelContextLimit,
            compressedTokens: session.state.stats.tokensCompressed,
          };
          try {
            // The inline adapter has no response relay to detect newly
            // committed blocks. Feed those native blocks to Bili's ledger.
            recordCacheFoldsFromBlocks(session, session.state.blocks);
            const native = buildContextView({
              nudge: result.nudge, session, systemPromptTokens: after, limit: config.modelContextLimit,
            });
            const folds = native?.folds ?? (session.state.blocks.length
              ? buildSessionCacheReport(session).folds.slice(-3).reverse().map(({ at, S, sigma }) => ({ at, s: S, sigma }))
              : []);
            context.foldCount = session.state.blocks.length;
            // Only display metadata crosses the worker boundary.
            context.recentFolds = folds.slice(0, 3).map(({ at, s, sigma }) => ({
              at, originalTokens: s, summaryTokens: sigma,
            }));
            if (typeof model === 'string' && model) session.metadata.lastModel = model;
            session.metadata.effectiveContextLimit = config.modelContextLimit;
            recordContextObservation(session, context.windowTokens, 'estimate');
          } catch {
            // A ledger or breakdown failure leaves the original request and
            // the native input estimate available.
          }
        }
        markDirty(session);
        return { request: outgoing, ranges: result.nudge?.compressibleRanges ?? [],
          nudgeOutcome: result.nudgeOutcome ?? 'not-injected',
          growthThreshold: result.nudge?.breakdown?.effectiveThreshold,
          blocks: session.state.blocks.filter(block => block.active).length, context };
      });
      active.add(sessionId);
      return view;
    },
    async rpc(method, params = {}, trustedSessionId) {
      if (method === 'tools/list') {
        const res = capture();
        handlePluginManifest(res, globalConfig, resolveCompressSurfaceDetailed(globalSettings).surface.tools);
        return { tools: res.value.tools.anthropic.map(({ name, description, input_schema }) => ({ name, description, inputSchema: input_schema })) };
      }
      if (method !== 'tools/call') throw new Error('Unknown MCP method');
      if (!active.has(trustedSessionId)) throw new Error('No authorized prepared session');
      const res = capture();
      await handlePluginTool(JSON.stringify({ conversationId: trustedSessionId, nativeCaller: true, tool: params.name, args: params.arguments ?? {} }), res,
        { core: engine.core, config: globalConfig, log: engine.log, inlineLane: true });
      return { content: [{ type: 'text', text: JSON.stringify(res.value) }], isError: res.statusCode >= 400 || res.value.ok === false };
    },
    async settleUsage(sessionId, format, receipt, counts, price) {
      // Only the resident writer may settle the most recently prepared request.
      const session = listSessions().find(s => s.id === sessionId);
      if (!active.has(sessionId) || !session || session.restored || session.meta.protocol !== format) return false;
      const { input, cached, created = 0, output } = counts;
      const total = input + cached + created;
      if (![input, cached, created, output, total].every(n => Number.isSafeInteger(n) && n >= 0) || !total) return false;
      return withSessionLock(session, async () => {
        if (session.metadata.cindyReceipt === receipt) return false;
        const before = beforeReceipt(session);
        const profile = stampPrice(session,price,created);
        // Cindy reports uncached reads separately. Responses, Chat and Google
        // include cached tokens in wire input, Anthropic bills separate segments.
        applyUsageSample(session, {
          inputTokens: format === 'anthropic' ? input : total,
          cachedTokens: cached, creationTokens: created, outputTokens: output,
        }, format);
        session.metadata.cindyReceipt = receipt;
        settleEconomics(session,before,profile);
        markDirty(session);
        return true;
      });
    },
    async flush() {
      await flushAllSessions();
      return listSessions().filter(session => !session.restored).map(session => session.id);
    },
  };
}

// The reader runs in its own isolate against flushed records. The writer
// supplies resident IDs so the same disk rows can still be filtered by status.
export function createDiagnostics() {
  return {
    async overview(liveIds) {
      const [o, sessions] = await Promise.all([buildOverview(), buildSessionList()]);
      const live = new Set(liveIds);
      return {
        sessions: o.sessions, live: sessions.filter(session => live.has(session.id)).length,
        requests: o.requests, blocks: o.blocks, foldsTotal: o.foldsTotal,
        grossSavedTotal: o.grossSavedTotal, savedEstimated: o.savedEstimated,
        ...await receiptTotals(sessions),
        hitPct: o.hitPct, inputTokens: o.inputTokens, cachedTokens: o.cachedTokens, outputTokens: o.outputTokens,
        missNewTotal: o.missNewTotal, missCompTotal: o.missCompTotal, missTtlTotal: o.missTtlTotal,
        missInputTotal: o.missInputTotal, missSplitUsdTotal: o.missSplitUsdTotal,
        costUsdTotal: o.costUsdTotal, costUsdSplitTotal: o.costUsdSplitTotal,
        byProtocol: o.byProtocol,
      };
    },
    async sessions(liveIds, { q, state, page, pageSize }) {
      const sessions = await buildSessionList();
      const live = new Set(liveIds);
      const term = q.trim().toLowerCase();
      const filtered = sessions.filter(session =>
        (!state || live.has(session.id) === (state === 'live')) &&
        [session.title, session.label, session.id].some(value => value?.toLowerCase().includes(term)));
      return { page, pageSize, total: filtered.length, unfilteredTotal: sessions.length,
        sessions: filtered.slice((page - 1) * pageSize, page * pageSize)
          .map(session => sessionSummary(session, live.has(session.id))) };
    },
    async sessionDetail(liveIds, id) {
      const detail = await buildSessionDetail(id);
      if (!detail) return null;
      const { inputTokens, cachedTokens, outputTokens, cacheHitPct, grossSaved, costUsd, storageMode } = detail;
      const economics = await readEconomics(detail);
      return {
        ...sessionSummary(detail, liveIds.includes(id)), inputTokens, cachedTokens, outputTokens, cacheHitPct,
        grossSaved:economics?.gross ?? grossSaved,
        netSaved:economics ? economics.gross-economics.replay-economics.summaries : undefined,
        paybackUsd:economics?.priced && economics.priced===economics.receipts ? economics.saved-economics.spent : undefined,
        costUsd: costUsd?.total, storageMode,
        folds: (detail.ledger?.folds ?? []).slice(-20).reverse()
          .map(({ seq, at, S, sigma, savedSoFar }) => ({ seq, at, originalTokens: S, summaryTokens: sigma, savedSoFar })),
        compressionBlocks: detail.blockDetails.slice(-30).reverse()
          .map(({ blockId, tier, active, createdAt, compressedTokens, summaryTokens, effectiveMessageCount }) =>
            ({ blockId, tier, active, createdAt, compressedTokens, summaryTokens, effectiveMessageCount })),
        usageSamples: (detail.ledger?.lines ?? []).slice(-15).reverse()
          .map(({ seq, at, input, cached, output, hitPct }) => ({ seq, at, input, cached, output, hitPct })),
      };
    },
  };
}
