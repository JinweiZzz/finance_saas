import { describe, expect, it } from 'vitest';
import {
  buildComparisonSeries,
  buildPeriodProductBreakdown,
  buildPlatformInvestmentSummaries,
  buildProductReviewSummary,
  computeRealizedPnlCny,
  computeLiveUnitNav,
  enrichHoldings,
  isProvidentFundHolding,
  isPureCashBalanceHolding,
  planCashPoolCredit,
  computeTransactionRollback,
  planCashPoolDeduction,
  resolveInvestmentCashPoolOwner,
  isReceivableHolding,
  resolveFundNavDisplayWindow,
  resolvePresetStartDate,
  resolveQuotesForUsMode,
  summarizePortfolio,
  validateTradeAssetConservation,
} from './calculations';
import { parseHoldingsCsv } from './parsers';
import type { BenchmarkPoint, CashFlow, FxRate, Holding, MarketQuote, PortfolioSnapshot, Transaction } from '../types';

describe('portfolio calculations', () => {
  it('charges only post-fill moves and fees for new and added shares', () => {
    const day = '2026-12-28';
    const h: Holding = { ...holdings[0], shares: 10, avg_cost: 20.1 };
    const q: MarketQuote = { symbol: h.symbol, market: h.market, currency: 'USD',
      price: 19, prev_close: 21, is_estimated: false };
    const buy: Transaction = { ...h, id: 'fill', holding_id: h.id, tx_type: 'buy',
      tx_date: day, price: 20, fee: 1 };
    const rates = [{ pair: 'USD_CNY', rate: 7 }] as FxRate[];
    const pnl = (shares: number, date: string) => enrichHoldings([{ ...h, shares }],
      [q], rates, 'all', new Date(), [buy], date)[0].dailyPnlCny;
    expect(pnl(10, day)).toBeCloseTo(-77);
    expect(pnl(15, day)).toBeCloseTo(-147);
    expect(pnl(10, '2026-12-29')).toBeCloseTo(-140);
    const sell: Transaction = { ...buy, id: 'exit', tx_type: 'sell', price: 22 };
    expect(summarizePortfolio([], [buy, sell], rates, 'all', [q], day,
      [{ ...h, is_active: false, shares: 0 }]).dailyPnlCny).toBeCloseTo(126);
  });

  const holdings: Holding[] = [
    {
      id: '1',
      owner: 'me',
      platform: 'schwab',
      symbol: 'QQQ',
      name: 'QQQ',
      market: 'US_ETF',
      underlying_class: 'US_EQUITY',
      currency: 'USD',
      shares: 10,
      avg_cost: 400,
      tags: [],
      is_active: true,
    },
    {
      id: '2',
      owner: 'partner',
      platform: 'alipay',
      symbol: '006479',
      name: '广发纳指100C',
      market: 'CN_FUND',
      underlying_class: 'US_EQUITY',
      currency: 'CNY',
      shares: 1000,
      avg_cost: 2,
      tags: [],
      is_active: true,
    },
    {
      id: '3',
      owner: 'joint',
      platform: 'chengqi',
      symbol: 'CHENGQI_500',
      name: '诚奇中证500',
      market: 'PRIVATE_FUND',
      underlying_class: 'CN_EQUITY',
      currency: 'CNY',
      shares: 10000,
      avg_cost: 1.0,
      manual_price: 1.2,
      tags: [],
      is_active: true,
    },
  ];

  const quotes: MarketQuote[] = [
    { symbol: 'QQQ', market: 'US_ETF', price: 450, prev_close: 440, change_pct: 2.27, currency: 'USD', is_estimated: false },
    { symbol: '006479', market: 'CN_FUND', price: 2.5, prev_close: 2.4, change_pct: 4.17, currency: 'CNY', is_estimated: true },
  ];

  const fx: FxRate[] = [
    { pair: 'CNY_CNY', rate: 1 },
    { pair: 'USD_CNY', rate: 7.2 },
  ];

  it('aggregates cross-platform US equity & private fund accurately', () => {
    const enriched = enrichHoldings(holdings, quotes, fx, 'all');
    const summary = summarizePortfolio(enriched);

    expect(summary.totalValueCny).toBeCloseTo(46900, 2);
    expect(summary.totalCostCny).toBeCloseTo(40800, 2);
    expect(summary.totalPnlCny).toBeCloseTo(6100, 2);
    expect(summary.byPlatform).toHaveLength(3);
  });

  it('normalizes portfolio return vs benchmark and computes alpha + drawdown', () => {
    const snapshots: PortfolioSnapshot[] = [
      { snapshot_date: '2026-11-01', scope: 'all', total_value_cny: 100000, total_cost_cny: 100000, total_pnl_cny: 0, daily_pnl_cny: 0, return_pct: 0 },
      { snapshot_date: '2026-11-15', scope: 'all', total_value_cny: 110000, total_cost_cny: 100000, total_pnl_cny: 10000, daily_pnl_cny: 1000, return_pct: 10 },
      { snapshot_date: '2026-12-01', scope: 'all', total_value_cny: 104500, total_cost_cny: 100000, total_pnl_cny: 4500, daily_pnl_cny: -500, return_pct: 4.5 },
      { snapshot_date: '2026-12-05', scope: 'all', total_value_cny: 115000, total_cost_cny: 100000, total_pnl_cny: 15000, daily_pnl_cny: 2000, return_pct: 15 },
    ];
    const benchmarks: BenchmarkPoint[] = [
      { benchmark_code: 'CSI500', trade_date: '2026-10-31', close_price: 5000 },
      { benchmark_code: 'CSI500', trade_date: '2026-11-15', close_price: 5250 },
      { benchmark_code: 'CSI500', trade_date: '2026-12-01', close_price: 5100 },
      { benchmark_code: 'CSI500', trade_date: '2026-12-05', close_price: 5500 },
    ];

    const stats = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['CSI500'],
      startDate: '2026-11-01',
      endDate: '2026-12-05',
    });

    expect(stats.series).toHaveLength(4);
    expect(stats.series[0].portfolioReturnPct).toBe(0);
    expect(stats.series[0].CSI500).toBe(0);
    expect(stats.portfolioPeriodReturnPct).toBeCloseTo(15, 2);
    expect(stats.benchmarkReturns.CSI500.periodReturnPct).toBeCloseTo(10, 2);
    expect(stats.benchmarkReturns.CSI500.alphaPct).toBeCloseTo(5, 2);
    expect(stats.maxDrawdownPct).toBeCloseTo(-5, 2);
  });

  it('keeps live unit NAV continuous across rebalancing and external cash flows', () => {
    const snapshots: PortfolioSnapshot[] = [
      {
        snapshot_date: '2026-12-01',
        scope: 'all',
        total_value_cny: 100000,
        total_cost_cny: 100000,
        total_pnl_cny: 0,
        daily_pnl_cny: 0,
        return_pct: 0,
        unit_nav: 1.0,
        net_shares: 100000,
      },
      {
        snapshot_date: '2026-12-05',
        scope: 'all',
        total_value_cny: 120000,
        total_cost_cny: 100000,
        total_pnl_cny: 20000,
        daily_pnl_cny: 1000,
        return_pct: 20,
        unit_nav: 1.2,
        net_shares: 100000,
      },
    ];
    // Rebalance on 2026-12-06 + deposit 60,000 external cash (60000 / 1.2 = +50,000 shares -> 150,000 shares)
    // New holdings rise 5% -> total value = 180,000 * 1.05 = 189,000 -> unit_nav = 1.26 (+26%)
    const cashFlows: CashFlow[] = [
      {
        id: 'cf-1',
        owner: 'me',
        platform: 'chuancai',
        flow_type: 'deposit',
        flow_date: '2026-12-06',
        amount: 60000,
        currency: 'CNY',
        amount_cny: 60000,
      },
    ];

    const liveNav = computeLiveUnitNav({
      snapshots,
      cashFlows,
      scope: 'all',
      todayDate: '2026-12-06',
      totalValueCny: 189000,
      totalCostCny: 180000,
      realizedPnlCny: 20000,
    });
    expect(liveNav).toBeCloseTo(1.26, 6);

    const stats = buildComparisonSeries({
      snapshots,
      benchmarks: [],
      cashFlows,
      scope: 'all',
      selectedBenchmarks: [],
      startDate: '2026-12-01',
      endDate: '2026-12-06',
      liveToday: {
        date: '2026-12-06',
        totalValueCny: 189000,
        returnPct: 5,
        totalCostCny: 180000,
        realizedPnlCny: 20000,
      },
    });
    expect(stats.portfolioPeriodReturnPct).toBeCloseTo(26, 2);
    expect(stats.latestUnitNav).toBeCloseTo(1.26, 4);

    const txs: Transaction[] = [
      {
        id: 't1',
        owner: 'me',
        platform: 'chuancai',
        symbol: '600519',
        name: '贵州茅台',
        tx_type: 'sell',
        tx_date: '2026-12-06',
        shares: 100,
        price: 1200,
        fee: 0,
        currency: 'CNY',
        realized_pnl_cny: 20000,
      },
      {
        id: 't2',
        owner: 'partner',
        platform: 'alipay',
        symbol: '006479',
        name: '纳指100',
        tx_type: 'dividend',
        tx_date: '2026-12-06',
        shares: 1,
        price: 500,
        fee: 0,
        currency: 'CNY',
        realized_pnl_cny: 500,
      },
    ];
    expect(computeRealizedPnlCny(txs, 'all')).toBe(20500);
    expect(computeRealizedPnlCny(txs, 'me')).toBe(20000);
    expect(computeRealizedPnlCny(txs, 'partner')).toBe(500);
  });

  it('resolves flexible preset start dates including today, week, month, ytd', () => {
    expect(resolvePresetStartDate('today', '2026-12-08')).toBe('2026-12-08');
    // 2026-12-08 is Tuesday -> Monday is 2026-12-07; 2026-12-06 is Sunday -> Monday is 2026-11-30
    expect(resolvePresetStartDate('week', '2026-12-08')).toBe('2026-12-07');
    expect(resolvePresetStartDate('week', '2026-12-07')).toBe('2026-12-07');
    expect(resolvePresetStartDate('week', '2026-12-06')).toBe('2026-11-30');
    expect(resolvePresetStartDate('month', '2026-12-08')).toBe('2026-12-01');
    expect(resolvePresetStartDate('ytd', '2026-12-08')).toBe('2026-01-01');
    expect(resolvePresetStartDate('7d', '2026-12-06')).toBe('2026-11-29');
    expect(resolvePresetStartDate('all', '2026-12-06')).toBeNull();
  });

  it('prevents fake return spikes when adding cash/receivables without cash_flows and heals stale unit_nav', () => {
    // Day 1: 500k value, 480k cost (+20k pnl)
    // Day 2: user added 100k Cash + 50k Receivable (no cash_flows) & stocks gained +5k;
    // even if DB stored a corrupted unit_nav=1.3645, reconstructed NAV stays accurate!
    const snapshots: PortfolioSnapshot[] = [
      {
        snapshot_date: '2026-12-07',
        scope: 'all',
        total_value_cny: 500000,
        total_cost_cny: 480000,
        total_pnl_cny: 20000,
        daily_pnl_cny: 0,
        return_pct: 4.17,
        unit_nav: 1.041667,
      },
      {
        snapshot_date: '2026-12-08',
        scope: 'all',
        total_value_cny: 655000,
        total_cost_cny: 630000,
        total_pnl_cny: 25000,
        daily_pnl_cny: 5000,
        return_pct: 36.45,
        unit_nav: 1.3645,
      },
    ];

    const stats = buildComparisonSeries({
      snapshots,
      benchmarks: [],
      scope: 'all',
      selectedBenchmarks: [],
      startDate: '2026-12-07',
      endDate: '2026-12-08',
    });

    // Pure profit in period is exactly +5,000 (not +155,000!)
    expect(stats.portfolioPeriodProfitCny).toBeCloseTo(5000, 2);
    // Period return is 5,000 / 650,000 = +0.77% (not +31%!)
    expect(stats.portfolioPeriodReturnPct).toBeCloseTo(0.77, 2);

    const liveNav = computeLiveUnitNav({
      snapshots: [snapshots[0]],
      scope: 'all',
      todayDate: '2026-12-08',
      totalValueCny: 650000,
      totalCostCny: 630000,
      realizedPnlCny: 0,
    });
    // Zero real profit change when adding 150k cash/receivable -> unitNav unchanged!
    expect(liveNav).toBeCloseTo(1.041667, 5);
  });

  it('anchors custom/week/month range to prior closing snapshot so first day return & profit are included', () => {
    const snapshots: PortfolioSnapshot[] = [
      { snapshot_date: '2026-11-30', scope: 'all', total_value_cny: 100000, total_cost_cny: 100000, total_pnl_cny: 0, daily_pnl_cny: 0, return_pct: 0 },
      { snapshot_date: '2026-12-01', scope: 'all', total_value_cny: 102000, total_cost_cny: 100000, total_pnl_cny: 2000, daily_pnl_cny: 2000, return_pct: 2 },
      { snapshot_date: '2026-12-02', scope: 'all', total_value_cny: 105000, total_cost_cny: 100000, total_pnl_cny: 5000, daily_pnl_cny: 3000, return_pct: 5 },
    ];
    const benchmarks: BenchmarkPoint[] = [
      { benchmark_code: 'CSI300', trade_date: '2026-11-30', close_price: 4000 },
      { benchmark_code: 'CSI300', trade_date: '2026-12-01', close_price: 4040 },
      { benchmark_code: 'CSI300', trade_date: '2026-12-02', close_price: 4120 },
    ];

    // Month range 2026-12-01 ~ 2026-12-02 should measure from 2026-11-30 close (including Dec 1's +2%)
    const stats = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['CSI300'],
      startDate: '2026-12-01',
      endDate: '2026-12-02',
    });

    expect(stats.baselineDate).toBe('2026-11-30');
    expect(stats.series).toHaveLength(3);
    expect(stats.series[0].portfolioReturnPct).toBe(0);
    expect(stats.series[0].portfolioProfitCny).toBe(0);
    expect(stats.series[1].portfolioReturnPct).toBeCloseTo(2, 2);
    expect(stats.series[1].portfolioProfitCny).toBeCloseTo(2000, 2);
    expect(stats.portfolioPeriodReturnPct).toBeCloseTo(5, 2);
    expect(stats.portfolioPeriodProfitCny).toBeCloseTo(5000, 2);
    expect(stats.benchmarkReturns.CSI300.periodReturnPct).toBeCloseTo(3, 2);
    expect(stats.isClippedToHistory).toBe(false);
  });

  it('computes accurate today return, profit, and benchmark 1-day return for 今日 preset', () => {
    const snapshots: PortfolioSnapshot[] = [
      { snapshot_date: '2026-12-07', scope: 'all', total_value_cny: 200000, total_cost_cny: 190000, total_pnl_cny: 10000, daily_pnl_cny: 500, return_pct: 5.26 },
    ];
    const benchmarks: BenchmarkPoint[] = [
      { benchmark_code: 'SP500', trade_date: '2026-12-04', close_price: 6000 },
      { benchmark_code: 'SP500', trade_date: '2026-12-07', close_price: 6060 },
    ];

    const stats = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['SP500'],
      startDate: '2026-12-08',
      endDate: '2026-12-08',
      liveToday: {
        date: '2026-12-08',
        totalValueCny: 203000,
        returnPct: 6.84,
        totalCostCny: 190000,
        realizedPnlCny: 0,
        dailyPnlCny: 3000,
        dailyPnlPct: 1.5,
      },
    });

    expect(stats.series).toHaveLength(2);
    expect(stats.series[0].date).toBe('昨收');
    expect(stats.series[0].portfolioReturnPct).toBe(0);
    expect(stats.series[0].portfolioProfitCny).toBe(0);
    expect(stats.portfolioPeriodReturnPct).toBeCloseTo(1.5, 2);
    expect(stats.portfolioPeriodProfitCny).toBeCloseTo(3000, 2);
    expect(stats.benchmarkReturns.SP500.periodReturnPct).toBeCloseTo(1, 2);
  });

  it('uses live online fund NAV for 6-digit FIXED bond fund and pins personal receivables at face value', () => {
    const holdings = [
      {
        id: 'bond-1',
        owner: 'me' as const,
        platform: 'alipay' as const,
        symbol: '004103',
        name: '中信保诚稳悦债券C',
        market: 'FIXED' as const,
        underlying_class: 'BOND_FIXED' as const,
        currency: 'CNY' as const,
        shares: 10000,
        avg_cost: 1.15,
        manual_price: 1.15,
        tags: [],
        is_active: true,
      },
      {
        id: 'loan-1',
        owner: 'me' as const,
        platform: 'other' as const,
        symbol: 'LOAN_ME_ABC',
        name: '借给小明',
        market: 'FIXED' as const,
        underlying_class: 'OTHER' as const,
        currency: 'CNY' as const,
        shares: 20000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['债权', 'receivable'],
        is_active: true,
      },
    ];
    const quotes = [
      {
        symbol: '004103',
        market: 'FIXED',
        price: 1.189,
        prev_close: 1.1803,
        change_pct: 0.74,
        currency: 'CNY',
        is_estimated: false,
        source: 'eastmoney_fundmob',
      },
    ];
    const enriched = enrichHoldings(holdings, quotes, [{ pair: 'CNY_CNY', rate: 1 }], 'all');
    const bond = enriched.find((h) => h.id === 'bond-1')!;
    const loan = enriched.find((h) => h.id === 'loan-1')!;
    expect(bond.livePrice).toBeCloseTo(1.189, 4);
    expect(bond.marketValueCny).toBeCloseTo(11890, 2);
    expect(isReceivableHolding(bond)).toBe(false);
    expect(isReceivableHolding(loan)).toBe(true);
    expect(loan.livePrice).toBe(1);
    expect(loan.marketValueCny).toBe(20000);
  });
});

