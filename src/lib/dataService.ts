import { supabase } from './supabase';
import { toRawHolding, type OperationUndoEntry } from './undoHistory';
import {
  buildFxMap,
  buildLiveDailyHoldingAttributionMap,
  computeLiveUnitNav,
  computeRealizedPnlCny,
  enrichHoldings,
  isProvidentFundHolding,
  isReceivableHolding,
  isPureCashBalanceHolding,
  planCashPoolCredit,
  planCashPoolDeduction,
  resolveInvestmentCashPoolOwner,
  summarizePortfolio,
  type CashPoolCreditPlan,
  type CashPoolDeductionPlan,
} from './calculations';
import {
  DEMO_CASH_FLOWS,
  DEMO_COMMENTS,
  DEMO_FX_RATES,
  DEMO_HOLDINGS,
  DEMO_NOTES,
  DEMO_QUOTES,
  DEMO_SETTINGS,
  DEMO_TRANSACTIONS,
  buildDemoBenchmarks,
  buildDemoSnapshots,
} from './demoData';
import type {
  AppSettings,
  BenchmarkPoint,
  BrokerAccount,
  BrokerAccountSnapshot,
  BrokerConnection,
  BrokerReconciliationItem,
  BrokerSyncRun,
  CashFlow,
  CurrencyCode,
  FxRate,
  Holding,
  JournalNote,
  LocalPreferences,
  MarketQuote,
  NoteComment,
  PortfolioSnapshot,
  ScopeKey,
  Transaction,
} from '../types';

const DEMO_STORAGE_KEY = 'fwb_demo_state_v2';
const PREFS_STORAGE_KEY = 'fwb_local_prefs_v1';

export interface WorkspaceData {
  settings: AppSettings;
  holdings: Holding[];
  quotes: MarketQuote[];
  fxRates: FxRate[];
  snapshots: PortfolioSnapshot[];
  benchmarks: BenchmarkPoint[];
  notes: JournalNote[];
  comments: NoteComment[];
  transactions: Transaction[];
  cashFlows: CashFlow[];
  brokerConnections?: BrokerConnection[];
  brokerAccounts?: BrokerAccount[];
  brokerSnapshots?: BrokerAccountSnapshot[];
  brokerSyncRuns?: BrokerSyncRun[];
  brokerReconciliationItems?: BrokerReconciliationItem[];
}

export const DEFAULT_LOCAL_PREFS: LocalPreferences = {
  colorScheme: 'cn',
  hideAmounts: false,
  usQuoteMode: 'settled',
  aiBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  aiApiKey: '',
  aiModel: '',
  syncRepo: '',
  syncWorkflow: 'sync-quotes.yml',
  syncToken: '',
};

export function loadLocalPrefs(): LocalPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_PREFS };
    return { ...DEFAULT_LOCAL_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_LOCAL_PREFS };
  }
}

export function saveLocalPrefs(prefs: LocalPreferences): void {
  localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
}

function loadDemoState(): WorkspaceData {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorkspaceData>;
      return {
        settings: parsed.settings || { ...DEMO_SETTINGS },
        holdings: parsed.holdings || [...DEMO_HOLDINGS],
        quotes: parsed.quotes || [...DEMO_QUOTES],
        fxRates: parsed.fxRates || [...DEMO_FX_RATES],
        snapshots: parsed.snapshots || buildDemoSnapshots(),
        benchmarks: parsed.benchmarks || buildDemoBenchmarks(),
        notes: parsed.notes || [...DEMO_NOTES],
        comments: parsed.comments || [...DEMO_COMMENTS],
        transactions: parsed.transactions || [...DEMO_TRANSACTIONS],
        cashFlows: parsed.cashFlows || [...DEMO_CASH_FLOWS],
        brokerConnections: [],
        brokerAccounts: [],
        brokerSnapshots: [],
        brokerSyncRuns: [],
        brokerReconciliationItems: [],
      };
    }
  } catch {
    // ignore storage errors
  }
  const initial: WorkspaceData = {
    settings: { ...DEMO_SETTINGS },
    holdings: [...DEMO_HOLDINGS],
    quotes: [...DEMO_QUOTES],
    fxRates: [...DEMO_FX_RATES],
    snapshots: buildDemoSnapshots(),
    benchmarks: buildDemoBenchmarks(),
    notes: [...DEMO_NOTES],
    comments: [...DEMO_COMMENTS],
    transactions: [...DEMO_TRANSACTIONS],
    cashFlows: [...DEMO_CASH_FLOWS],
    brokerConnections: [],
    brokerAccounts: [],
    brokerSnapshots: [],
    brokerSyncRuns: [],
    brokerReconciliationItems: [],
  };
  saveDemoState(initial);
  return initial;
}

function saveDemoState(state: WorkspaceData): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function resetDemoState(): WorkspaceData {
  localStorage.removeItem(DEMO_STORAGE_KEY);
  return loadDemoState();
}

export async function fetchAllPaginatedRows<T>(
  fetchPage: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
  maxPages = 20
): Promise<{ data: T[]; error: { message: string } | null }> {
  const all: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const res = await fetchPage(from, to);
    if (res.error) {
      return { data: all, error: res.error };
    }
    const batch = res.data || [];
    all.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
  }
  return { data: all, error: null };
}

