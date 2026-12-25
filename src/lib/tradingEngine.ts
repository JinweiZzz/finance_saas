import type {
  Holding,
  MarketQuote,
  TradingExecutionMode,
  TradingOrderSide,
  TradingOrderStatus,
  TradingTriggerDirection,
} from '../types';

export interface PaperPositionItem {
  symbol: string;
  shares: number;
  avgCost: number;
}

export interface PaperRiskConfig {
  allowedSymbols: string[];
  maxOrderNotionalUsd: number;
  maxDailyBuyUsd: number;
  maxDailyOrders: number;
  maxPositionWeightPct: number;
  minCashReserveUsd: number;
  maxQuoteDeviationPct: number;
  accountPaused: boolean;
}

export interface PaperRuleItem {
  id: string;
  symbol: string;
  side: TradingOrderSide;
  triggerDirection: TradingTriggerDirection;
  triggerPrice: number;
  limitPrice: number;
  quantity: number;
  mode: TradingExecutionMode;
  enabled: boolean;
  ruleVersion: number;
  baselinePrice: number | null;
  lastTriggeredAt?: string;
  notes?: string;
}

export interface PaperOrderRecord {
  id: string;
  idempotencyKey: string;
  brokerOrderId: string;
  mode: TradingExecutionMode;
  symbol: string;
  side: TradingOrderSide;
  quantity: number;
  limitPrice: number;
  filledQuantity: number;
  remainingQuantity: number;
  avgFillPrice: number | null;
  status: TradingOrderStatus;
  reservedCashUsd: number;
  reservedShares: number;
  triggerReason: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaperSandboxState {
  accountId: string;
  maskedAccount: string;
  allowedModes: TradingExecutionMode[];
  globalEmergencyPause: boolean;
  cashUsd: number;
  positions: PaperPositionItem[];
  copiedFromSnapshotAt?: string;
  risk: PaperRiskConfig;
  rules: PaperRuleItem[];
  orders: PaperOrderRecord[];
  dailyBuyUsedUsd: number;
  dailyOrdersUsed: number;
  lastResetDate: string;
}

export interface PaperQuoteStep {
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  askSize: number;
  bidSize: number;
  timestampIso: string;
  source?: string;
}

export interface PaperOrderPreviewResult {
  maskedAccount: string;
  mode: TradingExecutionMode;
  side: TradingOrderSide;
  symbol: string;
  quantity: number;
  limitPrice: number;
  estimatedNotionalUsd: number;
  estimatedFeeUsd: number;
  feeBasis: string;
  session: 'NORMAL';
  timeInForce: 'DAY';
  projectedCashDeltaUsd: number;
  projectedSharesDelta: number;
  triggerReason: string;
  previewSource: string;
  riskPassed: boolean;
  riskReasons: string[];
}

const PAPER_STORAGE_KEY = 'fwb_isolated_paper_trading_v2';

export function createDefaultPaperSandbox(): PaperSandboxState {
  return {
    accountId: 'paper-schwab-sim-001',
    maskedAccount: 'PAPER-SIM',
    allowedModes: ['PAPER'],
    globalEmergencyPause: false,
    cashUsd: 100000,
    positions: [],
    risk: {
      allowedSymbols: ['QQQ', 'NVDA', 'GOOGL', 'VOO', 'DEMO'],
      maxOrderNotionalUsd: 5000,
      maxDailyBuyUsd: 10000,
      maxDailyOrders: 10,
      maxPositionWeightPct: 40,
      minCashReserveUsd: 500,
      maxQuoteDeviationPct: 5,
      accountPaused: false,
    },
    rules: [],
    orders: [],
    dailyBuyUsedUsd: 0,
    dailyOrdersUsed: 0,
    lastResetDate: new Date().toISOString().slice(0, 10),
  };
}

export function createPaperSandboxFromSchwabSnapshot(
  holdings: Holding[],
  quotes: MarketQuote[]
): PaperSandboxState {
  const base = createDefaultPaperSandbox();
  const schwabActive = holdings.filter(
    (h) => h.is_active && h.platform === 'schwab' && h.currency === 'USD'
  );
  const cashRow = schwabActive.find((h) => h.market === 'CASH' && h.symbol.toUpperCase().startsWith('CASH'));
  const equityRows = schwabActive.filter((h) => h.market !== 'CASH' && Number(h.shares) > 0);
  const symbols = Array.from(new Set([...base.risk.allowedSymbols, ...equityRows.map((h) => h.symbol.toUpperCase())]));

  return {
    ...base,
    cashUsd: cashRow ? Number((Number(cashRow.shares) || 0).toFixed(2)) : base.cashUsd,
    positions: equityRows.map((h) => ({
      symbol: h.symbol.toUpperCase(),
      shares: Number(h.shares) || 0,
      avgCost: Number(h.avg_cost) || Number(quotes.find((q) => q.symbol.toUpperCase() === h.symbol.toUpperCase())?.price) || 0,
    })),
    copiedFromSnapshotAt: new Date().toISOString(),
    risk: {
      ...base.risk,
      allowedSymbols: symbols,
    },
  };
}

export function loadPaperSandboxState(): PaperSandboxState {
  try {
    const raw = localStorage.getItem(PAPER_STORAGE_KEY);
    if (!raw) return createDefaultPaperSandbox();
    const parsed = JSON.parse(raw) as Partial<PaperSandboxState>;
    const defaults = createDefaultPaperSandbox();
    // Security invariant: restart / storage tampering can NEVER escalate allowedModes to LIVE!
    return {
      ...defaults,
      ...parsed,
      allowedModes: ['PAPER'],
      risk: { ...defaults.risk, ...(parsed.risk || {}) },
    };
  } catch {
    return createDefaultPaperSandbox();
  }
}

export function savePaperSandboxState(state: PaperSandboxState): void {
  try {
    localStorage.setItem(
      PAPER_STORAGE_KEY,
      JSON.stringify({ ...state, allowedModes: ['PAPER'] })
    );
  } catch {
    // ignore quota error
  }
}

export function computeReservedCashUsd(orders: PaperOrderRecord[]): number {
  return Number(
    orders
      .filter((o) => o.status === 'WORKING' || o.status === 'PARTIALLY_FILLED' || o.status === 'UNKNOWN')
      .reduce((sum, o) => sum + (Number(o.reservedCashUsd) || 0), 0)
      .toFixed(2)
  );
}

export function computeReservedShares(orders: PaperOrderRecord[], symbol: string): number {
  const sym = symbol.toUpperCase();
  return orders
    .filter(
      (o) =>
        o.symbol.toUpperCase() === sym &&
        (o.status === 'WORKING' || o.status === 'PARTIALLY_FILLED' || o.status === 'UNKNOWN')
    )
    .reduce((sum, o) => sum + (Number(o.reservedShares) || 0), 0);
}

export function previewPaperOrder(
  state: PaperSandboxState,
  draft: {
    mode?: TradingExecutionMode;
    symbol: string;
    side: TradingOrderSide;
    quantity: number;
    limitPrice: number;
    referencePrice?: number;
    triggerReason?: string;
  }
): PaperOrderPreviewResult {
  const mode: TradingExecutionMode = draft.mode || 'PAPER';
  const symbol = draft.symbol.trim().toUpperCase();
  const qty = Number(draft.quantity);
  const limitPrice = Number(draft.limitPrice);
  const notional = Number(((Number.isFinite(qty) && Number.isFinite(limitPrice) ? qty * limitPrice : 0)).toFixed(2));
  const reasons: string[] = [];

  if (mode !== 'PAPER' || !state.allowedModes.includes(mode)) {
    reasons.push(`后端已锁定仅允许 PAPER 模式（拒绝 ${mode} 实盘请求）`);
  }
  if (state.globalEmergencyPause) {
    reasons.push('全局紧急暂停已开启，拦截新委托（已挂单不会自动撤单）');
  }
  if (state.risk.accountPaused) {
    reasons.push('模拟账户紧急暂停已开启');
  }
  if (!symbol || !/^[A-Z0-9.]{1,10}$/.test(symbol)) {
    reasons.push('标的代码格式无效');
  }
  if (!Number.isInteger(qty) || qty <= 0) {
    reasons.push('仅支持美股常规时段 DAY 整股限价单（委托股数必须为正整数）');
  }
  if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
    reasons.push('限价必须大于 0');
  }
  if (
    state.risk.allowedSymbols.length > 0 &&
    symbol &&
    !state.risk.allowedSymbols.map((s) => s.toUpperCase()).includes(symbol)
  ) {
    reasons.push(`标的 ${symbol} 不在白名单内`);
  }
  if (notional > state.risk.maxOrderNotionalUsd) {
    reasons.push(`单笔金额 $${notional.toFixed(2)} 超过限额 $${state.risk.maxOrderNotionalUsd.toFixed(2)}`);
  }
  if (state.dailyOrdersUsed + 1 > state.risk.maxDailyOrders) {
    reasons.push(`触发每日委托笔数上限 (${state.dailyOrdersUsed}/${state.risk.maxDailyOrders})`);
  }

