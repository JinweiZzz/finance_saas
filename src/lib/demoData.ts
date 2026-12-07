import type {
  AppSettings,
  BenchmarkPoint,
  CashFlow,
  FxRate,
  Holding,
  JournalNote,
  MarketQuote,
  NoteComment,
  PortfolioSnapshot,
  Transaction,
} from '../types';

export const DEMO_SETTINGS: AppSettings = {
  id: 1,
  me_label: '成员A',
  partner_label: '成员B',
  joint_label: '共同账户',
  base_currency: 'CNY',
};

export const DEMO_FX_RATES: FxRate[] = [
  { pair: 'CNY_CNY', rate: 1, source: 'fixed', updated_at: new Date().toISOString() },
  { pair: 'USD_CNY', rate: 7.24, source: 'demo', updated_at: new Date().toISOString() },
  { pair: 'HKD_CNY', rate: 0.93, source: 'demo', updated_at: new Date().toISOString() },
];

export const DEMO_HOLDINGS: Holding[] = [
  {
    id: 'demo-1',
    owner: 'me',
    platform: 'schwab',
    symbol: 'QQQ',
    name: 'Invesco QQQ Trust (纳指100)',
    market: 'US_ETF',
    underlying_class: 'US_EQUITY',
    currency: 'USD',
    shares: 30,
    avg_cost: 465,
    quote_symbol: 'QQQ',
    tags: ['美股核心'],
    notes: 'Charles Schwab 长期底仓',
    is_active: true,
  },
  {
    id: 'demo-2',
    owner: 'me',
    platform: 'chuancai',
    symbol: '510300',
    name: '沪深300ETF',
    market: 'CN_ETF',
    underlying_class: 'CN_EQUITY',
    currency: 'CNY',
    shares: 15000,
    avg_cost: 3.72,
    quote_symbol: '510300',
    tags: ['A股底仓'],
    notes: '川财证券场内持有',
    is_active: true,
  },
  {
    id: 'demo-3',
    owner: 'partner',
    platform: 'gtht',
    symbol: '600519',
    name: '贵州茅台',
    market: 'CN_STOCK',
    underlying_class: 'CN_EQUITY',
    currency: 'CNY',
    shares: 20,
    avg_cost: 1480,
    quote_symbol: '600519',
    tags: ['核心消费'],
    notes: '国泰海通证券持有',
    is_active: true,
  },
  {
    id: 'demo-4',
    owner: 'joint',
    platform: 'chengqi',
    symbol: 'CHENGQI_500',
    name: '诚奇中证500指增',
    market: 'PRIVATE_FUND',
    underlying_class: 'CN_EQUITY',
    currency: 'CNY',
    shares: 80000,
    avg_cost: 1.0,
    manual_price: 1.165,
    tags: ['量化指增', '私募'],
    notes: '每周更新净值，重点对比中证500超额收益',
    is_active: true,
  },
  {
    id: 'demo-5',
    owner: 'partner',
    platform: 'alipay',
    symbol: '006479',
    name: '广发纳斯达克100联接C',
    market: 'CN_FUND',
    underlying_class: 'US_EQUITY',
    currency: 'CNY',
    shares: 6500,
    avg_cost: 6.45,
    quote_symbol: '006479',
    tags: ['定投', 'QDII'],
    notes: '支付宝每周定投',
    is_active: true,
  },
  {
    id: 'demo-6',
    owner: 'me',
    platform: 'invesco',
    symbol: '260108',
    name: '景顺长城新兴成长混合A',
    market: 'CN_FUND',
    underlying_class: 'CN_EQUITY',
    currency: 'CNY',
    shares: 12000,
    avg_cost: 1.85,
    quote_symbol: '260108',
    tags: ['景顺直销'],
    notes: '景顺基金持有',
    is_active: true,
  },
  {
    id: 'demo-7',
    owner: 'joint',
    platform: 'jd_gold',
    symbol: 'AU9999',
    name: '京东黄金 (积存金/克)',
    market: 'GOLD',
    underlying_class: 'GOLD_COMMODITY',
    currency: 'CNY',
    shares: 60,
    avg_cost: 685,
    quote_symbol: 'AU9999',
    tags: ['避险配置'],
    notes: '按克计价，自动跟踪沪金 Au99.99',
    is_active: true,
  },
  {
    id: 'demo-8',
    owner: 'me',
    platform: 'hsbc_hk',
    symbol: '00700',
    name: '腾讯控股',
    market: 'HK_STOCK',
    underlying_class: 'HK_EQUITY',
    currency: 'HKD',
    shares: 100,
    avg_cost: 320,
    quote_symbol: '00700',
    tags: ['港股互联网'],
    notes: '汇丰香港账户持有',
    is_active: true,
  },
  {
    id: 'demo-9',
    owner: 'me',
    platform: 'other',
    symbol: 'CASH_CNY',
    name: '现金 (CNY)',
    market: 'CASH',
    underlying_class: 'CASH',
    currency: 'CNY',
    shares: 25000,
    avg_cost: 1,
    manual_price: 1,
    quote_symbol: 'CASH_CNY',
    tags: ['现金储备'],
    notes: '银行卡活期 / 货币基金可用现金',
    is_active: true,
  },
  {
    id: 'demo-10',
    owner: 'partner',
    platform: 'other',
    symbol: 'CASH_CNY',
    name: '现金 (CNY)',
    market: 'CASH',
    underlying_class: 'CASH',
    currency: 'CNY',
    shares: 18000,
    avg_cost: 1,
    manual_price: 1,
    quote_symbol: 'CASH_CNY',
    tags: ['现金储备'],
    notes: '活期存款 / 余额宝可用现金',
    is_active: true,
  },
];