export async function fetchWorkspaceData(demoMode: boolean): Promise<WorkspaceData> {
  if (demoMode || !supabase) {
    return loadDemoState();
  }

  const sb = supabase;
  const [
    settingsRes,
    holdingsRes,
    quotesRes,
    fxRes,
    snapshotsRes,
    benchmarksPage1,
    benchmarksPage2,
    benchmarksPage3,
    notesRes,
    commentsRes,
    txRes,
    cashFlowsRes,
    brokerConnRes,
    brokerAcctRes,
    brokerSnapRes,
    brokerRunRes,
    brokerReviewRes,
  ] = await Promise.all([
    sb.from('app_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('holdings').select('*').order('updated_at', { ascending: false }),
    sb.from('market_quotes').select('*'),
    sb.from('fx_rates').select('*'),
    fetchAllPaginatedRows<PortfolioSnapshot>(async (from, to) => {
      const r = await sb.from('portfolio_snapshots').select('*').order('snapshot_date', { ascending: false }).range(from, to);
      return { data: r.data as PortfolioSnapshot[] | null, error: r.error };
    }),
    sb.from('benchmark_history').select('benchmark_code,trade_date,close_price').order('trade_date', { ascending: false }).range(0, 999),
    sb.from('benchmark_history').select('benchmark_code,trade_date,close_price').order('trade_date', { ascending: false }).range(1000, 1999),
    sb.from('benchmark_history').select('benchmark_code,trade_date,close_price').order('trade_date', { ascending: false }).range(2000, 2999),
    sb.from('journal_notes').select('*').not('title', 'like', 'PDTRACK/%').order('is_pinned', { ascending: false }).order('updated_at', { ascending: false }),
    sb.from('note_comments').select('*').order('created_at', { ascending: true }),
    fetchAllPaginatedRows<Transaction>(async (from, to) => {
      const r = await sb.from('transactions').select('*').order('tx_date', { ascending: false }).range(from, to);
      return { data: r.data as Transaction[] | null, error: r.error };
    }),
    fetchAllPaginatedRows<CashFlow>(async (from, to) => {
      const r = await sb.from('cash_flows').select('*').order('flow_date', { ascending: false }).range(from, to);
      return { data: r.data as CashFlow[] | null, error: r.error };
    }),
    sb.from('broker_connections').select('*').order('updated_at', { ascending: false }),
    sb.from('broker_accounts').select('*').order('created_at', { ascending: true }),
    sb.from('broker_account_snapshots').select('*').order('fetched_at', { ascending: false }).range(0, 49),
    sb.from('broker_sync_runs').select('*').order('started_at', { ascending: false }).range(0, 29),
    sb.from('broker_reconciliation_items').select('*').eq('resolution_status', 'pending').order('created_at', { ascending: false }).range(0, 99),
  ]);

  const mergedBenchmarks: BenchmarkPoint[] = [
    ...((benchmarksPage1.error ? [] : (benchmarksPage1.data as BenchmarkPoint[])) || []),
    ...((benchmarksPage2.error ? [] : (benchmarksPage2.data as BenchmarkPoint[])) || []),
    ...((benchmarksPage3.error ? [] : (benchmarksPage3.data as BenchmarkPoint[])) || []),
  ].sort((a, b) => a.trade_date.localeCompare(b.trade_date));

  const sortedSnapshots: PortfolioSnapshot[] = ((snapshotsRes.data as PortfolioSnapshot[]) || [])
    .slice()
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));

  // Note: benchmarksRes & cashFlowsRes may fail gracefully if user hasn't run migration_002 yet
  const firstError =
    settingsRes.error ||
    holdingsRes.error ||
    quotesRes.error ||
    fxRes.error ||
    snapshotsRes.error ||
    notesRes.error ||
    commentsRes.error ||
    txRes.error;
  if (firstError) {
    throw new Error(firstError.message);
  }

  return {
    settings: (settingsRes.data as AppSettings) || { ...DEMO_SETTINGS },
    holdings: (holdingsRes.data as Holding[]) || [],
    quotes: (quotesRes.data as MarketQuote[]) || [],
    fxRates: (fxRes.data as FxRate[]) || [],
    snapshots: sortedSnapshots,
    benchmarks: mergedBenchmarks,
    notes: (notesRes.data as JournalNote[]) || [],
    comments: (commentsRes.data as NoteComment[]) || [],
    transactions: (txRes.data as Transaction[]) || [],
    cashFlows: cashFlowsRes.error ? [] : ((cashFlowsRes.data as CashFlow[]) || []),
    brokerConnections: brokerConnRes.error ? [] : ((brokerConnRes.data as BrokerConnection[]) || []),
    brokerAccounts: brokerAcctRes.error ? [] : ((brokerAcctRes.data as BrokerAccount[]) || []),
    brokerSnapshots: brokerSnapRes.error ? [] : ((brokerSnapRes.data as BrokerAccountSnapshot[]) || []),
    brokerSyncRuns: brokerRunRes.error ? [] : ((brokerRunRes.data as BrokerSyncRun[]) || []),
    brokerReconciliationItems: brokerReviewRes.error ? [] : ((brokerReviewRes.data as BrokerReconciliationItem[]) || []),
  };
}