describe('Schwab CSV parser', () => {
  it('parses Charles Schwab exported positions CSV', () => {
    const csv = [
      '"Positions for account Individual ...1234 as of 12/06/2026"',
      '',
      '"Symbol","Description","Qty (Quantity)","Price","Cost Basis"',
      '"QQQ","INVESCO QQQ TRUST","12","$510.25","$5,400.00"',
      '"NVDA","NVIDIA CORP","50","$140.00","$5,500.00"',
      '"Cash & Cash Investments","--","--","$1,250.50","--"',
      '"Account Total","","","$14,373.50","$10,900.00"',
    ].join('\n');

    const parsed = parseHoldingsCsv(csv, 'schwab', 'me');
    expect(parsed).toHaveLength(3);
    expect(parsed[0].symbol).toBe('QQQ');
    expect(parsed[0].avg_cost).toBeCloseTo(450, 2);
    expect(parsed[2].market).toBe('CASH');
    expect(parsed[2].shares).toBeCloseTo(1250.5, 2);
  });
});

describe('Closed holdings review, legacy dividend fallback & benchmark outlier guard', () => {
  it('recovers legacy dividend realized PnL when realized_pnl_cny is 0', () => {
    const txs = [
      {
        id: 'tx-div',
        owner: 'joint' as const,
        platform: 'schwab' as const,
        symbol: 'SGOV',
        name: 'SGOV',
        currency: 'USD' as const,
        tx_type: 'dividend' as const,
        tx_date: '2026-12-04',
        shares: 13.57,
        price: 1.0,
        fee: 0,
        realized_pnl_cny: 0,
        thesis: '',
      },
      {
        id: 'tx-sell',
        owner: 'joint' as const,
        platform: 'schwab' as const,
        symbol: 'NVDS',
        name: 'NVDS',
        currency: 'USD' as const,
        tx_type: 'sell' as const,
        tx_date: '2026-12-07',
        shares: 25,
        price: 30.06,
        fee: 0,
        realized_pnl_cny: 488.58,
        thesis: '',
      },
    ];
    const total = computeRealizedPnlCny(txs, 'all', [{ pair: 'USD_CNY', rate: 6.68 }]);
    expect(total).toBeCloseTo(488.58 + 13.57 * 6.68, 1);
  });

  it('includes liquidated holdings like NVDS in product review, win-rate, and platform attribution', () => {
    const holdings = [
      {
        id: 'h-nvds',
        owner: 'joint' as const,
        platform: 'schwab' as const,
        symbol: 'NVDS',
        name: 'TRADR 1.5X SHORT NVDA',
        market: 'US_ETF' as const,
        underlying_class: 'US_EQUITY' as const,
        currency: 'USD' as const,
        shares: 0,
        avg_cost: 27.13,
        manual_price: null,
        quote_symbol: 'NVDS',
        tags: [],
        notes: '',
        is_active: false,
      },
      {
        id: 'h-qqq',
        owner: 'joint' as const,
        platform: 'schwab' as const,
        symbol: 'QQQ',
        name: 'INVESCO QQQ',
        market: 'US_ETF' as const,
        underlying_class: 'US_EQUITY' as const,
        currency: 'USD' as const,
        shares: 2,
        avg_cost: 660,
        manual_price: null,
        quote_symbol: 'QQQ',
        tags: [],
        notes: '',
        is_active: true,
      },
    ];
    const quotes = [
      {
        symbol: 'QQQ',
        market: 'US_ETF' as const,
        name: 'QQQ',
        price: 650,
        prev_close: 655,
        change_pct: -0.76,
        currency: 'USD' as const,
        is_estimated: false,
        source: 'yahoo',
      },
    ];
    const fxRates = [{ pair: 'USD_CNY', rate: 6.68 }];
    const txs = [
      {
        id: 'tx-1',
        holding_id: 'h-nvds',
        owner: 'joint' as const,
        platform: 'schwab' as const,
        symbol: 'NVDS',
        name: 'TRADR 1.5X SHORT NVDA',
        currency: 'USD' as const,
        tx_type: 'sell' as const,
        tx_date: '2026-12-07',
        shares: 50,
        price: 29.53,
        fee: 0,
        realized_pnl_cny: 800.59,
        thesis: '止盈清仓',
      },
    ];

    const review = buildProductReviewSummary({
      holdings,
      quotes,
      fxRates,
      transactions: txs,
      scope: 'all',
    });

    expect(review.stats.totalProducts).toBe(2);
    expect(review.stats.closedCount).toBe(1);
    expect(review.stats.closedRealizedPnlCny).toBeCloseTo(800.59, 2);
    expect(review.stats.winRatePct).toBeCloseTo(50, 1);
    const nvds = review.closedItems[0];
    expect(nvds.symbol).toBe('NVDS');
    expect(nvds.returnPct).toBeGreaterThan(8);

    const enriched = enrichHoldings(holdings, quotes, fxRates, 'all');
    const summary = summarizePortfolio(enriched, txs, fxRates, 'all');
    const schwab = summary.byPlatform.find((p) => p.key === 'schwab')!;
    expect(schwab.realizedPnlCny).toBeCloseTo(800.59, 2);
    expect(schwab.pnlCny).toBeCloseTo((650 - 660) * 2 * 6.68 + 800.59, 1);
  });

  it('filters out impossible single-day benchmark price glitches (e.g. NDX100 26454 -> 9.63)', () => {
    const snapshots = [
      {
        snapshot_date: '2026-12-07',
        scope: 'all' as const,
        total_value_cny: 100000,
        total_cost_cny: 100000,
        total_pnl_cny: 0,
        daily_pnl_cny: 0,
        return_pct: 0,
        unit_nav: 1,
      },
      {
        snapshot_date: '2026-12-08',
        scope: 'all' as const,
        total_value_cny: 101000,
        total_cost_cny: 100000,
        total_pnl_cny: 1000,
        daily_pnl_cny: 1000,
        return_pct: 1,
        unit_nav: 1.01,
      },
    ];
    const benchmarks = [
      { benchmark_code: 'NDX100' as const, trade_date: '2026-12-07', close_price: 26454.18 },
      { benchmark_code: 'NDX100' as const, trade_date: '2026-12-08', close_price: 9.63 },
    ];
    const comp = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['NDX100'],
      startDate: '2026-12-07',
      endDate: '2026-12-08',
    });
    expect(comp.benchmarkReturns.NDX100.periodReturnPct).toBe(0);
  });
});

