import { describe, expect, it } from 'vitest';
import {
  buildComparisonSeries,
  enrichHoldings,
  resolvePresetStartDate,
  summarizePortfolio,
} from './calculations';
import { parseHoldingsCsv } from './parsers';
import type { BenchmarkPoint, FxRate, Holding, MarketQuote, PortfolioSnapshot } from '../types';

describe('portfolio calculations', () => {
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

  it('resolves flexible preset start dates', () => {
    expect(resolvePresetStartDate('ytd', '2026-12-06')).toBe('2026-01-01');
    expect(resolvePresetStartDate('7d', '2026-12-06')).toBe('2026-11-29');
    expect(resolvePresetStartDate('all', '2026-12-06')).toBeNull();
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