export async function upsertHolding(
  demoMode: boolean,
  holding: Omit<Holding, 'id'> & { id?: string }
): Promise<Holding> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    const saved: Holding = {
      ...holding,
      id: holding.id || `demo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updated_at: new Date().toISOString(),
    };
    const idx = state.holdings.findIndex((h) => h.id === saved.id);
    if (idx >= 0) state.holdings[idx] = saved;
    else state.holdings.unshift(saved);
    saveDemoState(state);
    return saved;
  }

  const payload = { ...holding };
  if (!payload.id) delete payload.id;
  const { data, error } = await supabase.from('holdings').upsert(payload).select().single();
  if (error) throw new Error(error.message);
  return data as Holding;
}

export async function deleteHolding(demoMode: boolean, id: string): Promise<void> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    state.holdings = state.holdings.filter((h) => h.id !== id);
    saveDemoState(state);
    return;
  }
  const { error } = await supabase.from('holdings').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function recordTransactionAndAdjustHolding(
  demoMode: boolean,
  holding: Holding,
  tx: Omit<Transaction, 'id' | 'holding_id' | 'owner' | 'platform' | 'symbol' | 'name' | 'currency' | 'realized_pnl_cny'>,
  fxRateToCny = 1
): Promise<Transaction> {
  const curShares = Number(holding.shares) || 0;
  const curCost = Number(holding.avg_cost) || 0;
  let newShares = curShares;
  let newAvgCost = curCost;
  let realizedPnlCny = 0;

  if (tx.tx_type === 'buy') {
    const totalCost = curShares * curCost + tx.shares * tx.price + (tx.fee || 0);
    newShares = curShares + tx.shares;
    newAvgCost = newShares > 0 ? totalCost / newShares : curCost;
  } else if (tx.tx_type === 'sell') {
    const soldShares = Math.min(curShares, Math.max(0, tx.shares));
    realizedPnlCny = ((tx.price - curCost) * soldShares - (tx.fee || 0)) * fxRateToCny;
    newShares = Math.max(0, curShares - tx.shares);
  } else if (tx.tx_type === 'dividend') {
    realizedPnlCny = (tx.shares * tx.price - (tx.fee || 0)) * fxRateToCny;
  } else if (tx.tx_type === 'adjust') {
    newShares = tx.shares;
    if (tx.price > 0) newAvgCost = tx.price;
  }

  const txPayload: Omit<Transaction, 'id'> = {
    holding_id: holding.id,
    owner: holding.owner,
    platform: holding.platform,
    symbol: holding.symbol,
    name: holding.name,
    currency: holding.currency,
    realized_pnl_cny: Number(realizedPnlCny.toFixed(2)),
    ...tx,
  };

  if (demoMode || !supabase) {
    const state = loadDemoState();
    const createdTx: Transaction = {
      ...txPayload,
      id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      created_at: new Date().toISOString(),
    };
    state.transactions.unshift(createdTx);
    const idx = state.holdings.findIndex((h) => h.id === holding.id);
    if (idx >= 0) {
      state.holdings[idx] = {
        ...state.holdings[idx],
        shares: Number(newShares.toFixed(6)),
        avg_cost: Number(newAvgCost.toFixed(6)),
        is_active: newShares > 0 || tx.tx_type === 'dividend',
      };
    }
    saveDemoState(state);
    return createdTx;
  }

  let { data: insertedTx, error: txErr } = await supabase
    .from('transactions')
    .insert(txPayload)
    .select()
    .single();
  if (txErr && txErr.message.includes('realized_pnl_cny')) {
    const { realized_pnl_cny: _omit, ...legacyPayload } = txPayload;
    const retry = await supabase.from('transactions').insert(legacyPayload).select().single();
    insertedTx = retry.data;
    txErr = retry.error;
  }
  if (txErr) throw new Error(txErr.message);

  if (tx.tx_type !== 'dividend') {
    const { error: hErr } = await supabase
      .from('holdings')
      .update({
        shares: Number(newShares.toFixed(6)),
        avg_cost: Number(newAvgCost.toFixed(6)),
        is_active: newShares > 0,
      })
      .eq('id', holding.id);
    if (hErr) throw new Error(hErr.message);
  }

  return (insertedTx as Transaction) || { ...txPayload, id: `tx-${Date.now()}` };
}

export async function deductFromCashPoolForInvestment(
  demoMode: boolean,
  params: {
    targetHolding: Pick<
      Holding,
      'owner' | 'market' | 'platform' | 'currency' | 'underlying_class' | 'symbol' | 'tags'
    >;
    amountNative: number;
    currency?: CurrencyCode;
    fxRates: FxRate[];
    quotes?: MarketQuote[];
  }
): Promise<CashPoolDeductionPlan> {
  const poolOwner = resolveInvestmentCashPoolOwner(params.targetHolding);

  if (demoMode || !supabase) {
    const state = loadDemoState();
    const quotes = params.quotes ?? state.quotes;
    const plan = planCashPoolDeduction({
      allHoldings: state.holdings,
      targetHolding: params.targetHolding,
      amountNative: params.amountNative,
      currency: params.currency,
      fxRates: params.fxRates,
      quotes,
    });
    for (const adj of plan.adjustments) {
      if (!isPureCashBalanceHolding(adj.holding, quotes)) {
        throw new Error(`拦截异常扣款：目标「${adj.holding.name}」并非 1:1 纯现金账户`);
      }
      const idx = state.holdings.findIndex((h) => h.id === adj.holding.id);
      if (idx >= 0) {
        state.holdings[idx] = {
          ...state.holdings[idx],
          shares: adj.nextShares,
          is_active: adj.nextShares > 0,
          updated_at: new Date().toISOString(),
        };
      }
    }
    if (plan.adjustments.length > 0) {
      saveDemoState(state);
    }
    return plan;
  }

  const { data: ownerRows, error: fetchErr } = await supabase
    .from('holdings')
    .select('*')
    .eq('owner', poolOwner)
    .eq('is_active', true);
  if (fetchErr) throw new Error(fetchErr.message);

  const plan = planCashPoolDeduction({
    allHoldings: (ownerRows as Holding[]) || [],
    targetHolding: params.targetHolding,
    amountNative: params.amountNative,
    currency: params.currency,
    fxRates: params.fxRates,
    quotes: params.quotes,
  });

  for (const adj of plan.adjustments) {
    if (!isPureCashBalanceHolding(adj.holding, params.quotes)) {
      throw new Error(`拦截异常扣款：目标「${adj.holding.name}」并非 1:1 纯现金账户`);
    }
    const { error: updErr } = await supabase
      .from('holdings')
      .update({
        shares: adj.nextShares,
        is_active: adj.nextShares > 0,
      })
      .eq('id', adj.holding.id);
    if (updErr) throw new Error(updErr.message);
  }
  return plan;
}

export async function creditToCashPoolForInvestment(
  demoMode: boolean,
  params: {
    targetHolding: Pick<
      Holding,
      'owner' | 'market' | 'platform' | 'currency' | 'underlying_class' | 'symbol' | 'tags'
    >;
    amountNative: number;
    currency?: CurrencyCode;
    fxRates: FxRate[];
    quotes?: MarketQuote[];
    preferredCashHoldingId?: string;
    createIfMissing?: boolean;
    note?: string;
  }
): Promise<(CashPoolCreditPlan & { createdHoldingId?: string; applied: boolean }) | null> {
  const poolOwner = resolveInvestmentCashPoolOwner(params.targetHolding);

  if (demoMode || !supabase) {
    const state = loadDemoState();
    const quotes = params.quotes ?? state.quotes;
    const plan = planCashPoolCredit({
      allHoldings: state.holdings,
      targetHolding: params.targetHolding,
      amountNative: params.amountNative,
      currency: params.currency,
      fxRates: params.fxRates,
      quotes,
      preferredCashHoldingId: params.preferredCashHoldingId,
    });
    if (!plan) return null;
    if (plan.status === 'missing_cash_account' && !params.createIfMissing) {
      return { ...plan, applied: false };
    }
    if (plan.existingHolding) {
      if (!isPureCashBalanceHolding(plan.existingHolding, quotes)) {
        throw new Error(`拦截异常入账：目标「${plan.existingHolding.name}」不是 1:1 纯现金账户，禁止把现金直接累加为基金份额`);
      }
      const idx = state.holdings.findIndex((h) => h.id === plan.existingHolding!.id);
      if (idx >= 0) {
        state.holdings[idx] = {
          ...state.holdings[idx],
          shares: plan.nextShares,
          is_active: plan.nextShares > 0,
          updated_at: new Date().toISOString(),
        };
      }
      saveDemoState(state);
      return { ...plan, applied: true };
    }
    const sym = `CASH_${plan.currency}`;
    const newCashId = `demo-cash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.holdings.unshift({
      id: newCashId,
      owner: plan.poolOwner,
      platform: plan.platform,
      symbol: sym,
      name: plan.suggestedAccountName,
      market: 'CASH',
      underlying_class: 'CASH',
      currency: plan.currency,
      shares: plan.nextShares,
      avg_cost: 1,
      manual_price: 1,
      quote_symbol: sym,
      tags: ['现金储备'],
      notes: params.note || '卖出回款自动入账',
      is_active: true,
      updated_at: new Date().toISOString(),
    });
    saveDemoState(state);
    return { ...plan, createdHoldingId: newCashId, applied: true };
  }

  let candidateRows: Holding[] = [];
  if (params.preferredCashHoldingId) {
    const { data: pickedRows, error: pickErr } = await supabase
      .from('holdings')
      .select('*')
      .eq('id', params.preferredCashHoldingId);
    if (pickErr) throw new Error(pickErr.message);
    candidateRows = (pickedRows as Holding[]) || [];
  } else {
    const { data: ownerRows, error: fetchErr } = await supabase
      .from('holdings')
      .select('*')
      .eq('owner', poolOwner)
      .eq('platform', params.targetHolding.platform);
    if (fetchErr) throw new Error(fetchErr.message);
    candidateRows = (ownerRows as Holding[]) || [];
  }

  const plan = planCashPoolCredit({
    allHoldings: candidateRows,
    targetHolding: params.targetHolding,
    amountNative: params.amountNative,
    currency: params.currency,
    fxRates: params.fxRates,
    quotes: params.quotes,
    preferredCashHoldingId: params.preferredCashHoldingId,
  });
  if (!plan) return null;

  if (plan.status === 'missing_cash_account' && !params.createIfMissing) {
    return { ...plan, applied: false };
  }

  if (plan.existingHolding) {
    if (!isPureCashBalanceHolding(plan.existingHolding, params.quotes)) {
      throw new Error(`拦截异常入账：目标「${plan.existingHolding.name}」不是 1:1 纯现金账户，禁止把现金直接累加为基金份额`);
    }
    const { error: updErr } = await supabase
      .from('holdings')
      .update({
        shares: plan.nextShares,
        is_active: plan.nextShares > 0,
      })
      .eq('id', plan.existingHolding.id);
    if (updErr) throw new Error(updErr.message);
    return { ...plan, applied: true };
  }

  const sym = `CASH_${plan.currency}`;
  const { data: createdCash, error: insErr } = await supabase
    .from('holdings')
    .insert({
      owner: plan.poolOwner,
      platform: plan.platform,
      symbol: sym,
      name: plan.suggestedAccountName,
      market: 'CASH',
      underlying_class: 'CASH',
      currency: plan.currency,
      shares: plan.nextShares,
      avg_cost: 1,
      manual_price: 1,
      quote_symbol: sym,
      tags: ['现金储备'],
      notes: params.note || '卖出回款自动入账',
      is_active: true,
    })
    .select()
    .single();
  if (insErr) throw new Error(insErr.message);
  return { ...plan, createdHoldingId: (createdCash as Holding | null)?.id, applied: true };
}