describe('Invested-only denominator & same-day liquidation daily PnL', () => {
  it('excludes cash & receivables from daily/total return denominators and includes same-day sell vs prev_close', () => {
    const holdings = [
      {
        id: 'h-etf',
        owner: 'me' as const,
        platform: 'gtht' as const,
        symbol: '510300',
        name: '沪深300ETF',
        market: 'CN_ETF' as const,
        underlying_class: 'CN_EQUITY' as const,
        currency: 'CNY' as const,
        shares: 10000,
        avg_cost: 4.0,
        manual_price: null,
        quote_symbol: '510300',
        tags: [],
        notes: '',
        is_active: true,
      },
      {
        id: 'h-sold',
        owner: 'me' as const,
        platform: 'gtht' as const,
        symbol: '512800',
        name: '银行ETF',
        market: 'CN_ETF' as const,
        underlying_class: 'CN_EQUITY' as const,
        currency: 'CNY' as const,
        shares: 0,
        avg_cost: 1.0,
        manual_price: null,
        quote_symbol: '512800',
        tags: [],
        notes: '',
        is_active: false,
      },
      {
        id: 'h-cash',
        owner: 'me' as const,
        platform: 'other' as const,
        symbol: 'CASH_CNY',
        name: '现金',
        market: 'CASH' as const,
        underlying_class: 'CASH' as const,
        currency: 'CNY' as const,
        shares: 200000,
        avg_cost: 1.0,
        manual_price: 1.0,
        quote_symbol: 'CASH_CNY',
        tags: [],
        notes: '',
        is_active: true,
      },
      {
        id: 'h-loan',
        owner: 'me' as const,
        platform: 'other' as const,
        symbol: 'LOAN_PARENTS',
        name: '父母债权',
        market: 'FIXED' as const,
        underlying_class: 'OTHER' as const,
        currency: 'CNY' as const,
        shares: 350000,
        avg_cost: 1.0,
        manual_price: 1.0,
        quote_symbol: 'LOAN_PARENTS',
        tags: ['债权', 'receivable'],
        notes: '',
        is_active: true,
      },
    ];
    const quotes = [
      {
        symbol: '510300',
        market: 'CN_ETF' as const,
        name: '沪深300ETF',
        price: 4.04,
        prev_close: 4.0,
        change_pct: 1.0,
        currency: 'CNY' as const,
        is_estimated: false,
        source: 'tencent',
      },
      {
        symbol: '512800',
        market: 'CN_ETF' as const,
        name: '银行ETF',
        price: 1.25,
        prev_close: 1.2,
        change_pct: 4.17,
        currency: 'CNY' as const,
        is_estimated: false,
        source: 'tencent',
      },
    ];
    const txs = [
      {
        id: 'tx-sell-today',
        holding_id: 'h-sold',
        owner: 'me' as const,
        platform: 'gtht' as const,
        symbol: '512800',
        name: '银行ETF',
        currency: 'CNY' as const,
        tx_type: 'sell' as const,
        tx_date: '2026-12-09',
        shares: 10000,
        price: 1.26, // +0.06 above prev_close 1.20 -> +600 today gain
        fee: 0,
        realized_pnl_cny: 2600,
        thesis: '今日清仓止盈',
      },
    ];

    const enriched = enrichHoldings(holdings, quotes, [{ pair: 'CNY_CNY', rate: 1 }], 'all');
    const summary = summarizePortfolio(
      enriched,
      txs,
      [{ pair: 'CNY_CNY', rate: 1 }],
      'all',
      quotes,
      '2026-12-09',
      holdings
    );

    // Active ETF daily PnL = (4.04 - 4.00) * 10000 = +400
    // Sold today ETF daily PnL vs prev_close = (1.26 - 1.20) * 10000 = +600
    // Total daily PnL = +1000
    // Denominator = prev_close(510300)=40,000 + prev_close(512800)=12,000 = 52,000 (excludes 200k cash + 350k loan!)
    expect(summary.investedValueCny).toBeCloseTo(40400, 2);
    expect(summary.cashValueCny).toBeCloseTo(200000, 2);
    expect(summary.receivableValueCny).toBeCloseTo(350000, 2);
    expect(summary.soldTodayDailyPnlCny).toBeCloseTo(600, 2);
    expect(summary.dailyPnlCny).toBeCloseTo(1000, 2);
    expect(summary.dailyPnlPct).toBeCloseTo((1000 / 52000) * 100, 4);
    expect(summary.totalPnlPct).toBeCloseTo((400 / 40000) * 100, 4);
  });
});