  const refPx = Number(draft.referencePrice || 0);
  if (refPx > 0 && limitPrice > 0) {
    const devPct = (Math.abs(limitPrice - refPx) / refPx) * 100;
    if (devPct > state.risk.maxQuoteDeviationPct) {
      reasons.push(`限价偏离参考报价 ${devPct.toFixed(2)}% 超过上限 ${state.risk.maxQuoteDeviationPct}%`);
    }
  }

  const reservedCash = computeReservedCashUsd(state.orders);
  const pos = state.positions.find((p) => p.symbol.toUpperCase() === symbol);
  const totalPositionsValue = state.positions.reduce(
    (sum, p) => sum + p.shares * (p.symbol.toUpperCase() === symbol && refPx > 0 ? refPx : p.avgCost),
    0
  );
  const totalEquity = state.cashUsd + totalPositionsValue;

  if (draft.side === 'BUY') {
    if (state.dailyBuyUsedUsd + notional > state.risk.maxDailyBuyUsd) {
      reasons.push(`触发每日累计买入限额 ($${(state.dailyBuyUsedUsd + notional).toFixed(2)} > $${state.risk.maxDailyBuyUsd.toFixed(2)})`);
    }
    const effectiveCash = state.cashUsd - reservedCash - state.risk.minCashReserveUsd;
    if (notional > effectiveCash) {
      reasons.push(`可用模拟现金不足（需 $${notional.toFixed(2)}，扣预占及最低保留后剩 $${effectiveCash.toFixed(2)}）`);
    }
    if (totalEquity > 0) {
      const curPosVal = (pos?.shares || 0) * (refPx > 0 ? refPx : pos?.avgCost || limitPrice);
      const nextWeightPct = ((curPosVal + notional) / totalEquity) * 100;
      if (nextWeightPct > state.risk.maxPositionWeightPct) {
        reasons.push(`预计持仓占比 ${nextWeightPct.toFixed(1)}% 超过上限 ${state.risk.maxPositionWeightPct}%`);
      }
    }
  } else {
    const sellable = Math.floor(pos?.shares || 0) - computeReservedShares(state.orders, symbol);
    if (qty > sellable) {
      reasons.push(`卖出股数 (${qty}) 超过可用整股多头 (${sellable})，整单拒绝（禁止做空）`);
    }
  }