export const DEMO_QUOTES: MarketQuote[] = [
  { symbol: 'QQQ', market: 'US_ETF', name: 'QQQ', price: 528.4, prev_close: 521.1, change_pct: 1.4, currency: 'USD', is_estimated: false, source: 'demo', updated_at: new Date().toISOString() },
  { symbol: '510300', market: 'CN_ETF', name: '沪深300ETF', price: 4.06, prev_close: 4.02, change_pct: 1.0, currency: 'CNY', is_estimated: false, source: 'demo', updated_at: new Date().toISOString() },
  { symbol: '600519', market: 'CN_STOCK', name: '贵州茅台', price: 1535, prev_close: 1518, change_pct: 1.12, currency: 'CNY', is_estimated: false, source: 'demo', updated_at: new Date().toISOString() },
  { symbol: '006479', market: 'CN_FUND', name: '广发纳指100C', price: 7.39, prev_close: 7.31, change_pct: 1.09, currency: 'CNY', is_estimated: true, source: 'demo_fundgz', updated_at: new Date().toISOString() },
  { symbol: '260108', market: 'CN_FUND', name: '景顺新兴成长', price: 2.02, prev_close: 1.99, change_pct: 1.51, currency: 'CNY', is_estimated: true, source: 'demo_fundgz', updated_at: new Date().toISOString() },
  { symbol: 'AU9999', market: 'GOLD', name: '沪金 Au99.99', price: 806.32, prev_close: 798.5, change_pct: 0.98, currency: 'CNY', is_estimated: false, source: 'sina_au9999', updated_at: new Date().toISOString() },
  { symbol: '00700', market: 'HK_STOCK', name: '腾讯控股', price: 368.2, prev_close: 362.0, change_pct: 1.71, currency: 'HKD', is_estimated: false, source: 'demo', updated_at: new Date().toISOString() },
];

export function buildDemoSnapshots(): PortfolioSnapshot[] {
  const days = 120;
  const rows: PortfolioSnapshot[] = [];
  const baseAll = 420000;
  const costAll = 395000;
  const now = new Date();

  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    const t = days - i;
    const wave = Math.sin(t * 0.16) * 8500 + Math.cos(t * 0.07) * 5200 + t * 480;
    const total = Math.round((baseAll + wave) * 100) / 100;
    const pnl = Math.round((total - costAll) * 100) / 100;
    const ret = Number(((pnl / costAll) * 100).toFixed(2));
    const navAll = Number((1 + ret / 100).toFixed(6));
    const navMe = Number((1 + (ret * 1.08) / 100).toFixed(6));
    const navPartner = Number((1 + (ret * 0.96) / 100).toFixed(6));
    const navJoint = Number((1 + (ret * 0.92) / 100).toFixed(6));
    rows.push({
      snapshot_date: dateStr,
      scope: 'all',
      total_value_cny: total,
      total_cost_cny: costAll,
      total_pnl_cny: pnl,
      daily_pnl_cny: Math.round(Math.cos(t * 0.3) * 2600 * 100) / 100,
      return_pct: ret,
      unit_nav: navAll,
      net_shares: Number((total / navAll).toFixed(6)),
      net_cashflow_cny: 0,
      realized_pnl_cny: 6850,
      usd_cny_rate: 7.24,
    });
    const meVal = Math.round(total * 0.48 * 100) / 100;
    rows.push({
      snapshot_date: dateStr,
      scope: 'me',
      total_value_cny: meVal,
      total_cost_cny: Math.round(costAll * 0.48 * 100) / 100,
      total_pnl_cny: Math.round(pnl * 0.52 * 100) / 100,
      daily_pnl_cny: Math.round(Math.cos(t * 0.3) * 1300 * 100) / 100,
      return_pct: Number((ret * 1.08).toFixed(2)),
      unit_nav: navMe,
      net_shares: Number((meVal / navMe).toFixed(6)),
      net_cashflow_cny: 0,
      realized_pnl_cny: 6850,
    });
    const partnerVal = Math.round(total * 0.24 * 100) / 100;
    rows.push({
      snapshot_date: dateStr,
      scope: 'partner',
      total_value_cny: partnerVal,
      total_cost_cny: Math.round(costAll * 0.24 * 100) / 100,
      total_pnl_cny: Math.round(pnl * 0.24 * 100) / 100,
      daily_pnl_cny: Math.round(Math.cos(t * 0.3) * 650 * 100) / 100,
      return_pct: Number((ret * 0.96).toFixed(2)),
      unit_nav: navPartner,
      net_shares: Number((partnerVal / navPartner).toFixed(6)),
      net_cashflow_cny: 0,
      realized_pnl_cny: 0,
    });
    const jointVal = Math.round(total * 0.28 * 100) / 100;
    rows.push({
      snapshot_date: dateStr,
      scope: 'joint',
      total_value_cny: jointVal,
      total_cost_cny: Math.round(costAll * 0.28 * 100) / 100,
      total_pnl_cny: Math.round(pnl * 0.24 * 100) / 100,
      daily_pnl_cny: Math.round(Math.cos(t * 0.3) * 650 * 100) / 100,
      return_pct: Number((ret * 0.92).toFixed(2)),
      unit_nav: navJoint,
      net_shares: Number((jointVal / navJoint).toFixed(6)),
      net_cashflow_cny: 0,
      realized_pnl_cny: 0,
    });
  }
  return rows;
}

