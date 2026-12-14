const strings = {
  zh: {
    sections: 'Bili 设置页签',
    overview: '总览',
    sessions: '会话',
    logs: '日志',
    releases: '版本',
    refresh: '刷新',
    activityTitle: '累计运行记录',
    runtimeScope: '更新或重启后保留。',
    stages: (i,r,n,s,a) => `增量放行 ${i} · 可压缩 ${r} · 已提示 ${n} · 已提交 ${s} · 已应用 ${a}`,
    last: '最近处理结果',
    ledgerFoldCount: n => `折叠 ${n} 次`,
    reasons: {
      incremental:'增量请求，等待完整历史', prewarm:'预热请求', route:'不支持该路由', target:'无法确认会话',
      deadline:'请求时间不足', retained:'正文含外置内容', oversized:'正文过大', failed:'处理失败，已放行',
      'no-gateway':'未匹配 Cindy 工具入口', 'unsupported-body':'原生引擎不支持此请求形态', identity:'无法确认插件实例',
      disabled:'引擎未提供压缩工具', 'no-range':'暂无候选范围', eligible:'已有候选范围', nudged:'已注入压缩提示', folded:'视图包含压缩块',
    },
    received: '已解析',
    transforms: '已准备压缩视图',
    errors: '处理失败',
    inputTokens: '未缓存输入 Token',
    cacheCreationTokens: '缓存写入 Token',
    byProtocol: '按协议汇总',
    protocolEmpty: '暂无协议信息。',
    protocolUnknown: '未识别协议',
    protocolCounts: (sessions, requests, folds) =>
      `${sessions} 个会话 · ${requests} 次请求${folds === null ? '' : ' · ' + folds + ' 个压缩块'}`,
    sessionSearch: '搜索会话名称或 ID',
    logSearch: '按会话 ID、协议或事件筛选',
    noMatches: '没有符合筛选条件的记录。',
    latestNotes: tag => `${tag} 发布说明`,
    allSessions: '全部 Bili 会话',
    liveSession: '运行中',
    historySession: '历史',
    sessionState: '会话状态',
    previous: '上一页',
    next: '下一页',
    recentSessions: '近期其他会话',
    nativeSessionsLoading: '正在读取 Bili 会话…',
    nativeSessionsFailed: '无法读取会话，请刷新重试。',
    nativeSessionsEmpty: '没有匹配的会话。',
    nativeCount: (matched, total) => matched === total ? `共 ${total} 个会话` : `匹配 ${matched} 个，共 ${total} 个`,
    detailLoading: '正在读取会话详情…',
    detailFailed: '无法读取详情，请收起后重试。',
    blocks: '压缩块数',
    activeBlock: '生效中',
    inactiveBlock: '非活跃',
    messages: '消息数',
    usageSamples: '近期请求用量',
    requestNumber: '请求序号',
    sessionTokensSaved: '已压缩原文 Token',
    contextUpper: '上下文上界',
    measuredTitle: 'Cindy · 伙伴主对话用量',
    measuredScope: '统计本机使用过 Bili 的伙伴主对话，包含接入前的历史。命中率按输入量加权。',
    measuredLoading: '正在读取用量…',
    measuredFailed: '用量记录不完整，暂不显示合计。',
    measuredEmpty: '暂无可用的主对话记录。',
    measuredCoverage: u => `${u.chats} 个主对话 · ${u.turns} 轮`,
    coverageGaps: ['输入与缓存','输出','费用'],
    globalTitle: 'Bili · 压缩效果',
    globalScope: '净节省和回本只计入压缩后可核实的单次请求。',
    globalUnavailable: '暂时无法读取压缩统计。',
    globalRenderError: '压缩统计显示失败。',
    statisticsUpgrade: '当前组件不支持此统计。前往「版本」启用内置组件。',
    billingNote: '美元金额按当时的参考价估算，以实际账单为准。',
    global: {
      sessions: '会话总数', requests: '请求总数', gross: '累计毛节省', net: '净节省', payback: '压缩回本',
      hit: '缓存命中率', input: '输入 Token', cached: '缓存读取 Token', output: '输出 Token', cost: '预估费用（美元）',
      lifetime: (live, history) => `${live} 当前运行中 · ${history} 历史`,
      estimated: '历史估算',
      legacy: value => `含历史会话估算 ${value}`,
      netNote: (repay, summary) => `已扣除缓存重建 ${repay} 和摘要 ${summary} Token`,
      paybackNote: (saved, spent, paid) => `毛节省 ${saved} · 净成本 ${spent} · ${paid ? '已回本' : '尚未回本'}`,
    },
    dashboardError: '暂时无法读取 Bili 运行数据。',
    sessionEmpty: '尚未记录已授权的会话。',
    logScope: '仅保留最近 100 条。',
    logEmpty: '暂无日志。',
    mainChat: '伙伴主对话',
    task: '任务',
    windowUse: '上下文用量 / 窗口上限',
    requestInput: '请求输入估算',
    compressed: '累计压缩 Token',
    time: '最近处理耗时',
    folds: '近期压缩记录',
    foldCounts: '原文 → 摘要',
    states: {
      received: '已解析请求', prepared: '已准备压缩视图', folded: '已应用压缩视图',
      'disabled-by-bili': '压缩已关闭', oversized: '请求过大，原样放行', bypassed: '处理失败，原样放行',
      'maintenance-failed': '版本操作失败', 'update-component': '已更新引擎',
      'rollback-component': '已执行版本恢复', 'remove-component': '已移除本地版本',
      'export-local-state': '已准备迁移快照', 'import-local-state': '已导入开发版状态',
    },
    title: 'Bili 引擎',
    check: '检查更新',
    checkingBtn: '检查中…',
    bundled: '随包内置',
    local: '本地版本',
    localVersions: '本地版本管理',
    rollback: '恢复此版本',
    active: '使用中',
    protected: '受保护',
    retained: '可恢复',
    cached: '已缓存',
    damaged: '损坏组件',
    remove: '删除',
    confirmDelete: '确认删除',
    confirmRemove: (version, restorable) => restorable
      ? '删除 ' + version + ' 后将无法再从此处恢复该版本。'
      : '确定删除本地组件 ' + version + '？',
    cancel: '取消',
    removed: '已删除所选本地组件。',
    loading: '正在读取组件版本…',
    unavailable: '无法读取当前版本',
    current: version => `${version} 已是最新稳定版。`,
    enableBundled: version => '启用内置组件 ' + version,
    bundledAvailable: '启用后，可在「本地版本管理」中恢复旧版。',
    migrationTitle: '开发版数据迁移',
    migration: {
      export: '为同一 Cindy 账号的市场版准备当前 Bili 版本、会话和用量的快照。',
      exported: '快照已就绪。在同一账号的市场版打开「版本」页导入。',
      'import-waiting': '如曾使用本地开发版，请先在该副本的「版本」页准备快照。',
      'import-ready': '已找到此账号准备的快照。导入后将继续使用原来的 Bili 版本及状态。',
      imported: '已导入开发版的 Bili 版本、会话和用量。',
      'in-use': '市场版已有数据，将继续使用。',
    },
    migrationExport: '准备迁移快照',
    migrationImport: '导入开发版状态',
    migrationFailed: '迁移操作未完成，请稍后重试。',
    newer: version => `可启用稳定版 ${version}。`,
    awaitingBundle: version => '上游已发布 ' + version + '。请更新 Cindy 插件包后再切换引擎。',
    updated: version => '已启用 Bili 引擎 v' + version + '。',
    ahead: latest => '当前版本高于上游最新稳定版（' + latest + '）。',
    checkFailed: '无法检查更新，请稍后重试。',
    failed: '操作未完成，请稍后重试。',
    reverted: '已恢复所选本地版本。',
    automaticRollback: '新版本启动或运行异常，已自动回退到可用版本。',
    phases: {
      opening: '正在读取组件状态…',
      exporting: '正在准备迁移快照…',
      importing: '正在校验并导入迁移快照…',
      validating: '正在校验组件完整性…',
      probing: '正在验证原生折叠能力…',
      'preparing-state': '正在保存回退检查点…',
      activating: '正在启用新版本…',
      'rolling-back': '正在恢复所选版本…',
    },
  },
  en: {
    sections: 'Bili settings tabs',
    overview: 'Overview',
    sessions: 'Sessions',
    logs: 'Logs',
    releases: 'Versions',
    refresh: 'Refresh',
    activityTitle: 'Recorded activity',
    received: 'Parsed',
    transforms: 'Prepared for folding',
    errors: 'Processing failures',
    inputTokens: 'Uncached input tokens',
    cacheCreationTokens: 'Cache write tokens',
    byProtocol: 'By protocol',
    protocolEmpty: 'No protocol observations yet.',
    protocolUnknown: 'Unknown protocol',
    protocolCounts: (sessions, requests, folds) =>
      `${sessions} sessions · ${requests} requests${folds === null ? '' : ' · ' + folds + ' folds'}`,
    sessionSearch: 'Search session names or IDs',
    logSearch: 'Filter by session ID, protocol, or event',
    noMatches: 'No records match the filter.',
    latestNotes: tag => `${tag} release notes`,
    allSessions: 'All Bili sessions',
    liveSession: 'Live',
    historySession: 'History',
    sessionState: 'Session state',
    previous: 'Previous',
    next: 'Next',
    recentSessions: 'Other recent sessions',
    nativeSessionsLoading: 'Reading Bili sessions…',
    nativeSessionsFailed: 'Bili history is unavailable. Refresh to retry.',
    nativeSessionsEmpty: 'No matching sessions.',
    nativeCount: (matched, total) => matched === total ? `Sessions ${total}` : `${matched} of ${total} sessions`,
    detailLoading: 'Reading session details…',
    detailFailed: 'Details are unavailable. Close and reopen to retry.',
    blocks: 'Compression block count',
    activeBlock: 'Active',
    inactiveBlock: 'Inactive',
    messages: 'Messages',
    usageSamples: 'Recent request usage',
    requestNumber: 'Request no.',
    sessionTokensSaved: 'Compressed source tokens',
    contextUpper: 'Context upper bound',
    runtimeScope: 'Retained across updates and restarts.',
    stages: (i,r,n,s,a) => `Incremental ${i} · With ranges ${r} · Nudges injected ${n} · Summaries submitted ${s} · Applied by Bili ${a}`,
    last: 'Latest result',
    ledgerFoldCount: n => `Folds ${n}`,
    reasons: {
      incremental:'Incremental request, awaiting full history', prewarm:'Warmup', route:'Unsupported route', target:'Unresolved session',
      deadline:'Insufficient time', retained:'Externalized content', oversized:'Payload too large', failed:'Processing failed, passed through',
      'no-gateway':'No matching Cindy tool gateway', 'unsupported-body':'Unsupported request shape', identity:'Unknown plugin instance',
      disabled:'Compression tool unavailable', 'no-range':'No candidate ranges', eligible:'Candidate ranges available', nudged:'Compression nudge injected', folded:'View contains folded blocks',
    },
    measuredTitle: 'Cindy · Companion usage',
    measuredScope: 'Includes earlier turns in local companion chats that have used Bili. The hit rate is weighted by input tokens.',
    measuredLoading: 'Loading usage…',
    measuredFailed: 'Totals are hidden because usage records are incomplete.',
    measuredEmpty: 'No companion usage available yet.',
    measuredCoverage: u => `Chats ${u.chats} · Turns ${u.turns}`,
    coverageGaps: ['Input and cache','Output','Cost'],
    globalTitle: 'Bili · Compression results',
    globalScope: 'Net savings and payback include only verified individual requests after compression.',
    globalUnavailable: 'Compression statistics are unavailable.',
    globalRenderError: 'Could not display compression statistics.',
    statisticsUpgrade: 'This component lacks these statistics. Open Versions to enable the bundled component.',
    billingNote: 'USD estimates use reference rates at the time of each request. Check your bill for actual charges.',
    global: {
      sessions: 'Sessions', requests: 'Requests', gross: 'Gross token savings', net: 'Net token savings',
      payback: 'Compression payback', hit: 'Cache hit rate', input: 'Input tokens',
      cached: 'Cache read tokens', output: 'Output tokens', cost: 'Estimated cost (USD)',
      lifetime: (live, history) => `${live} live · ${history} historical`,
      estimated: 'Historical estimate',
      legacy: value => `Includes ${value} estimated for older sessions`,
      netNote: (repay, summary) => `After ${repay} tokens of cache rebuilds and ${summary} tokens for summaries`,
      paybackNote: (saved, spent, paid) => `Gross ${saved} · net cost ${spent} · ${paid ? 'paid back' : 'yet to pay back'}`,
    },
    dashboardError: 'Bili activity is currently unavailable.',
    sessionEmpty: 'No authorized sessions recorded yet.',
    logScope: 'Only the last 100 events are kept.',
    logEmpty: 'No events yet.',
    mainChat: 'Companion main chat',
    task: 'Task',
    windowUse: 'Context usage / window limit',
    requestInput: 'Estimated request input',
    compressed: 'Total compressed tokens',
    time: 'Latest processing time',
    folds: 'Recent folds',
    foldCounts: 'Original → summary',
    states: {
      received: 'Request parsed', prepared: 'Compression view prepared', folded: 'Compressed view applied',
      'disabled-by-bili': 'Compression disabled', oversized: 'Oversized request passed through',
      bypassed: 'Processing failed, request passed through', 'maintenance-failed': 'Version operation failed',
      'update-component': 'Engine updated', 'rollback-component': 'Version restore requested', 'remove-component': 'Local version removed',
      'export-local-state': 'Migration snapshot prepared', 'import-local-state': 'Development data imported',
    },
    title: 'Bili Engine',
    check: 'Check for updates',
    checkingBtn: 'Checking…',
    bundled: 'Bundled',
    local: 'Local',
    localVersions: 'Local versions',
    rollback: 'Restore',
    active: 'Active',
    protected: 'Protected',
    retained: 'Restorable',
    cached: 'Cached',
    damaged: 'Damaged component',
    remove: 'Delete',
    confirmDelete: 'Confirm delete',
    confirmRemove: (version, restorable) => restorable
      ? 'Deleting ' + version + ' removes it as a restore option.'
      : 'Delete local component ' + version + '?',
    cancel: 'Cancel',
    removed: 'Deleted the selected local component.',
    loading: 'Reading component version…',
    unavailable: 'Version unavailable',
    current: version => `${version} is the latest stable release.`,
    enableBundled: version => 'Enable bundled component ' + version,
    bundledAvailable: 'After switching, you can restore the previous version under Local versions.',
    migrationTitle: 'Development data migration',
    migration: {
      export: 'Prepare a snapshot of your current Bili version, sessions, and usage for the marketplace copy under this Cindy account.',
      exported: 'Snapshot ready. Open Versions in the marketplace copy under this account to import it.',
      'import-waiting': 'If you used the local development copy, prepare a snapshot from its Versions tab.',
      'import-ready': 'A snapshot prepared under this account is ready. Import it to keep your original Bili version and state.',
      imported: 'Imported the Bili version, sessions, and usage from the development copy.',
      'in-use': 'The marketplace copy will keep its existing data.',
    },
    migrationExport: 'Prepare snapshot',
    migrationImport: 'Import development data',
    migrationFailed: 'The migration did not complete. Please try again.',
    newer: version => `Stable release ${version} is ready to enable.`,
    awaitingBundle: version => 'Upstream ' + version + ' is available. Update the Cindy plugin package to switch to this engine version.',
    updated: version => 'Bili Engine v' + version + ' is now active.',
    ahead: latest => 'Current version is newer than the latest stable release (' + latest + ').',
    checkFailed: 'Could not check for updates. Please try again.',
    failed: 'Operation did not complete. Please try again.',
    reverted: 'Restored the selected local version.',
    automaticRollback: 'The newer component failed to start or run. A working version was restored.',
    phases: {
      opening: 'Reading component status…',
      exporting: 'Preparing the migration snapshot…',
      importing: 'Verifying and importing the snapshot…',
      validating: 'Checking component integrity…',
      probing: 'Verifying native folding…',
      'preparing-state': 'Saving rollback checkpoint…',
      activating: 'Enabling new version…',
      'rolling-back': 'Restoring selected version…',
    },
  },
};

