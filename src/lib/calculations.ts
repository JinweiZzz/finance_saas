import type {
  BenchmarkCode,
  BenchmarkPoint,
  CashFlow,
  CurrencyCode,
  EnrichedHolding,
  FxRate,
  Holding,
  MarketQuote,
  PlatformKey,
  PortfolioSnapshot,
  ScopeKey,
  Transaction,
  UnderlyingClass,
} from '../types';
import { PLATFORM_META, UNDERLYING_META } from '../types';

export function buildFxMap(fxRates: FxRate[]): Record<string, number> {
  const map: Record<string, number> = {
    CNY_CNY: 1,
    USD_CNY: 7.25,
    HKD_CNY: 0.93,
  };
  for (const row of fxRates) {
    if (row.pair && Number.isFinite(Number(row.rate)) && Number(row.rate) > 0) {
      map[row.pair] = Number(row.rate);
    }
  }
  return map;
}

export function isReceivableHolding(
  h: Pick<Holding, 'symbol' | 'tags'> | { symbol?: string; tags?: string[] }
): boolean {
  const sym = (h.symbol || '').trim().toUpperCase();
  if (sym.startsWith('LOAN_') || sym.startsWith('DEBT_')) return true;
  const tags = h.tags || [];
  return tags.some((tag) =>
    ['receivable', '债权', '借出', '借出款'].includes(String(tag).trim().toLowerCase())
  );
}

export function getFxToCny(currency: CurrencyCode | string, fxMap: Record<string, number>): number {
  if (currency === 'CNY') return 1;
  return fxMap[`${currency}_CNY`] || 1;
}

export function enrichHoldings(
  holdings: Holding[],
  quotes: MarketQuote[],
  fxRates: FxRate[],
  scope: ScopeKey = 'all'
): EnrichedHolding[] {
  const fxMap = buildFxMap(fxRates);
  const quoteMap = new Map<string, MarketQuote>();
  for (const q of quotes) {
    quoteMap.set(q.symbol.trim().toUpperCase(), q);
  }

  const filtered = holdings.filter(
    (h) => h.is_active && (scope === 'all' || h.owner === scope)
  );

  const prelim = filtered.map((h) => {
    const shares = Number(h.shares) || 0;
    const avgCost = Number(h.avg_cost) || 0;
    const quote =
      quoteMap.get(h.symbol.trim().toUpperCase()) ||
      (h.quote_symbol ? quoteMap.get(h.quote_symbol.trim().toUpperCase()) : undefined);

    let livePrice = avgCost;
    let prevClose = avgCost;
    let changePct = 0;
    let isEstimated = false;
    let quoteSource = 'cost';
    let quoteUpdatedAt: string | undefined;

    const isReceivable = isReceivableHolding(h);
    const hasLiveOnlineQuote = Boolean(
      quote &&
        Number.isFinite(Number(quote.price)) &&
        Number(quote.price) > 0 &&
        !['manual', 'manual_nav', 'receivable'].includes((quote.source || '').toLowerCase())
    );

    if (isReceivable) {
      livePrice = h.manual_price != null && Number(h.manual_price) > 0 ? Number(h.manual_price) : 1;
      prevClose = livePrice;
      quoteSource = 'receivable';
      quoteUpdatedAt = h.updated_at;
    } else if (h.market !== 'CASH' && hasLiveOnlineQuote && quote) {
      livePrice = Number(quote.price);
      prevClose = quote.prev_close != null && Number(quote.prev_close) > 0 ? Number(quote.prev_close) : livePrice;
      changePct =
        quote.change_pct != null && Number.isFinite(Number(quote.change_pct))
          ? Number(quote.change_pct)
          : prevClose > 0
            ? ((livePrice - prevClose) / prevClose) * 100
            : 0;
      isEstimated = Boolean(quote.is_estimated);
      quoteSource = quote.source || 'market';
      quoteUpdatedAt = quote.updated_at || quote.quote_time;
    } else if (h.market === 'CASH' || h.market === 'FIXED' || h.market === 'PRIVATE_FUND') {
      livePrice =
        h.manual_price != null && Number(h.manual_price) > 0
          ? Number(h.manual_price)
          : h.market === 'CASH'
            ? 1
            : avgCost;
      prevClose = livePrice;
      quoteSource = h.market === 'PRIVATE_FUND' ? 'manual_nav' : 'manual';
      quoteUpdatedAt = h.updated_at;
    } else if (quote && Number.isFinite(Number(quote.price)) && Number(quote.price) > 0) {
      livePrice = Number(quote.price);
      prevClose = quote.prev_close != null && Number(quote.prev_close) > 0 ? Number(quote.prev_close) : livePrice;
      changePct =
        quote.change_pct != null && Number.isFinite(Number(quote.change_pct))
          ? Number(quote.change_pct)
          : prevClose > 0
            ? ((livePrice - prevClose) / prevClose) * 100
            : 0;
      isEstimated = Boolean(quote.is_estimated);
      quoteSource = quote.source || 'market';
      quoteUpdatedAt = quote.updated_at || quote.quote_time;
    } else if (h.manual_price != null && Number(h.manual_price) > 0) {
      livePrice = Number(h.manual_price);
      prevClose = livePrice;
      quoteSource = 'manual';
    }

    const fxRateToCny = getFxToCny(h.currency, fxMap);
    const marketValueNative = shares * livePrice;
    const costBasisNative = shares * avgCost;
    const marketValueCny = marketValueNative * fxRateToCny;
    const costBasisCny = costBasisNative * fxRateToCny;
    const totalPnlCny = marketValueCny - costBasisCny;
    const totalPnlPct = costBasisCny > 0 ? (totalPnlCny / costBasisCny) * 100 : 0;
    const dailyPnlCny = shares * (livePrice - prevClose) * fxRateToCny;

    return {
      ...h,
      shares,
      avg_cost: avgCost,
      livePrice,
      prevClose,
      changePct,
      isEstimated,
      quoteSource,
      quoteUpdatedAt,
      fxRateToCny,
      marketValueNative,
      costBasisNative,
      marketValueCny,
      costBasisCny,
      totalPnlCny,
      totalPnlPct,
      dailyPnlCny,
      weightPct: 0,
    };
  });

  const totalValueCny = prelim.reduce((acc, item) => acc + item.marketValueCny, 0);
  return prelim
    .map((item) => ({
      ...item,
      weightPct: totalValueCny > 0 ? (item.marketValueCny / totalValueCny) * 100 : 0,
    }))
    .sort((a, b) => b.marketValueCny - a.marketValueCny);
}

