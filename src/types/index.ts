export type OwnerKey = 'me' | 'partner' | 'joint';
export type ScopeKey = 'all' | OwnerKey;

export type PlatformKey =
  | 'chuancai'
  | 'gtht'
  | 'chengqi'
  | 'schwab'
  | 'alipay'
  | 'invesco'
  | 'jd_gold'
  | 'hsbc_hk'
  | 'other';

export type MarketType =
  | 'CN_STOCK'
  | 'CN_ETF'
  | 'CN_FUND'
  | 'PRIVATE_FUND'
  | 'US_STOCK'
  | 'US_ETF'
  | 'HK_STOCK'
  | 'GOLD'
  | 'FIXED'
  | 'CASH';

export type UnderlyingClass =
  | 'CN_EQUITY'
  | 'US_EQUITY'
  | 'HK_EQUITY'
  | 'GLOBAL_EQUITY'
  | 'BOND_FIXED'
  | 'GOLD_COMMODITY'
  | 'CASH'
  | 'OTHER';

export type CurrencyCode = 'CNY' | 'USD' | 'HKD';

export type BenchmarkCode = 'CSI300' | 'CSI500' | 'SP500' | 'NDX100' | 'HSI' | 'GOLD';

export interface BenchmarkPoint {
  benchmark_code: BenchmarkCode | string;
  trade_date: string;
  close_price: number;
}

export interface AppSettings {
  id: number;
  me_label: string;
  partner_label: string;
  joint_label: string;
  base_currency: 'CNY' | 'USD';
  updated_at?: string;
}