export function buildDemoBenchmarks(): BenchmarkPoint[] {
  const days = 120;
  const now = new Date();
  const configs = [
    { code: 'CSI300', start: 3820, drift: 0.0005, amp: 0.025, freq: 0.14 },
    { code: 'CSI500', start: 5980, drift: 0.0007, amp: 0.032, freq: 0.17 },
    { code: 'SP500', start: 6750, drift: 0.0008, amp: 0.018, freq: 0.11 },
    { code: 'NDX100', start: 24200, drift: 0.001, amp: 0.026, freq: 0.13 },
    { code: 'HSI', start: 21100, drift: 0.0004, amp: 0.035, freq: 0.19 },
    { code: 'GOLD', start: 6.85, drift: 0.0011, amp: 0.015, freq: 0.09 },
  ];
  const rows: BenchmarkPoint[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    const t = days - i;
    for (const c of configs) {
      const mult = 1 + c.drift * t + Math.sin(t * c.freq) * c.amp;
      rows.push({
        benchmark_code: c.code,
        trade_date: dateStr,
        close_price: Number((c.start * mult).toFixed(4)),
      });
    }
  }
  return rows;
}

export const DEMO_NOTES: JournalNote[] = [
  {
    id: 'note-1',
    title: '诚奇中证500 vs 中证500 指数超额收益跟踪',
    category: 'decision',
    author: 'joint',
    related_symbol: 'CHENGQI_500',
    related_name: '诚奇中证500指增',
    action_type: 'hold',
    thesis: '利用量化多因子在中小盘中获取年化超额收益，同时享受中证500的 Beta 弹性。',
    catalyst: '市场成交额活跃度、小盘风格流动性与量化策略超额环境。',
    exit_rule: '连续两个季度跑输中证500超过 3% 时重新评估管理人策略容量。',
    review_outcome: '定期在看板上勾选「中证500」基准对比，直观观察超额表现。',
    content: '### 维护方式\n- 每周五晚更新一次私募最新净值即可。\n- 总览图表中勾选 **中证500** 即可直接对比组合跑赢大盘多少。',
    tags: ['私募指增', '中证500', '资产配置'],
    is_pinned: true,
    created_at: new Date(Date.now() - 86400000 * 5).toISOString(),
    updated_at: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
];

export const DEMO_COMMENTS: NoteComment[] = [];
export const DEMO_TRANSACTIONS: Transaction[] = [
  {
    id: 'demo-tx-1',
    owner: 'me',
    platform: 'chuancai',
    symbol: '510500',
    name: '中证500ETF',
    tx_type: 'sell',
    tx_date: new Date(Date.now() - 86400000 * 18).toISOString().slice(0, 10),
    shares: 10000,
    price: 6.15,
    fee: 15,
    currency: 'CNY',
    realized_pnl_cny: 6850,
    thesis: '阶段性止盈，换仓至长期核心底仓',
    created_at: new Date(Date.now() - 86400000 * 18).toISOString(),
  },
];
export const DEMO_CASH_FLOWS: CashFlow[] = [];