export async function recordClosedHolding(
  demoMode: boolean,
  payload: {
    owner: Holding['owner'];
    platform: Holding['platform'];
    symbol: string;
    name: string;
    market: Holding['market'];
    underlying_class: Holding['underlying_class'];
    currency: Holding['currency'];
    shares: number;
    avg_cost: number;
    sell_price: number;
    fee: number;
    close_date: string;
    realized_pnl_cny: number;
    thesis: string;
  }
): Promise<{ holdingId: string; txId: string }> {
  const cleanSymbol = payload.symbol.trim().toUpperCase();
  const cleanName = payload.name.trim();
  const holdingPayload: Omit<Holding, 'id'> = {
    owner: payload.owner,
    platform: payload.platform,
    symbol: cleanSymbol,
    name: cleanName,
    market: payload.market,
    underlying_class: payload.underlying_class,
    currency: payload.currency,
    shares: 0,
    avg_cost: Number(payload.avg_cost.toFixed(6)),
    manual_price: Number(payload.sell_price.toFixed(6)),
    quote_symbol: cleanSymbol,
    tags: ['已清仓'],
    notes: payload.thesis.trim(),
    is_active: false,
  };

  if (demoMode || !supabase) {
    const state = loadDemoState();
    const holdingId = `demo-closed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.holdings.unshift({ ...holdingPayload, id: holdingId, updated_at: new Date().toISOString() });
    const txId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.transactions.unshift({
      id: txId,
      holding_id: holdingId,
      owner: payload.owner,
      platform: payload.platform,
      symbol: cleanSymbol,
      name: cleanName,
      currency: payload.currency,
      tx_type: 'sell',
      tx_date: payload.close_date,
      shares: Number(payload.shares.toFixed(6)),
      price: Number(payload.sell_price.toFixed(6)),
      fee: Number((payload.fee || 0).toFixed(4)),
      realized_pnl_cny: Number(payload.realized_pnl_cny.toFixed(2)),
      thesis: payload.thesis.trim() || '历史清仓补录',
      created_at: new Date().toISOString(),
    });
    saveDemoState(state);
    return { holdingId, txId };
  }

  const { data: createdHolding, error: hErr } = await supabase
    .from('holdings')
    .insert(holdingPayload)
    .select()
    .single();
  if (hErr) throw new Error(hErr.message);

  const txPayload: Omit<Transaction, 'id'> = {
    holding_id: (createdHolding as Holding).id,
    owner: payload.owner,
    platform: payload.platform,
    symbol: cleanSymbol,
    name: cleanName,
    currency: payload.currency,
    tx_type: 'sell',
    tx_date: payload.close_date,
    shares: Number(payload.shares.toFixed(6)),
    price: Number(payload.sell_price.toFixed(6)),
    fee: Number((payload.fee || 0).toFixed(4)),
    realized_pnl_cny: Number(payload.realized_pnl_cny.toFixed(2)),
    thesis: payload.thesis.trim() || '历史清仓补录',
  };

  let { data: insertedTx, error: txErr } = await supabase
    .from('transactions')
    .insert(txPayload)
    .select()
    .single();
  if (txErr && txErr.message.includes('realized_pnl_cny')) {
    const { realized_pnl_cny: _omit, ...legacyPayload } = txPayload;
    const retry = await supabase.from('transactions').insert(legacyPayload).select().single();
    insertedTx = retry.data;
    txErr = retry.error;
  }
  if (txErr) throw new Error(txErr.message);
  return {
    holdingId: (createdHolding as Holding).id,
    txId: (insertedTx as Transaction | null)?.id || '',
  };
}

export async function addCashFlow(
  demoMode: boolean,
  payload: Omit<CashFlow, 'id' | 'created_at'>
): Promise<CashFlow> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    const saved: CashFlow = {
      ...payload,
      id: `cf-${Date.now()}`,
      created_at: new Date().toISOString(),
    };
    state.cashFlows.unshift(saved);
    saveDemoState(state);
    return saved;
  }
  const { data, error } = await supabase.from('cash_flows').insert(payload).select().single();
  if (error) {
    if (error.message.includes('cash_flows')) {
      throw new Error('请先在 Supabase SQL Editor 中运行 migration_002_continuous_nav.sql 以启用出入金表。');
    }
    throw new Error(error.message);
  }
  return data as CashFlow;
}

export async function deleteCashFlow(demoMode: boolean, id: string): Promise<void> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    state.cashFlows = state.cashFlows.filter((cf) => cf.id !== id);
    saveDemoState(state);
    return;
  }
  const { error } = await supabase.from('cash_flows').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function upsertNote(
  demoMode: boolean,
  note: Omit<JournalNote, 'id' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<JournalNote> {
  const now = new Date().toISOString();
  if (demoMode || !supabase) {
    const state = loadDemoState();
    const existing = note.id ? state.notes.find((n) => n.id === note.id) : undefined;
    const saved: JournalNote = {
      ...note,
      id: note.id || `note-${Date.now()}`,
      created_at: existing?.created_at || now,
      updated_at: now,
    };
    const idx = state.notes.findIndex((n) => n.id === saved.id);
    if (idx >= 0) state.notes[idx] = saved;
    else state.notes.unshift(saved);
    saveDemoState(state);
    return saved;
  }

  const payload = { ...note };
  if (!payload.id) delete payload.id;
  const { data, error } = await supabase.from('journal_notes').upsert(payload).select().single();
  if (error) throw new Error(error.message);
  return data as JournalNote;
}

export async function deleteNote(demoMode: boolean, id: string): Promise<void> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    state.notes = state.notes.filter((n) => n.id !== id);
    state.comments = state.comments.filter((c) => c.note_id !== id);
    saveDemoState(state);
    return;
  }
  const { error } = await supabase.from('journal_notes').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function addNoteComment(
  demoMode: boolean,
  payload: { note_id: string; author: 'me' | 'partner'; author_email?: string; content: string }
): Promise<NoteComment> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    const saved: NoteComment = {
      ...payload,
      id: `cmt-${Date.now()}`,
      created_at: new Date().toISOString(),
    };
    state.comments.push(saved);
    saveDemoState(state);
    return saved;
  }
  const { data, error } = await supabase.from('note_comments').insert(payload).select().single();
  if (error) throw new Error(error.message);
  return data as NoteComment;
}

export async function updateAppSettings(
  demoMode: boolean,
  settings: Partial<AppSettings>
): Promise<void> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    state.settings = { ...state.settings, ...settings, id: 1 };
    saveDemoState(state);
    return;
  }
  const { error } = await supabase.from('app_settings').upsert({ id: 1, ...settings });
  if (error) throw new Error(error.message);
}

export async function upsertFxRate(demoMode: boolean, pair: string, rate: number): Promise<void> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    const idx = state.fxRates.findIndex((f) => f.pair === pair);
    const row: FxRate = { pair, rate, source: 'manual', updated_at: new Date().toISOString() };
    if (idx >= 0) state.fxRates[idx] = row;
    else state.fxRates.push(row);
    saveDemoState(state);
    return;
  }
  const { error } = await supabase.from('fx_rates').upsert({ pair, rate, source: 'manual' });
  if (error) throw new Error(error.message);
}

export async function triggerGithubQuoteSync(prefs: LocalPreferences): Promise<void> {
  if (!prefs.syncRepo || !prefs.syncToken) {
    throw new Error('请先在设置页填写私有同步仓库名称 (owner/repo) 和 GitHub PAT。');
  }
  const workflow = prefs.syncWorkflow || 'sync-quotes.yml';
  const url = `https://api.github.com/repos/${prefs.syncRepo.trim()}/actions/workflows/${workflow}/dispatches`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${prefs.syncToken.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main' }),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`触发失败 (${resp.status}): ${txt.slice(0, 200)}`);
  }
}