export interface PortfolioSummary {
  totalValueCny: number;
  totalCostCny: number;
  totalPnlCny: number;
  totalPnlPct: number;
  dailyPnlCny: number;
  dailyPnlPct: number;
  byUnderlying: { key: UnderlyingClass; label: string; valueCny: number; weightPct: number; color: string }[];
  byPlatform: { key: PlatformKey; label: string; valueCny: number; pnlCny: number; weightPct: number; color: string }[];
  byCurrency: { currency: CurrencyCode; valueCny: number; weightPct: number }[];
  byOwner: { owner: 'me' | 'partner' | 'joint'; valueCny: number; pnlCny: number; weightPct: number }[];
}

export function summarizePortfolio(enriched: EnrichedHolding[]): PortfolioSummary {
  const totalValueCny = enriched.reduce((sum, h) => sum + h.marketValueCny, 0);
  const totalCostCny = enriched.reduce((sum, h) => sum + h.costBasisCny, 0);
  const totalPnlCny = totalValueCny - totalCostCny;
  const totalPnlPct = totalCostCny > 0 ? (totalPnlCny / totalCostCny) * 100 : 0;
  const dailyPnlCny = enriched.reduce((sum, h) => sum + h.dailyPnlCny, 0);
  const prevTotalValueCny = totalValueCny - dailyPnlCny;
  const dailyPnlPct = prevTotalValueCny > 0 ? (dailyPnlCny / prevTotalValueCny) * 100 : 0;

  const underlyingAcc = new Map<UnderlyingClass, number>();
  const platformAcc = new Map<PlatformKey, { value: number; pnl: number }>();
  const currencyAcc = new Map<CurrencyCode, number>();
  const ownerAcc = new Map<'me' | 'partner' | 'joint', { value: number; pnl: number }>();

  for (const h of enriched) {
    underlyingAcc.set(h.underlying_class, (underlyingAcc.get(h.underlying_class) || 0) + h.marketValueCny);

    const pKey = (PLATFORM_META[h.platform] ? h.platform : 'other') as PlatformKey;
    const pCur = platformAcc.get(pKey) || { value: 0, pnl: 0 };
    platformAcc.set(pKey, { value: pCur.value + h.marketValueCny, pnl: pCur.pnl + h.totalPnlCny });

    currencyAcc.set(h.currency, (currencyAcc.get(h.currency) || 0) + h.marketValueCny);

    const oCur = ownerAcc.get(h.owner) || { value: 0, pnl: 0 };
    ownerAcc.set(h.owner, { value: oCur.value + h.marketValueCny, pnl: oCur.pnl + h.totalPnlCny });
  }

  const byUnderlying = Array.from(underlyingAcc.entries())
    .map(([key, valueCny]) => ({
      key,
      label: UNDERLYING_META[key]?.label || key,
      valueCny,
      weightPct: totalValueCny > 0 ? (valueCny / totalValueCny) * 100 : 0,
      color: UNDERLYING_META[key]?.color || '#64748b',
    }))
    .sort((a, b) => b.valueCny - a.valueCny);

  const byPlatform = Array.from(platformAcc.entries())
    .map(([key, stats]) => ({
      key,
      label: PLATFORM_META[key]?.short || key,
      valueCny: stats.value,
      pnlCny: stats.pnl,
      weightPct: totalValueCny > 0 ? (stats.value / totalValueCny) * 100 : 0,
      color: PLATFORM_META[key]?.color || '#64748b',
    }))
    .sort((a, b) => b.valueCny - a.valueCny);

  const byCurrency = Array.from(currencyAcc.entries())
    .map(([currency, valueCny]) => ({
      currency,
      valueCny,
      weightPct: totalValueCny > 0 ? (valueCny / totalValueCny) * 100 : 0,
    }))
    .sort((a, b) => b.valueCny - a.valueCny);

  const byOwner = Array.from(ownerAcc.entries())
    .map(([owner, stats]) => ({
      owner,
      valueCny: stats.value,
      pnlCny: stats.pnl,
      weightPct: totalValueCny > 0 ? (stats.value / totalValueCny) * 100 : 0,
    }))
    .sort((a, b) => b.valueCny - a.valueCny);

  return {
    totalValueCny,
    totalCostCny,
    totalPnlCny,
    totalPnlPct,
    dailyPnlCny,
    dailyPnlPct,
    byUnderlying,
    byPlatform,
    byCurrency,
    byOwner,
  };
}