export interface Holding {
  id: string;
  account_id?: string | null;
  owner: OwnerKey;
  platform: PlatformKey;
  symbol: string;
  name: string;
  market: MarketType;
  underlying_class: UnderlyingClass;
  currency: CurrencyCode;
  shares: number;
  avg_cost: number;
  manual_price?: number | null;
  quote_symbol?: string;
  external_source?: string;
  broker_account_id?: string | null;
  external_position_key?: string | null;
  source_asof?: string | null;
  tags: string[];
  notes?: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Transaction {
  id: string;
  holding_id?: string | null;
  owner: OwnerKey;
  platform: PlatformKey;
  symbol: string;
  name: string;
  tx_type: 'buy' | 'sell' | 'dividend' | 'deposit' | 'withdraw' | 'adjust';
  tx_date: string;
  shares: number;
  price: number;
  fee: number;
  currency: CurrencyCode;
  realized_pnl_cny?: number;
  thesis?: string;
  broker_account_id?: string | null;
  source?: string;
  external_transaction_id?: string | null;
  external_leg_id?: string | null;
  settlement_date?: string | null;
  cost_basis_status?: string;
  created_at?: string;
}

export interface CashFlow {
  id: string;
  owner: OwnerKey;
  platform: PlatformKey;
  flow_type: 'deposit' | 'withdraw';
  flow_date: string;
  amount: number;
  currency: CurrencyCode;
  amount_cny: number;
  note?: string;
  broker_account_id?: string | null;
  source?: string;
  is_internal_transfer?: boolean;
  created_at?: string;
}

export type BrokerConnectionStatus =
  | 'not_configured'
  | 'ready_for_auth'
  | 'connected'
  | 'authorization_required'
  | 'paused'
  | 'error';

export interface BrokerConnection {
  id: string;
  owner: OwnerKey;
  broker: 'schwab';
  connection_label: string;
  status: BrokerConnectionStatus;
  sync_enabled: boolean;
  reconcile_tolerance_usd: number;
  cash_tolerance_usd: number;
  last_authorized_at?: string | null;
  refresh_expires_at?: string | null;
  last_successful_sync_at?: string | null;
  last_attempt_at?: string | null;
  last_error_category?: string;
  last_error_summary?: string;
  updated_at?: string;
}

export interface BrokerAccount {
  id: string;
  connection_id: string;
  broker: 'schwab';
  masked_account_number: string;
  display_name: string;
  owner: OwnerKey;
  platform: PlatformKey;
  currency: CurrencyCode;
  account_type: string;
  is_enabled: boolean;
  sync_cursor_date?: string | null;
  last_successful_sync_at?: string | null;
  last_reconcile_status: 'pending' | 'dry_run_pass' | 'reconciled' | 'reconcile_failed' | 'needs_review';
}

export interface BrokerAccountSnapshot {
  id: string;
  broker_account_id: string;
  sync_run_id?: string | null;
  source_asof: string;
  fetched_at: string;
  currency: CurrencyCode;
  cash_balance_usd: number;
  settled_cash_usd?: number | null;
  unsettled_cash_usd?: number | null;
  cash_sweep_usd?: number | null;
  buying_power_usd?: number | null;
  margin_debt_usd: number;
  securities_value_usd: number;
  liquidation_value_usd: number;
  board_value_usd: number;
  reconcile_diff_usd: number;
  reconcile_status: 'pending' | 'dry_run_pass' | 'reconciled' | 'reconcile_failed' | 'needs_review';
  positions_complete: boolean;
  is_published: boolean;
  notes?: string;
}

export interface BrokerSyncRun {
  id: string;
  connection_id?: string | null;
  broker_account_id?: string | null;
  trigger_source: string;
  sync_scope: string;
  status: string;
  positions_fetched: number;
  activities_fetched: number;
  transactions_imported: number;
  transactions_matched_manual: number;
  reconciliation_pending_count: number;
  reconcile_diff_usd: number;
  error_category?: string;
  error_summary?: string;
  duration_ms: number;
  started_at: string;
  finished_at?: string | null;
}

export interface BrokerReconciliationItem {
  id: string;
  broker_account_id: string;
  sync_run_id?: string | null;
  item_type: string;
  external_activity_id?: string | null;
  local_tx_id?: string | null;
  symbol: string;
  trade_date?: string | null;
  summary: string;
  resolution_status: 'pending' | 'resolved' | 'ignored';
  created_at: string;
}

export type TradingExecutionMode = 'PAPER' | 'LIVE_CONFIRM' | 'LIVE_AUTO';
export type TradingOrderSide = 'BUY' | 'SELL';
export type TradingTriggerDirection = 'CROSS_BELOW' | 'CROSS_ABOVE';
export type TradingOrderStatus =
  | 'CREATED'
  | 'RESERVED'
  | 'SUBMITTING'
  | 'ACCEPTED'
  | 'WORKING'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'UNKNOWN';

export interface MarketQuote {
  symbol: string;
  market: MarketType | string;
  name?: string;
  price: number;
  prev_close?: number | null;
  change_pct?: number | null;
  currency: CurrencyCode | string;
  is_estimated: boolean;
  source?: string;
  quote_time?: string;
  updated_at?: string;
}

export interface FxRate {
  pair: string;
  rate: number;
  source?: string;
  updated_at?: string;
}

export interface SnapshotHoldingAttribution {
  symbol: string;
  name: string;
  platform: PlatformKey;
  owner: OwnerKey;
  value_cny: number;
  cost_cny: number;
  daily_pnl_cny: number;
  unrealized_pnl_cny: number;
  realized_pnl_cny?: number;
  is_active: boolean;
}

export interface PortfolioSnapshot {
  snapshot_date: string;
  scope: ScopeKey;
  total_value_cny: number;
  total_cost_cny: number;
  total_pnl_cny: number;
  daily_pnl_cny: number;
  return_pct: number;
  unit_nav?: number | null;
  net_shares?: number | null;
  net_cashflow_cny?: number | null;
  realized_pnl_cny?: number | null;
  usd_cny_rate?: number;
  breakdown?: {
    by_platform?: Record<string, number>;
    by_underlying?: Record<string, number>;
    invested_value_cny?: number;
    invested_cost_cny?: number;
    manual_nav_prices?: Record<string, number>;
    by_holding?: Record<string, SnapshotHoldingAttribution>;
  };
}

export type NoteCategory = 'decision' | 'learning' | 'review' | 'watchlist';

export interface JournalNote {
  id: string;
  title: string;
  category: NoteCategory;
  author: OwnerKey;
  related_symbol?: string;
  related_name?: string;
  action_type?: '' | 'buy' | 'sell' | 'hold' | 'watch';
  thesis?: string;
  catalyst?: string;
  exit_rule?: string;
  review_outcome?: string;
  content: string;
  tags: string[];
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface NoteComment {
  id: string;
  note_id: string;
  author: 'me' | 'partner';
  author_email?: string;
  content: string;
  created_at: string;
}

export interface EnrichedHolding extends Holding {
  livePrice: number;
  prevClose: number;
  changePct: number;
  isEstimated: boolean;
  quoteSource: string;
  quoteNavDate?: string;
  expectedNavDate?: string;
  isNavPending?: boolean;
  quoteUpdatedAt?: string;
  fxRateToCny: number;
  marketValueNative: number;
  costBasisNative: number;
  marketValueCny: number;
  costBasisCny: number;
  totalPnlCny: number;
  totalPnlPct: number;
  dailyPnlCny: number;
  weightPct: number;
}

export type UsQuoteMode = 'settled' | 'live';

export interface LocalPreferences {
  colorScheme: 'cn' | 'us';
  hideAmounts: boolean;
  usQuoteMode?: UsQuoteMode;
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
  syncRepo: string;
  syncWorkflow: string;
  syncToken: string;
}

export const PLATFORM_META: Record<
  PlatformKey,
  { label: string; short: string; group: string; color: string; defaultMarket: MarketType; defaultCurrency: CurrencyCode }
> = {
  chuancai: {
    label: '川财证券',
    short: '川财证券',
    group: '券商与私募',
    color: '#e11d48',
    defaultMarket: 'CN_STOCK',
    defaultCurrency: 'CNY',
  },
  gtht: {
    label: '国泰海通证券',
    short: '国泰海通',
    group: '券商与私募',
    color: '#dc2626',
    defaultMarket: 'CN_STOCK',
    defaultCurrency: 'CNY',
  },
  chengqi: {
    label: '诚奇中证500',
    short: '诚奇500',
    group: '券商与私募',
    color: '#7c3aed',
    defaultMarket: 'PRIVATE_FUND',
    defaultCurrency: 'CNY',
  },
  schwab: {
    label: '美股 Charles Schwab',
    short: 'Schwab',
    group: '券商与私募',
    color: '#2563eb',
    defaultMarket: 'US_ETF',
    defaultCurrency: 'USD',
  },
  alipay: {
    label: '支付宝',
    short: '支付宝',
    group: '基金平台',
    color: '#0ea5e9',
    defaultMarket: 'CN_FUND',
    defaultCurrency: 'CNY',
  },
  invesco: {
    label: '景顺基金',
    short: '景顺基金',
    group: '基金平台',
    color: '#0284c7',
    defaultMarket: 'CN_FUND',
    defaultCurrency: 'CNY',
  },
  jd_gold: {
    label: '京东黄金',
    short: '京东黄金',
    group: '黄金',
    color: '#d97706',
    defaultMarket: 'GOLD',
    defaultCurrency: 'CNY',
  },
  hsbc_hk: {
    label: '汇丰香港',
    short: '汇丰香港',
    group: '境外银行',
    color: '#0f766e',
    defaultMarket: 'HK_STOCK',
    defaultCurrency: 'HKD',
  },
  other: {
    label: '其他平台',
    short: '其他',
    group: '其他',
    color: '#64748b',
    defaultMarket: 'CASH',
    defaultCurrency: 'CNY',
  },
};

export const PLATFORM_ORDER: PlatformKey[] = [
  'chuancai',
  'gtht',
  'chengqi',
  'schwab',
  'alipay',
  'invesco',
  'jd_gold',
  'hsbc_hk',
  'other',
];

export const MARKET_META: Record<MarketType, { label: string; defaultCurrency: CurrencyCode; defaultUnderlying: UnderlyingClass }> = {
  CN_STOCK: { label: 'A股股票', defaultCurrency: 'CNY', defaultUnderlying: 'CN_EQUITY' },
  CN_ETF: { label: 'A股场内ETF', defaultCurrency: 'CNY', defaultUnderlying: 'CN_EQUITY' },
  CN_FUND: { label: '场外公募基金 (支付宝/景顺)', defaultCurrency: 'CNY', defaultUnderlying: 'CN_EQUITY' },
  PRIVATE_FUND: { label: '私募基金 (如诚奇中证500)', defaultCurrency: 'CNY', defaultUnderlying: 'CN_EQUITY' },
  US_STOCK: { label: '美股股票', defaultCurrency: 'USD', defaultUnderlying: 'US_EQUITY' },
  US_ETF: { label: '美股ETF', defaultCurrency: 'USD', defaultUnderlying: 'US_EQUITY' },
  HK_STOCK: { label: '港股 (汇丰香港等)', defaultCurrency: 'HKD', defaultUnderlying: 'HK_EQUITY' },
  GOLD: { label: '黄金 / 积存金 (元/克)', defaultCurrency: 'CNY', defaultUnderlying: 'GOLD_COMMODITY' },
  FIXED: { label: '固收 / 定期理财', defaultCurrency: 'CNY', defaultUnderlying: 'BOND_FIXED' },
  CASH: { label: '现金 / 货币基金', defaultCurrency: 'CNY', defaultUnderlying: 'CASH' },
};

export const UNDERLYING_META: Record<UnderlyingClass, { label: string; color: string }> = {
  US_EQUITY: { label: '美股权益 (含QDII)', color: '#2563eb' },
  CN_EQUITY: { label: 'A股权益 (含指增私募)', color: '#ef4444' },
  HK_EQUITY: { label: '港股权益', color: '#8b5cf6' },
  GLOBAL_EQUITY: { label: '全球/其他权益', color: '#06b6d4' },
  BOND_FIXED: { label: '债券 / 固收理财', color: '#10b981' },
  GOLD_COMMODITY: { label: '黄金 / 贵金属', color: '#f59e0b' },
  CASH: { label: '现金 / 货基', color: '#64748b' },
  OTHER: { label: '其他 / 公积金与债权', color: '#f97316' },
};

export const BENCHMARK_META: Record<BenchmarkCode, { label: string; color: string }> = {
  CSI300: { label: '沪深300', color: '#f43f5e' },
  CSI500: { label: '中证500', color: '#a855f7' },
  SP500: { label: '标普500', color: '#10b981' },
  NDX100: { label: '纳斯达克100', color: '#f97316' },
  HSI: { label: '恒生指数', color: '#14b8a6' },
  GOLD: { label: '黄金基准', color: '#eab308' },
};

export const BENCHMARK_ORDER: BenchmarkCode[] = ['CSI300', 'CSI500', 'SP500', 'NDX100', 'HSI', 'GOLD'];

export const NOTE_CATEGORY_META: Record<NoteCategory, { label: string; desc: string; badgeClass: string }> = {
  decision: {
    label: '交易决策日志',
    desc: '绑定标的，记录买入逻辑、预期催化与止盈止损纪律',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  learning: {
    label: '学习笔记',
    desc: '读书摘要、财报拆解、行业研究与方法论沉淀',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  review: {
    label: '定期复盘',
    desc: '月度/季度收益复盘与心态反思',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  watchlist: {
    label: '观察池',
    desc: '跟踪但尚未建仓的标的与触发条件',
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
  },
};