describe('US T-1 + CN same-day benchmark alignment', () => {
  it('pairs Friday US benchmark with Monday A-share and locks Monday night US out of Monday', () => {
    const snapshots: PortfolioSnapshot[] = [
      { snapshot_date: '2026-12-04', scope: 'all', total_value_cny: 100000, total_cost_cny: 100000, total_pnl_cny: 0, daily_pnl_cny: 0, return_pct: 0, unit_nav: 1.0 },
      { snapshot_date: '2026-12-07', scope: 'all', total_value_cny: 102000, total_cost_cny: 100000, total_pnl_cny: 2000, daily_pnl_cny: 2000, return_pct: 2, unit_nav: 1.02 },
    ];
    const benchmarks: BenchmarkPoint[] = [
      // CSI300 (A-share): Fri 12-04 -> Mon 12-07 (+1%)
      { benchmark_code: 'CSI300', trade_date: '2026-12-04', close_price: 4000 },
      { benchmark_code: 'CSI300', trade_date: '2026-12-07', close_price: 4040 },
      // SP500 (US): Thu 12-03 = 6000, Fri 12-04 = 6120 (+2%), Mon 12-07 = 5814 (-5%)
      { benchmark_code: 'SP500', trade_date: '2026-12-03', close_price: 6000 },
      { benchmark_code: 'SP500', trade_date: '2026-12-04', close_price: 6120 },
      { benchmark_code: 'SP500', trade_date: '2026-12-07', close_price: 5814 },
    ];

    // On Monday 2026-12-07, multi-day range [12-07, 12-07] anchored to Fri 12-04:
    // CSI300: 12-04 -> 12-07 = +1%
    // SP500:  12-03 (< 12-04) -> 12-04 (< 12-07) = +2% (does NOT leak Mon 12-07 US!)
    const multiDay = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['CSI300', 'SP500'],
      startDate: '2026-12-07',
      endDate: '2026-12-07',
    });
    expect(multiDay.benchmarkReturns.CSI300.periodReturnPct).toBeCloseTo(1, 2);
    expect(multiDay.benchmarkReturns.SP500.periodReturnPct).toBeCloseTo(2, 2);

    // Same for 今日 view on Monday 2026-12-07 even if Mon US bar already exists
    const todayView = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['CSI300', 'SP500'],
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      liveToday: {
        date: '2026-12-07',
        totalValueCny: 102000,
        returnPct: 2,
        totalCostCny: 100000,
        realizedPnlCny: 0,
        dailyPnlCny: 2000,
        dailyPnlPct: 2,
      },
    });
    expect(todayView.benchmarkReturns.CSI300.periodReturnPct).toBeCloseTo(1, 2);
    expect(todayView.benchmarkReturns.SP500.periodReturnPct).toBeCloseTo(2, 2);
  });
});

describe('Settled vs Live US quote mode toggle', () => {
  it('switches between settled T-1 US quotes and live __US_LIVE__ shadow quotes cleanly', () => {
    const rawQuotes: MarketQuote[] = [
      { symbol: 'QQQ', market: 'US_ETF', price: 654.41, prev_close: 672.16, change_pct: -2.64, currency: 'USD', is_estimated: false, source: 'tencent_kline_us_aligned' },
      { symbol: '__US_LIVE__:QQQ', market: 'US_ETF', price: 644.16, prev_close: 654.41, change_pct: -1.57, currency: 'USD', is_estimated: false, source: 'tencent_us_live' },
      { symbol: '600519', market: 'CN_STOCK', price: 1500, prev_close: 1480, change_pct: 1.35, currency: 'CNY', is_estimated: false, source: 'eastmoney' },
    ];

    const settled = resolveQuotesForUsMode(rawQuotes, 'settled');
    expect(settled.map((q) => q.symbol).sort()).toEqual(['600519', 'QQQ']);
    expect(settled.find((q) => q.symbol === 'QQQ')?.price).toBeCloseTo(654.41, 2);

    const live = resolveQuotesForUsMode(rawQuotes, 'live');
    expect(live.map((q) => q.symbol).sort()).toEqual(['600519', 'QQQ']);
    expect(live.find((q) => q.symbol === 'QQQ')?.price).toBeCloseTo(644.16, 2);
    expect(live.find((q) => q.symbol === 'QQQ')?.prev_close).toBeCloseTo(654.41, 2);
  });

  it('uses latest US benchmark bar in live mode vs T-1 US bar in settled mode', () => {
    const snapshots: PortfolioSnapshot[] = [
      { snapshot_date: '2026-12-04', scope: 'all', total_value_cny: 100000, total_cost_cny: 100000, total_pnl_cny: 0, daily_pnl_cny: 0, return_pct: 0, unit_nav: 1.0 },
    ];
    const benchmarks: BenchmarkPoint[] = [
      { benchmark_code: 'SP500', trade_date: '2026-12-03', close_price: 6000 },
      { benchmark_code: 'SP500', trade_date: '2026-12-04', close_price: 6120 }, // Fri +2%
      { benchmark_code: 'SP500', trade_date: '2026-12-07', close_price: 5814 }, // Mon -5%
    ];

    const liveToday = {
      date: '2026-12-07',
      totalValueCny: 98000,
      returnPct: -2,
      totalCostCny: 100000,
      realizedPnlCny: 0,
      dailyPnlCny: -2000,
      dailyPnlPct: -2,
    };

    const settledComp = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['SP500'],
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      usQuoteMode: 'settled',
      liveToday,
    });
    expect(settledComp.benchmarkReturns.SP500.periodReturnPct).toBeCloseTo(2, 2);

    const liveComp = buildComparisonSeries({
      snapshots,
      benchmarks,
      scope: 'all',
      selectedBenchmarks: ['SP500'],
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      usQuoteMode: 'live',
      liveToday,
    });
    expect(liveComp.benchmarkReturns.SP500.periodReturnPct).toBeCloseTo(-5, 2);
  });
});