export type TimeframePreset =
  | 'today'
  | 'week'
  | 'month'
  | 'ytd'
  | '7d'
  | '1m'
  | '3m'
  | '6m'
  | '1y'
  | 'all'
  | 'custom';

export function resolvePresetStartDate(preset: TimeframePreset, referenceDateIso: string): string | null {
  const ref = new Date(`${referenceDateIso}T00:00:00Z`);
  if (Number.isNaN(ref.getTime())) return null;

  const d = new Date(ref);
  switch (preset) {
    case 'today':
      return referenceDateIso;
    case 'week': {
      // China week starts on Monday (Mon=0 ... Sun=6)
      const diffToMonday = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - diffToMonday);
      return d.toISOString().slice(0, 10);
    }
    case 'month': {
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      return `${yyyy}-${mm}-01`;
    }
    case '7d':
      d.setUTCDate(d.getUTCDate() - 7);
      return d.toISOString().slice(0, 10);
    case '1m':
      d.setUTCMonth(d.getUTCMonth() - 1);
      return d.toISOString().slice(0, 10);
    case '3m':
      d.setUTCMonth(d.getUTCMonth() - 3);
      return d.toISOString().slice(0, 10);
    case '6m':
      d.setUTCMonth(d.getUTCMonth() - 6);
      return d.toISOString().slice(0, 10);
    case 'ytd':
      return `${d.getUTCFullYear()}-01-01`;
    case '1y':
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      return d.toISOString().slice(0, 10);
    case 'all':
    case 'custom':
    default:
      return null;
  }
}