const STATE_TONES = {
  folded: 'badge-success',
  'update-component': 'badge-success',
  'rollback-component': 'badge-success',
  'export-local-state': 'badge-success',
  'import-local-state': 'badge-success',
  prepared: 'badge-info',
  received: 'badge-info',
  oversized: 'badge-warning',
  'disabled-by-bili': 'badge-warning',
  bypassed: 'badge-danger',
  'maintenance-failed': 'badge-danger',
  'remove-component': 'badge-neutral',
};

const channel = new BroadcastChannel('billion-candy');
const pending = new Map();
let renderMaintenance = () => {};

channel.onmessage = ({ data }) => {
  if (data?.from !== 'brain') return;
  if (data.type === 'maintenance-state') renderMaintenance(data.maintenance);
  if (!data.maintenance?.active) pending.get(data.reqId)?.(data);
};

async function ask(type, timeoutMs = 15000, id, query) {
  const reqId = crypto.randomUUID();
  let timeout;
  let retry;
  try {
    await fetch('/wake');
    return await new Promise((resolve, reject) => {
      pending.set(reqId, resolve);
      const send = () => channel.postMessage({ from: 'settings', type, reqId, id, query });
      retry = setInterval(send, 1000);
      timeout = setTimeout(reject, timeoutMs);
      send();
    });
  } finally {
    clearTimeout(timeout);
    clearInterval(retry);
    pending.delete(reqId);
  }
}