export async function triggerSchwabSyncWorkflow(
  prefs: LocalPreferences,
  options?: { dryRun?: boolean }
): Promise<void> {
  if (!prefs.syncRepo || !prefs.syncToken) {
    throw new Error('请先在设置页填写私有同步仓库名称 (owner/repo) 和 GitHub PAT。');
  }
  const url = `https://api.github.com/repos/${prefs.syncRepo.trim()}/actions/workflows/sync-schwab.yml/dispatches`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${prefs.syncToken.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ref: 'main',
      inputs: { dry_run: options?.dryRun ? 'true' : 'false' },
    }),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`触发 Schwab 同步失败 (${resp.status}): ${txt.slice(0, 200)}`);
  }
}


export async function batchUpdateHoldingPrices(
  demoMode: boolean,
  updates: Array<{ holding: Holding; nextPrice: number }>
): Promise<void> {
  if (updates.length === 0) return;
  const nowIso = new Date().toISOString();

  if (demoMode || !supabase) {
    const state = loadDemoState();
    for (const { holding, nextPrice } of updates) {
      const idx = state.holdings.findIndex((h) => h.id === holding.id);
      if (idx >= 0) {
        state.holdings[idx] = {
          ...state.holdings[idx],
          manual_price: nextPrice,
          updated_at: nowIso,
        };
      }
      const qIdx = state.quotes.findIndex((q) => q.symbol.toUpperCase() === holding.symbol.toUpperCase());
      const prevClose = qIdx >= 0 ? Number(state.quotes[qIdx].price) || nextPrice : nextPrice;
      const changePct = prevClose > 0 ? Number((((nextPrice - prevClose) / prevClose) * 100).toFixed(4)) : 0;
      const quoteRow: MarketQuote = {
        symbol: holding.symbol,
        market: holding.market,
        name: holding.name,
        price: nextPrice,
        prev_close: prevClose,
        change_pct: changePct,
        currency: holding.currency,
        is_estimated: false,
        source: holding.market === 'PRIVATE_FUND' ? 'manual_nav' : 'manual',
        quote_time: nowIso,
        updated_at: nowIso,
      };
      if (qIdx >= 0) state.quotes[qIdx] = quoteRow;
      else state.quotes.push(quoteRow);
    }
    saveDemoState(state);
    return;
  }

  for (const { holding, nextPrice } of updates) {
    const { error: hErr } = await supabase
      .from('holdings')
      .update({ manual_price: nextPrice })
      .eq('id', holding.id);
    if (hErr) throw new Error(hErr.message);
  }

  const quoteRows = updates.map(({ holding, nextPrice }) => ({
    symbol: holding.symbol,
    market: holding.market,
    name: holding.name,
    price: nextPrice,
    prev_close: nextPrice,
    change_pct: 0,
    currency: holding.currency,
    is_estimated: false,
    source: holding.market === 'PRIVATE_FUND' ? 'manual_nav' : 'manual',
    quote_time: nowIso,
  }));

  const { error: qErr } = await supabase
    .from('market_quotes')
    .upsert(quoteRows, { onConflict: 'symbol' });
  if (qErr) throw new Error(qErr.message);
}