export function computeRealizedPnlCny(
  transactions: Transaction[],
  scope: ScopeKey = 'all'
): number {
  return transactions.reduce((sum, tx) => {
    if (scope !== 'all' && tx.owner !== scope) return sum;
    return sum + (Number(tx.realized_pnl_cny) || 0);
  }, 0);
}

export function resolveSnapshotUnitNav(snapshot: Pick<PortfolioSnapshot, 'unit_nav' | 'return_pct'>): number {
  if (snapshot.unit_nav != null && Number.isFinite(Number(snapshot.unit_nav)) && Number(snapshot.unit_nav) > 0) {
    return Number(snapshot.unit_nav);
  }
  return Math.max(0.01, 1 + (Number(snapshot.return_pct) || 0) / 100);
}

interface NormalizedSnapshotPoint {
  date: string;
  value: number;
  cost: number;
  totalPnl: number;
  dailyPnl: number;
  rawUnitNav: number;
  unitNav: number;
}

function resolveSnapshotTotalPnl(s: PortfolioSnapshot): number {
  if (s.total_pnl_cny != null && Number.isFinite(Number(s.total_pnl_cny))) {
    return Number(s.total_pnl_cny);
  }
  return (
    (Number(s.total_value_cny) || 0) -
    (Number(s.total_cost_cny) || 0) +
    (Number(s.realized_pnl_cny) || 0)
  );
}

/**
 * Reconstructs continuous cashflow-immune Unit NAV across snapshots.
 *
 * Between consecutive snapshots S_{i-1} -> S_i:
 *   stepPnl = S_i.totalPnl - S_{i-1}.totalPnl
 *   impliedFlow = (S_i.value - S_{i-1}.value) - stepPnl
 *
 * Notice that `prevVal + impliedFlow + stepPnl === currVal` holds identically:
 * - Adding Cash / Receivables / new cost basis increases `value` and `cost` equally,
 *   so `stepPnl = 0`, `impliedFlow = +delta`, and `unitNav` stays 100% unchanged!
 * - Rebalancing Stock A -> Stock B converts unrealized PnL into realized PnL,
 *   so `totalPnl` is continuous and `unitNav` has zero jump!
 * - Explicit external deposits/withdrawals are naturally captured in `impliedFlow`
 *   (and fall back to `cashFlows` if historical cost basis is absent).
 */
function reconstructUnitNavSeries(
  rawPoints: Omit<NormalizedSnapshotPoint, 'unitNav'>[],
  cashFlows: CashFlow[] = [],
  scope: ScopeKey = 'all'
): NormalizedSnapshotPoint[] {
  if (rawPoints.length === 0) return [];
  const sorted = [...rawPoints].sort((a, b) => a.date.localeCompare(b.date));
  const result: NormalizedSnapshotPoint[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i];
    if (i === 0) {
      let initNav = cur.rawUnitNav;
      if (cur.cost > 0 && Number.isFinite(cur.totalPnl)) {
        const derived = (cur.cost + cur.totalPnl) / cur.cost;
        if (derived > 0.01) initNav = derived;
      }
      result.push({ ...cur, unitNav: Number(Math.max(0.01, initNav).toFixed(6)) });
      continue;
    }

    const prev = result[i - 1];
    let nextNav = prev.unitNav;

    if (prev.value > 0 && cur.value > 0) {
      if (prev.cost > 0 && cur.cost > 0) {
        const stepPnl = cur.totalPnl - prev.totalPnl;
        const impliedFlow = cur.value - prev.value - stepPnl;
        const capitalBase = prev.value + impliedFlow;
        if (capitalBase > 1e-6) {
          nextNav = Math.max(0.01, prev.unitNav * (1 + stepPnl / capitalBase));
        } else {
          // Extreme withdrawal exceeding prior value; fall back to cost-based step
          const fallbackBase = Math.max(cur.cost, cur.value);
          if (fallbackBase > 1e-6) {
            nextNav = Math.max(0.01, prev.unitNav * (1 + stepPnl / fallbackBase));
          }
        }
      } else {
        let netCfCny = 0;
        for (const cf of cashFlows) {
          if (!(prev.date < cf.flow_date && cf.flow_date <= cur.date)) continue;
          if (scope !== 'all' && cf.owner !== scope) continue;
          const amt = Math.abs(Number(cf.amount_cny) || 0);
          netCfCny += cf.flow_type === 'withdraw' ? -amt : amt;
        }
        const prevShares = prev.unitNav > 0 ? prev.value / prev.unitNav : 0;
        const deltaShares = prev.unitNav > 0 ? netCfCny / prev.unitNav : 0;
        const netShares = prevShares + deltaShares;
        if (netShares > 1e-6) {
          nextNav = Math.max(0.01, cur.value / netShares);
        }
      }
    }

    result.push({ ...cur, unitNav: Number(nextNav.toFixed(6)) });
  }

  return result;
}

