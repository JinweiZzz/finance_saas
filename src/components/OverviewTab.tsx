import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Calendar, Layers, RefreshCw, SlidersHorizontal, TrendingUp, Wallet } from 'lucide-react';
import {
  buildComparisonSeries,
  buildPeriodProductBreakdown,
  buildProductReviewSummary,
  computeLiveUnitNav,
  computeRealizedPnlCny,
  formatMoney,
  formatPct,
  isProvidentFundHolding,
  isReceivableHolding,
  pnlBadgeClass,
  pnlColorClass,
  resolveFundNavDisplayWindow,
  resolvePresetStartDate,
  type PortfolioSummary,
  type TimeframePreset,
} from '../lib/calculations';
import type {
  AppSettings,
  BenchmarkCode,
  BenchmarkPoint,
  CashFlow,
  FxRate,
  Holding,
  MarketQuote,
  EnrichedHolding,
  LocalPreferences,
  PortfolioSnapshot,
  ScopeKey,
  Transaction,
  UsQuoteMode,
} from '../types';
import { BENCHMARK_META, BENCHMARK_ORDER, PLATFORM_META } from '../types';

interface OverviewTabProps {
  summary: PortfolioSummary;
  holdings: EnrichedHolding[];
  snapshots: PortfolioSnapshot[];
  benchmarks: BenchmarkPoint[];
  allRawHoldings?: Holding[];
  quotes?: MarketQuote[];
  fxRates?: FxRate[];
  transactions: Transaction[];
  cashFlows: CashFlow[];
  scope: ScopeKey;
  settings: AppSettings;
  prefs: LocalPreferences;
  usdCnyRate: number;
  lastQuoteUpdatedAt?: string;
  onSelectSymbolNote: (symbol: string) => void;
  onOpenManualUpdate: (tab?: 'cloud' | 'prices' | 'snapshot') => void;
  onChangeUsQuoteMode?: (mode: UsQuoteMode) => void;
  onTriggerSync?: () => void;
  syncing?: boolean;
  syncStatusText?: string | null;
}

const PRESETS: { key: TimeframePreset; label: string }[] = [
  { key: 'today', label: '今日' },
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
  { key: 'ytd', label: '本年' },
  { key: '3m', label: '近3月' },
  { key: 'all', label: '全部' },
  { key: 'custom', label: '自定义' },
];