async function init() {
  const app = await fetch('/app-context').then(response => response.json()).catch(() => null);
  const locale = String(app?.context?.uiLocale ?? app?.context?.locale ?? '');
  const isZh = locale.toLowerCase().startsWith('zh');
  document.documentElement.lang = isZh ? 'zh-CN' : 'en';
  const labels = isZh ? strings.zh : strings.en;

  for (const element of document.querySelectorAll('[data-label]')) {
    element.textContent = labels[element.dataset.label];
  }
  document.querySelector('[role="tablist"]').setAttribute('aria-label', labels.sections);

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const refresh = document.querySelector('#refresh');
  const dashboardError = document.querySelector('#dashboard-error');
  const sessionList = document.querySelector('#session-list');
  const eventList = document.querySelector('#event-list');
  const eventCard = document.querySelector('#event-card');
  const sessionSearch = document.querySelector('#session-search');
  const logSearch = document.querySelector('#log-search');
  const sessionEmpty = document.querySelector('#session-empty');
  const logEmpty = document.querySelector('#log-empty');
  const overviewVersion = document.querySelector('#overview-version');
  const number = new Intl.NumberFormat(document.documentElement.lang);
  const date = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'medium' });
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  const percent = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 });
  const globalMetrics = document.querySelector('#global-metrics');
  const globalError = document.querySelector('#global-error');
  const nativeList = document.querySelector('#native-session-list');
  const nativeInfo = document.querySelector('#native-sessions-info');
  const stateFilter = document.querySelector('#session-state');
  const pageNav = document.querySelector('#session-pages');
  const prev = document.querySelector('#session-prev');
  const next = document.querySelector('#session-next');
  const recentGroup = document.querySelector('#recent-sessions');
  let dashboardLoading = false;
  let globalLoading = false;
  let nativePage = 1;
  let nativeRevision = 0;
  let nativeAvailable = false;
  let nativeReading = false;
  let queuedSearch;
  let needsStatisticsUpgrade = false;
  let searchTimer;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function time(at, className) {
    const node = element('time', date.format(at), className);
    node.dateTime = new Date(at).toISOString();
    return node;
  }

  function duration(ms) {
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
  }

  function meterBar(pct, tone = '') {
    const track = element('div', undefined, 'meter-track');
    const fill = element('span', undefined, 'meter-fill');
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (tone) fill.dataset.tone = tone;
    track.append(fill);
    return track;
  }

  function metric(label, value, note, className) {
    const entry = element('div', undefined, className);
    entry.append(element('dt', label), element('dd', value));
    if (note) entry.append(element('dd', note, 'metric-note'));
    return entry;
  }

  function globalTile(label, value, { notes = [], span = '', hero = '', meterPct = null, meterTone = '' } = {}) {
    const cls = ['gm-tile', span, hero].filter(Boolean).join(' ');
    const entry = element('div', undefined, cls);
    entry.append(element('dt', label), element('dd', value));
    if (Number.isFinite(meterPct)) {
      entry.append(meterBar(meterPct, meterTone));
    }
    const cleanNotes = notes.filter(Boolean);
    if (cleanNotes.length === 1) {
      entry.append(element('dd', cleanNotes[0], 'metric-note'));
    } else if (cleanNotes.length > 1) {
      const box = element('dd', undefined, 'metric-note gm-note-list');
      for (const line of cleanNotes) {
        box.append(element('span', line, 'gm-note-line'));
      }
      entry.append(box);
    }
    return entry;
  }

  function savingsPill(original, summary) {
    if (!Number.isFinite(original) || original <= 0 || !Number.isFinite(summary) || summary >= original) return null;
    const pct = Math.round((1 - summary / original) * 100);
    return pct > 0 ? element('span', `−${pct}%`, 'save-pill') : null;
  }

  function renderGlobal(o) {
    const g = labels.global;
    const amount = value => Number.isFinite(value) ? compact.format(value) : '—';
    const usd = value => Number.isFinite(value) ? '≈ ' + dollars.format(value) : '';
    const live = o?.live;
    const total = o?.sessions;
    const payback = o?.paybackUsdTotal;
    const receipts = o?.foldReceipts;
    const priced = o?.pricedFoldReceipts;
    const coverage = receipts > 0 ? (isZh ? `已核对 ${receipts} 次请求` : `Verified requests ${receipts}`) : '';
    const waiting = receipts === 0 ? (isZh ? '等待压缩后的单次请求回执' : 'Waiting for a verified post-fold receipt') : '';
    const missingPrice = receipts > priced ? (isZh ? `${receipts-priced} 次缺少报价，暂不结算` : `Missing rates for ${receipts-priced} requests`) : '';
    const balance = payback ? payback.saved - payback.spent : null;
    const legacyNote = o?.savedEstimated > 0 && o.savedEstimated < o.grossSavedTotal
      ? g.legacy(amount(o.savedEstimated)) : o?.savedEstimated > 0 ? g.estimated : '';
    const paybackHero = payback ? (balance >= 0 ? 'is-hero-success' : 'is-hero-warning') : 'is-hero-accent';

    globalMetrics.replaceChildren(
      globalTile(g.payback, usd(balance) || '—', {
        span: 'is-half',
        hero: paybackHero,
        notes: [payback ? g.paybackNote(usd(payback.saved), usd(payback.spent), balance >= 0) : missingPrice || waiting, coverage],
      }),
      globalTile(g.net, amount(o?.hasFoldData ? o.netSavedTotal : null), {
        span: 'is-half',
        hero: o?.hasFoldData ? 'is-hero-accent' : '',
        notes: o?.hasFoldData ? [Number.isFinite(o.measuredGross) && o.measuredGross !== o.grossSavedTotal ? (isZh ? '已核对毛节省 ' : 'Verified gross savings ') + amount(o.measuredGross) : '',
          g.netNote(amount(o.repayTotal), amount(o.summaryCostTotal))] : [],
      }),
      globalTile(g.gross, amount(o?.hasFoldData || o?.savedEstimated > 0 ? o.grossSavedTotal : null), {
        notes: [legacyNote],
      }),
      globalTile(g.sessions, amount(total), {
        notes: [Number.isFinite(live) && Number.isFinite(total) ? g.lifetime(amount(live), amount(total - live)) : ''],
      }),
      globalTile(g.requests, amount(o?.requests), {
        notes: Number.isFinite(o?.foldsTotal) ? [labels.ledgerFoldCount(number.format(o.foldsTotal))] : [] }),
    );
  }

  let measuredLoading = false;
  async function refreshMeasured() {
    if (measuredLoading) return;
    measuredLoading = true;
    const status = document.querySelector('#measured-status');
    const metrics = document.querySelector('#measured-metrics');
    status.textContent = labels.measuredLoading;
    metrics.replaceChildren();
    try {
      const reply = await ask('measured-overview',60000);
      if (!reply.ok || !reply.usage) throw Error('No usage');
      const u = reply.usage;
      if (!u.turns) { status.textContent = labels.measuredEmpty; return; }
      const g = labels.global;
      const rate = u.cacheInput > 0 ? 100 * u.cacheHits / u.cacheInput : null;
      const amount = n => Number.isFinite(n) ? compact.format(n) : '—';
      metrics.replaceChildren(
        globalTile(g.hit, rate === null ? '—' : percent.format(rate)+'%', {
          span:'is-half',hero:'is-hero-accent',meterPct:rate,
        }),
        globalTile(g.cost, u.pricedTurns ? '≈ '+dollars.format(u.costUsd) : '—', {span:'is-half'}),
        globalTile(g.input, amount(u.cacheTurns ? u.cacheInput : null), {
          notes: [u.cacheWrites > 0 ? labels.cacheCreationTokens + ' ' + amount(u.cacheWrites) : ''],
        }),
        globalTile(g.cached, amount(u.cacheTurns ? u.cacheHits : null)),
        globalTile(g.output, amount(u.output)),
      );
      const coverage = [labels.measuredCoverage(u)];
      [u.cacheTurns,u.outputTurns,u.pricedTurns].forEach((count,index) => {
        if (count < u.turns) {
          const name = labels.coverageGaps[index];
          coverage.push(isZh ? `${name}覆盖 ${count} 轮` : `${name} recorded for ${count} turns`);
        }
      });
      status.textContent = coverage.join(' · ');
    } catch {
      status.textContent = labels.measuredFailed;
    } finally {
      measuredLoading = false;
    }
  }

  async function refreshGlobal() {
    void refreshMeasured();
    if (globalLoading) return;
    globalLoading = true;
    globalError.hidden = true;
    let received = false;
    try {
      const result = await ask('native-overview');
      if (!result.ok || !result.overview) throw Error('Global statistics unavailable');
      received = true;
      renderGlobal(result.overview);
    } catch {
      globalError.textContent = received ? labels.globalRenderError
        : needsStatisticsUpgrade ? labels.statisticsUpgrade : labels.globalUnavailable;
      globalError.hidden = false;
    } finally {
      globalLoading = false;
    }
  }
  renderGlobal(null);

  function filterRows(input, list, empty, placeholder) {
    const value = input.value.trim().toLowerCase();
    let matches = 0;
    let available = 0;
    for (const row of list.children) {
      const recent = list === sessionList;
      const show = !recent || (stateFilter.value !== 'history' && !(nativeAvailable && row.dataset.nativeSession));
      row.hidden = !show || !row.dataset.search.includes(value);
      if (show) available++;
      if (!row.hidden) matches++;
    }
    if (list === sessionList) recentGroup.hidden = available === 0;
    if (list === eventList) eventCard.hidden = matches === 0;
    empty.hidden = matches > 0;
    empty.textContent = available ? labels.noMatches : placeholder;
  }

  for (const [input, list, empty, placeholder, label] of [
    [sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty, labels.sessionSearch],
    [logSearch, eventList, logEmpty, labels.logEmpty, labels.logSearch],
  ]) {
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => filterRows(input, list, empty, placeholder));
  }
  stateFilter.setAttribute('aria-label', labels.sessionState);

  function renderSessionDetail(panel, session) {
    const metrics = element('dl', undefined, 'metric-grid');
    const context = session.context;
    if (Number.isFinite(context?.tokens)) {
      const limit = session.contextWindow > 0
        ? ` / ${compact.format(session.contextWindow)} (${Math.round(context.tokens / session.contextWindow * 100)}%)` : '';
      const prefix = context.kind === 'usage' ? '' : '≈';
      const contextLabel = context.kind === 'upper' ? labels.contextUpper : labels.windowUse;
      metrics.append(metric(contextLabel, prefix + compact.format(context.tokens) + limit, undefined, session.contextWindow > 0 ? 'is-span-2' : undefined));
    }
    for (const [label, value] of [
      [labels.global.requests, session.requests], [labels.blocks, session.blocks],
      [labels.sessionTokensSaved, session.tokensSaved], [labels.global.input, session.inputTokens || null],
      [labels.global.cached, session.cacheHitPct != null ? session.cachedTokens : null],
      [labels.global.output, session.outputTokens || null], [labels.global.gross, session.grossSaved],
      [labels.global.net, session.netSaved],
    ]) {
      if (Number.isFinite(value)) metrics.append(metric(label, number.format(value)));
    }
    if (Number.isFinite(session.cacheHitPct)) metrics.append(metric(labels.global.hit, percent.format(session.cacheHitPct) + '%'));
    if (Number.isFinite(session.paybackUsd)) metrics.append(metric(labels.global.payback, '≈ ' + dollars.format(session.paybackUsd)));
    if (Number.isFinite(session.costUsd)) metrics.append(metric(labels.global.cost, '≈ ' + dollars.format(session.costUsd)));
    panel.replaceChildren(metrics);

    if (session.compressionBlocks?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const b of session.compressionBlocks) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(b.createdAt) && b.createdAt > 0) left.append(time(b.createdAt, 'fold-time'));
        left.append(
          element('span', `T${b.tier}`, 'mini-chip'),
          element('span', b.active ? labels.activeBlock : labels.inactiveBlock,
            b.active ? 'badge badge-success' : 'badge badge-neutral'),
          element('span', `${labels.messages} ${number.format(b.effectiveMessageCount)}`, 'session-meta'),
        );
        const right = element('span', undefined, 'fold-right');
        right.append(`${compact.format(b.compressedTokens)} → ${compact.format(b.summaryTokens)}`);
        const pill = savingsPill(b.compressedTokens, b.summaryTokens);
        if (pill) right.append(pill);
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.foldCounts, 'card-title fold-title'), list);
    }

    if (session.folds?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const f of session.folds) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(f.at) && f.at > 0) left.append(time(f.at, 'fold-time'));
        left.append(
          element('span', `#${f.seq}`, 'mini-chip'),
          element('span', `${labels.global.gross} ${compact.format(f.savedSoFar)}`, 'session-meta'),
        );
        const right = element('span', undefined, 'fold-right');
        right.append(`${compact.format(f.originalTokens)} → ${compact.format(f.summaryTokens)}`);
        const pill = savingsPill(f.originalTokens, f.summaryTokens);
        if (pill) right.append(pill);
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.folds + ' · ' + labels.foldCounts, 'card-title fold-title'), list);
    }

    if (session.usageSamples?.length) {
      const table = element('table', undefined, 'request-usage');
      table.append(element('caption', labels.usageSamples, 'card-title fold-title'));
      const head = element('thead');
      const columns = element('tr');
      for (const label of [labels.requestNumber,labels.global.input,labels.global.cached,labels.global.output]) {
        const th = element('th',label);
        th.scope = 'col';
        columns.append(th);
      }
      head.append(columns);
      const rows = element('tbody');
      for (const sample of session.usageSamples) {
        const row = element('tr');
        const th = element('th', '#' + sample.seq);
        th.scope = 'row';
        if (Number.isFinite(sample.at) && sample.at > 0) th.append(time(sample.at, 'fold-time'));
        row.append(th);
        for (const count of [sample.input,sample.cached,sample.output]) {
          const cell = element('td',Number.isFinite(count) ? compact.format(count) : '—');
          if (Number.isFinite(count)) cell.title = number.format(count);
          row.append(cell);
        }
        rows.append(row);
      }
      table.append(head,rows);
      panel.append(table);
    }
  }

  function contextBarNode(tokens, windowLimit, prefix = '≈') {
    if (!Number.isFinite(tokens)) return null;
    const bar = element('div', undefined, 'session-context-bar');
    const hasLimit = windowLimit > 0;
    const pct = hasLimit ? Math.min(100, Math.round(tokens / windowLimit * 100)) : null;
    if (pct !== null) {
      const tone = pct > 90 ? 'danger' : pct > 70 ? 'warning' : '';
      bar.append(meterBar(pct, tone));
    }
    const text = hasLimit
      ? `${prefix}${compact.format(tokens)} / ${compact.format(windowLimit)} (${pct}%)`
      : `${prefix}${compact.format(tokens)} tok`;
    bar.append(element('span', text, 'session-context-text'));
    return bar;
  }

  function nativeSessionRow(session) {
    const row = element('details', undefined, 'card session-card');
    const summary = element('summary');
    const tail = session.id.slice(-10);
    const label = session.label === 'Cindy authorized companion' ? '' : session.label;

    const head = element('div', undefined, 'session-head');
    const titleGroup = element('div', undefined, 'session-title-group');
    titleGroup.append(
      element('span', label || tail, 'session-name'),
      element('span', session.live ? labels.liveSession : labels.historySession,
        session.live ? 'badge badge-success badge-live' : 'badge badge-neutral'),
    );
    const chevron = element('span', undefined, 'chevron');
    chevron.setAttribute('aria-hidden', 'true');
    head.append(titleGroup, chevron);
    summary.append(head);

    const sub = element('div', undefined, 'session-sub');
    if (session.model) sub.append(element('span', session.model, 'mini-chip'));
    if (session.protocol) sub.append(element('span', session.protocol, 'mini-chip'));
    const at = Date.parse(session.lastSeen);
    if (Number.isFinite(at)) sub.append(time(at));
    if (sub.childNodes.length) summary.append(sub);

    const ctxBar = contextBarNode(session.context?.tokens, session.contextWindow, session.context?.kind === 'usage' ? '' : '≈');
    if (ctxBar) summary.append(ctxBar);

    const body = element('div', undefined, 'session-body');
    const idBar = element('p', undefined, 'session-id-bar');
    idBar.append(element('span', 'ID', 'session-id-tag'), session.id);
    const content = element('div');
    body.append(idBar, content);
    row.append(summary, body);

    let loading = false;
    let ready = false;
    row.addEventListener('toggle', async () => {
      if (!row.open || loading || ready) return;
      loading = true;
      content.replaceChildren(element('p', labels.detailLoading, 'info-hint'));
      try {
        const reply = await ask('native-session-detail', 15000, session.id);
        if (!reply.ok || !reply.result) throw Error('Session detail unavailable');
        renderSessionDetail(content, reply.result);
        ready = true;
      } catch {
        content.replaceChildren(element('p', labels.detailFailed, 'info-hint'));
      } finally {
        loading = false;
      }
    });
    return row;
  }

  async function refreshNativeSessions() {
    const revision = ++nativeRevision;
    prev.disabled = next.disabled = true;
    nativeInfo.textContent = labels.nativeSessionsLoading;
    queuedSearch = { revision, query: { q: sessionSearch.value, state: stateFilter.value, page: nativePage } };
    if (nativeReading) return;
    nativeReading = true;
    while (queuedSearch) {
      const { revision, query } = queuedSearch;
      queuedSearch = undefined;
      if (revision === nativeRevision) await loadNativeSessions(revision, query);
    }
    nativeReading = false;
  }

  async function loadNativeSessions(revision, query) {
    try {
      const { ok, result } = await ask('native-sessions', 60000, undefined, query);
      if (revision !== nativeRevision) return;
      if (!ok || !result) throw Error('Session page unavailable');
      nativeAvailable = true;
      const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
      if (nativePage > pages) {
        nativePage = pages;
        return refreshNativeSessions();
      }
      nativeList.replaceChildren(...result.sessions.map(nativeSessionRow));
      nativeInfo.textContent = result.total
        ? labels.nativeCount(number.format(result.total), number.format(result.unfilteredTotal)) : labels.nativeSessionsEmpty;
      pageNav.hidden = pages <= 1;
      document.querySelector('#session-page').textContent = `${number.format(nativePage)} / ${number.format(pages)}`;
      prev.disabled = nativePage <= 1;
      next.disabled = nativePage >= pages;
    } catch {
      if (revision !== nativeRevision) return;
      nativeAvailable = false;
      nativeList.replaceChildren();
      pageNav.hidden = true;
      nativeInfo.textContent = needsStatisticsUpgrade ? labels.statisticsUpgrade : labels.nativeSessionsFailed;
    }
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);
  }

  sessionSearch.addEventListener('input', () => {
    nativePage = 1;
    nativeRevision++;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshNativeSessions, 180);
  });
  stateFilter.addEventListener('change', () => {
    nativePage = 1;
    clearTimeout(searchTimer);
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);
    void refreshNativeSessions();
  });
  prev.addEventListener('click', () => { nativePage--; void refreshNativeSessions(); });
  next.addEventListener('click', () => { nativePage++; void refreshNativeSessions(); });

  function renderDashboard(data) {
    const warning = document.querySelector('#history-warning');
    warning.hidden = data.stats.historyAvailable !== false;
    warning.textContent = isZh ? '历史读写失败，累计数据可能不完整。原有记录仍保留。'
      : 'Activity history is unavailable. Totals may be incomplete. Existing records are retained.';
    for (const count of document.querySelectorAll('[data-count]')) {
      const value = data.stats[count.dataset.count];
      count.textContent = Number.isFinite(value) ? number.format(value) : '—';
    }
    const errCell = document.querySelector('[data-error-cell]');
    if (errCell) errCell.classList.toggle('is-danger', Number.isFinite(data.stats.errors) && data.stats.errors > 0);
    const {stages, lastReason} = data.stats;
    document.querySelector('#compression-stages').textContent = stages ? labels.stages(
      number.format(stages.incremental), number.format(stages.rangesOffered),
      stages.unreported ? '—' : number.format(stages.nudges),
      number.format(stages.submitted), number.format(stages.applied)) : '';
    document.querySelector('#latest-reason').textContent = labels.reasons[lastReason]
      ? labels.last + ' · ' + labels.reasons[lastReason] : '';

    if (data.stats.engineVersion) {
      overviewVersion.textContent = 'Bili v' + data.stats.engineVersion;
      overviewVersion.hidden = false;
    }
    const protocols = data.protocols ?? [];
    document.querySelector('#protocol-list').replaceChildren(...protocols.map(protocol => {
      const row = element('li', undefined, 'protocol-row');
      const folds = Number.isFinite(protocol.folds) ? number.format(protocol.folds) : null;
      row.append(
        element('span', protocol.format || labels.protocolUnknown, 'proto-tag'),
        element('span', labels.protocolCounts(number.format(protocol.sessions), number.format(protocol.requests), folds), 'session-meta'),
      );
      return row;
    }));
    document.querySelector('#protocol-empty').hidden = protocols.length > 0;

    const open = new Set([...sessionList.querySelectorAll('details[open]')].map(node => node.dataset.session));
    sessionList.replaceChildren(...data.sessions.map(session => {
      const details = element('details', undefined, 'card session-card');
      details.dataset.session = session.id;
      if (session.nativeSessionId) details.dataset.nativeSession = session.nativeSessionId;
      details.open = open.has(session.id);

      const summary = element('summary');
      const kind = session.kind === 'bot' ? labels.mainChat : labels.task;
      const title = session.label || session.id.slice(0, 12);
      details.dataset.search = [title, session.id, session.model, session.format, kind].filter(Boolean).join(' ').toLowerCase();

      const head = element('div', undefined, 'session-head');
      const titleGroup = element('div', undefined, 'session-title-group');
      titleGroup.append(
        element('span', title, 'session-name'),
        element('span', kind, session.kind === 'bot' ? 'badge badge-info' : 'badge badge-neutral'),
      );
      if (session.state && labels.states[session.state]) {
        titleGroup.append(element('span', labels.states[session.state], 'badge ' + (STATE_TONES[session.state] ?? 'badge-neutral')));
      }
      const chevron = element('span', undefined, 'chevron');
      chevron.setAttribute('aria-hidden', 'true');
      head.append(titleGroup, chevron);
      summary.append(head);

      const sub = element('div', undefined, 'session-sub');
      if (session.model) sub.append(element('span', session.model, 'mini-chip'));
      if (session.format) sub.append(element('span', session.format, 'mini-chip'));
      sub.append(time(session.at));
      summary.append(sub);

      const view = session.context;
      if (view) {
        const bar = contextBarNode(view.windowTokens, view.windowLimit, '≈');
        if (bar) summary.append(bar);
      }

      const body = element('div', undefined, 'session-body');
      const metrics = element('dl', undefined, 'metric-grid');
      metrics.append(metric(labels.global.requests, number.format(session.requests)));
      if (Number.isFinite(session.processingMs)) metrics.append(metric(labels.time, duration(session.processingMs)));
      if (view) {
        const limit = view.windowLimit > 0
          ? ` / ${compact.format(view.windowLimit)} (${Math.round(view.windowTokens / view.windowLimit * 100)}%)`
          : '';
        metrics.append(metric(labels.windowUse, '≈' + compact.format(view.windowTokens) + limit));
        metrics.append(metric(labels.compressed, number.format(view.compressedTokens)));
        if (Number.isFinite(view.foldCount)) metrics.append(metric(labels.blocks, number.format(view.foldCount)));
      } else if (Number.isFinite(session.inputTokens)) {
        metrics.append(metric(labels.requestInput, '≈' + number.format(session.inputTokens)));
      }
      const usageNames = {inputTokens:labels.inputTokens,cacheReadTokens:labels.global.cached,
        cacheCreationTokens:labels.cacheCreationTokens,outputTokens:labels.global.output};
      for (const [field, value] of Object.entries(session.usage ?? {})) {
        if (usageNames[field]) metrics.append(metric(usageNames[field], number.format(value)));
      }
      body.append(metrics);
      if (view?.recentFolds?.length) {
        const heading = element('h3', labels.folds + ' · ' + labels.foldCounts, 'card-title fold-title');
        const folds = element('ul', undefined, 'fold-list');
        for (const fold of view.recentFolds) {
          const item = element('li');
          const left = element('span', undefined, 'fold-left');
          left.append(time(fold.at, 'fold-time'));
          const right = element('span', undefined, 'fold-right');
          right.append(`${compact.format(fold.originalTokens)} → ${compact.format(fold.summaryTokens)}`);
          const pill = savingsPill(fold.originalTokens, fold.summaryTokens);
          if (pill) right.append(pill);
          item.append(left, right);
          folds.append(item);
        }
        body.append(heading, folds);
      }
      details.append(summary, body);
      return details;
    }));
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);

    const names = new Map(data.sessions.map(session => [session.id, session.label]));
    eventList.replaceChildren(...data.events.map(event => {
      const row = element('li', undefined, 'event-row');
      const stateLabel = labels.reasons[event.reason] ?? labels.states[event.state] ?? event.state;
      const sessionName = event.sessionId && (names.get(event.sessionId) || event.sessionId.slice(0, 12));
      const main = element('span', undefined, 'event-main');
      main.append(element('span', stateLabel, 'badge ' + (STATE_TONES[event.state] ?? 'badge-neutral')));
      if (sessionName) main.append(element('span', sessionName, 'event-session'));
      if (event.format) main.append(element('span', event.format, 'mini-chip'));
      if (Number.isFinite(event.processingMs)) main.append(element('span', duration(event.processingMs), 'mini-chip'));

      row.dataset.search = [stateLabel, sessionName, event.format, event.sessionId, event.state].filter(Boolean).join(' ').toLowerCase();
      row.append(main, time(event.at));
      return row;
    }));
    filterRows(logSearch, eventList, logEmpty, labels.logEmpty);
  }

  async function refreshDashboard() {
    if (tabs[0].getAttribute('aria-selected') === 'true') void refreshGlobal();
    if (tabs[1].getAttribute('aria-selected') === 'true') void refreshNativeSessions();
    if (dashboardLoading) return;
    dashboardLoading = true;
    refresh.disabled = true;
    refresh.classList.add('is-spinning');
    dashboardError.hidden = true;
    try {
      const result = await ask('dashboard');
      if (!result.ok) throw Error('Dashboard unavailable');
      renderDashboard(result);
    } catch {
      dashboardError.textContent = labels.dashboardError;
      dashboardError.hidden = refresh.hidden;
    } finally {
      dashboardLoading = false;
      refresh.disabled = false;
      refresh.classList.remove('is-spinning');
    }
  }

  function selectTab(tab, focus = false) {
    for (const item of tabs) {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
    refresh.hidden = tab.id === 'tab-releases';
    dashboardError.hidden = true;
    if (!refresh.hidden) void refreshDashboard();
    else void run(() => ask('maintenance-status', 65000));
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      selectTab(tabs[next], true);
    });
  }
  refresh.addEventListener('click', refreshDashboard);
  selectTab(tabs[0]);

  const statusDot = document.querySelector('#status-dot');
  const active = document.querySelector('#active-version');
  const sourceBadge = document.querySelector('#version-source');
  const notice = document.querySelector('#operation');
  const progress = document.querySelector('#progress');
  const check = document.querySelector('#check');
  const update = document.querySelector('#update');
  const updateDot = document.querySelector('#bundled-update-dot');
  const updateHint = document.querySelector('#bundled-update');
  const versionTab = document.querySelector('#tab-releases');
  const migration = document.querySelector('#migration');
  const migrationMessage = document.querySelector('#migration-message');
  const migrationAction = document.querySelector('#migration-action');
  const versions = document.querySelector('#versions');
  const versionCount = document.querySelector('#version-count');
  const versionList = document.querySelector('#version-list');
  const releaseDetails = document.querySelector('#release-details');
  const releaseHeading = document.querySelector('#release-heading');
  const releaseDate = document.querySelector('#release-date');
  const releaseNotes = document.querySelector('#release-notes');

  let component = null;
  let maintenanceActive = false;
  let migrationCommand;
  let busy = false;

  const setNotice = (text, tone = 'info') => {
    if (!text) {
      notice.hidden = true;
      notice.textContent = '';
      notice.removeAttribute('data-tone');
      return;
    }
    notice.hidden = false;
    notice.textContent = text;
    notice.dataset.tone = tone;
  };

  const setActiveDisplay = current => {
    if (current?.version) {
      overviewVersion.textContent = 'Bili v' + current.version;
      overviewVersion.hidden = false;
      statusDot.dataset.state = 'ready';
      active.textContent = 'v' + current.version;
      active.classList.remove('is-placeholder');
      sourceBadge.hidden = false;
      sourceBadge.textContent = current.bundled ? labels.bundled : labels.local;
    } else {
      statusDot.dataset.state = 'error';
      overviewVersion.hidden = true;
      active.textContent = labels.unavailable;
      active.classList.add('is-placeholder');
      sourceBadge.hidden = true;
    }
  };

  statusDot.dataset.state = 'loading';
  active.textContent = labels.loading;
  active.classList.add('is-placeholder');

  const setButtonsDisabled = disabled => {
    check.disabled = disabled;
    update.disabled = disabled || update.hidden;
    migrationAction.disabled = disabled || !migrationCommand;
    for (const button of versionList.querySelectorAll('button')) {
      button.disabled = disabled;
    }
  };

  renderMaintenance = state => {
    if (!state) return;
    component = state.component;
    maintenanceActive = state.active;
    progress.hidden = !state.active;
    update.hidden = !component?.bundledUpdate;
    updateDot.hidden = updateHint.hidden = update.hidden;
    if (!update.hidden) {
      const version = 'v' + component.bundledVersion;
      update.textContent = labels.enableBundled(version);
      updateHint.textContent = labels.bundledAvailable;
      versionTab.setAttribute('aria-label', labels.releases + ' · ' + update.textContent);
    } else versionTab.removeAttribute('aria-label');
    const migrationState = state.migration;
    migration.hidden = !labels.migration[migrationState];
    migrationMessage.textContent = labels.migration[migrationState] ?? '';
    migrationCommand = migrationState === 'export' ? 'export-local-state' :
      migrationState === 'import-ready' ? 'import-local-state' : undefined;
    migrationAction.hidden = !migrationCommand;
    migrationAction.textContent = migrationState === 'export' ? labels.migrationExport : labels.migrationImport;
    needsStatisticsUpgrade = Boolean(component?.bundledUpdate && !component.diagnostics);
    if (needsStatisticsUpgrade && globalError.textContent === labels.globalUnavailable)
      globalError.textContent = labels.statisticsUpgrade;
    if (needsStatisticsUpgrade && !nativeAvailable && nativeInfo.textContent === labels.nativeSessionsFailed)
      nativeInfo.textContent = labels.statisticsUpgrade;
    setButtonsDisabled(busy || state.active);

    if (state.active) {
      statusDot.dataset.state = 'loading';
      setNotice(labels.phases[state.phase] ?? labels.loading, 'info');
      return;
    }

    setActiveDisplay(component);
    renderVersions(state.versions ?? []);

    if (state.error) {
      setNotice(state.error === 'MIGRATION_OPERATION_FAILED' ? labels.migrationFailed : labels.failed, 'error');
    } else if (state.phase === 'updated') {
      setNotice(labels.updated(component.version), 'success');
    } else if (state.phase === 'removed') {
      setNotice(labels.removed, 'success');
    } else if (component?.lastRollback === 'MANUAL_ROLLBACK') {
      setNotice(labels.reverted, 'success');
    } else if (component?.lastRollback) {
      setNotice(labels.automaticRollback, 'warning');
    } else {
      setNotice('');
    }
  };

  function makeButton(label, className, onClick) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.disabled = busy;
    element.addEventListener('click', onClick);
    return element;
  }

  function renderVersions(items) {
    versions.hidden = items.length === 0;
    versionCount.textContent = String(items.length);

    const duplicateVersions = new Set(
      items
        .filter((item, index) => item.version && items.findIndex(other => other.version === item.version) !== index)
        .map(item => item.version)
    );

    versionList.replaceChildren(...items.map(item => {
      const li = document.createElement('li');
      li.className = item.active ? 'version-item is-active' : 'version-item';

      const row = document.createElement('div');
      row.className = 'version-row';

      const info = document.createElement('div');
      info.className = 'version-info';

      const name = item.version ? 'v' + item.version : item.id.slice(0, 8);
      const display = item.version && duplicateVersions.has(item.version) ? name + ' · ' + item.id.slice(0, 8) : name;

      const labelEl = document.createElement('span');
      labelEl.className = item.version ? 'version-label' : 'version-label is-damaged';
      labelEl.textContent = display;

      const badge = document.createElement('span');
      if (item.active) {
        badge.className = 'badge badge-success badge-live';
        badge.textContent = labels.active;
      } else if (!item.version) {
        badge.className = 'badge badge-danger';
        badge.textContent = labels.damaged;
      } else if (item.restorable) {
        badge.className = 'badge badge-info';
        badge.textContent = labels.retained;
      } else {
        badge.className = 'badge badge-neutral';
        badge.textContent = labels.cached;
      }

      info.append(labelEl, badge);

      const actions = document.createElement('div');
      actions.className = 'version-actions';

      row.append(info, actions);
      li.append(row);

      let confirmBar = null;
      const closeConfirm = () => {
        confirmBar?.remove();
        confirmBar = null;
      };

      const renderActions = () => {
        closeConfirm();
        actions.replaceChildren();
        if (item.active) {
          const hint = document.createElement('span');
          hint.className = 'protected-hint';
          hint.textContent = labels.protected;
          actions.append(hint);
          return;
        }
        if (item.restorable) {
          actions.append(makeButton(labels.rollback, 'btn btn-sm btn-secondary', () =>
            run(() => ask('rollback-component', 65000, item.id))
          ));
        }
        const deleteBtn = makeButton(labels.remove, 'btn btn-sm btn-ghost-danger', () => {
          if (confirmBar) return;
          confirmBar = document.createElement('div');
          confirmBar.className = 'confirm-bar';

          const message = document.createElement('span');
          message.className = 'confirm-text';
          message.textContent = labels.confirmRemove(display, item.restorable);

          const confirmActions = document.createElement('div');
          confirmActions.className = 'confirm-actions';

          const cancelBtn = makeButton(labels.cancel, 'btn btn-sm btn-secondary', () => {
            closeConfirm();
            deleteBtn.focus();
          });
          const confirmBtn = makeButton(labels.confirmDelete, 'btn btn-sm btn-danger', () =>
            run(() => ask('remove-component', 65000, item.id))
          );

          confirmActions.append(cancelBtn, confirmBtn);
          confirmBar.append(message, confirmActions);
          li.append(confirmBar);
          cancelBtn.focus();
        });
        actions.append(deleteBtn);
      };

      renderActions();
      return li;
    }));
  }

  async function run(action, { checking = false } = {}) {
    if (busy || maintenanceActive) return;
    busy = true;
    setButtonsDisabled(true);
    if (checking) check.textContent = labels.checkingBtn;
    try {
      await action();
    } catch {
      progress.hidden = true;
      setActiveDisplay(component);
      setNotice(labels.failed, 'error');
    } finally {
      busy = false;
      check.textContent = labels.check;
      setButtonsDisabled(maintenanceActive);
    }
  }

  check.addEventListener('click', () => run(async () => {
    releaseDetails.hidden = true;
    const state = await ask('maintenance-status', 65000);
    if (!state.ok) return;
    progress.hidden = false;
    setNotice('');
    try {
      const result = await ask('check-upstream');
      if (result.ok && result.notes) {
        releaseHeading.textContent = labels.latestNotes(result.tag);
        releaseNotes.textContent = result.notes;
        const published = Date.parse(result.publishedAt);
        releaseDate.hidden = !Number.isFinite(published);
        if (!releaseDate.hidden) releaseDate.textContent = date.format(published);
        releaseDetails.hidden = false;
      }
      if (!result.ok) {
        setNotice(labels.checkFailed, 'error');
      } else if (result.installable) {
        setNotice(labels.newer(result.tag), 'info');
      } else if (result.tag === 'v' + component?.version) {
        setNotice(labels.current(result.tag), 'success');
      } else if (result.updateAvailable) {
        setNotice(labels.awaitingBundle(result.tag), 'info');
      } else {
        setNotice(labels.ahead(result.tag), 'info');
      }
    } catch {
      setNotice(labels.checkFailed, 'error');
    } finally {
      progress.hidden = true;
    }
  }, { checking: true }));

  update.addEventListener('click', () => {
    if (component?.bundledUpdate) void run(() => ask('update-component', 65000, 'v' + component.bundledVersion));
  });
  migrationAction.addEventListener('click', () => {
    if (migrationCommand) void run(() => ask(migrationCommand, 65000));
  });

  void run(() => ask('maintenance-status', 65000));
}

void init();