export function computeLiveUnitNav(params: {
  snapshots: PortfolioSnapshot[];
  cashFlows?: CashFlow[];
  scope: ScopeKey;
  todayDate: string;
  totalValueCny: number;
  totalCostCny: number;
  realizedPnlCny?: number;
}): number {
  const earlier = params.snapshots
    .filter(
      (s) =>
        s.scope === params.scope &&
        s.snapshot_date < params.todayDate &&
        (Number(s.total_value_cny) || 0) > 0
    )
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));

  const realized = Number(params.realizedPnlCny) || 0;
  const liveTotalPnl = params.totalValueCny - params.totalCostCny + realized;

  if (earlier.length > 0) {
    const rawSeries: Omit<NormalizedSnapshotPoint, 'unitNav'>[] = earlier.map((s) => ({
      date: s.snapshot_date,
      value: Number(s.total_value_cny) || 0,
      cost: Number(s.total_cost_cny) || 0,
      totalPnl: resolveSnapshotTotalPnl(s),
      dailyPnl: Number(s.daily_pnl_cny) || 0,
      rawUnitNav: resolveSnapshotUnitNav(s),
    }));

    if (params.totalValueCny > 0) {
      rawSeries.push({
        date: params.todayDate,
        value: params.totalValueCny,
        cost: params.totalCostCny,
        totalPnl: liveTotalPnl,
        dailyPnl: 0,
        rawUnitNav: 1,
      });
    }

    const chained = reconstructUnitNavSeries(rawSeries, params.cashFlows, params.scope);
    return chained[chained.length - 1]?.unitNav ?? 1;
  }

  if (params.totalCostCny > 0) {
    return Math.max(0.01, (params.totalValueCny + realized) / params.totalCostCny);
  }
  return 1;
}

export interface ComparisonChartPoint {
  date: string;
  fullDate: string;
  portfolioValue: number;
  portfolioReturnPct: number;
  portfolioProfitCny: number;
  unitNav: number;
  [benchmarkKey: string]: string | number | undefined;
}

export interface ComparisonStats {
  series: ComparisonChartPoint[];
  startDate: string;
  endDate: string;
  baselineDate: string;
  isClippedToHistory: boolean;
  portfolioPeriodReturnPct: number;
  portfolioPeriodProfitCny: number;
  latestUnitNav: number;
  maxDrawdownPct: number;
  benchmarkReturns: Record<string, { periodReturnPct: number; alphaPct: number }>;
}

/**
 * Builds an aligned comparison series between Portfolio snapshots and selected Benchmarks.
 *
 * Key guarantees:
 * 1. Reconstructs continuous cashflow-immune Unit NAV from snapshots so adding Cash /
 *    Receivables or rebalancing never creates fake return spikes.
 * 2. Measures period return & pure cumulative profit (收益值) from the closing baseline
 *    strictly BEFORE `startDate` when available, so `本周`/`本月`/`本年`/custom ranges
 *    include the first day's full return instead of dropping it.
 * 3. For `今日` (single-day today range) or Day-1 accounts with only 1 snapshot, uses
 *    exact live daily PnL/return and benchmarks' latest 1-day return instead of 0.00%.
 */
