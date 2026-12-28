import type {
  BenchmarkCode,
  BenchmarkPoint,
  CashFlow,
  CurrencyCode,
  EnrichedHolding,
  FxRate,
  Holding,
  MarketQuote,
  OwnerKey,
  PlatformKey,
  PortfolioSnapshot,
  ScopeKey,
  SnapshotHoldingAttribution,
  Transaction,
  UnderlyingClass,
  UsQuoteMode,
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

export function isProvidentFundHolding(
  h: Pick<Holding, 'symbol' | 'tags'> | { symbol?: string; tags?: string[] }
): boolean {
  const sym = (h.symbol || '').trim().toUpperCase();
  if (sym.startsWith('HPF_') || sym.startsWith('GJJ_') || sym.startsWith('PROVIDENT_')) return true;
  const tags = h.tags || [];
  return tags.some((tag) =>
    ['provident_fund', 'housing_fund', 'hpf', 'gjj', '公积金', '住房公积金'].includes(
      String(tag).trim().toLowerCase()
    )
  );
}

export function isInvestmentHolding(
  h: Pick<Holding, 'symbol' | 'tags' | 'market' | 'underlying_class'> | {
    symbol?: string;
    tags?: string[];
    market?: string;
    underlying_class?: string;
  }
): boolean {
  if (isReceivableHolding(h)) return false;
  if (isProvidentFundHolding(h)) return false;
  if (h.market === 'CASH' || h.underlying_class === 'CASH') return false;
  return true;
}

export function isUsInvestmentHolding(
  h: Pick<Holding, 'market' | 'platform'> | { market?: string; platform?: string }
): boolean {
  return h.market === 'US_STOCK' || h.market === 'US_ETF' || h.platform === 'schwab';
}

/**
 * Resolves which cash pool owner should fund an investment action:
 * - US equities/ETFs (or Schwab): always deduct from the joint ('joint') cash pool.
 * - All other investments (CN/HK/Fund/Gold/Private/Fixed): deduct from the investor's personal cash pool.
 */
export function resolveInvestmentCashPoolOwner(
  h: Pick<Holding, 'owner' | 'market' | 'platform'>
): OwnerKey {
  if (isUsInvestmentHolding(h)) return 'joint';
  return h.owner;
}

export interface CashPoolAdjustmentItem {
  holding: Holding;
  previousShares: number;
  nextShares: number;
  deductedNative: number;
  deductedCny: number;
}

export interface CashPoolDeductionPlan {
  poolOwner: OwnerKey;
  requestedAmountNative: number;
  requestedCurrency: CurrencyCode;
  requestedAmountCny: number;
  totalDeductedCny: number;
  shortfallCny: number;
  adjustments: CashPoolAdjustmentItem[];
}

/**
 * Strictly distinguishes 1:1 cash balance buckets (e.g. CASH_CNY / CASH_USD / CASH_HKD)
 * from NAV-priced money market funds (e.g. U50001 汇丰环球货币基金 @ HK$11.64/share)
 * and fixed-term deposits (e.g. HKD_TD 定期存款).
 * Only pure 1:1 cash balances may ever participate in automatic trade cash-pool sync.
 */
export function isPureCashBalanceHolding(
  holding: Pick<
    Holding,
    'market' | 'underlying_class' | 'symbol' | 'name' | 'avg_cost' | 'manual_price' | 'tags'
  >,
  quotes?: MarketQuote[]
): boolean {
  if (isReceivableHolding(holding) || isProvidentFundHolding(holding)) return false;
  if (holding.market !== 'CASH') return false;

  const avgCost = Number(holding.avg_cost);
  if (Number.isFinite(avgCost) && avgCost > 0 && Math.abs(avgCost - 1) > 1e-4) {
    return false;
  }

  const manualPrice = holding.manual_price != null ? Number(holding.manual_price) : null;
  if (
    manualPrice !== null &&
    Number.isFinite(manualPrice) &&
    manualPrice > 0 &&
    Math.abs(manualPrice - 1) > 1e-4
  ) {
    return false;
  }

  const symUpper = (holding.symbol || '').trim().toUpperCase();
  if (quotes && quotes.length > 0) {
    const matchedQuote = quotes.find((q) => q.symbol.trim().toUpperCase() === symUpper);
    if (matchedQuote) {
      const qp = Number(matchedQuote.price);
      if (Number.isFinite(qp) && qp > 0 && Math.abs(qp - 1) > 1e-3) {
        return false;
      }
    }
  }

  const nameStr = holding.name || '';
  if (/(货币基金|环球货币|基金|定期存款|定存|理财|mmf|fund)/i.test(nameStr)) {
    return false;
  }

  if (symUpper === 'CASH' || symUpper.startsWith('CASH_')) {
    return true;
  }
  return /(现金|余额|可用资金|活期)/i.test(nameStr);
}

export function planCashPoolDeduction(params: {
  allHoldings: Holding[];
  targetHolding: Pick<
    Holding,
    'owner' | 'market' | 'platform' | 'currency' | 'underlying_class' | 'symbol' | 'tags'
  >;
  amountNative: number;
  currency?: CurrencyCode;
  fxRates: FxRate[];
  quotes?: MarketQuote[];
}): CashPoolDeductionPlan {
  const poolOwner = resolveInvestmentCashPoolOwner(params.targetHolding);
  const requestedCurrency = (params.currency || params.targetHolding.currency || 'CNY') as CurrencyCode;
  const fxMap = buildFxMap(params.fxRates);
  const reqFx = getFxToCny(requestedCurrency, fxMap);
  const safeAmt = Number.isFinite(params.amountNative) && params.amountNative > 0 ? params.amountNative : 0;
  const requestedAmountCny = safeAmt * reqFx;

  if (!isInvestmentHolding(params.targetHolding) || safeAmt <= 0) {
    return {
      poolOwner,
      requestedAmountNative: safeAmt,
      requestedCurrency,
      requestedAmountCny,
      totalDeductedCny: 0,
      shortfallCny: 0,
      adjustments: [],
    };
  }

  // Strictly isolate broker/bank accounts: only allow same-platform cash OR personal general cash ('other'),
  // and strictly exclude NAV-priced money market funds / term deposits.
  const candidates = params.allHoldings.filter(
    (h) =>
      h.is_active &&
      h.owner === poolOwner &&
      (h.platform === params.targetHolding.platform || h.platform === 'other') &&
      isPureCashBalanceHolding(h, params.quotes) &&
      Number(h.shares) > 0
  );

  const priorityOf = (h: Holding): number => {
    const sameCurrency = h.currency === requestedCurrency;
    const samePlatform = h.platform === params.targetHolding.platform;
    if (sameCurrency && samePlatform) return 0;
    if (sameCurrency && h.platform === 'other') return 1;
    if (h.currency === 'CNY' && samePlatform) return 2;
    if (h.currency === 'CNY' && h.platform === 'other') return 3;
    return 4;
  };

  const sorted = [...candidates].sort((a, b) => {
    const pa = priorityOf(a);
    const pb = priorityOf(b);
    if (pa !== pb) return pa - pb;
    const valA = (Number(a.shares) || 0) * getFxToCny(a.currency, fxMap);
    const valB = (Number(b.shares) || 0) * getFxToCny(b.currency, fxMap);
    return valB - valA;
  });

  let remainingCny = requestedAmountCny;
  let totalDeductedCny = 0;
  const adjustments: CashPoolAdjustmentItem[] = [];

  for (const bucket of sorted) {
    if (remainingCny <= 1e-4) break;
    const availNative = Math.max(0, Number(bucket.shares) || 0);
    if (availNative <= 0) continue;
    const bucketFx = getFxToCny(bucket.currency, fxMap);
    const needNative = remainingCny / bucketFx;
    const rawDeduct = Math.min(availNative, needNative);
    const deductNative = Number(rawDeduct.toFixed(2));
    if (deductNative <= 0) continue;

    const nextShares = Math.max(0, Number((availNative - deductNative).toFixed(2)));
    const actualDeductNative = Number((availNative - nextShares).toFixed(2));
    const actualDeductCny = actualDeductNative * bucketFx;

    adjustments.push({
      holding: bucket,
      previousShares: availNative,
      nextShares,
      deductedNative: actualDeductNative,
      deductedCny: actualDeductCny,
    });
    totalDeductedCny += actualDeductCny;
    remainingCny = Math.max(0, remainingCny - actualDeductCny);
  }

  return {
    poolOwner,
    requestedAmountNative: Number(safeAmt.toFixed(2)),
    requestedCurrency,
    requestedAmountCny: Number(requestedAmountCny.toFixed(2)),
    totalDeductedCny: Number(totalDeductedCny.toFixed(2)),
    shortfallCny: remainingCny > 0.01 ? Number(remainingCny.toFixed(2)) : 0,
    adjustments,
  };
}

export interface CashPoolCreditPlan {
  status: 'matched' | 'missing_cash_account';
  poolOwner: OwnerKey;
  currency: CurrencyCode;
  platform: PlatformKey;
  creditNative: number;
  creditCny: number;
  existingHolding?: Holding;
  nextShares: number;
  suggestedAccountName: string;
}

/**
 * Plans sell-proceeds cash crediting with STRICT account isolation:
 * - Must match the exact same owner (`poolOwner`), exact same platform (`targetHolding.platform`),
 *   and exact same currency (`currency`).
 * - Must be a pure 1:1 cash balance (`isPureCashBalanceHolding`); NAV-priced funds are NEVER eligible.
 * - Cross-platform automatic crediting is strictly forbidden. When no matching cash account exists,
 *   returns `status: 'missing_cash_account'` so the UI prompts the user to create one or manually choose.
 */
export function planCashPoolCredit(params: {
  allHoldings: Holding[];
  targetHolding: Pick<
    Holding,
    'owner' | 'market' | 'platform' | 'currency' | 'underlying_class' | 'symbol' | 'tags'
  >;
  amountNative: number;
  currency?: CurrencyCode;
  fxRates: FxRate[];
  quotes?: MarketQuote[];
  preferredCashHoldingId?: string;
}): CashPoolCreditPlan | null {
  if (!isInvestmentHolding(params.targetHolding)) return null;
  const safeAmt = Number.isFinite(params.amountNative) && params.amountNative > 0 ? params.amountNative : 0;
  if (safeAmt <= 0) return null;

  const poolOwner = resolveInvestmentCashPoolOwner(params.targetHolding);
  const currency = (params.currency || params.targetHolding.currency || 'CNY') as CurrencyCode;
  const fxMap = buildFxMap(params.fxRates);
  const creditNative = Number(safeAmt.toFixed(2));
  const creditCny = Number((creditNative * getFxToCny(currency, fxMap)).toFixed(2));
  const targetPlatform: PlatformKey = params.targetHolding.platform;
  const platformShort = PLATFORM_META[targetPlatform]?.short || targetPlatform;
  const suggestedAccountName =
    targetPlatform === 'other' ? `现金 (${currency})` : `${platformShort}现金 (${currency})`;

  if (params.preferredCashHoldingId) {
    const manualPick = params.allHoldings.find((h) => h.id === params.preferredCashHoldingId);
    if (manualPick && manualPick.currency === currency && isPureCashBalanceHolding(manualPick, params.quotes)) {
      const prevShares = Math.max(0, Number(manualPick.shares) || 0);
      return {
        status: 'matched',
        poolOwner: manualPick.owner,
        currency,
        platform: manualPick.platform,
        creditNative,
        creditCny,
        existingHolding: manualPick,
        nextShares: Number((prevShares + creditNative).toFixed(2)),
        suggestedAccountName,
      };
    }
    return null;
  }

  const strictCandidates = params.allHoldings.filter(
    (h) =>
      h.owner === poolOwner &&
      h.platform === targetPlatform &&
      h.currency === currency &&
      isPureCashBalanceHolding(h, params.quotes)
  );

  const sorted = [...strictCandidates].sort((a, b) => {
    const score = (h: Holding) =>
      (h.is_active ? 0 : 10) + (h.symbol.trim().toUpperCase() === `CASH_${currency}` ? 0 : 1);
    return score(a) - score(b);
  });

  const existing = sorted[0];
  if (!existing) {
    return {
      status: 'missing_cash_account',
      poolOwner,
      currency,
      platform: targetPlatform,
      creditNative,
      creditCny,
      existingHolding: undefined,
      nextShares: creditNative,
      suggestedAccountName,
    };
  }

  const prevShares = Math.max(0, Number(existing.shares) || 0);
  return {
    status: 'matched',
    poolOwner,
    currency,
    platform: existing.platform,
    creditNative,
    creditCny,
    existingHolding: existing,
    nextShares: Number((prevShares + creditNative).toFixed(2)),
    suggestedAccountName,
  };
}

export interface AssetConservationCheckResult {
  ok: boolean;
  preTotalCny: number;
  postTotalCny: number;
  actualDeltaCny: number;
  expectedDeltaCny: number;
  discrepancyCny: number;
  toleranceCny: number;
  reason?: string;
}

/**
 * Verifies asset conservation before committing a trade + cash-pool sync:
 * ensures the net total-asset delta matches execution price vs mark price minus fees,
 * automatically catching unit-price amplification (e.g. crediting cash into a NAV > 1 fund)
 * or cross-currency/duplicate-accounting glitches.
 */
export function validateTradeAssetConservation(params: {
  txType: 'buy' | 'sell';
  targetHolding: Holding;
  tradeShares: number;
  tradePrice: number;
  tradeFee: number;
  preHoldings: Holding[];
  postHoldings: Holding[];
  quotes: MarketQuote[];
  fxRates: FxRate[];
  cashShortfallCny?: number;
}): AssetConservationCheckResult {
  const preEnriched = enrichHoldings(params.preHoldings, params.quotes, params.fxRates, 'all');
  const postEnriched = enrichHoldings(params.postHoldings, params.quotes, params.fxRates, 'all');

  const preTotalCny = preEnriched.reduce((sum, h) => sum + h.marketValueCny, 0);
  const postTotalCny = postEnriched.reduce((sum, h) => sum + h.marketValueCny, 0);
  const actualDeltaCny = postTotalCny - preTotalCny;

  const fxMap = buildFxMap(params.fxRates);
  const txFx = getFxToCny(params.targetHolding.currency, fxMap);
  const preTargetEnriched = preEnriched.find((h) => h.id === params.targetHolding.id);
  const markPrice =
    preTargetEnriched && preTargetEnriched.livePrice > 0
      ? preTargetEnriched.livePrice
      : Number(params.targetHolding.avg_cost) || params.tradePrice;

  const preShares = Math.max(0, Number(params.targetHolding.shares) || 0);
  const fee = Math.max(0, Number(params.tradeFee) || 0);
  const shares = Math.max(0, Number(params.tradeShares) || 0);
  const tradeValueCny = shares * params.tradePrice * txFx;

  let expectedDeltaCny = 0;
  if (params.txType === 'sell') {
    const effectiveSoldShares = Math.min(preShares, shares);
    // Holding drops by effectiveSoldShares * markPrice, cash rises by (shares * tradePrice - fee)
    const cashAddedCny = Math.max(0, shares * params.tradePrice - fee) * txFx;
    const holdingDroppedCny = effectiveSoldShares * markPrice * txFx;
    expectedDeltaCny = cashAddedCny - holdingDroppedCny;
  } else {
    // Buy: holding increases by shares * postMarkPrice, cash drops by (tradeValue + fee - shortfall)
    const postTargetEnriched = postEnriched.find((h) => h.id === params.targetHolding.id);
    const postMarkPrice =
      postTargetEnriched && postTargetEnriched.livePrice > 0 ? postTargetEnriched.livePrice : markPrice;
    const holdingAddedCny = shares * postMarkPrice * txFx;
    const shortfall = Math.max(0, Number(params.cashShortfallCny) || 0);
    const cashDeductedCny = Math.max(0, (shares * params.tradePrice + fee) * txFx - shortfall);
    expectedDeltaCny = holdingAddedCny - cashDeductedCny;
  }

  const discrepancyCny = Math.abs(actualDeltaCny - expectedDeltaCny);
  const toleranceCny = Math.max(10, tradeValueCny * 0.02);
  const ok = discrepancyCny <= toleranceCny;

  return {
    ok,
    preTotalCny: Number(preTotalCny.toFixed(2)),
    postTotalCny: Number(postTotalCny.toFixed(2)),
    actualDeltaCny: Number(actualDeltaCny.toFixed(2)),
    expectedDeltaCny: Number(expectedDeltaCny.toFixed(2)),
    discrepancyCny: Number(discrepancyCny.toFixed(2)),
    toleranceCny: Number(toleranceCny.toFixed(2)),
    reason: ok
      ? undefined
      : `资产守恒校验未通过：本次交易预期总资产变动 ¥${expectedDeltaCny.toFixed(2)}，但联动后实际变动 ¥${actualDeltaCny.toFixed(2)}（异常偏差 ¥${discrepancyCny.toFixed(2)}），已自动拦截现金池变动以防资产虚增或漏算。`,
  };
}

export function getFxToCny(currency: CurrencyCode | string, fxMap: Record<string, number>): number {
  if (currency === 'CNY') return 1;
  return fxMap[`${currency}_CNY`] || 1;
}

export const US_LIVE_QUOTE_PREFIX = '__US_LIVE__:';

/**
 * Resolves the effective quotes array for the chosen US market viewing mode:
 * - 'settled' (default): strips `__US_LIVE__:` shadow rows so US holdings use
 *   the strictly T-1 settled session (prev US + today CN = today's return).
 * - 'live': overlays `__US_LIVE__:{symbol}` rows onto `{symbol}` so US holdings
 *   display real-time/latest US session price & daily change.
 */
export function resolveQuotesForUsMode(
  quotes: MarketQuote[],
  usQuoteMode: UsQuoteMode = 'settled'
): MarketQuote[] {
  const baseByUpper = new Map<string, MarketQuote>();
  const liveByUpper = new Map<string, MarketQuote>();

  for (const q of quotes) {
    const rawSym = (q.symbol || '').trim();
    const upper = rawSym.toUpperCase();
    if (!upper) continue;
    if (upper.startsWith(US_LIVE_QUOTE_PREFIX)) {
      const targetSym = rawSym.slice(US_LIVE_QUOTE_PREFIX.length).trim();
      if (targetSym) {
        liveByUpper.set(targetSym.toUpperCase(), { ...q, symbol: targetSym });
      }
    } else {
      baseByUpper.set(upper, q);
    }
  }

  if (usQuoteMode === 'live') {
    for (const [symUpper, liveQ] of liveByUpper.entries()) {
      const existing = baseByUpper.get(symUpper);
      baseByUpper.set(symUpper, {
        ...liveQ,
        symbol: existing?.symbol || liveQ.symbol,
        name: liveQ.name || existing?.name,
      });
    }
  }

  return Array.from(baseByUpper.values());
}

export interface FundNavDisplayWindow {
  beijingDate: string;
  beijingHour: number;
  weekday: number; // 0=Sun, 1=Mon, ..., 6=Sat
  isWeekend: boolean;
  displayTradingDate: string;
  expectedNavDate: string;
  isEveningOfficialMode: boolean;
}

function formatUtcDateYmd(ms: number): string {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Resolves Beijing time (UTC+8) display window for fund NAVs & daily PnL:
 * - Sat/Sun: display Friday's trading date & Friday's official NAV.
 * - Mon-Fri >= 18:00 BJT: expect today's official NAV (pending `--` until published).
 * - Mon-Fri < 18:00 BJT: expect previous weekday's official NAV (or intraday estimate).
 */
export function resolveFundNavDisplayWindow(now: Date = new Date()): FundNavDisplayWindow {
  const bjtMs = now.getTime() + 8 * 3600 * 1000;
  const bjt = new Date(bjtMs);
  const weekday = bjt.getUTCDay();
  const beijingHour = bjt.getUTCHours();
  const beijingDate = formatUtcDateYmd(bjtMs);

  if (weekday === 6 || weekday === 0) {
    const daysBackToFri = weekday === 6 ? 1 : 2;
    const lastFriday = formatUtcDateYmd(bjtMs - daysBackToFri * 86400 * 1000);
    return {
      beijingDate,
      beijingHour,
      weekday,
      isWeekend: true,
      displayTradingDate: lastFriday,
      expectedNavDate: lastFriday,
      isEveningOfficialMode: true,
    };
  }

  if (beijingHour >= 18) {
    return {
      beijingDate,
      beijingHour,
      weekday,
      isWeekend: false,
      displayTradingDate: beijingDate,
      expectedNavDate: beijingDate,
      isEveningOfficialMode: true,
    };
  }

  const prevOffsetDays = weekday === 1 ? 3 : 1;
  const prevWeekday = formatUtcDateYmd(bjtMs - prevOffsetDays * 86400 * 1000);
  return {
    beijingDate,
    beijingHour,
    weekday,
    isWeekend: false,
    displayTradingDate: beijingDate,
    expectedNavDate: prevWeekday,
    isEveningOfficialMode: false,
  };
}

export function extractQuoteNavDate(source?: string | null): string | undefined {
  const match = String(source || '').trim().match(/@(\d{4}-\d{2}-\d{2})$/);
  return match ? match[1] : undefined;
}

export function stripQuoteSourceDate(source?: string | null): string {
  return String(source || '').trim().replace(/@\d{4}-\d{2}-\d{2}$/, '');
}

/**
 * US/Global QDII off-exchange CN_FUNDs settle T+1 business day because US markets
 * close at T+1 04:00-05:00 BJT and Chinese custodians publish T-day NAV on T+1.
 * Pairing QDII T-1 NAV with domestic T-0 NAV also aligns with the "US T-1 + CN T-0" daily rule.
 */
export function isQdiiLagFund(
  holding: Pick<Holding, 'market' | 'underlying_class' | 'name'>
): boolean {
  if (holding.market !== 'CN_FUND') return false;
  if (holding.underlying_class === 'US_EQUITY' || holding.underlying_class === 'GLOBAL_EQUITY') {
    return true;
  }
  if (holding.underlying_class === 'HK_EQUITY') return false;
  return /(qdii|纳斯达克|纳指|标普|美股|全球)/i.test(holding.name || '');
}

export function shiftToPreviousWeekdayYmd(ymd: string): string {
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return ymd;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const day = new Date(ms).getUTCDay();
  const offsetDays = day === 1 ? 3 : day === 0 ? 2 : 1;
  return formatUtcDateYmd(ms - offsetDays * 86400 * 1000);
}

function supportsTradePnl(h: Holding): boolean {
  return ['HK_STOCK', 'CN_STOCK', 'CN_ETF', 'US_STOCK', 'US_ETF'].includes(h.market);
}

// Active buys are reflected in the holding row. Closed lots need the
// same correction in the sale attribution, even with zero closing shares.
function closedBuy(tx: Transaction, h?: Holding): boolean {
  return tx.tx_type === 'buy' && !!h && !h.is_active && supportsTradePnl(h);
}

export function enrichHoldings(
  holdings: Holding[],
  quotes: MarketQuote[],
  fxRates: FxRate[],
  scope: ScopeKey = 'all',
  now: Date = new Date(),
  transactions: Transaction[] = [],
  tradingDate?: string
): EnrichedHolding[] {
  const fxMap = buildFxMap(fxRates);
  const navWindow = resolveFundNavDisplayWindow(now);
  const quoteMap = new Map<string, MarketQuote>();
  for (const q of quotes) {
    quoteMap.set(q.symbol.trim().toUpperCase(), q);
  }

  const filtered = holdings.filter(
    (h) => h.is_active && (scope === 'all' || h.owner === scope)
  );

  const day = tradingDate ?? navWindow.displayTradingDate;
  const buys = transactions.filter(tx => tx.tx_type === 'buy' && tx.tx_date === day && tx.shares > 0 && tx.price > 0);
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
    let quoteNavDate: string | undefined;
    let isNavPending = false;
    let quoteUpdatedAt: string | undefined;

    const isReceivable = isReceivableHolding(h);
    const isProvidentFund = isProvidentFundHolding(h);
    const baseQuoteSource = stripQuoteSourceDate(quote?.source).toLowerCase();
    const hasLiveOnlineQuote = Boolean(
      quote &&
        Number.isFinite(Number(quote.price)) &&
        Number(quote.price) > 0 &&
        !['manual', 'manual_nav', 'receivable', 'provident_fund'].includes(baseQuoteSource)
    );

    if (isReceivable) {
      livePrice = h.manual_price != null && Number(h.manual_price) > 0 ? Number(h.manual_price) : 1;
      prevClose = livePrice;
      quoteSource = 'receivable';
      quoteUpdatedAt = h.updated_at;
    } else if (isProvidentFund) {
      livePrice = h.manual_price != null && Number(h.manual_price) > 0 ? Number(h.manual_price) : 1;
      prevClose = livePrice;
      quoteSource = 'provident_fund';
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
      quoteNavDate = extractQuoteNavDate(quote.source);
      quoteSource = stripQuoteSourceDate(quote.source) || 'market';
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
      quoteNavDate = extractQuoteNavDate(quote.source);
      quoteSource = stripQuoteSourceDate(quote.source) || 'market';
      quoteUpdatedAt = quote.updated_at || quote.quote_time;
    } else if (h.manual_price != null && Number(h.manual_price) > 0) {
      livePrice = Number(h.manual_price);
      prevClose = livePrice;
      quoteSource = 'manual';
    }

    const expectedNavDate = isQdiiLagFund(h)
      ? shiftToPreviousWeekdayYmd(navWindow.expectedNavDate)
      : navWindow.expectedNavDate;

    if (quoteNavDate) {
      if (navWindow.isEveningOfficialMode) {
        isNavPending = isEstimated || quoteNavDate < expectedNavDate;
      } else {
        isNavPending = !isEstimated && quoteNavDate < expectedNavDate;
      }
    } else if (navWindow.isEveningOfficialMode && isEstimated && h.market === 'CN_FUND') {
      isNavPending = true;
    }

    const fxRateToCny = getFxToCny(h.currency, fxMap);
    const marketValueNative = shares * livePrice;
    const costBasisNative = shares * avgCost;
    const marketValueCny = marketValueNative * fxRateToCny;
    const costBasisCny = costBasisNative * fxRateToCny;
    const totalPnlCny = marketValueCny - costBasisCny;
    const totalPnlPct = costBasisCny > 0 ? (totalPnlCny / costBasisCny) * 100 : 0;
    if (isNavPending) {
      changePct = 0;
    }
    // Remove pre-purchase price moves from closing inventory, once per fill.
    let dayMove = shares * (livePrice - prevClose);
    if (supportsTradePnl(h)) {
      for (const tx of buys) {
        if (tx.owner !== h.owner || tx.platform !== h.platform || tx.currency !== h.currency) continue;
        if (tx.holding_id ? tx.holding_id !== h.id : tx.symbol.trim().toUpperCase() !== h.symbol.trim().toUpperCase()) continue;
        dayMove += (prevClose - Number(tx.price)) * Number(tx.shares) - Math.max(0, Number(tx.fee) || 0);
      }
    }
    const dailyPnlCny = isNavPending ? 0 : dayMove * fxRateToCny;

    return {
      ...h,
      shares,
      avg_cost: avgCost,
      livePrice,
      prevClose,
      changePct,
      isEstimated,
      quoteSource,
      quoteNavDate,
      expectedNavDate,
      isNavPending,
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
  investedValueCny: number;
  investedCostCny: number;
  cashValueCny: number;
  providentFundValueCny: number;
  receivableValueCny: number;
  totalPnlCny: number;
  totalPnlPct: number;
  dailyPnlCny: number;
  dailyPnlPct: number;
  soldTodayDailyPnlCny: number;
  soldTodayPrevCloseCny: number;
  pendingNavCount: number;
  allInvestedNavPending: boolean;
  byUnderlying: { key: UnderlyingClass; label: string; valueCny: number; weightPct: number; color: string }[];
  byPlatform: {
    key: PlatformKey;
    label: string;
    valueCny: number;
    pnlCny: number;
    unrealizedPnlCny: number;
    realizedPnlCny: number;
    weightPct: number;
    color: string;
  }[];
  byCurrency: { currency: CurrencyCode; valueCny: number; weightPct: number }[];
  byOwner: { owner: 'me' | 'partner' | 'joint'; valueCny: number; pnlCny: number; weightPct: number }[];
}

export function summarizePortfolio(
  enriched: EnrichedHolding[],
  transactions: Transaction[] = [],
  fxRates: FxRate[] = [],
  scope: ScopeKey = 'all',
  quotes: MarketQuote[] = [],
  todayDate?: string,
  allRawHoldings: Holding[] = []
): PortfolioSummary {
  const fxMap = buildFxMap(fxRates);
  const effectiveToday = todayDate || resolveFundNavDisplayWindow().displayTradingDate;

  const totalValueCny = enriched.reduce((sum, h) => sum + h.marketValueCny, 0);
  const totalCostCny = enriched.reduce((sum, h) => sum + h.costBasisCny, 0);
  const totalPnlCny = totalValueCny - totalCostCny;

  let investedValueCny = 0;
  let investedCostCny = 0;
  let cashValueCny = 0;
  let providentFundValueCny = 0;
  let receivableValueCny = 0;
  let activeInvestedDailyPnlCny = 0;
  let investedHoldingCount = 0;
  let pendingNavCount = 0;

  for (const h of enriched) {
    if (isReceivableHolding(h)) {
      receivableValueCny += h.marketValueCny;
    } else if (isProvidentFundHolding(h)) {
      providentFundValueCny += h.marketValueCny;
    } else if (h.market === 'CASH' || h.underlying_class === 'CASH') {
      cashValueCny += h.marketValueCny;
    } else {
      investedHoldingCount += 1;
      if (h.isNavPending) pendingNavCount += 1;
      investedValueCny += h.marketValueCny;
      investedCostCny += h.costBasisCny;
      activeInvestedDailyPnlCny += h.dailyPnlCny;
    }
  }
  const allInvestedNavPending =
    investedHoldingCount > 0 && pendingNavCount === investedHoldingCount;

  // Include same-day sell/liquidation intraday PnL vs yesterday's close (prev_close)
  const quoteBySymbol = new Map<string, MarketQuote>();
  for (const q of quotes) {
    quoteBySymbol.set(q.symbol.trim().toUpperCase(), q);
  }
  const holdingById = new Map<string, Holding>();
  const holdingBySym = new Map<string, Holding>();
  for (const h of allRawHoldings) {
    holdingById.set(h.id, h);
    holdingBySym.set(`${h.owner}::${h.platform}::${h.symbol.trim().toUpperCase()}`, h);
  }

  let soldTodayDailyPnlCny = 0;
  let soldTodayPrevCloseCny = 0;
  for (const tx of transactions) {
    if (scope !== 'all' && tx.owner !== scope) continue;
    if (tx.tx_date !== effectiveToday) continue;
    const matchedH =
      (tx.holding_id ? holdingById.get(tx.holding_id) : undefined) ||
      holdingBySym.get(`${tx.owner}::${tx.platform}::${tx.symbol.trim().toUpperCase()}`);
    if (tx.tx_type !== 'sell' && !closedBuy(tx, matchedH)) continue;
    if (matchedH && !isInvestmentHolding(matchedH)) continue;

    const soldShares = Math.max(0, Number(tx.shares) || 0);
    const sellPrice = Number(tx.price) || 0;
    if (soldShares <= 0 || sellPrice <= 0) continue;

    const symUpper = tx.symbol.trim().toUpperCase();
    const qSymUpper = (matchedH?.quote_symbol || symUpper).trim().toUpperCase();
    const quote = quoteBySymbol.get(symUpper) || quoteBySymbol.get(qSymUpper);
    let prevClose =
      quote && quote.prev_close != null && Number(quote.prev_close) > 0
        ? Number(quote.prev_close)
        : quote && quote.price != null && Number(quote.price) > 0
          ? Number(quote.price)
          : matchedH && Number(matchedH.avg_cost) > 0
            ? Number(matchedH.avg_cost)
            : sellPrice;

    const txFx = getFxToCny(tx.currency, fxMap);
    const fee = Math.max(0, Number(tx.fee) || 0);
    soldTodayDailyPnlCny += ((tx.tx_type === 'buy' ? prevClose - sellPrice : sellPrice - prevClose) * soldShares - fee) * txFx;
    soldTodayPrevCloseCny += tx.tx_type === 'buy' ? fee * txFx : soldShares * prevClose * txFx;
  }

  const dailyPnlCny = activeInvestedDailyPnlCny + soldTodayDailyPnlCny;
  const prevInvestedValueCny = (investedValueCny - activeInvestedDailyPnlCny) + soldTodayPrevCloseCny;
  const dailyPnlPct = prevInvestedValueCny > 0 ? (dailyPnlCny / prevInvestedValueCny) * 100 : 0;
  const costDenominator = investedCostCny > 0 ? investedCostCny : totalCostCny;
  const totalPnlPct = costDenominator > 0 ? (totalPnlCny / costDenominator) * 100 : 0;

  const underlyingAcc = new Map<UnderlyingClass, number>();
  const platformAcc = new Map<PlatformKey, { value: number; unrealized: number; realized: number }>();
  const currencyAcc = new Map<CurrencyCode, number>();
  const ownerAcc = new Map<'me' | 'partner' | 'joint', { value: number; pnl: number }>();

  for (const h of enriched) {
    underlyingAcc.set(h.underlying_class, (underlyingAcc.get(h.underlying_class) || 0) + h.marketValueCny);

    const pKey = (PLATFORM_META[h.platform] ? h.platform : 'other') as PlatformKey;
    const pCur = platformAcc.get(pKey) || { value: 0, unrealized: 0, realized: 0 };
    platformAcc.set(pKey, {
      value: pCur.value + h.marketValueCny,
      unrealized: pCur.unrealized + h.totalPnlCny,
      realized: pCur.realized,
    });

    currencyAcc.set(h.currency, (currencyAcc.get(h.currency) || 0) + h.marketValueCny);

    const oCur = ownerAcc.get(h.owner) || { value: 0, pnl: 0 };
    ownerAcc.set(h.owner, { value: oCur.value + h.marketValueCny, pnl: oCur.pnl + h.totalPnlCny });
  }

  for (const tx of transactions) {
    if (scope !== 'all' && tx.owner !== scope) continue;
    const realized = resolveTransactionRealizedPnlCny(tx, fxMap);
    if (Math.abs(realized) < 1e-6) continue;
    const pKey = (PLATFORM_META[tx.platform] ? tx.platform : 'other') as PlatformKey;
    const pCur = platformAcc.get(pKey) || { value: 0, unrealized: 0, realized: 0 };
    platformAcc.set(pKey, {
      value: pCur.value,
      unrealized: pCur.unrealized,
      realized: pCur.realized + realized,
    });
    const oCur = ownerAcc.get(tx.owner) || { value: 0, pnl: 0 };
    ownerAcc.set(tx.owner, { value: oCur.value, pnl: oCur.pnl + realized });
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
      pnlCny: stats.unrealized + stats.realized,
      unrealizedPnlCny: stats.unrealized,
      realizedPnlCny: stats.realized,
      weightPct: totalValueCny > 0 ? (stats.value / totalValueCny) * 100 : 0,
      color: PLATFORM_META[key]?.color || '#64748b',
    }))
    .sort((a, b) => b.valueCny - a.valueCny || Math.abs(b.pnlCny) - Math.abs(a.pnlCny));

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
    investedValueCny,
    investedCostCny,
    cashValueCny,
    providentFundValueCny,
    receivableValueCny,
    totalPnlCny,
    totalPnlPct,
    dailyPnlCny,
    dailyPnlPct,
    soldTodayDailyPnlCny,
    soldTodayPrevCloseCny,
    pendingNavCount,
    allInvestedNavPending,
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

export function resolveTransactionRealizedPnlCny(
  tx: Transaction,
  fxMap: Record<string, number>
): number {
  const stored = Number(tx.realized_pnl_cny);
  if (Number.isFinite(stored) && Math.abs(stored) > 1e-6) {
    return stored;
  }
  if (tx.tx_type === 'dividend') {
    const shares = Number(tx.shares) || 0;
    const price = Number(tx.price) || 0;
    const fee = Number(tx.fee) || 0;
    const nativeAmt = shares * price - fee;
    if (nativeAmt > 0) {
      return Number((nativeAmt * getFxToCny(tx.currency, fxMap)).toFixed(2));
    }
  }
  return 0;
}

export function computeRealizedPnlCny(
  transactions: Transaction[],
  scope: ScopeKey = 'all',
  fxRates: FxRate[] = []
): number {
  const fxMap = buildFxMap(fxRates);
  return transactions.reduce((sum, tx) => {
    if (scope !== 'all' && tx.owner !== scope) return sum;
    return sum + resolveTransactionRealizedPnlCny(tx, fxMap);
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
  hasDailyPnl: boolean;
  rawUnitNav: number;
  unitNav: number;
  cumProfitCny: number;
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

function resolveSnapshotInvestedMetrics(s: PortfolioSnapshot): { value: number; cost: number } {
  const totalVal = Number(s.total_value_cny) || 0;
  const totalCost = Number(s.total_cost_cny) || 0;
  const bd = s.breakdown;
  if (bd?.invested_value_cny != null && Number.isFinite(Number(bd.invested_value_cny)) && Number(bd.invested_value_cny) > 0) {
    const invVal = Number(bd.invested_value_cny);
    const invCost =
      bd.invested_cost_cny != null && Number.isFinite(Number(bd.invested_cost_cny)) && Number(bd.invested_cost_cny) > 0
        ? Number(bd.invested_cost_cny)
        : Math.max(0, totalCost - (totalVal - invVal));
    return { value: invVal, cost: invCost };
  }
  const byU = bd?.by_underlying;
  if (byU) {
    const nonInv = (Number(byU.CASH) || 0) + (Number(byU.OTHER) || 0);
    if (nonInv > 0 && totalVal - nonInv > 1e-6) {
      return {
        value: totalVal - nonInv,
        cost: Math.max(0, totalCost - nonInv),
      };
    }
  }
  return { value: totalVal, cost: totalCost };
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
function calendarDaysBetween(prevIso: string, curIso: string): number {
  const prevMs = Date.parse(`${prevIso}T00:00:00Z`);
  const curMs = Date.parse(`${curIso}T00:00:00Z`);
  if (!Number.isFinite(prevMs) || !Number.isFinite(curMs)) return 1;
  return Math.max(0, Math.round((curMs - prevMs) / 86400000));
}

function resolveEffectiveStepPnl(
  prev: NormalizedSnapshotPoint,
  cur: Omit<NormalizedSnapshotPoint, 'unitNav' | 'cumProfitCny'>
): number {
  const rawStepPnl = cur.totalPnl - prev.totalPnl;
  const gapDays = calendarDaysBetween(prev.date, cur.date);
  if (cur.hasDailyPnl && gapDays <= 3) {
    if (Math.abs(cur.dailyPnl) > 1e-6 || Math.abs(cur.cost - prev.cost) > 1) {
      return cur.dailyPnl;
    }
  }
  return rawStepPnl;
}

function reconstructUnitNavSeries(
  rawPoints: Omit<NormalizedSnapshotPoint, 'unitNav' | 'cumProfitCny'>[],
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
      result.push({
        ...cur,
        unitNav: Number(Math.max(0.01, initNav).toFixed(6)),
        cumProfitCny: 0,
      });
      continue;
    }

    const prev = result[i - 1];
    let nextNav = prev.unitNav;
    const stepPnl = resolveEffectiveStepPnl(prev, cur);
    const nextCumProfit = Number((prev.cumProfitCny + stepPnl).toFixed(2));

    if (prev.value > 0 && cur.value > 0) {
      if (prev.cost > 0 && cur.cost > 0) {
        const impliedFlow = cur.value - prev.value - stepPnl;
        const capitalBase = prev.value + impliedFlow;
        if (capitalBase > 1e-6) {
          nextNav = Math.max(0.01, prev.unitNav * (1 + stepPnl / capitalBase));
        } else {
          const fallbackBase = Math.max(cur.cost, cur.value);
          if (fallbackBase > 1e-6) {
            nextNav = Math.max(0.01, prev.unitNav * (1 + stepPnl / fallbackBase));
          }
        }
      } else {
        let netCfCny = 0;
        for (const cf of cashFlows) {
          if (cf.is_internal_transfer) continue;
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

    result.push({
      ...cur,
      unitNav: Number(nextNav.toFixed(6)),
      cumProfitCny: nextCumProfit,
    });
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
  investedValueCny?: number;
  investedCostCny?: number;
  realizedPnlCny?: number;
  dailyPnlCny?: number;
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
  const liveVal =
    params.investedValueCny != null && params.investedValueCny > 0
      ? params.investedValueCny
      : params.totalValueCny;
  const liveCost =
    params.investedCostCny != null && params.investedCostCny > 0
      ? params.investedCostCny
      : params.totalCostCny;
  const liveTotalPnl = params.totalValueCny - params.totalCostCny + realized;

  if (earlier.length > 0) {
    const rawSeries: Omit<NormalizedSnapshotPoint, 'unitNav' | 'cumProfitCny'>[] = earlier.map((s) => {
      const inv = resolveSnapshotInvestedMetrics(s);
      return {
        date: s.snapshot_date,
        value: inv.value,
        cost: inv.cost,
        totalPnl: resolveSnapshotTotalPnl(s),
        dailyPnl: Number(s.daily_pnl_cny) || 0,
        hasDailyPnl: s.daily_pnl_cny != null && Number.isFinite(Number(s.daily_pnl_cny)),
        rawUnitNav: resolveSnapshotUnitNav(s),
      };
    });

    if (liveVal > 0) {
      const hasLiveDaily = params.dailyPnlCny != null && Number.isFinite(Number(params.dailyPnlCny));
      rawSeries.push({
        date: params.todayDate,
        value: liveVal,
        cost: liveCost,
        totalPnl: liveTotalPnl,
        dailyPnl: hasLiveDaily ? Number(params.dailyPnlCny) : 0,
        hasDailyPnl: hasLiveDaily,
        rawUnitNav: 1,
      });
    }

    const chained = reconstructUnitNavSeries(rawSeries, params.cashFlows, params.scope);
    return chained[chained.length - 1]?.unitNav ?? 1;
  }

  if (liveCost > 0) {
    return Math.max(0.01, (liveCost + liveTotalPnl) / liveCost);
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
  usQuoteMode?: UsQuoteMode;
  liveToday?: {
    date: string;
    totalValueCny: number;
    returnPct: number;
    unitNav?: number;
    totalCostCny?: number;
    investedValueCny?: number;
    investedCostCny?: number;
    realizedPnlCny?: number;
    dailyPnlCny?: number;
    dailyPnlPct?: number;
  };
}): ComparisonStats {
  const rawScoped: Omit<NormalizedSnapshotPoint, 'unitNav' | 'cumProfitCny'>[] = params.snapshots
    .filter((s) => s.scope === params.scope)
    .map((s) => {
      const inv = resolveSnapshotInvestedMetrics(s);
      return {
        date: s.snapshot_date,
        value: inv.value,
        cost: inv.cost,
        totalPnl: resolveSnapshotTotalPnl(s),
        dailyPnl: Number(s.daily_pnl_cny) || 0,
        hasDailyPnl: s.daily_pnl_cny != null && Number.isFinite(Number(s.daily_pnl_cny)),
        rawUnitNav: resolveSnapshotUnitNav(s),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  if (params.liveToday && params.liveToday.totalValueCny > 0) {
    const realized = Number(params.liveToday.realizedPnlCny) || 0;
    const totalCost = Number(params.liveToday.totalCostCny) || 0;
    const invVal =
      params.liveToday.investedValueCny != null && params.liveToday.investedValueCny > 0
        ? params.liveToday.investedValueCny
        : params.liveToday.totalValueCny;
    const invCost =
      params.liveToday.investedCostCny != null && params.liveToday.investedCostCny > 0
        ? params.liveToday.investedCostCny
        : totalCost;
    const hasLiveDaily =
      params.liveToday.dailyPnlCny != null && Number.isFinite(Number(params.liveToday.dailyPnlCny));
    const liveEntry: Omit<NormalizedSnapshotPoint, 'unitNav' | 'cumProfitCny'> = {
      date: params.liveToday.date,
      value: Math.round(invVal * 100) / 100,
      cost: Math.round(invCost * 100) / 100,
      totalPnl: Math.round((params.liveToday.totalValueCny - totalCost + realized) * 100) / 100,
      dailyPnl: hasLiveDaily ? Number(params.liveToday.dailyPnlCny) : 0,
      hasDailyPnl: hasLiveDaily,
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
  for (const [code, list] of benchSorted.entries()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const cleaned: { date: string; close: number }[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (cleaned.length > 0 && cleaned[cleaned.length - 1].date === item.date) {
        cleaned[cleaned.length - 1] = item;
        continue;
      }
      if (cleaned.length > 0) {
        const prevClose = cleaned[cleaned.length - 1].close;
        const ratio = item.close / prevClose;
        if (ratio < 0.5 || ratio > 2.0) {
          continue;
        }
      }
      cleaned.push(item);
    }
    benchSorted.set(code, cleaned);
  }

  const US_BENCHMARKS = new Set<string>(['SP500', 'NDX100']);

  function resolveUsCutoffDate(targetDate: string): string {
    const dt = new Date(`${targetDate}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) return targetDate;
    const day = dt.getUTCDay();
    if (day === 6) {
      dt.setUTCDate(dt.getUTCDate() - 1);
      return dt.toISOString().slice(0, 10);
    }
    if (day === 0) {
      dt.setUTCDate(dt.getUTCDate() - 2);
      return dt.toISOString().slice(0, 10);
    }
    return targetDate;
  }

  function resolveExpectedUsTradeDate(cutoffDate: string): string {
    const dt = new Date(`${cutoffDate}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) return cutoffDate;
    const day = dt.getUTCDay();
    if (day === 1) {
      dt.setUTCDate(dt.getUTCDate() - 3);
    } else if (day === 0) {
      dt.setUTCDate(dt.getUTCDate() - 2);
    } else {
      dt.setUTCDate(dt.getUTCDate() - 1);
    }
    return dt.toISOString().slice(0, 10);
  }

  const useSettledUsAlignment = (params.usQuoteMode || 'settled') !== 'live';

  function lookupBenchmarkPrice(
    code: string,
    list: { date: string; close: number }[],
    targetDate: string
  ): number | null {
    if (!list.length) return null;
    const isUsSettled = useSettledUsAlignment && US_BENCHMARKS.has(code);
    const cutoff = isUsSettled ? resolveUsCutoffDate(targetDate) : targetDate;
    let found: number | null = null;
    for (const item of list) {
      const ok = isUsSettled ? item.date < cutoff : item.date <= cutoff;
      if (ok) found = item.close;
      else break;
    }
    if (found != null) return found;
    return list[0].close;
  }

  function lookupLatestOneDayReturn(
    code: string,
    list: { date: string; close: number }[],
    targetDate: string
  ): number | null {
    if (list.length < 2) return null;
    const isUsSettled = useSettledUsAlignment && US_BENCHMARKS.has(code);
    const cutoff = isUsSettled ? resolveUsCutoffDate(targetDate) : targetDate;
    let lastIdx = -1;
    for (let i = 0; i < list.length; i += 1) {
      const ok = isUsSettled ? list[i].date < cutoff : list[i].date <= cutoff;
      if (ok) lastIdx = i;
      else break;
    }
    if (lastIdx < 1) return null;
    if (isUsSettled) {
      const expectedUsDate = resolveExpectedUsTradeDate(cutoff);
      if (list[lastIdx].date < expectedUsDate) {
        return 0;
      }
    }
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
      const bRet = lookupLatestOneDayReturn(code, list, todayPoint.date);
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
  const baseCumProfit = baseline.cumProfitCny;

  const benchBasePrice: Record<string, number> = {};
  for (const code of params.selectedBenchmarks) {
    const list = benchSorted.get(code) || [];
    const base = lookupBenchmarkPrice(code, list, baselineDate);
    if (base && base > 0) benchBasePrice[code] = base;
  }

  let peakFactor = 1;
  let maxDrawdown = 0;

  const series: ComparisonChartPoint[] = plotPoints.map((p, idx) => {
    const isAnchor = idx === 0;
    const curFactor = p.unitNav;
    const relFactor = isAnchor ? 1 : baseNavFactor > 0 ? curFactor / baseNavFactor : 1;
    const relReturnPct = isAnchor ? 0 : Number(((relFactor - 1) * 100).toFixed(2));
    const profitCny = isAnchor ? 0 : Number((p.cumProfitCny - baseCumProfit).toFixed(2));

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
      const cur = lookupBenchmarkPrice(code, list, p.date);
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


export interface ProductReviewItem {
  key: string;
  holdingId: string | null;
  owner: 'me' | 'partner' | 'joint';
  platform: PlatformKey;
  symbol: string;
  name: string;
  market: Holding['market'];
  underlyingClass: UnderlyingClass;
  currency: CurrencyCode;
  status: 'active' | 'closed';
  isReceivable: boolean;
  shares: number;
  avgCost: number;
  livePrice: number;
  currentValueCny: number;
  currentCostCny: number;
  soldShares: number;
  avgSellPrice: number;
  investedCostCny: number;
  unrealizedPnlCny: number;
  realizedPnlCny: number;
  dividendCny: number;
  totalPnlCny: number;
  returnPct: number;
  txCount: number;
  sellCount: number;
  firstTxDate: string | null;
  lastTxDate: string | null;
  transactions: Transaction[];
}

export interface ProductReviewSummary {
  items: ProductReviewItem[];
  activeItems: ProductReviewItem[];
  closedItems: ProductReviewItem[];
  stats: {
    totalProducts: number;
    activeCount: number;
    closedCount: number;
    winCount: number;
    lossCount: number;
    winRatePct: number;
    closedWinCount: number;
    closedLossCount: number;
    closedWinRatePct: number;
    totalUnrealizedPnlCny: number;
    totalRealizedPnlCny: number;
    closedRealizedPnlCny: number;
    totalPnlCny: number;
    totalInvestedCostCny: number;
    overallReturnPct: number;
  };
}

/**
 * Builds a complete product-level review ledger including BOTH active and liquidated/closed
 * products so cleared holdings (e.g. NVDS) always participate in historical return review,
 * win-rate statistics, and transaction attribution.
 */
export function buildProductReviewSummary(params: {
  holdings: Holding[];
  quotes: MarketQuote[];
  fxRates: FxRate[];
  transactions: Transaction[];
  scope: ScopeKey;
  includeCashAndReceivable?: boolean;
}): ProductReviewSummary {
  const fxMap = buildFxMap(params.fxRates);
  const activeEnriched = enrichHoldings(params.holdings, params.quotes, params.fxRates, params.scope);
  const enrichedById = new Map<string, EnrichedHolding>();
  for (const eh of activeEnriched) {
    enrichedById.set(eh.id, eh);
  }

  const scopedHoldings = params.holdings.filter(
    (h) => params.scope === 'all' || h.owner === params.scope
  );
  const scopedTxs = params.transactions.filter(
    (tx) => params.scope === 'all' || tx.owner === params.scope
  );

  const txByHoldingId = new Map<string, Transaction[]>();
  const txByKey = new Map<string, Transaction[]>();
  for (const tx of scopedTxs) {
    if (tx.holding_id) {
      const list = txByHoldingId.get(tx.holding_id) || [];
      list.push(tx);
      txByHoldingId.set(tx.holding_id, list);
    }
    const symKey = `${tx.owner}::${tx.platform}::${tx.symbol.trim().toUpperCase()}`;
    const list2 = txByKey.get(symKey) || [];
    list2.push(tx);
    txByKey.set(symKey, list2);
  }

  const matchedTxIds = new Set<string>();
  const items: ProductReviewItem[] = [];

  for (const h of scopedHoldings) {
    const receivable = isReceivableHolding(h);
    if (!params.includeCashAndReceivable && !isInvestmentHolding(h)) {
      continue;
    }

    const symKey = `${h.owner}::${h.platform}::${h.symbol.trim().toUpperCase()}`;
    const linked = [
      ...(txByHoldingId.get(h.id) || []),
      ...(txByKey.get(symKey) || []),
    ].filter((tx, idx, arr) => arr.findIndex((other) => other.id === tx.id) === idx);
    linked.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
    for (const tx of linked) matchedTxIds.add(tx.id);

    const eh = enrichedById.get(h.id);
    const isActive = Boolean(h.is_active && Number(h.shares) > 0 && eh);
    const fx = getFxToCny(h.currency, fxMap);

    let realizedPnlCny = 0;
    let dividendCny = 0;
    let soldShares = 0;
    let soldProceedsNative = 0;
    let soldProceedsCny = 0;
    let soldRealizedCny = 0;
    let sellCount = 0;

    for (const tx of linked) {
      const rPnl = resolveTransactionRealizedPnlCny(tx, fxMap);
      realizedPnlCny += rPnl;
      if (tx.tx_type === 'dividend') {
        dividendCny += rPnl;
      } else if (tx.tx_type === 'sell') {
        sellCount += 1;
        const sh = Math.max(0, Number(tx.shares) || 0);
        const pr = Math.max(0, Number(tx.price) || 0);
        const fee = Math.max(0, Number(tx.fee) || 0);
        const txFx = getFxToCny(tx.currency || h.currency, fxMap);
        soldShares += sh;
        soldProceedsNative += sh * pr;
        soldProceedsCny += (sh * pr - fee) * txFx;
        soldRealizedCny += rPnl;
      }
    }

    // Skip inactive holdings that have zero transactions and zero shares/PnL (e.g., emptied cash buckets)
    if (!isActive && linked.length === 0 && Math.abs(realizedPnlCny) < 1e-6) {
      continue;
    }

    const avgCost = Number(h.avg_cost) || 0;
    const avgSellPrice = soldShares > 0 ? soldProceedsNative / soldShares : Number(h.manual_price) || 0;
    const inferredSoldCostCny =
      soldShares > 0 && avgCost > 0
        ? soldShares * avgCost * fx
        : Math.max(0, soldProceedsCny - soldRealizedCny);

    const currentValueCny = isActive && eh ? eh.marketValueCny : 0;
    const currentCostCny = isActive && eh ? eh.costBasisCny : 0;
    const unrealizedPnlCny = isActive && eh ? eh.totalPnlCny : 0;
    const totalPnlCny = unrealizedPnlCny + realizedPnlCny;
    const investedCostCny = currentCostCny + inferredSoldCostCny;
    const returnPct = investedCostCny > 0 ? (totalPnlCny / investedCostCny) * 100 : 0;

    const dates = linked.map((tx) => tx.tx_date).filter(Boolean).sort();
    items.push({
      key: `${h.id}`,
      holdingId: h.id,
      owner: h.owner,
      platform: (PLATFORM_META[h.platform] ? h.platform : 'other') as PlatformKey,
      symbol: h.symbol,
      name: h.name,
      market: h.market,
      underlyingClass: h.underlying_class,
      currency: h.currency,
      status: isActive ? 'active' : 'closed',
      isReceivable: receivable,
      shares: isActive && eh ? eh.shares : 0,
      avgCost,
      livePrice: isActive && eh ? eh.livePrice : avgSellPrice,
      currentValueCny,
      currentCostCny,
      soldShares,
      avgSellPrice,
      investedCostCny,
      unrealizedPnlCny,
      realizedPnlCny,
      dividendCny,
      totalPnlCny,
      returnPct,
      txCount: linked.length,
      sellCount,
      firstTxDate: dates[0] || null,
      lastTxDate: dates[dates.length - 1] || null,
      transactions: linked,
    });
  }

  // Also include orphan transactions whose holding row was deleted in the past
  const orphanGroups = new Map<string, Transaction[]>();
  for (const tx of scopedTxs) {
    if (matchedTxIds.has(tx.id)) continue;
    const key = `${tx.owner}::${tx.platform}::${tx.symbol.trim().toUpperCase()}`;
    const list = orphanGroups.get(key) || [];
    list.push(tx);
    orphanGroups.set(key, list);
  }

  for (const [key, txs] of orphanGroups.entries()) {
    txs.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
    const sample = txs[0];
    let realizedPnlCny = 0;
    let dividendCny = 0;
    let soldShares = 0;
    let soldProceedsNative = 0;
    let soldProceedsCny = 0;
    let soldRealizedCny = 0;
    let sellCount = 0;

    for (const tx of txs) {
      const rPnl = resolveTransactionRealizedPnlCny(tx, fxMap);
      realizedPnlCny += rPnl;
      if (tx.tx_type === 'dividend') dividendCny += rPnl;
      if (tx.tx_type === 'sell') {
        sellCount += 1;
        const sh = Math.max(0, Number(tx.shares) || 0);
        const pr = Math.max(0, Number(tx.price) || 0);
        const fee = Math.max(0, Number(tx.fee) || 0);
        const txFx = getFxToCny(tx.currency, fxMap);
        soldShares += sh;
        soldProceedsNative += sh * pr;
        soldProceedsCny += (sh * pr - fee) * txFx;
        soldRealizedCny += rPnl;
      }
    }
    const investedCostCny = Math.max(0, soldProceedsCny - soldRealizedCny);
    const returnPct = investedCostCny > 0 ? (realizedPnlCny / investedCostCny) * 100 : 0;
    const dates = txs.map((tx) => tx.tx_date).filter(Boolean).sort();

    items.push({
      key: `orphan::${key}`,
      holdingId: null,
      owner: sample.owner,
      platform: (PLATFORM_META[sample.platform] ? sample.platform : 'other') as PlatformKey,
      symbol: sample.symbol,
      name: sample.name,
      market: 'CN_STOCK',
      underlyingClass: 'OTHER',
      currency: sample.currency,
      status: 'closed',
      isReceivable: false,
      shares: 0,
      avgCost: soldShares > 0 && investedCostCny > 0 ? investedCostCny / getFxToCny(sample.currency, fxMap) / soldShares : 0,
      livePrice: soldShares > 0 ? soldProceedsNative / soldShares : 0,
      currentValueCny: 0,
      currentCostCny: 0,
      soldShares,
      avgSellPrice: soldShares > 0 ? soldProceedsNative / soldShares : 0,
      investedCostCny,
      unrealizedPnlCny: 0,
      realizedPnlCny,
      dividendCny,
      totalPnlCny: realizedPnlCny,
      returnPct,
      txCount: txs.length,
      sellCount,
      firstTxDate: dates[0] || null,
      lastTxDate: dates[dates.length - 1] || null,
      transactions: txs,
    });
  }

  items.sort((a, b) => Math.abs(b.totalPnlCny) - Math.abs(a.totalPnlCny));
  const activeItems = items.filter((item) => item.status === 'active');
  const closedItems = items.filter((item) => item.status === 'closed');

  const evaluated = items.filter((item) => Math.abs(item.totalPnlCny) >= 0.01);
  const winCount = evaluated.filter((item) => item.totalPnlCny > 0).length;
  const lossCount = evaluated.filter((item) => item.totalPnlCny < 0).length;
  const winRatePct = evaluated.length > 0 ? (winCount / evaluated.length) * 100 : 0;

  const closedEvaluated = closedItems.filter((item) => Math.abs(item.totalPnlCny) >= 0.01);
  const closedWinCount = closedEvaluated.filter((item) => item.totalPnlCny > 0).length;
  const closedLossCount = closedEvaluated.filter((item) => item.totalPnlCny < 0).length;
  const closedWinRatePct = closedEvaluated.length > 0 ? (closedWinCount / closedEvaluated.length) * 100 : 0;

  const totalUnrealizedPnlCny = items.reduce((sum, item) => sum + item.unrealizedPnlCny, 0);
  const totalRealizedPnlCny = items.reduce((sum, item) => sum + item.realizedPnlCny, 0);
  const closedRealizedPnlCny = closedItems.reduce((sum, item) => sum + item.realizedPnlCny, 0);
  const totalPnlCny = totalUnrealizedPnlCny + totalRealizedPnlCny;
  const totalInvestedCostCny = items.reduce((sum, item) => sum + item.investedCostCny, 0);
  const overallReturnPct = totalInvestedCostCny > 0 ? (totalPnlCny / totalInvestedCostCny) * 100 : 0;

  return {
    items,
    activeItems,
    closedItems,
    stats: {
      totalProducts: items.length,
      activeCount: activeItems.length,
      closedCount: closedItems.length,
      winCount,
      lossCount,
      winRatePct,
      closedWinCount,
      closedLossCount,
      closedWinRatePct,
      totalUnrealizedPnlCny,
      totalRealizedPnlCny,
      closedRealizedPnlCny,
      totalPnlCny,
      totalInvestedCostCny,
      overallReturnPct,
    },
  };
}


export interface PlatformInvestmentSummary {
  platform: PlatformKey;
  label: string;
  short: string;
  color: string;
  holdingCount: number;
  closedCount: number;
  owners: OwnerKey[];
  marketValueCny: number;
  costBasisCny: number;
  totalInvestedCostCny: number;
  prevCloseValueCny: number;
  dailyPnlCny: number;
  dailyPnlPct: number;
  unrealizedPnlCny: number;
  realizedPnlCny: number;
  totalPnlCny: number;
  totalPnlPct: number;
  weightPct: number;
  pendingNavCount: number;
  allNavPending: boolean;
  holdingNames: string[];
  holdingSymbols: string[];
}

/**
 * Aggregates active & realized investment metrics per platform for the "全部平台" summary view.
 * Strictly excludes cash reserves and personal receivables (债权/借出).
 */
export function buildPlatformInvestmentSummaries(params: {
  enrichedHoldings: EnrichedHolding[];
  allRawHoldings: Holding[];
  quotes: MarketQuote[];
  fxRates: FxRate[];
  transactions: Transaction[];
  scope: ScopeKey;
  todayDate?: string;
}): PlatformInvestmentSummary[] {
  const fxMap = buildFxMap(params.fxRates);
  const effectiveToday =
    params.todayDate || resolveFundNavDisplayWindow().displayTradingDate;

  const activeInvestments = params.enrichedHoldings.filter((h) => isInvestmentHolding(h));
  const review = buildProductReviewSummary({
    holdings: params.allRawHoldings,
    quotes: params.quotes,
    fxRates: params.fxRates,
    transactions: params.transactions,
    scope: params.scope,
    includeCashAndReceivable: false,
  });

  const quoteBySymbol = new Map<string, MarketQuote>();
  for (const q of params.quotes) {
    quoteBySymbol.set(q.symbol.trim().toUpperCase(), q);
  }
  const holdingById = new Map<string, Holding>();
  const holdingBySym = new Map<string, Holding>();
  for (const h of params.allRawHoldings) {
    holdingById.set(h.id, h);
    holdingBySym.set(`${h.owner}::${h.platform}::${h.symbol.trim().toUpperCase()}`, h);
  }

  interface Acc {
    holdingCount: number;
    closedCount: number;
    owners: Set<OwnerKey>;
    marketValueCny: number;
    costBasisCny: number;
    activeDailyPnlCny: number;
    soldTodayDailyPnlCny: number;
    soldTodayPrevCloseCny: number;
    unrealizedPnlCny: number;
    realizedPnlCny: number;
    reviewInvestedCostCny: number;
    pendingNavCount: number;
    holdingNames: string[];
    holdingSymbols: string[];
  }

  const accMap = new Map<PlatformKey, Acc>();
  const getAcc = (p: PlatformKey): Acc => {
    let acc = accMap.get(p);
    if (!acc) {
      acc = {
        holdingCount: 0,
        closedCount: 0,
        owners: new Set<OwnerKey>(),
        marketValueCny: 0,
        costBasisCny: 0,
        activeDailyPnlCny: 0,
        soldTodayDailyPnlCny: 0,
        soldTodayPrevCloseCny: 0,
        unrealizedPnlCny: 0,
        realizedPnlCny: 0,
        reviewInvestedCostCny: 0,
        pendingNavCount: 0,
        holdingNames: [],
        holdingSymbols: [],
      };
      accMap.set(p, acc);
    }
    return acc;
  };

  for (const h of activeInvestments) {
    const pKey = (PLATFORM_META[h.platform] ? h.platform : 'other') as PlatformKey;
    const acc = getAcc(pKey);
    acc.holdingCount += 1;
    if (h.isNavPending) acc.pendingNavCount += 1;
    acc.owners.add(h.owner);
    acc.marketValueCny += h.marketValueCny;
    acc.costBasisCny += h.costBasisCny;
    acc.activeDailyPnlCny += h.dailyPnlCny;
    acc.unrealizedPnlCny += h.totalPnlCny;
    acc.holdingNames.push(h.name);
    acc.holdingSymbols.push(h.symbol);
  }

  // Merge realized PnL & invested cost (including closed investment products, excluding cash/receivable)
  for (const item of review.items) {
    const pKey = (PLATFORM_META[item.platform] ? item.platform : 'other') as PlatformKey;
    const acc = accMap.get(pKey);
    if (!acc && item.status === 'closed' && Math.abs(item.realizedPnlCny) < 1e-6) {
      continue;
    }
    const target = acc || getAcc(pKey);
    target.owners.add(item.owner);
    target.realizedPnlCny += item.realizedPnlCny;
    target.reviewInvestedCostCny += item.investedCostCny;
    if (item.status === 'closed') {
      target.closedCount += 1;
    }
  }

  // Include same-day sell/liquidation intraday PnL vs prev_close per platform
  for (const tx of params.transactions) {
    if (params.scope !== 'all' && tx.owner !== params.scope) continue;
    if (tx.tx_date !== effectiveToday) continue;
    const matchedH =
      (tx.holding_id ? holdingById.get(tx.holding_id) : undefined) ||
      holdingBySym.get(`${tx.owner}::${tx.platform}::${tx.symbol.trim().toUpperCase()}`);
    if (tx.tx_type !== 'sell' && !closedBuy(tx, matchedH)) continue;
    if (matchedH && !isInvestmentHolding(matchedH)) continue;

    const soldShares = Math.max(0, Number(tx.shares) || 0);
    const sellPrice = Number(tx.price) || 0;
    if (soldShares <= 0 || sellPrice <= 0) continue;

    const pKey = (PLATFORM_META[tx.platform] ? tx.platform : 'other') as PlatformKey;
    const acc = getAcc(pKey);
    const symUpper = tx.symbol.trim().toUpperCase();
    const qSymUpper = (matchedH?.quote_symbol || symUpper).trim().toUpperCase();
    const quote = quoteBySymbol.get(symUpper) || quoteBySymbol.get(qSymUpper);
    const prevClose =
      quote && quote.prev_close != null && Number(quote.prev_close) > 0
        ? Number(quote.prev_close)
        : quote && quote.price != null && Number(quote.price) > 0
          ? Number(quote.price)
          : matchedH && Number(matchedH.avg_cost) > 0
            ? Number(matchedH.avg_cost)
            : sellPrice;

    const txFx = getFxToCny(tx.currency, fxMap);
    const fee = Math.max(0, Number(tx.fee) || 0);
    acc.soldTodayDailyPnlCny += ((tx.tx_type === 'buy' ? prevClose - sellPrice : sellPrice - prevClose) * soldShares - fee) * txFx;
    acc.soldTodayPrevCloseCny += tx.tx_type === 'buy' ? fee * txFx : soldShares * prevClose * txFx;
  }

  const totalInvestedValue = Array.from(accMap.values()).reduce(
    (sum, acc) => sum + acc.marketValueCny,
    0
  );

  const ownerOrder: Record<OwnerKey, number> = { me: 0, partner: 1, joint: 2 };
  const rows: PlatformInvestmentSummary[] = [];
  for (const [pKey, acc] of accMap.entries()) {
    if (acc.holdingCount === 0 && acc.closedCount === 0) continue;
    const meta = PLATFORM_META[pKey] || PLATFORM_META.other;
    const dailyPnlCny = acc.activeDailyPnlCny + acc.soldTodayDailyPnlCny;
    const prevValueCny = (acc.marketValueCny - acc.activeDailyPnlCny) + acc.soldTodayPrevCloseCny;
    const dailyPnlPct = prevValueCny > 0 ? (dailyPnlCny / prevValueCny) * 100 : 0;
    const totalPnlCny = acc.unrealizedPnlCny + acc.realizedPnlCny;
    const totalInvestedCostCny =
      acc.reviewInvestedCostCny > 0 ? acc.reviewInvestedCostCny : acc.costBasisCny;
    const totalPnlPct =
      totalInvestedCostCny > 0 ? (totalPnlCny / totalInvestedCostCny) * 100 : 0;
    const weightPct =
      totalInvestedValue > 0 ? (acc.marketValueCny / totalInvestedValue) * 100 : 0;

    rows.push({
      platform: pKey,
      label: meta.label,
      short: meta.short,
      color: meta.color,
      holdingCount: acc.holdingCount,
      closedCount: acc.closedCount,
      owners: Array.from(acc.owners).sort((a, b) => ownerOrder[a] - ownerOrder[b]),
      marketValueCny: acc.marketValueCny,
      costBasisCny: acc.costBasisCny,
      totalInvestedCostCny,
      prevCloseValueCny: prevValueCny,
      dailyPnlCny,
      dailyPnlPct,
      unrealizedPnlCny: acc.unrealizedPnlCny,
      realizedPnlCny: acc.realizedPnlCny,
      totalPnlCny,
      totalPnlPct,
      weightPct,
      pendingNavCount: acc.pendingNavCount,
      allNavPending:
        acc.holdingCount > 0 &&
        acc.pendingNavCount === acc.holdingCount &&
        Math.abs(acc.soldTodayDailyPnlCny) < 1e-6,
      holdingNames: acc.holdingNames,
      holdingSymbols: acc.holdingSymbols,
    });
  }

  return rows.sort((a, b) => b.marketValueCny - a.marketValueCny || Math.abs(b.totalPnlCny) - Math.abs(a.totalPnlCny));
}


export interface TransactionRollbackPlan {
  tx: Transaction;
  holding: Holding | null;
  canRestoreHolding: boolean;
  currentShares: number;
  currentAvgCost: number;
  restoredShares: number;
  restoredAvgCost: number;
  restoredIsActive: boolean;
  inferredFromPnl: boolean;
  inferredSoldShares?: number;
  cashPoolDirection: 'none' | 'refund_to_cash' | 'deduct_from_cash';
  cashPoolAmountNative: number;
  cashPoolOwner: OwnerKey;
  note?: string;
  warning?: string;
}

export function computeTransactionRollback(
  tx: Transaction,
  holding: Holding | null,
  fxRates: FxRate[]
): TransactionRollbackPlan {
  const fxMap = buildFxMap(fxRates);
  const fx = getFxToCny(tx.currency, fxMap);
  const txShares = Math.max(0, Number(tx.shares) || 0);
  const txPrice = Math.max(0, Number(tx.price) || 0);
  const txFee = Math.max(0, Number(tx.fee) || 0);
  const cashPoolOwner = holding ? resolveInvestmentCashPoolOwner(holding) : tx.owner;

  if (!holding) {
    return {
      tx,
      holding: null,
      canRestoreHolding: false,
      currentShares: 0,
      currentAvgCost: 0,
      restoredShares: 0,
      restoredAvgCost: 0,
      restoredIsActive: false,
      inferredFromPnl: false,
      cashPoolDirection: 'none',
      cashPoolAmountNative: 0,
      cashPoolOwner,
      warning: '未找到该笔交易关联的持仓记录，回退将仅删除该条交易流水。',
    };
  }

  const currentShares = Math.max(0, Number(holding.shares) || 0);
  const currentAvgCost = Number(holding.avg_cost) || 0;

  if (tx.tx_type === 'sell') {
    let sharesToAddBack = txShares;
    let inferredFromPnl = false;
    let inferredSoldShares: number | undefined;
    let warning: string | undefined;

    if (
      currentShares <= 1e-6 &&
      tx.realized_pnl_cny != null &&
      Number.isFinite(Number(tx.realized_pnl_cny)) &&
      Math.abs(txPrice - currentAvgCost) > 1e-6 &&
      fx > 0
    ) {
      const recordedPnlCny = Number(tx.realized_pnl_cny);
      const expectedPnlIfFullTx = ((txPrice - currentAvgCost) * txShares - txFee) * fx;
      if (Math.abs(expectedPnlIfFullTx - recordedPnlCny) > 1.0) {
        const inferredSold = (recordedPnlCny / fx + txFee) / (txPrice - currentAvgCost);
        if (Number.isFinite(inferredSold) && inferredSold > 0 && inferredSold < txShares - 1e-3) {
          sharesToAddBack = Number(inferredSold.toFixed(4));
          inferredFromPnl = true;
          inferredSoldShares = sharesToAddBack;
          warning = `检测到该笔卖出份额 (${txShares.toFixed(2)}) 大于卖出前原持仓并触发了清零截断；已根据落袋盈亏自动推算原持仓约为 ${sharesToAddBack.toFixed(2)} 份，您可在下方核对微调后确认回退。`;
        }
      }
    }

    const restoredShares = Number((currentShares + sharesToAddBack).toFixed(6));
    const proceedsNative = Number(Math.max(0, sharesToAddBack * txPrice - txFee).toFixed(4));

    return {
      tx,
      holding,
      canRestoreHolding: true,
      currentShares,
      currentAvgCost,
      restoredShares,
      restoredAvgCost: currentAvgCost,
      restoredIsActive: restoredShares > 0,
      inferredFromPnl,
      inferredSoldShares,
      cashPoolDirection:
        isInvestmentHolding(holding) && proceedsNative > 0 ? 'deduct_from_cash' : 'none',
      cashPoolAmountNative: proceedsNative,
      cashPoolOwner,
      warning,
    };
  }

  if (tx.tx_type === 'buy') {
    const restoredShares = Number(Math.max(0, currentShares - txShares).toFixed(6));
    let restoredAvgCost = currentAvgCost;
    if (restoredShares > 1e-6) {
      const prevTotalCost = currentShares * currentAvgCost - txShares * txPrice - txFee;
      if (prevTotalCost > 0) {
        restoredAvgCost = Number((prevTotalCost / restoredShares).toFixed(6));
      }
    }
    const refundNative = Number((txShares * txPrice + txFee).toFixed(4));
    const warning =
      txShares > currentShares + 1e-4
        ? `当前持仓份额 (${currentShares.toFixed(2)}) 小于该笔买入份额 (${txShares.toFixed(2)})，回退后份额将归零，请核对。`
        : undefined;

    return {
      tx,
      holding,
      canRestoreHolding: true,
      currentShares,
      currentAvgCost,
      restoredShares,
      restoredAvgCost,
      restoredIsActive: restoredShares > 0,
      inferredFromPnl: false,
      cashPoolDirection:
        isInvestmentHolding(holding) && refundNative > 0 ? 'refund_to_cash' : 'none',
      cashPoolAmountNative: refundNative,
      cashPoolOwner,
      warning,
    };
  }

  if (tx.tx_type === 'dividend') {
    return {
      tx,
      holding,
      canRestoreHolding: true,
      currentShares,
      currentAvgCost,
      restoredShares: currentShares,
      restoredAvgCost: currentAvgCost,
      restoredIsActive: holding.is_active,
      inferredFromPnl: false,
      cashPoolDirection: 'none',
      cashPoolAmountNative: 0,
      cashPoolOwner,
      note: '将删除该笔分红流水，不影响持仓份额与成本价。',
    };
  }

  return {
    tx,
    holding,
    canRestoreHolding: true,
    currentShares,
    currentAvgCost,
    restoredShares: currentShares,
    restoredAvgCost: currentAvgCost,
    restoredIsActive: holding.is_active,
    inferredFromPnl: false,
    cashPoolDirection: 'none',
    cashPoolAmountNative: 0,
    cashPoolOwner,
    warning: '该类型为调账流水，无法自动推算调整前份额；可在下方直接填写需要恢复的目标份额。',
  };
}


export interface PeriodProductAttribution {
  key: string;
  symbol: string;
  name: string;
  platforms: PlatformKey[];
  owners: OwnerKey[];
  periodPnlCny: number;
  periodReturnPct: number;
  capitalBaseCny: number;
  currentValueCny: number;
  realizedPnlInPeriodCny: number;
  isActive: boolean;
  activeDays: number;
}

export interface PeriodProductBreakdownResult {
  items: PeriodProductAttribution[];
  totalPnlCny: number;
  coverage: 'exact_today' | 'exact_snapshots' | 'hybrid_fallback';
  coveredDays: number;
  totalDays: number;
}

function normalizeProductGroupKey(symbol: string, name: string): string {
  const sym = (symbol || '').trim().toUpperCase();
  if (sym && sym !== '-' && sym !== 'N/A') {
    return sym;
  }
  return `NAME::${(name || '').trim()}`;
}

export function buildHoldingAttributionKey(params: {
  owner: OwnerKey;
  platform: PlatformKey;
  symbol: string;
  name: string;
}): string {
  const sym = (params.symbol || '').trim().toUpperCase();
  const idPart = sym && sym !== '-' ? sym : (params.name || '').trim();
  return `${params.owner}:${params.platform}:${idPart}`;
}

export function buildLiveDailyHoldingAttributionMap(params: {
  enrichedHoldings: EnrichedHolding[];
  allRawHoldings: Holding[];
  quotes: MarketQuote[];
  fxRates: FxRate[];
  transactions: Transaction[];
  scope: ScopeKey;
  todayDate: string;
  manualNavDeltaByHoldingId?: Record<string, number>;
}): Record<string, SnapshotHoldingAttribution> {
  const fxMap = buildFxMap(params.fxRates);
  const quoteMap = new Map<string, MarketQuote>();
  for (const q of params.quotes) {
    quoteMap.set(q.symbol.trim().toUpperCase(), q);
  }
  const holdingById = new Map<string, Holding>();
  for (const h of params.allRawHoldings) {
    holdingById.set(h.id, h);
  }

  const out: Record<string, SnapshotHoldingAttribution> = {};

  for (const h of params.enrichedHoldings) {
    if (!isInvestmentHolding(h)) continue;
    const key = buildHoldingAttributionKey({
      owner: h.owner,
      platform: h.platform,
      symbol: h.symbol,
      name: h.name,
    });
    const manualDelta = params.manualNavDeltaByHoldingId?.[h.id] || 0;
    const dayPnl = h.dailyPnlCny + manualDelta;
    const existing = out[key];
    if (existing) {
      existing.value_cny = Number((existing.value_cny + h.marketValueCny).toFixed(2));
      existing.cost_cny = Number((existing.cost_cny + h.costBasisCny).toFixed(2));
      existing.daily_pnl_cny = Number((existing.daily_pnl_cny + dayPnl).toFixed(2));
      existing.unrealized_pnl_cny = Number((existing.unrealized_pnl_cny + h.totalPnlCny).toFixed(2));
      existing.is_active = existing.is_active || (h.is_active && h.shares > 0);
    } else {
      out[key] = {
        symbol: h.symbol,
        name: h.name,
        platform: h.platform,
        owner: h.owner,
        value_cny: Number(h.marketValueCny.toFixed(2)),
        cost_cny: Number(h.costBasisCny.toFixed(2)),
        daily_pnl_cny: Number(dayPnl.toFixed(2)),
        unrealized_pnl_cny: Number(h.totalPnlCny.toFixed(2)),
        realized_pnl_cny: 0,
        is_active: Boolean(h.is_active && h.shares > 0),
      };
    }
  }

  for (const tx of params.transactions) {
    if (params.scope !== 'all' && tx.owner !== params.scope) continue;
    if (tx.tx_date !== params.todayDate) continue;
    const matched = tx.holding_id ? holdingById.get(tx.holding_id) : undefined;
    if (tx.tx_type !== 'sell' && tx.tx_type !== 'dividend' && !closedBuy(tx, matched)) continue;
    if (matched && !isInvestmentHolding(matched)) continue;

    const key = buildHoldingAttributionKey({
      owner: tx.owner,
      platform: tx.platform,
      symbol: tx.symbol,
      name: tx.name || matched?.name || tx.symbol,
    });
    const fx = getFxToCny(tx.currency, fxMap);
    const fee = Math.max(0, Number(tx.fee) || 0);
    const shares = Math.max(0, Number(tx.shares) || 0);
    const price = Number(tx.price) || 0;

    let extraDayPnl = 0;
    let extraRealized = Number(tx.realized_pnl_cny) || 0;
    if ((tx.tx_type === 'sell' || tx.tx_type === 'buy') && shares > 0 && price > 0) {
      const q = quoteMap.get(tx.symbol.trim().toUpperCase());
      const prevClose =
        q && Number(q.prev_close) > 0
          ? Number(q.prev_close)
          : q && Number(q.price) > 0
            ? Number(q.price)
            : matched && Number(matched.avg_cost) > 0
              ? Number(matched.avg_cost)
              : price;
      extraDayPnl = ((tx.tx_type === 'buy' ? prevClose - price : price - prevClose) * shares - fee) * fx;
    } else if (tx.tx_type === 'dividend') {
      const divCny = Math.abs(extraRealized) > 1e-6 ? extraRealized : Math.max(0, shares * price - fee) * fx;
      extraRealized = divCny;
    }

    const existing = out[key];
    if (existing) {
      existing.daily_pnl_cny = Number((existing.daily_pnl_cny + extraDayPnl).toFixed(2));
      existing.realized_pnl_cny = Number(((existing.realized_pnl_cny || 0) + extraRealized).toFixed(2));
    } else {
      out[key] = {
        symbol: tx.symbol,
        name: tx.name || matched?.name || tx.symbol,
        platform: tx.platform,
        owner: tx.owner,
        value_cny: 0,
        cost_cny: 0,
        daily_pnl_cny: Number(extraDayPnl.toFixed(2)),
        unrealized_pnl_cny: 0,
        realized_pnl_cny: Number(extraRealized.toFixed(2)),
        is_active: false,
      };
    }
  }

  return out;
}

export function buildPeriodProductBreakdown(params: {
  snapshots: PortfolioSnapshot[];
  enrichedHoldings: EnrichedHolding[];
  allRawHoldings: Holding[];
  quotes: MarketQuote[];
  fxRates: FxRate[];
  transactions: Transaction[];
  scope: ScopeKey;
  startDate: string | null;
  endDate: string | null;
  baselineDate: string;
  todayDate: string;
  isTodayOnly: boolean;
}): PeriodProductBreakdownResult {
  const fxMap = buildFxMap(params.fxRates);
  const liveMap = buildLiveDailyHoldingAttributionMap({
    enrichedHoldings: params.enrichedHoldings,
    allRawHoldings: params.allRawHoldings,
    quotes: params.quotes,
    fxRates: params.fxRates,
    transactions: params.transactions,
    scope: params.scope,
    todayDate: params.todayDate,
  });

  const activeGroupSet = new Set<string>();
  const currentValueByGroup = new Map<string, number>();
  for (const h of params.enrichedHoldings) {
    if (!isInvestmentHolding(h)) continue;
    const gKey = normalizeProductGroupKey(h.symbol, h.name);
    if (h.is_active && h.shares > 0) activeGroupSet.add(gKey);
    currentValueByGroup.set(gKey, (currentValueByGroup.get(gKey) || 0) + h.marketValueCny);
  }

  // Realized PnL and sold cost basis per product inside the requested window
  const effStart = params.startDate || '';
  const effEnd = params.endDate || params.todayDate;
  const realizedByGroup = new Map<string, number>();
  const soldNotionalByGroupDate = new Map<string, number>();
  for (const tx of params.transactions) {
    if (params.scope !== 'all' && tx.owner !== params.scope) continue;
    if (effStart && tx.tx_date < effStart) continue;
    if (effEnd && tx.tx_date > effEnd) continue;
    if (tx.tx_type !== 'sell' && tx.tx_type !== 'dividend') continue;
    const gKey = normalizeProductGroupKey(tx.symbol, tx.name);
    const fx = getFxToCny(tx.currency, fxMap);
    const rp =
      Math.abs(Number(tx.realized_pnl_cny) || 0) > 1e-6
        ? Number(tx.realized_pnl_cny)
        : tx.tx_type === 'dividend'
          ? Math.max(0, (Number(tx.shares) || 0) * (Number(tx.price) || 0) - (Number(tx.fee) || 0)) * fx
          : 0;
    realizedByGroup.set(gKey, (realizedByGroup.get(gKey) || 0) + rp);
    if (tx.tx_type === 'sell') {
      const proceedsCny = (Number(tx.shares) || 0) * (Number(tx.price) || 0) * fx;
      const dKey = `${gKey}::${tx.tx_date}`;
      soldNotionalByGroupDate.set(dKey, (soldNotionalByGroupDate.get(dKey) || 0) + proceedsCny);
    }
  }

  // Helper to aggregate one or more daily maps into grouped PeriodProductAttribution[]
  const aggregateDailyMaps = (
    dailyEntries: { date: string; map: Record<string, SnapshotHoldingAttribution> }[]
  ): PeriodProductAttribution[] => {
    interface Acc {
      key: string;
      symbol: string;
      name: string;
      platforms: Set<PlatformKey>;
      owners: Set<OwnerKey>;
      periodPnlCny: number;
      navFactor: number;
      navChained: boolean;
      maxCapitalBaseCny: number;
      lastValueCny: number;
      activeDays: number;
    }
    const accMap = new Map<string, Acc>();

    for (const day of dailyEntries) {
      // First merge across platforms/owners on this single day for each product group
      const dayGroups = new Map<
        string,
        {
          symbol: string;
          name: string;
          platforms: PlatformKey[];
          owners: OwnerKey[];
          dayPnl: number;
          dayVal: number;
          dayCost: number;
          isActive: boolean;
        }
      >();

      for (const entry of Object.values(day.map)) {
        if (params.scope !== 'all' && entry.owner !== params.scope) continue;
        const gKey = normalizeProductGroupKey(entry.symbol, entry.name);
        const cur = dayGroups.get(gKey);
        if (cur) {
          cur.dayPnl += Number(entry.daily_pnl_cny) || 0;
          cur.dayVal += Number(entry.value_cny) || 0;
          cur.dayCost += Number(entry.cost_cny) || 0;
          cur.isActive = cur.isActive || Boolean(entry.is_active);
          if (!cur.platforms.includes(entry.platform)) cur.platforms.push(entry.platform);
          if (!cur.owners.includes(entry.owner)) cur.owners.push(entry.owner);
        } else {
          dayGroups.set(gKey, {
            symbol: entry.symbol,
            name: entry.name,
            platforms: [entry.platform],
            owners: [entry.owner],
            dayPnl: Number(entry.daily_pnl_cny) || 0,
            dayVal: Number(entry.value_cny) || 0,
            dayCost: Number(entry.cost_cny) || 0,
            isActive: Boolean(entry.is_active),
          });
        }
      }

      for (const [gKey, dg] of dayGroups.entries()) {
        let acc = accMap.get(gKey);
        if (!acc) {
          acc = {
            key: gKey,
            symbol: dg.symbol,
            name: dg.name,
            platforms: new Set<PlatformKey>(),
            owners: new Set<OwnerKey>(),
            periodPnlCny: 0,
            navFactor: 1,
            navChained: false,
            maxCapitalBaseCny: 0,
            lastValueCny: 0,
            activeDays: 0,
          };
          accMap.set(gKey, acc);
        }
        for (const p of dg.platforms) acc.platforms.add(p);
        for (const o of dg.owners) acc.owners.add(o);
        if (dg.name && dg.name.length > acc.name.length) acc.name = dg.name;

        const soldNotional = soldNotionalByGroupDate.get(`${gKey}::${day.date}`) || 0;
        let dayBase = dg.dayVal + soldNotional - dg.dayPnl;
        if (dayBase <= 1) {
          dayBase = Math.max(acc.lastValueCny, dg.dayCost, soldNotional - dg.dayPnl);
        }

        acc.periodPnlCny += dg.dayPnl;
        acc.activeDays += 1;
        if (dayBase > acc.maxCapitalBaseCny) acc.maxCapitalBaseCny = dayBase;
        if (dayBase > 1) {
          const stepRet = dg.dayPnl / dayBase;
          if (Number.isFinite(stepRet) && stepRet > -0.99 && stepRet < 10) {
            acc.navFactor = Math.max(0.01, acc.navFactor * (1 + stepRet));
            acc.navChained = true;
          }
        }
        acc.lastValueCny = dg.dayVal;
      }
    }

    const result: PeriodProductAttribution[] = [];
    for (const acc of accMap.values()) {
      const curVal = currentValueByGroup.get(acc.key) ?? acc.lastValueCny;
      const isActive = activeGroupSet.has(acc.key);
      const realizedInPeriod = realizedByGroup.get(acc.key) || 0;
      const retPct = acc.navChained
        ? (acc.navFactor - 1) * 100
        : acc.maxCapitalBaseCny > 1
          ? (acc.periodPnlCny / acc.maxCapitalBaseCny) * 100
          : 0;
      result.push({
        key: acc.key,
        symbol: acc.symbol,
        name: acc.name,
        platforms: Array.from(acc.platforms),
        owners: Array.from(acc.owners),
        periodPnlCny: Number(acc.periodPnlCny.toFixed(2)),
        periodReturnPct: Number(retPct.toFixed(2)),
        capitalBaseCny: Number(acc.maxCapitalBaseCny.toFixed(2)),
        currentValueCny: Number(curVal.toFixed(2)),
        realizedPnlInPeriodCny: Number(realizedInPeriod.toFixed(2)),
        isActive,
        activeDays: acc.activeDays,
      });
    }
    return result;
  };

  // Mode 1: Single-day Today / Friday view
  if (params.isTodayOnly) {
    const items = aggregateDailyMaps([{ date: params.todayDate, map: liveMap }]);
    const totalPnlCny = items.reduce((sum, item) => sum + item.periodPnlCny, 0);
    return {
      items,
      totalPnlCny: Number(totalPnlCny.toFixed(2)),
      coverage: 'exact_today',
      coveredDays: 1,
      totalDays: 1,
    };
  }

  // Mode 2: Multi-day range using snapshots in (baselineDate, endDate]
  const scopedSnaps = params.snapshots
    .filter((s) => s.scope === params.scope)
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));

  const targetDates = scopedSnaps.filter((s) => {
    if (params.baselineDate && s.snapshot_date <= params.baselineDate) return false;
    if (effEnd && s.snapshot_date > effEnd) return false;
    return true;
  });

  const dailyMaps: { date: string; map: Record<string, SnapshotHoldingAttribution> }[] = [];
  let coveredDays = 0;
  let totalDays = 0;
  let seenToday = false;

  for (const snap of targetDates) {
    totalDays += 1;
    if (snap.snapshot_date === params.todayDate && Object.keys(liveMap).length > 0) {
      dailyMaps.push({ date: snap.snapshot_date, map: liveMap });
      coveredDays += 1;
      seenToday = true;
      continue;
    }
    const bh = snap.breakdown?.by_holding;
    if (bh && Object.keys(bh).length > 0) {
      dailyMaps.push({ date: snap.snapshot_date, map: bh });
      coveredDays += 1;
    }
  }

  if (!seenToday && effEnd >= params.todayDate && params.todayDate > params.baselineDate && Object.keys(liveMap).length > 0) {
    totalDays += 1;
    coveredDays += 1;
    dailyMaps.push({ date: params.todayDate, map: liveMap });
  }

  if (totalDays > 0 && coveredDays === totalDays) {
    const items = aggregateDailyMaps(dailyMaps);
    const totalPnlCny = items.reduce((sum, item) => sum + item.periodPnlCny, 0);
    return {
      items,
      totalPnlCny: Number(totalPnlCny.toFixed(2)),
      coverage: 'exact_snapshots',
      coveredDays,
      totalDays,
    };
  }

  // Mode 3: Fallback when older snapshots don't have breakdown.by_holding yet
  const review = buildProductReviewSummary({
    holdings: params.allRawHoldings,
    quotes: params.quotes,
    fxRates: params.fxRates,
    transactions: params.transactions,
    scope: params.scope,
  });

  const groupedFallback = new Map<
    string,
    {
      symbol: string;
      name: string;
      platforms: Set<PlatformKey>;
      owners: Set<OwnerKey>;
      pnl: number;
      base: number;
      curVal: number;
      realizedInPeriod: number;
      isActive: boolean;
    }
  >();

  for (const r of review.items) {
    const isAct = r.status === 'active';
    const gKey = normalizeProductGroupKey(r.symbol, r.name);
    const periodRealized = realizedByGroup.get(gKey) || 0;
    if (!isAct && Math.abs(periodRealized) <= 1e-6) continue;
    const estPnl = isAct ? r.unrealizedPnlCny + periodRealized : periodRealized;
    const estBase = r.investedCostCny > 1 ? r.investedCostCny : Math.max(r.currentValueCny, Math.abs(estPnl));

    const existing = groupedFallback.get(gKey);
    if (existing) {
      existing.platforms.add(r.platform);
      existing.owners.add(r.owner);
      existing.pnl += isAct ? r.unrealizedPnlCny : 0;
      existing.base += estBase;
      existing.curVal += r.currentValueCny;
      existing.isActive = existing.isActive || isAct;
    } else {
      groupedFallback.set(gKey, {
        symbol: r.symbol,
        name: r.name,
        platforms: new Set<PlatformKey>([r.platform]),
        owners: new Set<OwnerKey>([r.owner]),
        pnl: estPnl,
        base: estBase,
        curVal: r.currentValueCny,
        realizedInPeriod: periodRealized,
        isActive: isAct,
      });
    }
  }

  const fallbackItems: PeriodProductAttribution[] = [];
  for (const [gKey, acc] of groupedFallback.entries()) {
    const retPct = acc.base > 1 ? (acc.pnl / acc.base) * 100 : 0;
    fallbackItems.push({
      key: gKey,
      symbol: acc.symbol,
      name: acc.name,
      platforms: Array.from(acc.platforms),
      owners: Array.from(acc.owners),
      periodPnlCny: Number(acc.pnl.toFixed(2)),
      periodReturnPct: Number(retPct.toFixed(2)),
      capitalBaseCny: Number(acc.base.toFixed(2)),
      currentValueCny: Number(acc.curVal.toFixed(2)),
      realizedPnlInPeriodCny: Number(acc.realizedInPeriod.toFixed(2)),
      isActive: acc.isActive,
      activeDays: Math.max(1, coveredDays),
    });
  }

  const totalPnlCny = fallbackItems.reduce((sum, item) => sum + item.periodPnlCny, 0);
  return {
    items: fallbackItems,
    totalPnlCny: Number(totalPnlCny.toFixed(2)),
    coverage: 'hybrid_fallback',
    coveredDays,
    totalDays: Math.max(1, totalDays),
  };
}