export function OverviewTab({
  summary,
  holdings,
  snapshots,
  benchmarks,
  allRawHoldings = [],
  quotes = [],
  fxRates = [],
  transactions,
  cashFlows,
  scope,
  settings,
  prefs,
  usdCnyRate,
  lastQuoteUpdatedAt,
  onSelectSymbolNote,
  onOpenManualUpdate,
  onChangeUsQuoteMode,
  onTriggerSync,
  syncing,
  syncStatusText,
}: OverviewTabProps) {
  const navWindow = useMemo(() => resolveFundNavDisplayWindow(), []);
  const todayStr = navWindow.displayTradingDate;
  const displayDateShort = navWindow.displayTradingDate.slice(5);
  const expectedNavShort = navWindow.expectedNavDate.slice(5);

  const [preset, setPreset] = useState<TimeframePreset>('month');
  const [customStart, setCustomStart] = useState(() => resolvePresetStartDate('month', todayStr) || todayStr);
  const [customEnd, setCustomEnd] = useState(todayStr);
  const [chartMode, setChartMode] = useState<'return' | 'profit'>('return');
  const [selectedBenchmarks, setSelectedBenchmarks] = useState<BenchmarkCode[]>(['CSI300', 'SP500']);
  const [productFilter, setProductFilter] = useState<'all' | 'active' | 'closed'>('all');
  const [productSortMode, setProductSortMode] = useState<'impact' | 'gain' | 'loss'>('impact');
  const [showAllPeriodProducts, setShowAllPeriodProducts] = useState(false);

  const hide = prefs.hideAmounts;
  const scheme = prefs.colorScheme;
  const usQuoteMode: UsQuoteMode = prefs.usQuoteMode === 'live' ? 'live' : 'settled';

  const ownerName = (key: 'me' | 'partner' | 'joint') => {
    if (key === 'me') return settings.me_label;
    if (key === 'partner') return settings.partner_label;
    return settings.joint_label;
  };

  function toggleBenchmark(code: BenchmarkCode) {
    setSelectedBenchmarks((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  const effectiveRange = useMemo(() => {
    if (preset === 'custom') {
      return { startDate: customStart || null, endDate: customEnd || null };
    }
    return {
      startDate: resolvePresetStartDate(preset, todayStr),
      endDate: todayStr,
    };
  }, [preset, customStart, customEnd, todayStr]);

  const realizedPnlCny = useMemo(
    () => computeRealizedPnlCny(transactions, scope, fxRates),
    [transactions, scope, fxRates]
  );

  const closedHoldingCount = useMemo(() => {
    const activeIds = new Set(holdings.map((h) => h.id));
    const scopedClosed = allRawHoldings.filter(
      (h) => !h.is_active && (scope === 'all' || h.owner === scope) && !activeIds.has(h.id)
    );
    const closedWithActivity = scopedClosed.filter((h) =>
      transactions.some(
        (tx) =>
          (tx.holding_id && tx.holding_id === h.id) ||
          (tx.symbol.toUpperCase() === h.symbol.toUpperCase() && tx.owner === h.owner && tx.platform === h.platform)
      )
    );
    return closedWithActivity.length;
  }, [allRawHoldings, holdings, transactions, scope]);

  const investmentReview = useMemo(
    () =>
      buildProductReviewSummary({
        holdings: allRawHoldings,
        quotes,
        fxRates,
        transactions,
        scope,
      }),
    [allRawHoldings, quotes, fxRates, transactions, scope]
  );

  const cumulativeTotalPnlCny = summary.totalPnlCny + realizedPnlCny;
  const investedCostBaseCny = useMemo(() => {
    if (investmentReview.stats.totalInvestedCostCny > 0) {
      return investmentReview.stats.totalInvestedCostCny;
    }
    if (summary.investedCostCny > 0) return summary.investedCostCny;
    return summary.totalCostCny;
  }, [investmentReview.stats.totalInvestedCostCny, summary.investedCostCny, summary.totalCostCny]);

  const cumulativeReturnPct = useMemo(() => {
    return investedCostBaseCny > 0 ? (cumulativeTotalPnlCny / investedCostBaseCny) * 100 : 0;
  }, [investedCostBaseCny, cumulativeTotalPnlCny]);

  const liveUnitNav = useMemo(
    () =>
      computeLiveUnitNav({
        snapshots,
        cashFlows,
        scope,
        todayDate: todayStr,
        totalValueCny: summary.totalValueCny,
        totalCostCny: summary.totalCostCny,
        investedValueCny: summary.investedValueCny,
        investedCostCny: summary.investedCostCny,
        realizedPnlCny,
        dailyPnlCny: summary.dailyPnlCny,
      }),
    [
      snapshots,
      cashFlows,
      scope,
      todayStr,
      summary.totalValueCny,
      summary.totalCostCny,
      summary.investedValueCny,
      summary.investedCostCny,
      realizedPnlCny,
      summary.dailyPnlCny,
    ]
  );

  const continuousReturnPct = (liveUnitNav - 1) * 100;

  const comparison = useMemo(
    () =>
      buildComparisonSeries({
        snapshots,
        benchmarks,
        cashFlows,
        scope,
        selectedBenchmarks,
        startDate: effectiveRange.startDate,
        endDate: effectiveRange.endDate,
        usQuoteMode,
        liveToday: {
          date: todayStr,
          totalValueCny: summary.totalValueCny,
          returnPct: continuousReturnPct,
          unitNav: liveUnitNav,
          totalCostCny: summary.totalCostCny,
          investedValueCny: summary.investedValueCny,
          investedCostCny: summary.investedCostCny,
          realizedPnlCny,
          dailyPnlCny: summary.dailyPnlCny,
          dailyPnlPct: summary.dailyPnlPct,
        },
      }),
    [
      snapshots,
      benchmarks,
      cashFlows,
      scope,
      selectedBenchmarks,
      effectiveRange,
      usQuoteMode,
      todayStr,
      summary.totalValueCny,
      summary.totalCostCny,
      summary.investedValueCny,
      summary.investedCostCny,
      summary.dailyPnlCny,
      summary.dailyPnlPct,
      continuousReturnPct,
      liveUnitNav,
      realizedPnlCny,
    ]
  );

  const isTodayOnlyRange = Boolean(
    preset === 'today' ||
      (effectiveRange.startDate &&
        effectiveRange.endDate &&
        effectiveRange.startDate === effectiveRange.endDate &&
        effectiveRange.startDate === todayStr)
  );

  const periodProductBreakdown = useMemo(
    () =>
      buildPeriodProductBreakdown({
        snapshots,
        enrichedHoldings: holdings,
        allRawHoldings,
        quotes,
        fxRates,
        transactions,
        scope,
        startDate: effectiveRange.startDate,
        endDate: effectiveRange.endDate,
        baselineDate: comparison.baselineDate,
        todayDate: todayStr,
        isTodayOnly: isTodayOnlyRange,
      }),
    [
      snapshots,
      holdings,
      allRawHoldings,
      quotes,
      fxRates,
      transactions,
      scope,
      effectiveRange.startDate,
      effectiveRange.endDate,
      comparison.baselineDate,
      todayStr,
      isTodayOnlyRange,
    ]
  );

  const displayedPeriodProducts = useMemo(() => {
    const filtered = periodProductBreakdown.items.filter((item) => {
      if (productFilter === 'active') return item.isActive;
      if (productFilter === 'closed') return !item.isActive;
      return true;
    });
    const metricOf = (item: (typeof filtered)[number]) =>
      chartMode === 'return' ? item.periodReturnPct : item.periodPnlCny;
    const sorted = [...filtered].sort((a, b) => {
      const ma = metricOf(a);
      const mb = metricOf(b);
      if (productSortMode === 'gain') return mb - ma;
      if (productSortMode === 'loss') return ma - mb;
      return Math.abs(mb) - Math.abs(ma);
    });
    return sorted;
  }, [periodProductBreakdown.items, productFilter, productSortMode, chartMode]);

  const activePeriodLabel = useMemo(() => {
    if (preset === 'today') return navWindow.isWeekend ? '周五' : '今日';
    if (preset === 'custom') {
      return `${(comparison.startDate || customStart || '').slice(5)} ~ ${(comparison.endDate || customEnd || '').slice(5)}`;
    }
    return PRESETS.find((p) => p.key === preset)?.label || '区间';
  }, [preset, navWindow.isWeekend, comparison.startDate, comparison.endDate, customStart, customEnd]);

  const topMovers = useMemo(() => {
    return [...holdings]
      .filter(
        (h) =>
          h.market !== 'CASH' &&
          h.market !== 'FIXED' &&
          !isReceivableHolding(h) &&
          !isProvidentFundHolding(h) &&
          !h.isNavPending
      )
      .sort((a, b) => Math.abs(b.dailyPnlCny) - Math.abs(a.dailyPnlCny))
      .slice(0, 6);
  }, [holdings]);

  const showDailyPending =
    summary.allInvestedNavPending && Math.abs(summary.soldTodayDailyPnlCny) < 1e-6;

  const totalUsdApprox = usdCnyRate > 0 ? summary.totalValueCny / usdCnyRate : 0;
  const totalCashCny = useMemo(
    () =>
      holdings
        .filter((h) => h.market === 'CASH' || h.underlying_class === 'CASH')
        .reduce((sum, h) => sum + h.marketValueCny, 0),
    [holdings]
  );
  const totalReceivableCny = useMemo(
    () =>
      holdings
        .filter((h) => isReceivableHolding(h))
        .reduce((sum, h) => sum + h.marketValueCny, 0),
    [holdings]
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-slate-900 text-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-300 text-xs">
            <span className="flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-sky-400" />
              总资产估值 (CNY)
            </span>
            <span className="text-[11px] bg-white/10 px-2 py-0.5 rounded-full">
              ≈ {formatMoney(totalUsdApprox, 'USD', { hide })}
            </span>
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-bold tracking-tight">
            {formatMoney(summary.totalValueCny, 'CNY', { hide })}
          </div>
          <div className="mt-2 text-xs text-slate-400 flex items-center justify-between gap-2">
            <span>
              含现金 {formatMoney(totalCashCny, 'CNY', { hide, compact: true })}
              {summary.providentFundValueCny > 0
                ? ` · 公积金 ${formatMoney(summary.providentFundValueCny, 'CNY', { hide, compact: true })}`
                : ''}
              {totalReceivableCny > 0
                ? ` · 债权 ${formatMoney(totalReceivableCny, 'CNY', { hide, compact: true })}`
                : ''}
            </span>
            <span>USD/CNY {usdCnyRate.toFixed(4)}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate">
                {navWindow.isWeekend
                  ? `周五盈亏 (${displayDateShort})`
                  : navWindow.isEveningOfficialMode
                    ? `当日盈亏 (${displayDateShort})`
                    : '今日预估盈亏'}
              </span>
              {onChangeUsQuoteMode && (
                <button
                  type="button"
                  onClick={() => onChangeUsQuoteMode(usQuoteMode === 'settled' ? 'live' : 'settled')}
                  title={
                    usQuoteMode === 'settled'
                      ? '当前：结算美股（前日美股+今日A股）。点击切换到实时美股盘中价'
                      : '当前：实时美股（含美股盘中/最新价）。点击切回结算美股口径'
                  }
                  className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-medium transition cursor-pointer ${
                    usQuoteMode === 'live'
                      ? 'bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {usQuoteMode === 'live' ? '实时美股' : '结算美股'}
                </button>
              )}
            </div>
            <span
              title={
                usQuoteMode === 'live'
                  ? '口径：实时美股（美股最新/盘中价）+ 当日A股；18:00后基金按当日官方净值展示（未出显示--），周末显示周五；分母为投资资产昨收市值（不含现金、公积金与对外债权）'
                  : '口径：结算美股（前一交易日美股 + 当日A股，周一=周五美股+周一A股）；18:00后基金按当日官方净值展示（未出显示--），周末显示周五；分母为投资资产昨收市值（不含现金、公积金与对外债权）'
              }
              className={`px-2 py-0.5 rounded-full font-medium ${
                showDailyPending ? 'bg-slate-100 text-slate-500' : pnlBadgeClass(summary.dailyPnlCny, scheme)
              }`}
            >
              {showDailyPending ? '--' : formatPct(summary.dailyPnlPct)}
            </span>
          </div>
          <div
            className={`mt-2.5 text-2xl font-bold tracking-tight ${
              showDailyPending ? 'text-slate-400' : pnlColorClass(summary.dailyPnlCny, scheme)
            }`}
          >
            {showDailyPending ? '--' : formatMoney(summary.dailyPnlCny, 'CNY', { signed: true, hide })}
          </div>
          <div className="mt-2 text-xs text-slate-400 truncate">
            {showDailyPending
              ? `待出 ${expectedNavShort} 净值（18:00后显示当日净值） · 投资额 ${formatMoney(summary.investedValueCny, 'CNY', { hide, compact: true })}`
              : summary.pendingNavCount > 0
                ? `${summary.pendingNavCount}只基金待出 ${expectedNavShort} 净值 · ${navWindow.isWeekend ? `周末显示周五(${displayDateShort})` : usQuoteMode === 'live' ? '实时美股+今日A股' : '前日美股+今日A股'}`
                : Math.abs(summary.soldTodayDailyPnlCny) > 0.01
                  ? `含${navWindow.isWeekend ? '周五' : '今日'}卖出/清仓较昨收 ${formatMoney(summary.soldTodayDailyPnlCny, 'CNY', { signed: true, hide })} · ${usQuoteMode === 'live' ? '含美股实时价' : '前日美股+今日A股'}`
                  : navWindow.isWeekend
                    ? `周末显示周五(${displayDateShort}) · 投资额 ${formatMoney(summary.investedValueCny, 'CNY', { hide, compact: true })}`
                    : `${usQuoteMode === 'live' ? '实时美股+今日A股' : '前日美股+今日A股'} · 投资额 ${formatMoney(summary.investedValueCny, 'CNY', { hide, compact: true })}`}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>累计总收益 (含已清仓)</span>
            <span
              title="累计总收益（持仓浮盈 + 已清仓与分红落袋）÷ 累计投资本金（不含现金、公积金与对外债权）"
              className={`px-2 py-0.5 rounded-full font-medium ${pnlBadgeClass(cumulativeTotalPnlCny, scheme)}`}
            >
              {formatPct(cumulativeReturnPct)}
            </span>
          </div>
          <div className={`mt-2.5 text-2xl font-bold tracking-tight ${pnlColorClass(cumulativeTotalPnlCny, scheme)}`}>
            {formatMoney(cumulativeTotalPnlCny, 'CNY', { signed: true, hide })}
          </div>
          <div className="mt-2 text-xs text-slate-400 truncate">
            浮盈 {formatMoney(summary.totalPnlCny, 'CNY', { signed: true, hide, compact: true })} · 落袋
            {closedHoldingCount > 0 ? `(含${closedHoldingCount}清仓)` : ''}{' '}
            {formatMoney(realizedPnlCny, 'CNY', { signed: true, hide, compact: true })}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>行情同步状态</span>
            <div className="flex items-center gap-1.5">
              {onTriggerSync && (
                <button
                  type="button"
                  onClick={onTriggerSync}
                  disabled={syncing}
                  className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-700 font-medium cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{syncing ? '同步中' : '立即同步'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenManualUpdate('cloud')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium cursor-pointer"
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>手动更新</span>
              </button>
            </div>
          </div>
          <div className="mt-2">
            <div className="text-sm font-semibold text-slate-800">
              {lastQuoteUpdatedAt
                ? new Date(lastQuoteUpdatedAt).toLocaleString('zh-CN', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '等待首次行情同步'}
            </div>
            {syncStatusText && (
              <div className="text-[11px] text-sky-600 mt-0.5 truncate">{syncStatusText}</div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {summary.byOwner.map((item) => (
              <span
                key={item.owner}
                className="text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md"
              >
                {ownerName(item.owner)} {item.weightPct.toFixed(0)}%
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-slate-700" />
              <h2 className="text-sm font-semibold text-slate-900">收益曲线 &amp; 大盘对比</h2>
              <span
                title="基金净值法（TWR）：换股调仓与外部出入金均保持收益曲线连续不断层"
                className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 font-medium"
              >
                净值 {liveUnitNav.toFixed(4)}
              </span>
              {comparison.startDate && (
                <span className="text-[11px] text-slate-400 hidden sm:inline">
                  {comparison.startDate} ~ {comparison.endDate}
                </span>
              )}
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setChartMode('return')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                  chartMode === 'return' ? 'bg-white text-slate-900 shadow-xs font-medium' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                收益率 (%)
              </button>
              <button
                type="button"
                onClick={() => setChartMode('profit')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                  chartMode === 'profit' ? 'bg-white text-slate-900 shadow-xs font-medium' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                纯收益值 (¥)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-lg bg-slate-100 p-0.5 text-[11px]">
              {PRESETS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setPreset(item.key);
                    if (item.key !== 'custom') {
                      const nextStart = resolvePresetStartDate(item.key, todayStr);
                      setCustomStart(nextStart || '');
                      setCustomEnd(todayStr);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    preset === item.key ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {item.key === 'today' && navWindow.isWeekend ? '周五' : item.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="date"
                aria-label="开始日期"
                value={customStart}
                max={customEnd || todayStr}
                onChange={(e) => {
                  setCustomStart(e.target.value);
                  setPreset('custom');
                }}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs bg-white"
              />
              <span className="text-slate-400">~</span>
              <input
                type="date"
                aria-label="结束日期"
                value={customEnd}
                min={customStart || undefined}
                max={todayStr}
                onChange={(e) => {
                  setCustomEnd(e.target.value);
                  setPreset('custom');
                }}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs bg-white"
              />
            </div>
          </div>

          {chartMode === 'return' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-400 mr-1">对比标的：</span>
                {BENCHMARK_ORDER.map((code) => {
                  const active = selectedBenchmarks.includes(code);
                  const meta = BENCHMARK_META[code];
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => toggleBenchmark(code)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 font-medium'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.color }} />
                      <span>{meta.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
                  <span className="w-2 h-2 rounded-full bg-sky-600" />
                  <span className="text-slate-600">我的组合</span>
                  <span className={`font-bold ${pnlColorClass(comparison.portfolioPeriodReturnPct, scheme)}`}>
                    {formatPct(comparison.portfolioPeriodReturnPct)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
                  <span className="text-slate-500">区间收益值</span>
                  <span className={`font-semibold ${pnlColorClass(comparison.portfolioPeriodProfitCny, scheme)}`}>
                    {formatMoney(comparison.portfolioPeriodProfitCny, 'CNY', { signed: true, hide })}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
                  <span className="text-slate-500">最大回撤</span>
                  <span className="font-semibold text-slate-700">{comparison.maxDrawdownPct.toFixed(2)}%</span>
                </div>
                {selectedBenchmarks.map((code) => {
                  const stats = comparison.benchmarkReturns[code];
                  if (!stats) return null;
                  return (
                    <div key={code} className="flex items-center gap-1.5 text-xs">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: BENCHMARK_META[code].color }} />
                      <span className="text-slate-600">{BENCHMARK_META[code].label}</span>
                      <span className={`font-semibold ${pnlColorClass(stats.periodReturnPct, scheme)}`}>
                        {formatPct(stats.periodReturnPct)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
                <span className="text-slate-500">区间累计纯收益</span>
                <span className={`font-bold ${pnlColorClass(comparison.portfolioPeriodProfitCny, scheme)}`}>
                  {formatMoney(comparison.portfolioPeriodProfitCny, 'CNY', { signed: true, hide })}
                </span>
              </div>
              <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
                <span className="text-slate-500">同期收益率</span>
                <span className={`font-semibold ${pnlColorClass(comparison.portfolioPeriodReturnPct, scheme)}`}>
                  {formatPct(comparison.portfolioPeriodReturnPct)}
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                按区间起点 ¥0 累计，已自动剔除加现金/公积金/债权/出入金干扰
              </span>
            </div>
          )}

          {comparison.isClippedToHistory && comparison.startDate && (
            <div className="text-[11px] text-amber-700 bg-amber-50/70 border border-amber-200/70 rounded-lg px-2.5 py-1">
              当前账户历史快照始于 {comparison.startDate}，已按实际可统计区间（{comparison.startDate} ~ {comparison.endDate}）如实展示。
            </div>
          )}

          <div className="h-72 w-full">
            {comparison.series.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'return' ? (
                  <LineChart data={comparison.series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      width={54}
                      tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${v}%`}
                    />
                    <ReferenceLine y={0} stroke="#cbd5e1" strokeDasharray="3 3" />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                      }}
                      formatter={(val: number, name: string) => [formatPct(Number(val)), name]}
                      labelFormatter={(label, payload) => {
                        const full = payload?.[0]?.payload?.fullDate || label;
                        return `日期：${full}（基准日：${comparison.baselineDate || '区间起点'} = 0%）`;
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line
                      type="monotone"
                      dataKey="portfolioReturnPct"
                      name="我的组合"
                      stroke="#0284c7"
                      strokeWidth={2.6}
                      dot={comparison.series.length <= 5 ? { r: 3.5 } : false}
                      activeDot={{ r: 4.5 }}
                    />
                    {selectedBenchmarks.map((code) => (
                      <Line
                        key={code}
                        type="monotone"
                        dataKey={code}
                        name={BENCHMARK_META[code].label}
                        stroke={BENCHMARK_META[code].color}
                        strokeWidth={1.7}
                        strokeDasharray="4 3"
                        dot={comparison.series.length <= 5 ? { r: 2.5 } : false}
                        connectNulls
                      />
                    ))}
                  </LineChart>
                ) : (
                  <AreaChart data={comparison.series} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <defs>
                      <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0284c7" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      width={66}
                      tickFormatter={(v: number) => {
                        if (hide) return '***';
                        const sign = v > 0 ? '+' : v < 0 ? '-' : '';
                        const abs = Math.abs(v);
                        if (abs >= 10000) return `${sign}¥${(abs / 10000).toFixed(1)}万`;
                        return `${sign}¥${Math.round(abs)}`;
                      }}
                    />
                    <ReferenceLine y={0} stroke="#cbd5e1" strokeDasharray="3 3" />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                      }}
                      formatter={(val: number) => [
                        formatMoney(Number(val), 'CNY', { signed: true, hide }),
                        '区间累计纯收益',
                      ]}
                      labelFormatter={(label, payload) => {
                        const full = payload?.[0]?.payload?.fullDate || label;
                        return `日期：${full}（基准日：${comparison.baselineDate || '区间起点'} = ¥0）`;
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="portfolioProfitCny"
                      name="区间累计纯收益"
                      stroke="#0284c7"
                      strokeWidth={2.4}
                      fill="url(#profitGrad)"
                      dot={comparison.series.length <= 5 ? { r: 3.5 } : false}
                      activeDot={{ r: 4.5 }}
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                当前时间区间暂无历史快照，定时同步运行后会自动累计每日曲线
              </div>
            )}
          </div>

          {/* Per-product return & PnL attribution synchronized with selected timeframe & chartMode */}
          <div className="pt-3.5 border-t border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold text-slate-800">
                  {activePeriodLabel}各标的{chartMode === 'return' ? '收益率与收益额' : '收益额与收益率'}明细
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  共 {periodProductBreakdown.items.length} 个标的
                  {periodProductBreakdown.items.some((x) => !x.isActive)
                    ? ` · 含 ${periodProductBreakdown.items.filter((x) => !x.isActive).length} 个已清仓`
                    : ''}
                </span>
                <span className="text-[10px] text-slate-400">
                  {periodProductBreakdown.coverage === 'exact_today'
                    ? '按当日行情实时计算'
                    : periodProductBreakdown.coverage === 'exact_snapshots'
                      ? `按 ${periodProductBreakdown.coveredDays} 个交易日逐日快照汇总`
                      : '部分早期日期按持仓与区间流水估算'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                  {(
                    [
                      { key: 'all', label: '全部' },
                      { key: 'active', label: '在持' },
                      { key: 'closed', label: '已清仓' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setProductFilter(f.key)}
                      className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                        productFilter === f.key
                          ? 'bg-white text-slate-900 shadow-xs font-medium'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                  {(
                    [
                      { key: 'impact', label: '影响最大' },
                      { key: 'gain', label: '盈利优先' },
                      { key: 'loss', label: '亏损优先' },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setProductSortMode(s.key)}
                      className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                        productSortMode === s.key
                          ? 'bg-white text-slate-900 shadow-xs font-medium'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {displayedPeriodProducts.length > 0 ? (
              (() => {
                const maxAbsMetric = Math.max(
                  ...displayedPeriodProducts.map((item) =>
                    Math.abs(chartMode === 'return' ? item.periodReturnPct : item.periodPnlCny)
                  ),
                  0.01
                );
                const visibleRows = showAllPeriodProducts
                  ? displayedPeriodProducts
                  : displayedPeriodProducts.slice(0, 8);
                return (
                  <div className="space-y-1">
                    <div className="grid grid-cols-12 text-[10px] text-slate-400 px-2 pb-0.5">
                      <span className="col-span-5">标的 / 平台</span>
                      <span className="col-span-3 hidden sm:block">波动占比</span>
                      <span className="col-span-4 sm:col-span-2 text-right">
                        {chartMode === 'return' ? '区间收益率' : '区间收益额'}
                      </span>
                      <span className="col-span-3 sm:col-span-2 text-right">
                        {chartMode === 'return' ? '区间收益额' : '区间收益率'}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/40">
                      {visibleRows.map((item) => {
                        const primaryVal = chartMode === 'return' ? item.periodReturnPct : item.periodPnlCny;
                        const barWidthPct = Math.min(100, Math.max(4, (Math.abs(primaryVal) / maxAbsMetric) * 100));
                        const isPositive = primaryVal > 0;
                        const isNegative = primaryVal < 0;
                        const barColor = isPositive
                          ? scheme === 'cn'
                            ? 'bg-rose-400'
                            : 'bg-emerald-400'
                          : isNegative
                            ? scheme === 'cn'
                              ? 'bg-emerald-400'
                              : 'bg-rose-400'
                            : 'bg-slate-300';
                        const platformText = item.platforms
                          .map((p) => PLATFORM_META[p]?.label || p)
                          .join(' · ');
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => {
                              if (item.symbol && item.symbol !== '-') {
                                onSelectSymbolNote(item.symbol);
                              }
                            }}
                            className="w-full grid grid-cols-12 items-center gap-2 px-2.5 py-2 text-left text-xs hover:bg-white transition cursor-pointer"
                          >
                            <div className="col-span-5 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-medium text-slate-800 truncate">{item.name}</span>
                                {!item.isActive && (
                                  <span className="shrink-0 text-[10px] px-1.5 py-0.2 rounded bg-slate-200/80 text-slate-600">
                                    已清仓
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {item.symbol !== '-' ? `${item.symbol} · ` : ''}
                                {platformText}
                              </div>
                            </div>

                            <div className="col-span-3 hidden sm:flex items-center">
                              <div className="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                                <div className={`h-full rounded-full ${barColor}`} style={{ width: `${barWidthPct}%` }} />
                              </div>
                            </div>

                            <div
                              className={`col-span-4 sm:col-span-2 text-right font-semibold tabular-nums ${pnlColorClass(
                                primaryVal,
                                scheme
                              )}`}
                            >
                              {chartMode === 'return'
                                ? formatPct(item.periodReturnPct)
                                : formatMoney(item.periodPnlCny, 'CNY', { signed: true, hide })}
                            </div>

                            <div
                              className={`col-span-3 sm:col-span-2 text-right text-[11px] tabular-nums ${pnlColorClass(
                                chartMode === 'return' ? item.periodPnlCny : item.periodReturnPct,
                                scheme
                              )}`}
                            >
                              {chartMode === 'return'
                                ? formatMoney(item.periodPnlCny, 'CNY', { signed: true, hide })
                                : formatPct(item.periodReturnPct)}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {displayedPeriodProducts.length > 8 && (
                      <div className="pt-1 text-center">
                        <button
                          type="button"
                          onClick={() => setShowAllPeriodProducts((v) => !v)}
                          className="text-[11px] text-sky-600 hover:text-sky-700 font-medium cursor-pointer"
                        >
                          {showAllPeriodProducts
                            ? '收起部分标的'
                            : `展开全部 ${displayedPeriodProducts.length} 个标的`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="rounded-xl border border-slate-100 bg-slate-50/50 py-4 text-center text-xs text-slate-400">
                该筛选条件下暂无标的收益记录
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center gap-2 mb-1">
            <Layers className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">底层资产穿透</h2>
          </div>
          <p className="text-[11px] text-slate-400 mb-3">
            跨平台合并同类敞口（如支付宝纳指 QDII + Schwab 美股、川财/国泰海通 + 诚奇500）
          </p>

          {summary.byUnderlying.length > 0 ? (
            <>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={summary.byUnderlying}
                      dataKey="valueCny"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={46}
                      outerRadius={72}
                      paddingAngle={2}
                    >
                      {summary.byUnderlying.map((entry) => (
                        <Cell key={entry.key} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: number) => formatMoney(val, 'CNY', { hide })}
                      contentStyle={{ borderRadius: '10px', fontSize: '12px' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 mt-2">
                {summary.byUnderlying.map((item) => (
                  <div key={item.key} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: item.color }} />
                      <span className="text-slate-700 truncate">{item.label}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-slate-500">{formatMoney(item.valueCny, 'CNY', { hide, compact: true })}</span>
                      <span className="font-semibold text-slate-900 w-11 text-right">{item.weightPct.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="h-48 flex items-center justify-center text-xs text-slate-400">暂无持仓数据</div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">各平台资产分布</h2>
          {summary.byPlatform.length > 0 ? (
            <>
              <div className="h-52 w-full mb-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.byPlatform} layout="vertical" margin={{ left: 10, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => (hide ? '***' : `${(v / 10000).toFixed(0)}w`)}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={74}
                      tick={{ fontSize: 11, fill: '#334155' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(val: number) => [formatMoney(val, 'CNY', { hide }), '平台市值']}
                      contentStyle={{ borderRadius: '10px', fontSize: '12px' }}
                    />
                    <Bar dataKey="valueCny" radius={[0, 6, 6, 0]} barSize={16}>
                      {summary.byPlatform.map((p) => (
                        <Cell key={p.key} fill={p.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="divide-y divide-slate-100">
                {summary.byPlatform.map((p) => (
                  <div key={p.key} className="py-2 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
                      <span className="font-medium text-slate-700">{PLATFORM_META[p.key].label}</span>
                      <span className="text-[10px] text-slate-400">{p.weightPct.toFixed(1)}%</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-900 font-medium">{formatMoney(p.valueCny, 'CNY', { hide })}</span>
                      <span
                        title={
                          Math.abs(p.realizedPnlCny) > 0.01
                            ? `浮盈 ${formatMoney(p.unrealizedPnlCny, 'CNY', { signed: true, hide })} + 已落袋 ${formatMoney(p.realizedPnlCny, 'CNY', { signed: true, hide })}`
                            : undefined
                        }
                        className={`w-24 text-right font-medium ${pnlColorClass(p.pnlCny, scheme)}`}
                      >
                        {formatMoney(p.pnlCny, 'CNY', { signed: true, hide, compact: true })}
                        {Math.abs(p.realizedPnlCny) > 0.01 && (
                          <span className="ml-1 text-[10px] text-slate-400 font-normal">含落袋</span>
                        )}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="h-44 flex items-center justify-center text-xs text-slate-400">暂无平台数据</div>
          )}
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              {navWindow.isWeekend ? `周五波动重点关注 (${displayDateShort})` : '今日波动重点关注'}
            </h2>
            <span className="text-[11px] text-slate-400">点击标的查看对应心得</span>
          </div>
          {topMovers.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {topMovers.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => onSelectSymbolNote(h.symbol)}
                  className="w-full py-2.5 flex items-center justify-between hover:bg-slate-50 rounded-lg px-2 -mx-2 transition text-left cursor-pointer"
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900 truncate">{h.name}</span>
                      <span className="text-[11px] font-mono text-slate-400">{h.symbol}</span>
                      {h.isEstimated && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">估</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {PLATFORM_META[h.platform]?.short || h.platform} · 占比 {h.weightPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-sm font-semibold flex items-center justify-end gap-0.5 ${pnlColorClass(h.dailyPnlCny, scheme)}`}>
                      {h.dailyPnlCny >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                      {formatMoney(h.dailyPnlCny, 'CNY', { signed: true, hide })}
                    </div>
                    <div className={`text-[11px] ${pnlColorClass(h.changePct, scheme)}`}>
                      {navWindow.isWeekend ? '周五' : '今日'} {formatPct(h.changePct)} · 累计 {formatPct(h.totalPnlPct)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="h-44 flex items-center justify-center text-xs text-slate-400">
              添加股票、基金或黄金持仓后，这里会展示当日波动排行
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