export function buildComparisonSeries(params: {
  snapshots: PortfolioSnapshot[];
  benchmarks: BenchmarkPoint[];
  cashFlows?: CashFlow[];
  scope: ScopeKey;
  selectedBenchmarks: BenchmarkCode[];
  startDate?: string | null;
  endDate?: string | null;
  liveToday?: {
    date: string;
    totalValueCny: number;
    returnPct: number;
    unitNav?: number;
    totalCostCny?: number;
    realizedPnlCny?: number;
    dailyPnlCny?: number;
    dailyPnlPct?: number;
  };
}): ComparisonStats {
  const rawScoped: Omit<NormalizedSnapshotPoint, 'unitNav'>[] = params.snapshots
    .filter((s) => s.scope === params.scope)
    .map((s) => ({
      date: s.snapshot_date,
      value: Number(s.total_value_cny) || 0,
      cost: Number(s.total_cost_cny) || 0,
      totalPnl: resolveSnapshotTotalPnl(s),
      dailyPnl: Number(s.daily_pnl_cny) || 0,
      rawUnitNav: resolveSnapshotUnitNav(s),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (params.liveToday && params.liveToday.totalValueCny > 0) {
    const realized = Number(params.liveToday.realizedPnlCny) || 0;
    const cost = Number(params.liveToday.totalCostCny) || 0;
    const liveEntry: Omit<NormalizedSnapshotPoint, 'unitNav'> = {
      date: params.liveToday.date,
      value: Math.round(params.liveToday.totalValueCny * 100) / 100,
      cost,
      totalPnl: Math.round((params.liveToday.totalValueCny - cost + realized) * 100) / 100,
      dailyPnl: Number(params.liveToday.dailyPnlCny) || 0,
      rawUnitNav:
        params.liveToday.unitNav != null && params.liveToday.unitNav > 0
          ? params.liveToday.unitNav
          : 1,
    };
    const idx = rawScoped.findIndex((p) => p.date === params.liveToday!.date);
    if (idx >= 0) rawScoped[idx] = liveEntry;
    else rawScoped.push(liveEntry);
    rawScoped.sort((a, b) => a.date.localeCompare(b.date));
  }

  const scoped = reconstructUnitNavSeries(rawScoped, params.cashFlows, params.scope);

  // Normalize requested date range in case startDate > endDate
  let reqStart = params.startDate || null;
  let reqEnd = params.endDate || null;
  if (reqStart && reqEnd && reqStart > reqEnd) {
    const tmp = reqStart;
    reqStart = reqEnd;
    reqEnd = tmp;
  }

  const filtered = scoped.filter((p) => {
    if (reqStart && p.date < reqStart) return false;
    if (reqEnd && p.date > reqEnd) return false;
    return true;
  });

  // Group benchmark prices by code and sort by date
  const benchSorted = new Map<string, { date: string; close: number }[]>();
  for (const row of params.benchmarks) {
    const close = Number(row.close_price);
    if (!Number.isFinite(close) || close <= 0) continue;
    const list = benchSorted.get(row.benchmark_code) || [];
    list.push({ date: row.trade_date, close });
    benchSorted.set(row.benchmark_code, list);
  }
  for (const list of benchSorted.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
  }

  function lookupPriceOnOrBefore(
    list: { date: string; close: number }[],
    targetDate: string
  ): number | null {
    if (!list.length) return null;
    let found: number | null = null;
    for (const item of list) {
      if (item.date <= targetDate) found = item.close;
      else break;
    }
    if (found != null) return found;
    return list[0].close;
  }

  function lookupLatestOneDayReturn(
    list: { date: string; close: number }[],
    targetDate: string
  ): number | null {
    if (list.length < 2) return null;
    let lastIdx = -1;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].date <= targetDate) lastIdx = i;
      else break;
    }
    if (lastIdx < 1) return null;
    const prev = list[lastIdx - 1].close;
    const cur = list[lastIdx].close;
    if (prev <= 0) return null;
    return Number((((cur - prev) / prev) * 100).toFixed(2));
  }

  if (filtered.length === 0) {
    return {
      series: [],
      startDate: reqStart || '',
      endDate: reqEnd || '',
      baselineDate: '',
      isClippedToHistory: false,
      portfolioPeriodReturnPct: 0,
      portfolioPeriodProfitCny: 0,
      latestUnitNav: scoped[scoped.length - 1]?.unitNav ?? 1,
      maxDrawdownPct: 0,
      benchmarkReturns: {},
    };
  }

  const prevSnapshot = reqStart
    ? [...scoped].reverse().find((p) => p.date < reqStart!) || null
    : null;

  const isTodayOnly = Boolean(
    params.liveToday &&
      reqStart &&
      reqEnd &&
      reqStart === params.liveToday.date &&
      reqEnd === params.liveToday.date
  );
  const isSingleDayLiveFallback = Boolean(
    !prevSnapshot &&
      filtered.length === 1 &&
      params.liveToday &&
      filtered[0].date === params.liveToday.date
  );

  // Special handling for `今日` (single-day today view) or Day-1 accounts:
  // Use exact live mark-to-market daily PnL / return + benchmarks' latest 1-day return
  if ((isTodayOnly || isSingleDayLiveFallback) && params.liveToday) {
    const todayPoint = filtered[filtered.length - 1];
    const dailyProfitCny = Number((params.liveToday.dailyPnlCny ?? todayPoint.dailyPnl ?? 0).toFixed(2));
    const prevValueApprox = todayPoint.value - dailyProfitCny;
    const dailyReturnPct =
      params.liveToday.dailyPnlPct != null && Number.isFinite(params.liveToday.dailyPnlPct)
        ? Number(params.liveToday.dailyPnlPct.toFixed(2))
        : prevValueApprox > 0
          ? Number(((dailyProfitCny / prevValueApprox) * 100).toFixed(2))
          : 0;

    const baselinePoint: ComparisonChartPoint = {
      date: '昨收',
      fullDate: prevSnapshot?.date || '昨日收盘',
      portfolioValue: Math.round(prevValueApprox),
      portfolioReturnPct: 0,
      portfolioProfitCny: 0,
      unitNav: Number((prevSnapshot?.unitNav ?? todayPoint.unitNav).toFixed(4)),
    };
    const currentPoint: ComparisonChartPoint = {
      date: todayPoint.date.slice(5),
      fullDate: todayPoint.date,
      portfolioValue: Math.round(todayPoint.value),
      portfolioReturnPct: dailyReturnPct,
      portfolioProfitCny: dailyProfitCny,
      unitNav: Number(todayPoint.unitNav.toFixed(4)),
    };

    const benchmarkReturns: Record<string, { periodReturnPct: number; alphaPct: number }> = {};
    for (const code of params.selectedBenchmarks) {
      const list = benchSorted.get(code) || [];
      const bRet = lookupLatestOneDayReturn(list, todayPoint.date);
      if (bRet != null) {
        baselinePoint[code] = 0;
        currentPoint[code] = bRet;
        benchmarkReturns[code] = {
          periodReturnPct: bRet,
          alphaPct: Number((dailyReturnPct - bRet).toFixed(2)),
        };
      }
    }

    return {
      series: [baselinePoint, currentPoint],
      startDate: todayPoint.date,
      endDate: todayPoint.date,
      baselineDate: prevSnapshot?.date || '昨日收盘',
      isClippedToHistory: Boolean(reqStart && !isTodayOnly && todayPoint.date > reqStart),
      portfolioPeriodReturnPct: dailyReturnPct,
      portfolioPeriodProfitCny: dailyProfitCny,
      latestUnitNav: todayPoint.unitNav,
      maxDrawdownPct: dailyReturnPct < 0 ? dailyReturnPct : 0,
      benchmarkReturns,
    };
  }

  // Multi-day or historical range:
  // If a closing snapshot strictly before `reqStart` exists, anchor to it so the first day's
  // return inside `[reqStart, reqEnd]` is fully captured instead of zeroed out!
  const usePrevAnchor = Boolean(prevSnapshot);
  const baseline = prevSnapshot || filtered[0];
  const plotPoints = usePrevAnchor ? [baseline, ...filtered] : filtered;

  const startDate = filtered[0].date;
  const endDate = filtered[filtered.length - 1].date;
  const baselineDate = baseline.date;
  const baseNavFactor = baseline.unitNav;
  const baseTotalPnl = baseline.totalPnl;

  const benchBasePrice: Record<string, number> = {};
  for (const code of params.selectedBenchmarks) {
    const list = benchSorted.get(code) || [];
    const base = lookupPriceOnOrBefore(list, baselineDate);
    if (base && base > 0) benchBasePrice[code] = base;
  }

  let peakFactor = 1;
  let maxDrawdown = 0;

  const series: ComparisonChartPoint[] = plotPoints.map((p, idx) => {
    const isAnchor = idx === 0;
    const curFactor = p.unitNav;
    const relFactor = isAnchor ? 1 : baseNavFactor > 0 ? curFactor / baseNavFactor : 1;
    const relReturnPct = isAnchor ? 0 : Number(((relFactor - 1) * 100).toFixed(2));
    const profitCny = isAnchor ? 0 : Number((p.totalPnl - baseTotalPnl).toFixed(2));

    if (relFactor > peakFactor) peakFactor = relFactor;
    const dd = peakFactor > 0 ? ((relFactor - peakFactor) / peakFactor) * 100 : 0;
    if (dd < maxDrawdown) maxDrawdown = dd;

    const point: ComparisonChartPoint = {
      date: p.date.slice(5),
      fullDate: p.date,
      portfolioValue: Math.round(p.value),
      portfolioReturnPct: relReturnPct,
      portfolioProfitCny: profitCny,
      unitNav: Number(p.unitNav.toFixed(4)),
    };

    for (const code of params.selectedBenchmarks) {
      const base = benchBasePrice[code];
      const list = benchSorted.get(code) || [];
      const cur = lookupPriceOnOrBefore(list, p.date);
      if (base && cur) {
        point[code] = isAnchor ? 0 : Number((((cur - base) / base) * 100).toFixed(2));
      }
    }
    return point;
  });

  const lastPoint = series[series.length - 1];
  const portfolioPeriodReturnPct = lastPoint.portfolioReturnPct;
  const portfolioPeriodProfitCny = lastPoint.portfolioProfitCny;
  const benchmarkReturns: Record<string, { periodReturnPct: number; alphaPct: number }> = {};
  for (const code of params.selectedBenchmarks) {
    const val = lastPoint[code];
    if (typeof val === 'number') {
      benchmarkReturns[code] = {
        periodReturnPct: val,
        alphaPct: Number((portfolioPeriodReturnPct - val).toFixed(2)),
      };
    }
  }

  return {
    series,
    startDate,
    endDate,
    baselineDate,
    isClippedToHistory: Boolean(reqStart && !prevSnapshot && filtered[0].date > reqStart),
    portfolioPeriodReturnPct,
    portfolioPeriodProfitCny,
    latestUnitNav: filtered[filtered.length - 1].unitNav,
    maxDrawdownPct: Number(maxDrawdown.toFixed(2)),
    benchmarkReturns,
  };
}