export async function saveManualSnapshotNow(
  demoMode: boolean,
  params: {
    holdings: Holding[];
    quotes: MarketQuote[];
    fxRates: FxRate[];
    snapshots: PortfolioSnapshot[];
    cashFlows: CashFlow[];
    transactions: Transaction[];
    todayDate: string;
  }
): Promise<PortfolioSnapshot[]> {
  const fxMap = buildFxMap(params.fxRates);
  const scopes: ScopeKey[] = ['all', 'me', 'partner', 'joint'];

  const built: PortfolioSnapshot[] = scopes.map((scope) => {
    const enriched = enrichHoldings(params.holdings, params.quotes, params.fxRates, scope, new Date(), params.transactions, params.todayDate);
    const summary = summarizePortfolio(
      enriched,
      params.transactions,
      params.fxRates,
      scope,
      params.quotes,
      params.todayDate,
      params.holdings
    );
    const realizedPnlCny = computeRealizedPnlCny(params.transactions, scope, params.fxRates);
    const totalPnlCny = summary.totalPnlCny + realizedPnlCny;

    // Sum net external cashflows & capture manual-NAV private fund deltas since prior snapshot
    const earlier = params.snapshots
      .filter((sn) => sn.scope === scope && sn.snapshot_date < params.todayDate && (Number(sn.total_value_cny) || 0) > 0)
      .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
    const prevSnap = earlier.length > 0 ? earlier[earlier.length - 1] : null;
    const prevDate = prevSnap ? prevSnap.snapshot_date : '';
    const prevManualNavPrices = prevSnap?.breakdown?.manual_nav_prices || {};
    const manualNavPrices: Record<string, number> = {};
    const manualNavDeltaByHoldingId: Record<string, number> = {};
    let manualNavDeltaCny = 0;

    for (const item of enriched) {
      if (
        (item.market === 'PRIVATE_FUND' || item.market === 'FIXED') &&
        item.quoteSource === 'manual' &&
        item.manual_price != null &&
        item.manual_price > 0 &&
        !isReceivableHolding(item) &&
        !isProvidentFundHolding(item)
      ) {
        const key = item.id || `${item.owner}:${item.platform}:${item.symbol}`;
        manualNavPrices[key] = Number(item.manual_price.toFixed(6));
        const prevManual = prevManualNavPrices[key];
        if (prevManual != null && prevManual > 0 && Math.abs(item.manual_price - prevManual) > 1e-6) {
          const rate = fxMap[`${item.currency}_CNY`] || 1;
          const delta = (item.manual_price - prevManual) * item.shares * rate;
          manualNavDeltaCny += delta;
          if (item.id) manualNavDeltaByHoldingId[item.id] = delta;
        }
      }
    }

    const byHolding = buildLiveDailyHoldingAttributionMap({
      enrichedHoldings: enriched,
      allRawHoldings: params.holdings,
      quotes: params.quotes,
      fxRates: params.fxRates,
      transactions: params.transactions,
      scope,
      todayDate: params.todayDate,
      manualNavDeltaByHoldingId,
    });

    const effectiveDailyPnlCny = summary.dailyPnlCny + manualNavDeltaCny;
    const unitNav = computeLiveUnitNav({
      snapshots: params.snapshots,
      cashFlows: params.cashFlows,
      scope,
      todayDate: params.todayDate,
      totalValueCny: summary.totalValueCny,
      totalCostCny: summary.totalCostCny,
      investedValueCny: summary.investedValueCny,
      investedCostCny: summary.investedCostCny,
      realizedPnlCny,
      dailyPnlCny: effectiveDailyPnlCny,
    });
    const netShares = unitNav > 0 ? (summary.investedValueCny || summary.totalValueCny) / unitNav : 0;

    let netCfCny = 0;
    if (prevDate) {
      for (const cf of params.cashFlows) {
        if (cf.is_internal_transfer) continue;
        if (!(prevDate < cf.flow_date && cf.flow_date <= params.todayDate)) continue;
        if (scope !== 'all' && cf.owner !== scope) continue;
        const amt = Math.abs(Number(cf.amount_cny) || 0);
        netCfCny += cf.flow_type === 'withdraw' ? -amt : amt;
      }
    }

    const byPlatform: Record<string, number> = {};
    for (const p of summary.byPlatform) byPlatform[p.key] = Number(p.valueCny.toFixed(2));
    const byUnderlying: Record<string, number> = {};
    for (const u of summary.byUnderlying) byUnderlying[u.key] = Number(u.valueCny.toFixed(2));

    return {
      snapshot_date: params.todayDate,
      scope,
      total_value_cny: Number(summary.totalValueCny.toFixed(2)),
      total_cost_cny: Number(summary.totalCostCny.toFixed(2)),
      total_pnl_cny: Number(totalPnlCny.toFixed(2)),
      daily_pnl_cny: Number(effectiveDailyPnlCny.toFixed(2)),
      return_pct: Number(((unitNav - 1) * 100).toFixed(4)),
      unit_nav: Number(unitNav.toFixed(6)),
      net_shares: Number(netShares.toFixed(6)),
      net_cashflow_cny: Number(netCfCny.toFixed(2)),
      realized_pnl_cny: Number(realizedPnlCny.toFixed(2)),
      usd_cny_rate: Number((fxMap.USD_CNY || 7.25).toFixed(6)),
      breakdown: {
        by_platform: byPlatform,
        by_underlying: byUnderlying,
        invested_value_cny: Number(summary.investedValueCny.toFixed(2)),
        invested_cost_cny: Number(summary.investedCostCny.toFixed(2)),
        manual_nav_prices: manualNavPrices,
        by_holding: byHolding,
      },
    };
  });

  if (demoMode || !supabase) {
    const state = loadDemoState();
    for (const row of built) {
      const idx = state.snapshots.findIndex(
        (sn) => sn.snapshot_date === row.snapshot_date && sn.scope === row.scope
      );
      if (idx >= 0) state.snapshots[idx] = row;
      else state.snapshots.push(row);
    }
    saveDemoState(state);
    return built;
  }

  let { error } = await supabase
    .from('portfolio_snapshots')
    .upsert(built, { onConflict: 'snapshot_date,scope' });

  if (error && (error.message.includes('unit_nav') || error.message.includes('realized_pnl_cny'))) {
    const legacy = built.map(({ unit_nav: _u, net_shares: _ns, net_cashflow_cny: _cf, realized_pnl_cny: _r, ...rest }) => rest);
    const retry = await supabase
      .from('portfolio_snapshots')
      .upsert(legacy, { onConflict: 'snapshot_date,scope' });
    error = retry.error;
  }
  if (error) throw new Error(error.message);
  return built;
}