describe('Platform-level investment summary for 全部平台 view', () => {
  it('aggregates total investment metrics per platform and strictly excludes receivables and cash', () => {
    const holdings: Holding[] = [
      {
        id: 'h1',
        owner: 'me',
        platform: 'schwab',
        symbol: 'QQQ',
        name: '纳指100 ETF',
        market: 'US_ETF',
        underlying_class: 'US_EQUITY',
        currency: 'USD',
        shares: 10,
        avg_cost: 400,
        tags: [],
        is_active: true,
      },
      {
        id: 'h2',
        owner: 'me',
        platform: 'schwab',
        symbol: 'GOOGL',
        name: 'Alphabet',
        market: 'US_STOCK',
        underlying_class: 'US_EQUITY',
        currency: 'USD',
        shares: 10,
        avg_cost: 200,
        tags: [],
        is_active: true,
      },
      {
        id: 'h3',
        owner: 'me',
        platform: 'schwab',
        symbol: 'CASH_USD',
        name: '美元现金',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'USD',
        shares: 5000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
      {
        id: 'h4',
        owner: 'me',
        platform: 'other',
        symbol: 'LOAN_ME_001',
        name: '借给朋友周转',
        market: 'FIXED',
        underlying_class: 'OTHER',
        currency: 'CNY',
        shares: 80000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['债权', 'receivable'],
        is_active: true,
      },
      {
        id: 'h5',
        owner: 'partner',
        platform: 'alipay',
        symbol: '004103',
        name: '稳悦债券C',
        market: 'FIXED',
        underlying_class: 'BOND_FIXED',
        currency: 'CNY',
        shares: 10000,
        avg_cost: 1.15,
        tags: [],
        is_active: true,
      },
    ];
    const quotes: MarketQuote[] = [
      { symbol: 'QQQ', market: 'US_ETF', price: 450, prev_close: 440, change_pct: 2.27, currency: 'USD', is_estimated: false, source: 'tencent_us_aligned' },
      { symbol: 'GOOGL', market: 'US_STOCK', price: 210, prev_close: 200, change_pct: 5.0, currency: 'USD', is_estimated: false, source: 'tencent_us_aligned' },
      { symbol: '004103', market: 'FIXED', price: 1.2, prev_close: 1.19, change_pct: 0.84, currency: 'CNY', is_estimated: false, source: 'eastmoney_fundmob' },
    ];
    const fxRates: FxRate[] = [
      { pair: 'CNY_CNY', rate: 1 },
      { pair: 'USD_CNY', rate: 7.0 },
    ];
    const txs: Transaction[] = [
      {
        id: 'tx-closed',
        owner: 'me',
        platform: 'schwab',
        symbol: 'NVDS',
        name: 'NVDS',
        tx_type: 'sell',
        tx_date: '2026-12-01',
        shares: 100,
        price: 12,
        fee: 0,
        currency: 'USD',
        realized_pnl_cny: 1400,
      },
    ];

    const enriched = enrichHoldings(holdings, quotes, fxRates, 'all');
    const summaries = buildPlatformInvestmentSummaries({
      enrichedHoldings: enriched,
      allRawHoldings: holdings,
      quotes,
      fxRates,
      transactions: txs,
      scope: 'all',
      todayDate: '2026-12-10',
    });

    // Only schwab and alipay should appear; 'other' (receivable) and CASH_USD must be excluded!
    expect(summaries.map((s) => s.platform)).toEqual(['schwab', 'alipay']);

    const schwab = summaries.find((s) => s.platform === 'schwab')!;
    expect(schwab.holdingCount).toBe(2);
    expect(schwab.closedCount).toBe(1);
    // QQQ: 10*450*7 = 31500, GOOGL: 10*210*7 = 14700 -> 46200 (excludes 5000 USD cash)
    expect(schwab.marketValueCny).toBeCloseTo(46200, 2);
    // Cost: (4000 + 2000) * 7 = 42000
    expect(schwab.costBasisCny).toBeCloseTo(42000, 2);
    // Daily PnL: (10*10 + 10*10) * 7 = 1400
    expect(schwab.dailyPnlCny).toBeCloseTo(1400, 2);
    // Total PnL: unrealized 4200 + realized 1400 = 5600
    expect(schwab.totalPnlCny).toBeCloseTo(5600, 2);

    const alipay = summaries.find((s) => s.platform === 'alipay')!;
    expect(alipay.holdingCount).toBe(1);
    expect(alipay.marketValueCny).toBeCloseTo(12000, 2);
    expect(alipay.dailyPnlCny).toBeCloseTo(100, 2);
  });

  it('applies 18:00 BJT official fund NAV cutoff and weekend Friday display rule', () => {
    // 2026-12-07 is Monday, 2026-12-10 is Thursday, 2026-12-11 is Friday, 2026-12-12 is Saturday, 2026-12-13 is Sunday
    const monMorning = resolveFundNavDisplayWindow(new Date('2026-12-07T14:00:00+08:00'));
    expect(monMorning.isWeekend).toBe(false);
    expect(monMorning.isEveningOfficialMode).toBe(false);
    expect(monMorning.displayTradingDate).toBe('2026-12-07');
    expect(monMorning.expectedNavDate).toBe('2026-12-04');

    const thuAfternoon = resolveFundNavDisplayWindow(new Date('2026-12-10T14:00:00+08:00'));
    expect(thuAfternoon.isEveningOfficialMode).toBe(false);
    expect(thuAfternoon.displayTradingDate).toBe('2026-12-10');
    expect(thuAfternoon.expectedNavDate).toBe('2026-12-09');

    const thuEvening = resolveFundNavDisplayWindow(new Date('2026-12-10T18:30:00+08:00'));
    expect(thuEvening.isEveningOfficialMode).toBe(true);
    expect(thuEvening.displayTradingDate).toBe('2026-12-10');
    expect(thuEvening.expectedNavDate).toBe('2026-12-10');

    const satMorning = resolveFundNavDisplayWindow(new Date('2026-12-12T10:00:00+08:00'));
    expect(satMorning.isWeekend).toBe(true);
    expect(satMorning.isEveningOfficialMode).toBe(true);
    expect(satMorning.displayTradingDate).toBe('2026-12-11');
    expect(satMorning.expectedNavDate).toBe('2026-12-11');

    const sunNight = resolveFundNavDisplayWindow(new Date('2026-12-13T21:00:00+08:00'));
    expect(sunNight.isWeekend).toBe(true);
    expect(sunNight.displayTradingDate).toBe('2026-12-11');
    expect(sunNight.expectedNavDate).toBe('2026-12-11');

    const fundHoldings: Holding[] = [
      {
        id: 'f-ready',
        owner: 'me',
        platform: 'alipay',
        symbol: '004103',
        name: '已出净值债基',
        market: 'CN_FUND',
        underlying_class: 'BOND_FIXED',
        currency: 'CNY',
        shares: 10000,
        avg_cost: 1.1,
        tags: [],
        is_active: true,
      },
      {
        id: 'f-pending',
        owner: 'me',
        platform: 'gtht',
        symbol: '110011',
        name: '未出净值基金',
        market: 'CN_FUND',
        underlying_class: 'CN_EQUITY',
        currency: 'CNY',
        shares: 10000,
        avg_cost: 2.0,
        tags: [],
        is_active: true,
      },
    ];
    const thuQuotes: MarketQuote[] = [
      {
        symbol: '004103',
        market: 'CN_FUND',
        price: 1.2,
        prev_close: 1.19,
        change_pct: 0.84,
        currency: 'CNY',
        is_estimated: false,
        source: 'eastmoney_fundmob@2026-12-10',
      },
      {
        symbol: '110011',
        market: 'CN_FUND',
        price: 2.1,
        prev_close: 2.05,
        change_pct: 2.44,
        currency: 'CNY',
        is_estimated: false,
        source: 'eastmoney_fundmob@2026-12-09',
      },
    ];
    const fx: FxRate[] = [{ pair: 'CNY_CNY', rate: 1 }];

    // Before 18:00 on Thu: both funds have >= 2026-12-09 NAV, neither is pending
    const before18 = enrichHoldings(fundHoldings, thuQuotes, fx, 'all', new Date('2026-12-10T14:00:00+08:00'));
    const pendingBefore = before18.find((h) => h.symbol === '110011')!;
    expect(pendingBefore.isNavPending).toBe(false);
    expect(pendingBefore.quoteSource).toBe('eastmoney_fundmob');
    expect(pendingBefore.quoteNavDate).toBe('2026-12-09');
    expect(pendingBefore.dailyPnlCny).toBeCloseTo(500, 2);

    // After 18:00 on Thu: 004103 (2026-12-10) shows today's NAV/PnL; 110011 (2026-12-09) is pending (`--`)
    const after18 = enrichHoldings(fundHoldings, thuQuotes, fx, 'all', new Date('2026-12-10T18:30:00+08:00'));
    const readyAfter = after18.find((h) => h.symbol === '004103')!;
    const pendingAfter = after18.find((h) => h.symbol === '110011')!;
    expect(readyAfter.isNavPending).toBe(false);
    expect(readyAfter.dailyPnlCny).toBeCloseTo(100, 2);

    expect(pendingAfter.isNavPending).toBe(true);
    expect(pendingAfter.dailyPnlCny).toBe(0);
    expect(pendingAfter.changePct).toBe(0);
    // Latest known market value & total PnL remain intact
    expect(pendingAfter.marketValueCny).toBeCloseTo(21000, 2);
    expect(pendingAfter.totalPnlCny).toBeCloseTo(1000, 2);

    const summaryAfter18 = summarizePortfolio(after18, [], fx, 'all', thuQuotes, '2026-12-10', fundHoldings);
    expect(summaryAfter18.pendingNavCount).toBe(1);
    expect(summaryAfter18.allInvestedNavPending).toBe(false);
    expect(summaryAfter18.dailyPnlCny).toBeCloseTo(100, 2);

    const platAfter18 = buildPlatformInvestmentSummaries({
      enrichedHoldings: after18,
      allRawHoldings: fundHoldings,
      quotes: thuQuotes,
      fxRates: fx,
      transactions: [],
      scope: 'all',
      todayDate: '2026-12-10',
    });
    const gtht = platAfter18.find((p) => p.platform === 'gtht')!;
    const alipay = platAfter18.find((p) => p.platform === 'alipay')!;
    expect(gtht.allNavPending).toBe(true);
    expect(gtht.pendingNavCount).toBe(1);
    expect(alipay.allNavPending).toBe(false);
    expect(alipay.pendingNavCount).toBe(0);

    // Weekend (Saturday): Friday NAV (2026-12-11) displays normally; older NAV is pending
    const friQuotes: MarketQuote[] = [
      { ...thuQuotes[0], source: 'eastmoney_fundmob@2026-12-11' },
      { ...thuQuotes[1], source: 'eastmoney_fundmob@2026-12-10' },
    ];
    const onSat = enrichHoldings(fundHoldings, friQuotes, fx, 'all', new Date('2026-12-12T11:00:00+08:00'));
    expect(onSat.find((h) => h.symbol === '004103')!.isNavPending).toBe(false);
    expect(onSat.find((h) => h.symbol === '110011')!.isNavPending).toBe(true);
  });

  it('applies T+1 NAV window for US/Global QDII funds (pairs Thu QDII with Fri domestic)', () => {
    const qdiiHoldings: Holding[] = [
      {
        id: 'qdii-nasdaq',
        owner: 'me',
        platform: 'alipay',
        symbol: '019118',
        name: '景顺长城纳斯达克科技ETF联接(QDII)E人民币',
        market: 'CN_FUND',
        underlying_class: 'US_EQUITY',
        currency: 'CNY',
        shares: 1000,
        avg_cost: 2.0,
        tags: [],
        is_active: true,
      },
      {
        id: 'cn-bond',
        owner: 'me',
        platform: 'alipay',
        symbol: '004103',
        name: '中信保诚稳悦债券C',
        market: 'CN_FUND',
        underlying_class: 'BOND_FIXED',
        currency: 'CNY',
        shares: 1000,
        avg_cost: 1.18,
        tags: [],
        is_active: true,
      },
    ];
    const quotes: MarketQuote[] = [
      {
        symbol: '019118',
        market: 'CN_FUND',
        price: 2.4704,
        prev_close: 2.3503,
        change_pct: 5.11,
        currency: 'CNY',
        is_estimated: false,
        source: 'eastmoney_fundmob@2026-12-17',
      },
      {
        symbol: '004103',
        market: 'CN_FUND',
        price: 1.198,
        prev_close: 1.204,
        change_pct: -0.5,
        currency: 'CNY',
        is_estimated: false,
        source: 'eastmoney_fundmob@2026-12-18',
      },
    ];
    const fx: FxRate[] = [{ pair: 'CNY_CNY', rate: 1 }];

    // Saturday 2026-12-19: domestic expects Fri 12-18, QDII expects Thu 12-17 => neither pending!
    const onSat = enrichHoldings(qdiiHoldings, quotes, fx, 'all', new Date('2026-12-19T14:00:00+08:00'));
    const qdiiSat = onSat.find((h) => h.symbol === '019118')!;
    const cnSat = onSat.find((h) => h.symbol === '004103')!;
    expect(qdiiSat.expectedNavDate).toBe('2026-12-17');
    expect(qdiiSat.isNavPending).toBe(false);
    expect(qdiiSat.dailyPnlCny).toBeCloseTo(120.1, 1);
    expect(cnSat.expectedNavDate).toBe('2026-12-18');
    expect(cnSat.isNavPending).toBe(false);

    // Monday 2026-12-21 >= 18:00: QDII expects Fri 12-18, so 12-17 becomes pending with expectedNavDate=2026-12-18
    const onMonEve = enrichHoldings(qdiiHoldings, quotes, fx, 'all', new Date('2026-12-21T19:00:00+08:00'));
    const qdiiMon = onMonEve.find((h) => h.symbol === '019118')!;
    expect(qdiiMon.expectedNavDate).toBe('2026-12-18');
    expect(qdiiMon.isNavPending).toBe(true);
    expect(qdiiMon.dailyPnlCny).toBe(0);
  });

  it('tracks individual housing provident funds in total assets while excluding them from investment return denominators', () => {
    const hList: Holding[] = [
      {
        id: 'eq-1',
        owner: 'me',
        platform: 'gtht',
        symbol: '510300',
        name: '沪深300ETF',
        market: 'CN_ETF',
        underlying_class: 'CN_EQUITY',
        currency: 'CNY',
        shares: 10000,
        avg_cost: 4.0,
        tags: [],
        is_active: true,
      },
      {
        id: 'hpf-me',
        owner: 'me',
        platform: 'other',
        symbol: 'HPF_ME',
        name: '我的公积金',
        market: 'FIXED',
        underlying_class: 'OTHER',
        currency: 'CNY',
        shares: 85000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['公积金', 'provident_fund'],
        is_active: true,
      },
      {
        id: 'hpf-partner',
        owner: 'partner',
        platform: 'other',
        symbol: 'HPF_PARTNER',
        name: '伴侣的公积金',
        market: 'FIXED',
        underlying_class: 'OTHER',
        currency: 'CNY',
        shares: 65000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['公积金', 'provident_fund'],
        is_active: true,
      },
    ];
    const quotes: MarketQuote[] = [
      { symbol: '510300', market: 'CN_ETF', price: 4.4, prev_close: 4.0, change_pct: 10, currency: 'CNY', is_estimated: false, source: 'tencent' },
    ];
    const fx: FxRate[] = [{ pair: 'CNY_CNY', rate: 1 }];

    expect(isProvidentFundHolding(hList[1])).toBe(true);
    expect(isProvidentFundHolding(hList[2])).toBe(true);
    expect(isProvidentFundHolding(hList[0])).toBe(false);

    const enriched = enrichHoldings(hList, quotes, fx, 'all');
    const summary = summarizePortfolio(enriched, [], fx, 'all', quotes, '2026-12-17', hList);
    expect(summary.providentFundValueCny).toBeCloseTo(150000, 2);
    expect(summary.totalValueCny).toBeCloseTo(194000, 2);
    expect(summary.investedValueCny).toBeCloseTo(44000, 2);
    expect(summary.investedCostCny).toBeCloseTo(40000, 2);
    // Daily and total return denominators exclude provident funds (+4000 / 40000 = +10%)
    expect(summary.dailyPnlPct).toBeCloseTo(10, 2);
    expect(summary.totalPnlPct).toBeCloseTo(10, 2);

    const platRows = buildPlatformInvestmentSummaries({
      enrichedHoldings: enriched,
      allRawHoldings: hList,
      quotes,
      fxRates: fx,
      transactions: [],
      scope: 'all',
      todayDate: '2026-12-17',
    });
    expect(platRows.map((r) => r.platform)).toEqual(['gtht']);
  });

  it('deducts US investments from joint cash pool and non-US investments from personal cash pool', () => {
    const fx: FxRate[] = [
      { pair: 'CNY_CNY', rate: 1 },
      { pair: 'USD_CNY', rate: 7.0 },
      { pair: 'HKD_CNY', rate: 0.9 },
    ];
    const cashHoldings: Holding[] = [
      {
        id: 'cash-joint-usd',
        owner: 'joint',
        platform: 'schwab',
        symbol: 'CASH_USD',
        name: '共同美元现金',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'USD',
        shares: 1000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
      {
        id: 'cash-joint-cny',
        owner: 'joint',
        platform: 'other',
        symbol: 'CASH_CNY',
        name: '共同人民币现金',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'CNY',
        shares: 20000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
      {
        id: 'cash-me-broker',
        owner: 'me',
        platform: 'chuancai',
        symbol: 'CASH_CNY',
        name: '川财可用资金',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'CNY',
        shares: 3000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
      {
        id: 'cash-me-bank',
        owner: 'me',
        platform: 'other',
        symbol: 'CASH_CNY',
        name: '我的银行卡现金',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'CNY',
        shares: 10000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
      {
        id: 'cash-partner-bank',
        owner: 'partner',
        platform: 'other',
        symbol: 'CASH_CNY',
        name: '伴侣现金',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'CNY',
        shares: 5000,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
    ];

    // 1. Even when owner='me' buys a US ETF on Schwab, it MUST deduct from 'joint' cash pool
    //    (first $1,000 USD in Schwab, then remaining $500 = ¥3,500 from joint CNY cash)
    const usBuyTarget = {
      owner: 'me' as const,
      platform: 'schwab' as const,
      symbol: 'QQQ',
      market: 'US_ETF' as const,
      underlying_class: 'US_EQUITY' as const,
      currency: 'USD' as const,
      tags: [],
    };
    expect(resolveInvestmentCashPoolOwner(usBuyTarget)).toBe('joint');
    const usPlan = planCashPoolDeduction({
      allHoldings: cashHoldings,
      targetHolding: usBuyTarget,
      amountNative: 1500,
      fxRates: fx,
    });
    expect(usPlan.poolOwner).toBe('joint');
    expect(usPlan.shortfallCny).toBe(0);
    expect(usPlan.totalDeductedCny).toBeCloseTo(10500, 2);
    expect(usPlan.adjustments).toHaveLength(2);
    expect(usPlan.adjustments[0].holding.id).toBe('cash-joint-usd');
    expect(usPlan.adjustments[0].nextShares).toBe(0);
    expect(usPlan.adjustments[1].holding.id).toBe('cash-joint-cny');
    expect(usPlan.adjustments[1].deductedNative).toBeCloseTo(3500, 2);
    expect(usPlan.adjustments[1].nextShares).toBeCloseTo(16500, 2);

    // 2. Domestic A-share buy by 'me' on 'chuancai' deducts from 'me' personal cash
    //    (first ¥3,000 on chuancai, then remaining ¥4,000 from 'me' bank cash; never touches joint or partner!)
    const cnBuyTarget = {
      owner: 'me' as const,
      platform: 'chuancai' as const,
      symbol: '510300',
      market: 'CN_ETF' as const,
      underlying_class: 'CN_EQUITY' as const,
      currency: 'CNY' as const,
      tags: [],
    };
    expect(resolveInvestmentCashPoolOwner(cnBuyTarget)).toBe('me');
    const cnPlan = planCashPoolDeduction({
      allHoldings: cashHoldings,
      targetHolding: cnBuyTarget,
      amountNative: 7000,
      fxRates: fx,
    });
    expect(cnPlan.poolOwner).toBe('me');
    expect(cnPlan.shortfallCny).toBe(0);
    expect(cnPlan.adjustments.map((a) => [a.holding.id, a.nextShares])).toEqual([
      ['cash-me-broker', 0],
      ['cash-me-bank', 6000],
    ]);

    // 3. Partner buying domestic QDII US-equity CNY fund on Alipay deducts from 'partner' personal cash
    //    and clamps cleanly at 0 when exceeding balance
    const partnerQdii = {
      owner: 'partner' as const,
      platform: 'alipay' as const,
      symbol: '006479',
      market: 'CN_FUND' as const,
      underlying_class: 'US_EQUITY' as const,
      currency: 'CNY' as const,
      tags: [],
    };
    expect(resolveInvestmentCashPoolOwner(partnerQdii)).toBe('partner');
    const partnerPlan = planCashPoolDeduction({
      allHoldings: cashHoldings,
      targetHolding: partnerQdii,
      amountNative: 8000,
      fxRates: fx,
    });
    expect(partnerPlan.poolOwner).toBe('partner');
    expect(partnerPlan.totalDeductedCny).toBeCloseTo(5000, 2);
    expect(partnerPlan.shortfallCny).toBeCloseTo(3000, 2);
    expect(partnerPlan.adjustments[0].nextShares).toBe(0);

    // 4. Optional sell credit routes US proceeds back to joint USD cash
    const creditPlan = planCashPoolCredit({
      allHoldings: cashHoldings,
      targetHolding: usBuyTarget,
      amountNative: 250,
      fxRates: fx,
    });
    expect(creditPlan?.status).toBe('matched');
    expect(creditPlan?.poolOwner).toBe('joint');
    expect(creditPlan?.existingHolding?.id).toBe('cash-joint-usd');
    expect(creditPlan?.nextShares).toBe(1250);
  });

  it('strictly isolates accounts and never treats money market funds (U50001) or term deposits as pure cash', () => {
    const fx: FxRate[] = [
      { pair: 'USD_CNY', rate: 6.7 },
      { pair: 'HKD_CNY', rate: 0.856 },
    ];
    const u50001: Holding = {
      id: 'h-u50001',
      owner: 'partner',
      platform: 'hsbc_hk',
      symbol: 'U50001',
      name: '汇丰环球货币基金 - 港元',
      market: 'CASH',
      underlying_class: 'CASH',
      currency: 'HKD',
      shares: 213.7527,
      avg_cost: 11.5867,
      manual_price: 11.6385,
      tags: ['现金储备'],
      is_active: true,
    };
    const hkdTd: Holding = {
      id: 'h-td',
      owner: 'partner',
      platform: 'hsbc_hk',
      symbol: 'HKD_TD',
      name: '港元定期存款',
      market: 'CASH',
      underlying_class: 'CASH',
      currency: 'HKD',
      shares: 5000,
      avg_cost: 1,
      manual_price: 1,
      tags: ['现金储备'],
      is_active: true,
    };
    const hsbcCashHkd: Holding = {
      id: 'h-hsbc-cash-hkd',
      owner: 'partner',
      platform: 'hsbc_hk',
      symbol: 'CASH_HKD',
      name: '汇丰现金 (HKD)',
      market: 'CASH',
      underlying_class: 'CASH',
      currency: 'HKD',
      shares: 10314.51,
      avg_cost: 1,
      manual_price: 1,
      tags: ['现金储备'],
      is_active: true,
    };
    const gthtCashCny: Holding = {
      id: 'h-gtht-cash-cny',
      owner: 'partner',
      platform: 'gtht',
      symbol: 'CASH_CNY',
      name: '国泰海通现金 (CNY)',
      market: 'CASH',
      underlying_class: 'CASH',
      currency: 'CNY',
      shares: 9530.14,
      avg_cost: 1,
      manual_price: 1,
      tags: ['现金储备'],
      is_active: true,
    };
    const minimaxHolding: Holding = {
      id: 'h-minimax',
      owner: 'partner',
      platform: 'gtht',
      symbol: 'HK0100',
      name: 'MINIMAX-W',
      market: 'HK_STOCK',
      underlying_class: 'HK_EQUITY',
      currency: 'HKD',
      shares: 20,
      avg_cost: 239.0,
      manual_price: 254.4,
      tags: [],
      is_active: true,
    };

    const quotes: MarketQuote[] = [
      {
        symbol: 'U50001',
        market: 'CASH',
        name: '汇丰环球货币基金 - 港元',
        price: 11.6385,
        prev_close: 11.638,
        change_pct: 0.004,
        currency: 'HKD',
        is_estimated: false,
        source: 'manual',
      },
      {
        symbol: 'HK0100',
        market: 'HK_STOCK',
        name: 'MINIMAX-W',
        price: 254.4,
        prev_close: 250.0,
        change_pct: 1.76,
        currency: 'HKD',
        is_estimated: false,
        source: 'yahoo',
      },
    ];

    expect(isPureCashBalanceHolding(u50001, quotes)).toBe(false);
    expect(isPureCashBalanceHolding(hkdTd, quotes)).toBe(false);
    expect(isPureCashBalanceHolding(hsbcCashHkd, quotes)).toBe(true);
    expect(isPureCashBalanceHolding(gthtCashCny, quotes)).toBe(true);

    const allHoldings = [u50001, hkdTd, hsbcCashHkd, gthtCashCny, minimaxHolding];

    const sellCredit = planCashPoolCredit({
      allHoldings,
      targetHolding: minimaxHolding,
      amountNative: 5088,
      currency: 'HKD',
      fxRates: fx,
      quotes,
    });
    expect(sellCredit?.status).toBe('missing_cash_account');
    expect(sellCredit?.platform).toBe('gtht');
    expect(sellCredit?.currency).toBe('HKD');
    expect(sellCredit?.existingHolding).toBeUndefined();
    expect(sellCredit?.suggestedAccountName).toContain('HKD');

    const rejectedFund = planCashPoolCredit({
      allHoldings,
      targetHolding: minimaxHolding,
      amountNative: 5088,
      currency: 'HKD',
      fxRates: fx,
      quotes,
      preferredCashHoldingId: u50001.id,
    });
    expect(rejectedFund).toBeNull();

    const rejectedWrongCurrency = planCashPoolCredit({
      allHoldings,
      targetHolding: minimaxHolding,
      amountNative: 5088,
      currency: 'HKD',
      fxRates: fx,
      quotes,
      preferredCashHoldingId: gthtCashCny.id,
    });
    expect(rejectedWrongCurrency).toBeNull();

    const explicitCash = planCashPoolCredit({
      allHoldings,
      targetHolding: minimaxHolding,
      amountNative: 5088,
      currency: 'HKD',
      fxRates: fx,
      quotes,
      preferredCashHoldingId: hsbcCashHkd.id,
    });
    expect(explicitCash?.status).toBe('matched');
    expect(explicitCash?.existingHolding?.id).toBe(hsbcCashHkd.id);
    expect(explicitCash?.nextShares).toBeCloseTo(15402.51, 2);

    const gthtBuyDeduct = planCashPoolDeduction({
      allHoldings,
      targetHolding: minimaxHolding,
      amountNative: 5088,
      currency: 'HKD',
      fxRates: fx,
      quotes,
    });
    expect(gthtBuyDeduct.adjustments.every((adj) => adj.holding.platform === 'gtht')).toBe(true);
    expect(gthtBuyDeduct.adjustments.some((adj) => adj.holding.id === u50001.id)).toBe(false);
    expect(gthtBuyDeduct.adjustments.some((adj) => adj.holding.id === hsbcCashHkd.id)).toBe(false);

    const validPostHoldings: Holding[] = [
      u50001,
      hkdTd,
      hsbcCashHkd,
      gthtCashCny,
      { ...minimaxHolding, shares: 0, is_active: false },
      {
        id: 'h-gtht-cash-hkd-new',
        owner: 'partner',
        platform: 'gtht',
        symbol: 'CASH_HKD',
        name: '国泰海通现金 (HKD)',
        market: 'CASH',
        underlying_class: 'CASH',
        currency: 'HKD',
        shares: 5088,
        avg_cost: 1,
        manual_price: 1,
        tags: ['现金储备'],
        is_active: true,
      },
    ];
    const okCheck = validateTradeAssetConservation({
      txType: 'sell',
      targetHolding: minimaxHolding,
      tradeShares: 20,
      tradePrice: 254.4,
      tradeFee: 0,
      preHoldings: allHoldings,
      postHoldings: validPostHoldings,
      quotes,
      fxRates: fx,
    });
    expect(okCheck.ok).toBe(true);
    expect(okCheck.discrepancyCny).toBeLessThan(1);

    const corruptedPostHoldings: Holding[] = [
      { ...u50001, shares: 5301.75 },
      hkdTd,
      hsbcCashHkd,
      gthtCashCny,
      { ...minimaxHolding, shares: 0, is_active: false },
    ];
    const blockedCheck = validateTradeAssetConservation({
      txType: 'sell',
      targetHolding: minimaxHolding,
      tradeShares: 20,
      tradePrice: 254.4,
      tradeFee: 0,
      preHoldings: allHoldings,
      postHoldings: corruptedPostHoldings,
      quotes,
      fxRates: fx,
    });
    expect(blockedCheck.ok).toBe(false);
    expect(blockedCheck.discrepancyCny).toBeGreaterThan(45000);
    expect(blockedCheck.reason).toContain('资产守恒校验未通过');
  });
});

describe('computeTransactionRollback', () => {
  const fx = [{ pair: 'USD_CNY', rate: 7.2 }, { pair: 'HKD_CNY', rate: 0.92 }];

  it('restores normal sell shares and reactivates liquidated holding', () => {
    const holding = {
      id: 'h-bond',
      owner: 'me' as const,
      platform: 'alipay' as const,
      symbol: '004103',
      name: '中信保诚稳悦债券C',
      market: 'CN_FUND' as const,
      underlying_class: 'BOND_FIXED' as const,
      currency: 'CNY' as const,
      shares: 38368.96,
      avg_cost: 1.18,
      tags: [],
      is_active: true,
    };
    const tx = {
      id: 'tx-1',
      holding_id: 'h-bond',
      owner: 'me' as const,
      platform: 'alipay' as const,
      symbol: '004103',
      name: '中信保诚稳悦债券C',
      tx_type: 'sell' as const,
      tx_date: '2026-12-16',
      shares: 38343.22,
      price: 1.2017,
      fee: 0,
      currency: 'CNY' as const,
      realized_pnl_cny: 832.05,
    };

    const plan = computeTransactionRollback(tx, holding, fx);
    expect(plan.inferredFromPnl).toBe(false);
    expect(plan.restoredShares).toBeCloseTo(76712.18, 2);
    expect(plan.restoredAvgCost).toBeCloseTo(1.18, 4);
    expect(plan.restoredIsActive).toBe(true);
    expect(plan.cashPoolDirection).toBe('deduct_from_cash');
  });

  it('detects clamped oversell on 005947 and infers original shares from realized_pnl_cny', () => {
    const holding = {
      id: 'h-005947',
      owner: 'me' as const,
      platform: 'alipay' as const,
      symbol: '005947',
      name: '德邦民裕进取量化精选灵活配置混合A',
      market: 'CN_FUND' as const,
      underlying_class: 'CN_EQUITY' as const,
      currency: 'CNY' as const,
      shares: 0,
      avg_cost: 1.3957,
      tags: [],
      is_active: false,
    };
    const tx = {
      id: 'tx-wrong',
      holding_id: 'h-005947',
      owner: 'me' as const,
      platform: 'alipay' as const,
      symbol: '005947',
      name: '德邦民裕进取量化精选灵活配置混合A',
      tx_type: 'sell' as const,
      tx_date: '2026-12-16',
      shares: 38343.22,
      price: 1.4198,
      fee: 0,
      currency: 'CNY' as const,
      realized_pnl_cny: 863.37,
    };

    const plan = computeTransactionRollback(tx, holding, fx);
    expect(plan.inferredFromPnl).toBe(true);
    expect(plan.restoredShares).toBeCloseTo(35824.48, 1);
    expect(plan.restoredIsActive).toBe(true);
    expect(plan.warning).toBeTruthy();
  });

  it('reverses buy weighted average cost and plans cash pool refund', () => {
    // Before buy: 100 shares @ 10; bought 50 shares @ 13 + fee 5 => 150 shares @ (1000+655)/150 = 11.033333
    const holding = {
      id: 'h-us',
      owner: 'me' as const,
      platform: 'schwab' as const,
      symbol: 'QQQ',
      name: '纳指100ETF',
      market: 'US_ETF' as const,
      underlying_class: 'US_EQUITY' as const,
      currency: 'USD' as const,
      shares: 150,
      avg_cost: 1655 / 150,
      tags: [],
      is_active: true,
    };
    const tx = {
      id: 'tx-buy',
      holding_id: 'h-us',
      owner: 'me' as const,
      platform: 'schwab' as const,
      symbol: 'QQQ',
      name: '纳指100ETF',
      tx_type: 'buy' as const,
      tx_date: '2026-12-16',
      shares: 50,
      price: 13,
      fee: 5,
      currency: 'USD' as const,
    };

    const plan = computeTransactionRollback(tx, holding, fx);
    expect(plan.restoredShares).toBeCloseTo(100, 4);
    expect(plan.restoredAvgCost).toBeCloseTo(10, 4);
    expect(plan.cashPoolDirection).toBe('refund_to_cash');
    expect(plan.cashPoolOwner).toBe('joint');
    expect(plan.cashPoolAmountNative).toBeCloseTo(655, 2);
  });

  it('preserves shares and avg_cost when rolling back a dividend transaction', () => {
    const holding = {
      id: 'h-etf',
      owner: 'me' as const,
      platform: 'chuancai' as const,
      symbol: '510300',
      name: '沪深300ETF',
      market: 'CN_ETF' as const,
      underlying_class: 'CN_EQUITY' as const,
      currency: 'CNY' as const,
      shares: 1000,
      avg_cost: 3.8,
      tags: [],
      is_active: true,
    };
    const tx = {
      id: 'tx-div',
      holding_id: 'h-etf',
      owner: 'me' as const,
      platform: 'chuancai' as const,
      symbol: '510300',
      name: '沪深300ETF',
      tx_type: 'dividend' as const,
      tx_date: '2026-12-16',
      shares: 1,
      price: 200,
      fee: 0,
      currency: 'CNY' as const,
      realized_pnl_cny: 200,
    };

    const plan = computeTransactionRollback(tx, holding, fx);
    expect(plan.restoredShares).toBe(1000);
    expect(plan.restoredAvgCost).toBe(3.8);
    expect(plan.cashPoolDirection).toBe('none');
  });

  it('keeps monthly/weekly pure profit and return immune to avg_cost edits or importing old holdings with prior floating loss', () => {
    const snapshots: PortfolioSnapshot[] = [
      {
        snapshot_date: '2026-12-07',
        scope: 'all',
        total_value_cny: 300000,
        total_cost_cny: 295000,
        total_pnl_cny: 5000,
        daily_pnl_cny: 1000,
        return_pct: 1.69,
        unit_nav: 1.016949,
      },
      {
        // Day 2: user edited historical avg_cost / imported old holding carrying -6,191 prior floating loss,
        // while actual market gain on Day 2 was +1,558.71
        snapshot_date: '2026-12-08',
        scope: 'all',
        total_value_cny: 350000,
        total_cost_cny: 349632.83,
        total_pnl_cny: 367.17,
        daily_pnl_cny: 1558.71,
        return_pct: 0.1,
        unit_nav: 1.5894,
      },
      {
        snapshot_date: '2026-12-09',
        scope: 'all',
        total_value_cny: 349000,
        total_cost_cny: 349632.83,
        total_pnl_cny: -632.83,
        daily_pnl_cny: -1000,
        return_pct: -0.18,
        unit_nav: 1.5841,
      },
    ];

    const stats = buildComparisonSeries({
      snapshots,
      benchmarks: [],
      scope: 'all',
      selectedBenchmarks: [],
      startDate: '2026-12-01',
      endDate: '2026-12-09',
    });

    // Cumulative pure profit from 12-07 close -> 12-09 is +1558.71 - 1000 = +558.71 (NOT -5632.83!)
    expect(stats.portfolioPeriodProfitCny).toBeCloseTo(558.71, 2);
    expect(stats.portfolioPeriodReturnPct).toBeGreaterThan(0);
  });

  it('computes per-product period return & PnL across today/week/month including closed holdings like SOXS', () => {
    const snapshots: PortfolioSnapshot[] = [
      {
        snapshot_date: '2026-12-17',
        scope: 'all',
        total_value_cny: 100000,
        total_cost_cny: 100000,
        total_pnl_cny: 0,
        daily_pnl_cny: 0,
        return_pct: 0,
        breakdown: {
          by_holding: {
            'joint:schwab:SOXS': {
              symbol: 'SOXS',
              name: 'DIREXION DAILY SEMICONDUCTOR BEAR 3X ETF',
              platform: 'schwab',
              owner: 'joint',
              value_cny: 18000,
              cost_cny: 20000,
              daily_pnl_cny: -2000,
              unrealized_pnl_cny: -2000,
              is_active: true,
            },
          },
        },
      },
      {
        snapshot_date: '2026-12-18',
        scope: 'all',
        total_value_cny: 97000,
        total_cost_cny: 100000,
        total_pnl_cny: -3000,
        daily_pnl_cny: -3000,
        return_pct: -3,
        breakdown: {
          by_holding: {
            'joint:schwab:SOXS': {
              symbol: 'SOXS',
              name: 'DIREXION DAILY SEMICONDUCTOR BEAR 3X ETF',
              platform: 'schwab',
              owner: 'joint',
              value_cny: 14500,
              cost_cny: 20000,
              daily_pnl_cny: -3500,
              unrealized_pnl_cny: -5500,
              is_active: true,
            },
            'me:chuancai:515170': {
              symbol: '515170',
              name: '食品饮料ETF华夏',
              platform: 'chuancai',
              owner: 'me',
              value_cny: 10500,
              cost_cny: 10000,
              daily_pnl_cny: 500,
              unrealized_pnl_cny: 500,
              is_active: true,
            },
          },
        },
      },
      {
        snapshot_date: '2026-12-22',
        scope: 'all',
        total_value_cny: 97300,
        total_cost_cny: 100000,
        total_pnl_cny: -2700,
        daily_pnl_cny: 300,
        return_pct: -2.7,
        breakdown: {
          by_holding: {
            'me:chuancai:515170': {
              symbol: '515170',
              name: '食品饮料ETF华夏',
              platform: 'chuancai',
              owner: 'me',
              value_cny: 10800,
              cost_cny: 10000,
              daily_pnl_cny: 300,
              unrealized_pnl_cny: 800,
              is_active: true,
            },
          },
        },
      },
    ];

    const holdings: Holding[] = [
      {
        id: 'h-soxs',
        owner: 'joint',
        platform: 'schwab',
        symbol: 'SOXS',
        name: 'DIREXION DAILY SEMICONDUCTOR BEAR 3X ETF',
        market: 'US_STOCK',
        underlying_class: 'US_EQUITY',
        currency: 'USD',
        shares: 0,
        avg_cost: 50,
        tags: [],
        is_active: false,
      },
      {
        id: 'h-515170',
        owner: 'me',
        platform: 'chuancai',
        symbol: '515170',
        name: '食品饮料ETF华夏',
        market: 'CN_ETF',
        underlying_class: 'CN_EQUITY',
        currency: 'CNY',
        shares: 20000,
        avg_cost: 0.5,
        tags: [],
        is_active: true,
      },
    ];
    const quotes: MarketQuote[] = [
      { symbol: '515170', market: 'CN_ETF', currency: 'CNY', is_estimated: false, price: 0.54, prev_close: 0.525, updated_at: '2026-12-22T15:00:00Z' },
    ];
    const fxRates: FxRate[] = [
      { pair: 'USD_CNY', rate: 7.0, updated_at: '2026-12-22T15:00:00Z' },
    ];
    const enriched = enrichHoldings(holdings, quotes, fxRates, 'all');

    // Month view (baseline 12-17 -> 12-22): includes closed SOXS (-3500, -19.44%) and active 515170 (+800)
    const monthRes = buildPeriodProductBreakdown({
      snapshots,
      enrichedHoldings: enriched,
      allRawHoldings: holdings,
      quotes,
      fxRates,
      transactions: [],
      scope: 'all',
      startDate: '2026-12-01',
      endDate: '2026-12-22',
      baselineDate: '2026-12-17',
      todayDate: '2026-12-22',
      isTodayOnly: false,
    });
    expect(monthRes.coverage).toBe('exact_snapshots');
    const soxsMonth = monthRes.items.find((x) => x.symbol === 'SOXS');
    const etfMonth = monthRes.items.find((x) => x.symbol === '515170');
    expect(soxsMonth).toBeDefined();
    expect(soxsMonth!.isActive).toBe(false);
    expect(soxsMonth!.periodPnlCny).toBeCloseTo(-3500, 2);
    expect(soxsMonth!.periodReturnPct).toBeCloseTo(-19.44, 1);
    expect(etfMonth!.periodPnlCny).toBeCloseTo(800, 2);

    // Week view (baseline 12-18 -> 12-22): SOXS already liquidated before week started -> excluded; 515170 = +300
    const weekRes = buildPeriodProductBreakdown({
      snapshots,
      enrichedHoldings: enriched,
      allRawHoldings: holdings,
      quotes,
      fxRates,
      transactions: [],
      scope: 'all',
      startDate: '2026-12-21',
      endDate: '2026-12-22',
      baselineDate: '2026-12-18',
      todayDate: '2026-12-22',
      isTodayOnly: false,
    });
    expect(weekRes.items.find((x) => x.symbol === 'SOXS')).toBeUndefined();
    expect(weekRes.items.find((x) => x.symbol === '515170')!.periodPnlCny).toBeCloseTo(300, 2);
  });
});