export function formatMoney(
  value: number,
  currency: 'CNY' | 'USD' | 'HKD' = 'CNY',
  options?: { signed?: boolean; hide?: boolean; compact?: boolean }
): string {
  if (options?.hide) return '****';
  const symbol = currency === 'USD' ? '$' : currency === 'HKD' ? 'HK$' : '¥';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : options?.signed && value > 0 ? '+' : '';

  if (options?.compact && abs >= 10000) {
    return `${sign}${symbol}${(abs / 10000).toFixed(2)}万`;
  }
  return `${sign}${symbol}${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPct(value: number, signed = true): string {
  if (!Number.isFinite(value)) return '0.00%';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function pnlColorClass(value: number, scheme: 'cn' | 'us' = 'cn'): string {
  if (Math.abs(value) < 1e-6) return 'text-slate-500';
  const isUp = value > 0;
  if (scheme === 'cn') {
    return isUp ? 'text-rose-600' : 'text-emerald-600';
  }
  return isUp ? 'text-emerald-600' : 'text-rose-600';
}

export function pnlBadgeClass(value: number, scheme: 'cn' | 'us' = 'cn'): string {
  if (Math.abs(value) < 1e-6) return 'bg-slate-100 text-slate-600';
  const isUp = value > 0;
  if (scheme === 'cn') {
    return isUp ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700';
  }
  return isUp ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700';
}