export interface GithubSyncRunInfo {
  id: number;
  status: string;
  conclusion: string | null;
  created_at: string;
  updated_at: string;
  html_url: string;
}

export async function fetchLatestGithubSyncRun(prefs: LocalPreferences): Promise<GithubSyncRunInfo | null> {
  if (!prefs.syncRepo.trim() || !prefs.syncToken.trim()) return null;
  const workflow = prefs.syncWorkflow.trim() || 'sync-quotes.yml';
  const url = `https://api.github.com/repos/${prefs.syncRepo.trim()}/actions/workflows/${workflow}/runs?per_page=1`;
  const resp = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${prefs.syncToken.trim()}`,
    },
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  const run = data?.workflow_runs?.[0];
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    conclusion: run.conclusion,
    created_at: run.created_at,
    updated_at: run.updated_at,
    html_url: run.html_url,
  };
}


export async function executeOperationUndo(
  demoMode: boolean,
  entry: OperationUndoEntry
): Promise<void> {
  if (demoMode || !supabase) {
    const state = loadDemoState();
    if (entry.createdTransactionIds.length > 0) {
      const txSet = new Set(entry.createdTransactionIds);
      state.transactions = state.transactions.filter((t) => !txSet.has(t.id));
    }
    if (entry.createdCashFlowIds.length > 0) {
      const cfSet = new Set(entry.createdCashFlowIds);
      state.cashFlows = state.cashFlows.filter((cf) => !cfSet.has(cf.id));
    }
    if (entry.deletedCashFlows.length > 0) {
      for (const cf of entry.deletedCashFlows) {
        if (!state.cashFlows.some((item) => item.id === cf.id)) {
          state.cashFlows.unshift(cf);
        }
      }
    }
    for (const snap of entry.holdings) {
      if (!snap.existed) {
        state.holdings = state.holdings.filter((h) => h.id !== snap.id);
      } else if (snap.before) {
        const clean = toRawHolding(snap.before);
        const idx = state.holdings.findIndex((h) => h.id === snap.id);
        if (idx >= 0) state.holdings[idx] = clean;
        else state.holdings.unshift(clean);
      }
    }
    saveDemoState(state);
    return;
  }

  if (entry.createdTransactionIds.length > 0) {
    const ids = entry.createdTransactionIds.filter(Boolean);
    if (ids.length > 0) {
      const { error } = await supabase.from('transactions').delete().in('id', ids);
      if (error) throw new Error(error.message);
    }
  }

  if (entry.createdCashFlowIds.length > 0) {
    const ids = entry.createdCashFlowIds.filter(Boolean);
    if (ids.length > 0) {
      const { error } = await supabase.from('cash_flows').delete().in('id', ids);
      if (error) throw new Error(error.message);
    }
  }

  if (entry.deletedCashFlows.length > 0) {
    const { error } = await supabase.from('cash_flows').upsert(entry.deletedCashFlows);
    if (error) throw new Error(error.message);
  }

  for (const snap of entry.holdings) {
    if (!snap.existed) {
      if (!snap.id) continue;
      const { error } = await supabase.from('holdings').delete().eq('id', snap.id);
      if (error) throw new Error(error.message);
    } else if (snap.before) {
      const clean = toRawHolding(snap.before);
      const { error } = await supabase.from('holdings').upsert(clean);
      if (error) throw new Error(error.message);
    }
  }
}

export async function rollbackTransactionRecord(
  demoMode: boolean,
  params: {
    tx: Transaction;
    holding: Holding | null;
    restoredShares: number;
    restoredAvgCost: number;
    restoredIsActive: boolean;
    syncCashPool?: boolean;
    cashPoolDirection?: 'none' | 'refund_to_cash' | 'deduct_from_cash';
    cashPoolAmountNative?: number;
    fxRates: FxRate[];
    quotes?: MarketQuote[];
  }
): Promise<{ cashPoolResult?: CashPoolCreditPlan | CashPoolDeductionPlan | null }> {
  const { tx, holding } = params;
  const nextShares = Number(Math.max(0, params.restoredShares).toFixed(6));
  const nextAvgCost = Number(Math.max(0, params.restoredAvgCost).toFixed(6));
  const nextActive = params.restoredIsActive && nextShares > 0;

  if (demoMode || !supabase) {
    const state = loadDemoState();
    state.transactions = state.transactions.filter((item) => item.id !== tx.id);
    if (holding && tx.tx_type !== 'dividend') {
      const idx = state.holdings.findIndex((h) => h.id === holding.id);
      if (idx >= 0) {
        state.holdings[idx] = {
          ...state.holdings[idx],
          shares: nextShares,
          avg_cost: nextAvgCost,
          is_active: nextActive,
          updated_at: new Date().toISOString(),
        };
      }
    }
    saveDemoState(state);
  } else {
    const { error: delErr } = await supabase.from('transactions').delete().eq('id', tx.id);
    if (delErr) throw new Error(delErr.message);

    if (holding && tx.tx_type !== 'dividend') {
      const { error: updErr } = await supabase
        .from('holdings')
        .update({
          shares: nextShares,
          avg_cost: nextAvgCost,
          is_active: nextActive,
        })
        .eq('id', holding.id);
      if (updErr) throw new Error(updErr.message);
    }
  }

  let cashPoolResult: CashPoolCreditPlan | CashPoolDeductionPlan | null = null;
  if (
    params.syncCashPool &&
    holding &&
    params.cashPoolAmountNative &&
    params.cashPoolAmountNative > 0
  ) {
    if (params.cashPoolDirection === 'refund_to_cash') {
      cashPoolResult = await creditToCashPoolForInvestment(demoMode, {
        targetHolding: holding,
        amountNative: params.cashPoolAmountNative,
        currency: tx.currency,
        fxRates: params.fxRates,
        quotes: params.quotes,
        createIfMissing: true,
        note: '买入回退现金退回',
      });
    } else if (params.cashPoolDirection === 'deduct_from_cash') {
      cashPoolResult = await deductFromCashPoolForInvestment(demoMode, {
        targetHolding: holding,
        amountNative: params.cashPoolAmountNative,
        currency: tx.currency,
        fxRates: params.fxRates,
        quotes: params.quotes,
      });
    }
  }

  return { cashPoolResult };
}
