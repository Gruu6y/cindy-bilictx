// Compute only the change made by a verified settlement. The native fold
// ledger handles partial coverage, compaction boundaries and replay costs.
import path from 'node:path';
import { savedUsdFromFolds } from '../../upstream/billion-context/src/billing.ts';
import { getCacheLedger } from '../../upstream/billion-context/src/cache-ledger.ts';
import { getStore, relPathFor } from '../../upstream/billion-context/src/persist.ts';

const valid = n => Number.isFinite(n) && n >= 0;
const empty = () => ({receipts:0, priced:0, gross:0, replay:0, summaries:0, saved:0, spent:0});
const fields = Object.keys(empty());

export function beforeReceipt(session) {
  return new Map(getCacheLedger(session).folds.map(f => [f.seq,{after:f.requestsAfter, replay:f.T}]));
}

export function stampPrice(session, price, created) {
  delete session.metadata.billingPrice;
  delete session.metadata.cachePriceProfile;
  delete session.metadata.cachePriceProfileAbs;
  if (!price || ![price.input,price.cacheRead,price.output].every(valid) || !price.input ||
      (created && !valid(price.cacheWrite))) return;
  const {input,cacheRead,output} = price;
  const cacheWrite = valid(price.cacheWrite) ? price.cacheWrite : input;
  session.metadata.billingPrice = {input,cacheRead,output,cacheWrite,source:'registry',model:session.metadata.lastModel};
  const profile = {w:cacheWrite,r:cacheRead,q:output};
  session.metadata.cachePriceProfile = profile;
  session.metadata.cachePriceProfileAbs = true;
  return profile;
}

export function settleEconomics(session, before, profile) {
  const delta = empty();
  for (const f of getCacheLedger(session).folds) {
    const previous = before.get(f.seq) ?? {after:0,replay:0};
    const covered = f.requestsAfter - previous.after;
    const replay = f.T - previous.replay;
    if (covered <= 0 && replay <= 0) continue;
    const first = previous.after === 0 && previous.replay === 0;
    delta.gross += (f.S - f.sigma) * covered;
    delta.replay += replay;
    if (first) delta.summaries += f.sigma;
    if (profile) {
      // Use Bili's own USD formula, subtracting prior coverage at the SAME
      // rate. Earlier receipts retain their own price even across tier changes.
      const prior = first ? 0 : savedUsdFromFolds([{...f,T:previous.replay,requestsAfter:previous.after}],profile);
      const net = savedUsdFromFolds([f],profile) - prior;
      const gross = (f.S - f.sigma) * covered * profile.r / 1e6;
      delta.saved += gross;
      delta.spent += gross - net;
    }
    delta.receipts = 1;
  }
  if (!delta.receipts) return;
  delta.priced = profile ? 1 : 0;
  const ledger = session.metadata.cindyEconomics ??= empty();
  for (const k of fields) ledger[k] += delta[k];
}

export async function readEconomics(session) {
  if (!session.hasLedger || !session.foldCount ||
      !['responses','openai','anthropic','google'].includes(session.protocol)) return;
  const file = path.join(process.env.BILI_SESSIONS_DIR,relPathFor(session.id,session.protocol,session.upstreamOrigin));
  const raw = await getStore().readRawFile(file);
  const record = raw?.payload ?? raw;
  const ledger = record?.metadata?.cindyEconomics;
  if (record?.id !== session.id || !ledger || !fields.every(k=>Number.isFinite(ledger[k]))) return;
  return ledger;
}

export async function receiptTotals(sessions) {
  const sum = empty();
  for (const session of sessions) {
    const record = await readEconomics(session);
    if (record) for (const k of fields) sum[k] += record[k];
  }
  const complete = sum.priced > 0 && sum.priced === sum.receipts;
  return {
    foldReceipts:sum.receipts, pricedFoldReceipts:sum.priced,
    hasFoldData:sum.receipts>0, measuredGross:sum.gross,
    netSavedTotal:sum.gross-sum.replay-sum.summaries, repayTotal:sum.replay, summaryCostTotal:sum.summaries,
    paybackUsdTotal:complete ? {saved:sum.saved,spent:sum.spent,turns:sum.receipts} : undefined,
    savedUsdTotal:complete ? sum.saved-sum.spent : undefined,
    savedUsdGrossTotal:complete ? sum.saved : undefined,
  };
}