  return {
    maskedAccount: state.maskedAccount,
    mode,
    side: draft.side,
    symbol,
    quantity: qty,
    limitPrice,
    estimatedNotionalUsd: notional,
    estimatedFeeUsd: 0,
    feeBasis: '美股股票/ETF 0佣金模拟估算（不含滑点与微额规费）',
    session: 'NORMAL',
    timeInForce: 'DAY',
    projectedCashDeltaUsd: draft.side === 'BUY' ? -notional : notional,
    projectedSharesDelta: draft.side === 'BUY' ? qty : -qty,
    triggerReason: draft.triggerReason || '手工创建模拟限价单',
    previewSource: 'LOCAL_ESTIMATE（券商官方预览未启用）',
    riskPassed: reasons.length === 0,
    riskReasons: reasons,
  };
}

export function submitPaperOrder(
  state: PaperSandboxState,
  draft: {
    idempotencyKey: string;
    mode?: TradingExecutionMode;
    symbol: string;
    side: TradingOrderSide;
    quantity: number;
    limitPrice: number;
    referencePrice?: number;
    triggerReason?: string;
  }
): { nextState: PaperSandboxState; order: PaperOrderRecord } {
  const existing = state.orders.find((o) => o.idempotencyKey === draft.idempotencyKey);
  if (existing) {
    return { nextState: state, order: existing };
  }

  const preview = previewPaperOrder(state, draft);
  const nowIso = new Date().toISOString();
  const seq = state.orders.length + 1;

  if (!preview.riskPassed) {
    const rejected: PaperOrderRecord = {
      id: `pint-${seq}-${Date.now()}`,
      idempotencyKey: draft.idempotencyKey,
      brokerOrderId: `REJECTED-${seq}`,
      mode: preview.mode,
      symbol: preview.symbol,
      side: preview.side,
      quantity: preview.quantity,
      limitPrice: preview.limitPrice,
      filledQuantity: 0,
      remainingQuantity: preview.quantity,
      avgFillPrice: null,
      status: 'REJECTED',
      reservedCashUsd: 0,
      reservedShares: 0,
      triggerReason: preview.triggerReason,
      rejectionReason: preview.riskReasons.join('；'),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return {
      nextState: { ...state, orders: [rejected, ...state.orders] },
      order: rejected,
    };
  }

  const working: PaperOrderRecord = {
    id: `pint-${seq}-${Date.now()}`,
    idempotencyKey: draft.idempotencyKey,
    brokerOrderId: `PAPER-${String(seq).padStart(6, '0')}`,
    mode: 'PAPER',
    symbol: preview.symbol,
    side: preview.side,
    quantity: preview.quantity,
    limitPrice: preview.limitPrice,
    filledQuantity: 0,
    remainingQuantity: preview.quantity,
    avgFillPrice: null,
    status: 'WORKING',
    reservedCashUsd: preview.side === 'BUY' ? preview.estimatedNotionalUsd : 0,
    reservedShares: preview.side === 'SELL' ? preview.quantity : 0,
    triggerReason: preview.triggerReason,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    nextState: {
      ...state,
      orders: [working, ...state.orders],
      dailyOrdersUsed: state.dailyOrdersUsed + 1,
      dailyBuyUsedUsd:
        preview.side === 'BUY'
          ? Number((state.dailyBuyUsedUsd + preview.estimatedNotionalUsd).toFixed(2))
          : state.dailyBuyUsedUsd,
    },
    order: working,
  };
}

export function stepPaperQuoteReplay(
  state: PaperSandboxState,
  quote: PaperQuoteStep
): { nextState: PaperSandboxState; logMessages: string[] } {
  const sym = quote.symbol.trim().toUpperCase();
  const logs: string[] = [];
  let cur: PaperSandboxState = {
    ...state,
    rules: state.rules.map((r) => ({ ...r })),
    orders: state.orders.map((o) => ({ ...o })),
    positions: state.positions.map((p) => ({ ...p })),
  };

  // 1. Evaluate enabled rules (baseline on first quote; strict crossing; auto-disable after 1 trigger)
  for (const rule of cur.rules) {
    if (!rule.enabled || rule.symbol.toUpperCase() !== sym) continue;
    if (rule.baselinePrice === null) {
      rule.baselinePrice = quote.last;
      logs.push(`规则 ${sym} 建立初始基线 $${quote.last.toFixed(2)}（首次行情不触发）`);
      continue;
    }
    const prev = rule.baselinePrice;
    rule.baselinePrice = quote.last;
    const crossed =
      rule.triggerDirection === 'CROSS_BELOW'
        ? prev > rule.triggerPrice && quote.last <= rule.triggerPrice
        : prev < rule.triggerPrice && quote.last >= rule.triggerPrice;
    if (!crossed) continue;

    rule.enabled = false;
    rule.lastTriggeredAt = quote.timestampIso;
    const idem = `rule:${rule.id}:v${rule.ruleVersion}:${quote.timestampIso}`;
    const triggerMsg = `规则穿越触发 (${rule.triggerDirection} $${rule.triggerPrice}: $${prev} → $${quote.last})`;
    const submitted = submitPaperOrder(cur, {
      idempotencyKey: idem,
      mode: rule.mode,
      symbol: rule.symbol,
      side: rule.side,
      quantity: rule.quantity,
      limitPrice: rule.limitPrice,
      referencePrice: quote.last,
      triggerReason: triggerMsg,
    });
    cur = submitted.nextState;
    logs.push(
      submitted.order.status === 'REJECTED'
        ? `${triggerMsg} -> 风控拦截：${submitted.order.rejectionReason}`
        : `${triggerMsg} -> 生成模拟委托 ${submitted.order.brokerOrderId} (${rule.side} ${rule.quantity} @ $${rule.limitPrice})`
    );
  }

  // 2. Deterministic bid/ask matching for WORKING / PARTIALLY_FILLED orders
  let askRemaining = Math.max(0, Math.floor(quote.askSize));
  let bidRemaining = Math.max(0, Math.floor(quote.bidSize));
  const updatedOrders = cur.orders.map((order) => {
    if (order.symbol.toUpperCase() !== sym) return order;
    if (order.status !== 'WORKING' && order.status !== 'PARTIALLY_FILLED') return order;
    if (order.remainingQuantity <= 0) return order;

    if (order.side === 'BUY' && quote.ask <= order.limitPrice && askRemaining > 0) {
      const fillQty = Math.min(order.remainingQuantity, askRemaining);
      askRemaining -= fillQty;
      const fillPx = quote.ask;
      const prevNotional = (order.avgFillPrice || 0) * order.filledQuantity;
      const nextFilled = order.filledQuantity + fillQty;
      const nextRem = order.quantity - nextFilled;
      const avgPx = Number(((prevNotional + fillPx * fillQty) / nextFilled).toFixed(4));
      const costDelta = Number((fillPx * fillQty).toFixed(2));
      cur.cashUsd = Number((cur.cashUsd - costDelta).toFixed(2));
      const existingPos = cur.positions.find((p) => p.symbol.toUpperCase() === sym);
      if (existingPos) {
        const nextShares = existingPos.shares + fillQty;
        existingPos.avgCost = Number(((existingPos.shares * existingPos.avgCost + costDelta) / nextShares).toFixed(4));
        existingPos.shares = nextShares;
      } else {
        cur.positions.push({ symbol: sym, shares: fillQty, avgCost: fillPx });
      }
      logs.push(
        `模拟撮合 ${order.brokerOrderId}：买入成交 ${fillQty} 股 @ $${fillPx.toFixed(2)}（剩余 ${nextRem} 股）`
      );
      return {
        ...order,
        filledQuantity: nextFilled,
        remainingQuantity: nextRem,
        avgFillPrice: avgPx,
        status: (nextRem === 0 ? 'FILLED' : 'PARTIALLY_FILLED') as TradingOrderStatus,
        reservedCashUsd: nextRem === 0 ? 0 : Number((nextRem * order.limitPrice).toFixed(2)),
        updatedAt: quote.timestampIso,
      };
    }

    if (order.side === 'SELL' && quote.bid >= order.limitPrice && bidRemaining > 0) {
      const fillQty = Math.min(order.remainingQuantity, bidRemaining);
      bidRemaining -= fillQty;
      const fillPx = quote.bid;
      const prevNotional = (order.avgFillPrice || 0) * order.filledQuantity;
      const nextFilled = order.filledQuantity + fillQty;
      const nextRem = order.quantity - nextFilled;
      const avgPx = Number(((prevNotional + fillPx * fillQty) / nextFilled).toFixed(4));
      const proceeds = Number((fillPx * fillQty).toFixed(2));
      cur.cashUsd = Number((cur.cashUsd + proceeds).toFixed(2));
      const existingPos = cur.positions.find((p) => p.symbol.toUpperCase() === sym);
      if (existingPos) {
        existingPos.shares = Math.max(0, existingPos.shares - fillQty);
      }
      logs.push(
        `模拟撮合 ${order.brokerOrderId}：卖出成交 ${fillQty} 股 @ $${fillPx.toFixed(2)}（剩余 ${nextRem} 股）`
      );
      return {
        ...order,
        filledQuantity: nextFilled,
        remainingQuantity: nextRem,
        avgFillPrice: avgPx,
        status: (nextRem === 0 ? 'FILLED' : 'PARTIALLY_FILLED') as TradingOrderStatus,
        reservedShares: nextRem,
        updatedAt: quote.timestampIso,
      };
    }
    return order;
  });

  cur.orders = updatedOrders;
  cur.positions = cur.positions.filter((p) => p.shares > 0);
  if (logs.length === 0) {
    logs.push(`行情回放 ${sym} (bid $${quote.bid} / ask $${quote.ask})：无规则触发或限价成交`);
  }
  return { nextState: cur, logMessages: logs };
}

export function expirePaperDayOrders(state: PaperSandboxState): {
  nextState: PaperSandboxState;
  expiredCount: number;
} {
  let expiredCount = 0;
  const nowIso = new Date().toISOString();
  const nextOrders = state.orders.map((o) => {
    if (o.status === 'WORKING' || o.status === 'PARTIALLY_FILLED') {
      expiredCount += 1;
      return {
        ...o,
        status: 'EXPIRED' as TradingOrderStatus,
        reservedCashUsd: 0,
        reservedShares: 0,
        updatedAt: nowIso,
      };
    }
    return o;
  });
  return {
    nextState: { ...state, orders: nextOrders },
    expiredCount,
  };
}
