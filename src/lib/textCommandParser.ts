import type {
  AppSettings,
  CurrencyCode,
  EnrichedHolding,
  MarketType,
  OwnerKey,
  PlatformKey,
  UnderlyingClass,
} from '../types';
import { PLATFORM_META } from '../types';
import { getFxToCny, isProvidentFundHolding, isReceivableHolding } from './calculations';
import { inferAssetMeta } from './parsers';

export type ParsedActionKind =
  | 'tx_buy'
  | 'tx_sell'
  | 'tx_dividend'
  | 'update_holding'
  | 'create_holding'
  | 'cash_flow';

export interface ProposedTextAction {
  id: string;
  selected: boolean;
  kind: ParsedActionKind;
  summary: string;
  sourceEngine: 'ai' | 'local';
  warning?: string;
  holdingId?: string;
  txDate?: string;
  shares?: number;
  price?: number;
  amountNative?: number;
  fee?: number;
  thesis?: string;
  updates?: {
    symbol?: string;
    name?: string;
    owner?: OwnerKey;
    platform?: PlatformKey;
    market?: MarketType;
    underlying_class?: UnderlyingClass;
    currency?: CurrencyCode;
    shares?: number;
    avg_cost?: number;
    manual_price?: number | null;
    tags?: string[];
    notes?: string;
  };
  cashFlow?: {
    flow_type: 'deposit' | 'withdraw';
    owner: OwnerKey;
    platform: PlatformKey;
    flow_date: string;
    amount: number;
    currency: CurrencyCode;
    note: string;
  };
}

export interface TextCommandParseResult {
  engine: 'ai' | 'local';
  actions: ProposedTextAction[];
  fallbackReason?: string;
}

const PLATFORM_KEYWORDS: Record<PlatformKey, string[]> = {
  chuancai: ['川财', '川财证券'],
  gtht: ['国泰海通', '国泰君安', '海通', 'gtht'],
  chengqi: ['诚奇', '诚奇500', '诚奇中证500'],
  schwab: ['schwab', '嘉信', '嘉信理财', '美股账户'],
  alipay: ['支付宝', '蚂蚁', '蚂蚁财富'],
  invesco: ['景顺', '景顺长城', '景顺基金'],
  jd_gold: ['京东黄金', '京东金融', '积存金', '京东'],
  hsbc_hk: ['汇丰', '汇丰香港', 'hsbc'],
  other: ['其他平台'],
};

const DOMAIN_ALIASES: Array<[string, string[]]> = [
  ['纳指', ['纳斯达克', 'qqq', 'ndx']],
  ['标普', ['标普500', 'voo', 'spy', 'spx']],
  ['黄金', ['积存金', 'au9999', '沪金', 'gold', 'gld']],
  ['沪深300', ['300etf', '510300']],
  ['中证500', ['500指增', '诚奇', '510500']],
  ['茅台', ['贵州茅台', '600519']],
  ['腾讯', ['腾讯控股', '00700', '700']],
];

function makeId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeStr(input: string): string {
  return input.toLowerCase().replace(/[\s\-_()（）【】[\].,，。:：;；"'`]/g, '');
}

function parseNumberWithMultiplier(numStr: string, mult?: string): number {
  const base = Number(numStr.replace(/,/g, ''));
  if (!Number.isFinite(base)) return 0;
  if (!mult) return base;
  const m = mult.toLowerCase();
  if (m === '万' || m === 'w') return base * 10000;
  if (m === '千' || m === 'k') return base * 1000;
  return base;
}

function detectOwner(clause: string, settings: AppSettings): OwnerKey | undefined {
  const lower = clause.toLowerCase();
  if (settings.joint_label && clause.includes(settings.joint_label)) return 'joint';
  if (settings.partner_label && clause.includes(settings.partner_label)) return 'partner';
  if (settings.me_label && clause.includes(settings.me_label)) return 'me';
  if (/(共同|一起|俩人|两人|家用)/.test(clause)) return 'joint';
  if (/(男朋友|男友|对象|伴侣|他的|她的|对方)/.test(clause)) return 'partner';
  if (/(我的|我把|我给|我自己|我刚|我今天|本人)/.test(clause) || lower.startsWith('我')) return 'me';
  return undefined;
}

function detectPlatform(clause: string): PlatformKey | undefined {
  const lower = clause.toLowerCase();
  for (const [platform, words] of Object.entries(PLATFORM_KEYWORDS) as Array<[PlatformKey, string[]]>) {
    for (const word of words) {
      if (lower.includes(word.toLowerCase())) {
        return platform;
      }
    }
  }
  return undefined;
}

function detectCurrency(unit: string | undefined, fallback: CurrencyCode): CurrencyCode {
  if (!unit) return fallback;
  const u = unit.toLowerCase();
  if (u.includes('美元') || u.includes('美金') || u.includes('刀') || u.includes('usd') || u === '$') {
    return 'USD';
  }
  if (u.includes('港币') || u.includes('港元') || u.includes('hkd') || u === 'hk$') {
    return 'HKD';
  }
  if (u.includes('元') || u.includes('块') || u.includes('人民币') || u.includes('cny') || u.includes('rmb') || u === '¥') {
    return 'CNY';
  }
  return fallback;
}

function detectDate(clause: string, todayDate: string): string {
  const iso = clause.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  if (clause.includes('昨天')) {
    const d = new Date(`${todayDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  if (clause.includes('前天')) {
    const d = new Date(`${todayDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 2);
    return d.toISOString().slice(0, 10);
  }
  return todayDate;
}

function scoreHoldingMatch(
  clause: string,
  holding: EnrichedHolding,
  hintedOwner?: OwnerKey,
  hintedPlatform?: PlatformKey
): number {
  const normClause = normalizeStr(clause);
  const normSym = normalizeStr(holding.symbol);
  const normName = normalizeStr(holding.name);
  const effectiveClause =
    holding.underlying_class === 'BOND_FIXED' || normName.includes('债券')
      ? normClause.replace(/债权/g, '债券')
      : normClause;
  let score = 0;

  if (normSym.length >= 2) {
    const symRegex = new RegExp(`(^|[^a-z0-9])${holding.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
    if (symRegex.test(clause)) {
      score += 110;
    } else if (normSym.length >= 4 && effectiveClause.includes(normSym)) {
      score += 95;
    }
  }

  if (normName.length >= 2 && effectiveClause.includes(normName)) {
    score += 100;
  } else if (normName.length >= 2) {
    // Longest shared substring (length >= 2)
    let longest = 0;
    for (let i = 0; i < normName.length; i += 1) {
      for (let len = 2; len <= normName.length - i; len += 1) {
        const sub = normName.slice(i, i + len);
        if (effectiveClause.includes(sub) && len > longest) {
          longest = len;
        }
      }
    }
    if (longest >= 4) score += 75 + longest * 3;
    else if (longest === 3) score += 60;
    else if (longest === 2) score += 38;
  }

  // Domain alias matching
  for (const [key, aliases] of DOMAIN_ALIASES) {
    const group = [key, ...aliases];
    const clauseHits = group.some((w) => effectiveClause.includes(normalizeStr(w)));
    const holdingHits = group.some(
      (w) => normName.includes(normalizeStr(w)) || normSym.includes(normalizeStr(w))
    );
    if (clauseHits && holdingHits) {
      score += 45;
    }
  }

  if (hintedPlatform && holding.platform === hintedPlatform) {
    score += 28;
  }
  if (hintedOwner && holding.owner === hintedOwner) {
    score += 14;
  }

  return score;
}

function findBestHolding(
  clause: string,
  holdings: EnrichedHolding[],
  hintedOwner?: OwnerKey,
  hintedPlatform?: PlatformKey
): { holding: EnrichedHolding | null; score: number } {
  let best: EnrichedHolding | null = null;
  let bestScore = 0;
  for (const h of holdings) {
    const s = scoreHoldingMatch(clause, h, hintedOwner, hintedPlatform);
    if (s > bestScore) {
      bestScore = s;
      best = h;
    }
  }
  return { holding: bestScore >= 38 ? best : null, score: bestScore };
}

function splitClauses(rawText: string): string[] {
  return rawText
    .split(/[\n;；]+|(?=[,，]\s*(?:然后|再|并|并且|同时|另外|顺便|还有))/)
    .map((s) => s.replace(/^[,，\s]+/, '').trim())
    .filter((s) => s.length >= 2);
}

function extractExplicitPrice(clause: string): number | undefined {
  const m = clause.match(/(?:单价|成交价|价格|均价|按|以|@)\s*(?:为|是|到)?\s*[¥$HK]*\s*(\d+(?:\.\d+)?)/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

function extractFee(clause: string): number {
  const m = clause.match(/(?:手续费|佣金|费率|费用)\s*(?:为|是)?\s*[¥$]*\s*(\d+(?:\.\d+)?)/i);
  if (!m) return 0;
  const val = Number(m[1]);
  return Number.isFinite(val) && val >= 0 ? val : 0;
}

function extractAmountAndCurrency(clause: string): { amount: number; unit: string } | null {
  // Strip explicit price & fee phrases first so we don't mistake price for transaction amount
  const cleaned = clause
    .replace(/(?:单价|成交价|价格|均价|按|以|@)\s*(?:为|是|到)?\s*[¥$HK]*\s*\d+(?:\.\d+)?\s*(?:元|块|美元|美金|港币)?/gi, ' ')
    .replace(/(?:手续费|佣金|费用)\s*(?:为|是)?\s*[¥$]*\s*\d+(?:\.\d+)?\s*(?:元|块|美元|港币)?/gi, ' ');

  const amountMatch = cleaned.match(
    /(?:¥|\$|HK\$)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万|千|[wkWK])?\s*(元|块|人民币|美元|美金|刀|港币|港元|CNY|RMB|USD|HKD)/i
  );
  if (amountMatch) {
    const val = parseNumberWithMultiplier(amountMatch[1], amountMatch[2]);
    if (val > 0) return { amount: val, unit: amountMatch[3] };
  }

  const prefixCurrency = cleaned.match(/(¥|\$|HK\$)\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万|千|[wkWK])?/i);
  if (prefixCurrency) {
    const val = parseNumberWithMultiplier(prefixCurrency[2], prefixCurrency[3]);
    if (val > 0) return { amount: val, unit: prefixCurrency[1] };
  }
  return null;
}

function extractSharesAndUnit(clause: string): { quantity: number; unit: string } | null {
  const cleaned = clause
    .replace(/(?:单价|成交价|价格|均价|按|以|@)\s*(?:为|是|到)?\s*[¥$HK]*\s*\d+(?:\.\d+)?/gi, ' ')
    .replace(/(?:手续费|佣金|费用)\s*(?:为|是)?\s*[¥$]*\s*\d+(?:\.\d+)?/gi, ' ');

  const m = cleaned.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万|千|[wkWK])?\s*(股|份|克|g|手)/i);
  if (!m) return null;
  const val = parseNumberWithMultiplier(m[1], m[2]);
  if (val <= 0) return null;
  return { quantity: val, unit: m[3].toLowerCase() };
}

function convertToNativeCurrency(
  amount: number,
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode,
  fxMap: Record<string, number>
): number {
  if (fromCurrency === toCurrency) return amount;
  const fromToCny = getFxToCny(fromCurrency, fxMap);
  const toToCny = getFxToCny(toCurrency, fxMap);
  if (toToCny <= 0) return amount;
  return (amount * fromToCny) / toToCny;
}

/**
 * Zero-config local Chinese/English natural-language parser for quick rebalancing & edits.
 */
export function parseTextCommandsLocally(params: {
  text: string;
  holdings: EnrichedHolding[];
  settings: AppSettings;
  fxMap: Record<string, number>;
  todayDate: string;
}): ProposedTextAction[] {
  const clauses = splitClauses(params.text);
  const actions: ProposedTextAction[] = [];

  clauses.forEach((clause, idx) => {
    const owner = detectOwner(clause, params.settings);
    const platform = detectPlatform(clause);
    const txDate = detectDate(clause, params.todayDate);
    const fee = extractFee(clause);

    const hasTradeVerb = /(买入|多买|加仓|申购|定投|补仓|买了|买进|建仓|卖出|减仓|赎回|清仓|止盈|止损|卖掉|卖了|分红|派息)/.test(clause);
    const hasCashFlowVerb = /(外部转入|转入新资金|转入|入金|充值|打入|提现|出金|转出|取现)/.test(clause);
    const hasNavUpdate = /(?:最新)?(?:单位)?净值(?:更新|改|调|调整|变|设)?\s*(?:为|成|是|到)?\s*(\d+(?:\.\d+)?)/.exec(clause);
    const hasCostUpdate = /(?:成本价?|均价)(?:更新|改|调|调整|变|设)?\s*(?:为|成|是|到)\s*[¥$HK]*\s*(\d+(?:\.\d+)?)/.exec(clause);
    const hasSharesSet = /(?:持仓|份额|股数|克数)(?:更新|改|调|调整|变|设)?\s*(?:为|成|是|到)\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万|千|[wkWK])?/.exec(clause);
    const hasNoteUpdate = /(?:备注|笔记)(?:更新|改|调|调整|设|加上|添加|写上)?\s*(?:为|成|是)?\s*[:：]?\s*(.+)$/.exec(clause);

    // -1. Dedicated Receivable / Loan-out commands:
    // e.g. "我借给小明10000元" / "小明还了我3000元" / "小明还清了"
    const lendMatch = /(?:借给|借出给|外借给|借了给)\s*([^\d,，。；;\s]{1,16})/.exec(clause);
    const repayMatch = /([^\d,，。；;\s]{1,16}?)(?:还了我|还给?我|归还了?|还款|还了)\s*/.exec(clause);
    const settledMatch = /([^\d,，。；;\s]{1,16}?)(?:还清了?|结清了?|全部还清)/.exec(clause);

    if (settledMatch && !hasTradeVerb) {
      const borrower = settledMatch[1].replace(/^(?:我的|男朋友|我俩|共同|对方)/, '').trim();
      const matchedLoan = params.holdings.find(
        (h) =>
          isReceivableHolding(h) &&
          (!owner || h.owner === owner) &&
          (borrower ? h.name.includes(borrower) : true)
      );
      if (matchedLoan) {
        actions.push({
          id: makeId('local-loan-settled', idx),
          selected: true,
          kind: 'update_holding',
          sourceEngine: 'local',
          holdingId: matchedLoan.id,
          updates: { shares: 0, avg_cost: 1, manual_price: 1 },
          summary: `债权结清：${matchedLoan.name} 剩余未还 → 0 ${matchedLoan.currency}`,
        });
        return;
      }
    }

    if (lendMatch && !hasTradeVerb) {
      const amtInfo = extractAmountAndCurrency(clause);
      if (amtInfo && amtInfo.amount > 0) {
        const borrower = lendMatch[1].replace(/(?:人民币|美元|港币|块钱?|元|刀)$/, '').trim() || '他人';
        const targetOwner: OwnerKey = owner || 'me';
        const targetCurrency = detectCurrency(amtInfo.unit, 'CNY');
        const existingLoan = params.holdings.find(
          (h) =>
            isReceivableHolding(h) &&
            h.owner === targetOwner &&
            h.currency === targetCurrency &&
            h.name.includes(borrower)
        );
        if (existingLoan) {
          const nextShares = Number((existingLoan.shares + amtInfo.amount).toFixed(2));
          actions.push({
            id: makeId('local-loan-add', idx),
            selected: true,
            kind: 'update_holding',
            sourceEngine: 'local',
            holdingId: existingLoan.id,
            updates: { shares: nextShares, avg_cost: 1, manual_price: 1 },
            summary: `追加借出 ${existingLoan.name} +${amtInfo.amount} → 未还 ${nextShares} ${targetCurrency}`,
          });
        } else {
          const sym = `LOAN_${targetOwner.toUpperCase()}_${Date.now().toString(36).toUpperCase()}_${idx}`;
          actions.push({
            id: makeId('local-loan-create', idx),
            selected: true,
            kind: 'create_holding',
            sourceEngine: 'local',
            summary: `新增对外债权「借给${borrower}」：${amtInfo.amount} ${targetCurrency}`,
            updates: {
              symbol: sym,
              name: `借给${borrower}`,
              owner: targetOwner,
              platform: 'other',
              market: 'FIXED',
              underlying_class: 'OTHER',
              currency: targetCurrency,
              shares: Number(amtInfo.amount.toFixed(2)),
              avg_cost: 1,
              manual_price: 1,
              tags: ['债权', 'receivable'],
              notes: `${txDate} ${clause}`,
            },
          });
        }
        return;
      }
    }

    if (repayMatch && !hasTradeVerb) {
      const amtInfo = extractAmountAndCurrency(clause);
      if (amtInfo && amtInfo.amount > 0) {
        const borrower = repayMatch[1].replace(/^(?:今天|昨天|我的|男朋友|对方)/, '').trim();
        const matchedLoan = params.holdings.find(
          (h) =>
            isReceivableHolding(h) &&
            (!owner || h.owner === owner) &&
            (borrower ? h.name.includes(borrower) : true)
        );
        if (matchedLoan) {
          const nextShares = Math.max(0, Number((matchedLoan.shares - amtInfo.amount).toFixed(2)));
          actions.push({
            id: makeId('local-loan-repay', idx),
            selected: true,
            kind: 'update_holding',
            sourceEngine: 'local',
            holdingId: matchedLoan.id,
            updates: { shares: nextShares, avg_cost: 1, manual_price: 1 },
            summary: `${matchedLoan.name} 收到还款 ${amtInfo.amount} → 剩余未还 ${nextShares} ${matchedLoan.currency}`,
          });
          return;
        }
      }
    }

    // 0a. Dedicated Housing Provident Fund (公积金) commands: e.g. "我的公积金改成80000元" / "男朋友公积金增加了4000元"
    const mentionsProvident = /(住房公积金|公积金)/.test(clause);
    if (mentionsProvident) {
      const amtInfo = extractAmountAndCurrency(clause);
      if (amtInfo && amtInfo.amount >= 0) {
        const targetOwner: 'me' | 'partner' = owner === 'partner' ? 'partner' : 'me';
        const ownerName = targetOwner === 'partner' ? params.settings.partner_label : params.settings.me_label;
        const existingHpf = params.holdings.find(
          (h) => isProvidentFundHolding(h) && h.owner === targetOwner
        );
        const isIncrease = /(增加|多了|加了|缴存|入账|存入|补缴)/.test(clause);
        const isDecrease = /(减少|少了|提取|取出|支取|扣了|减去|用了)/.test(clause);
        const isSet =
          /(改成|改为|更新为|更新成|设为|调整为|调整成|变成|余额|为|是|有)/.test(clause) &&
          !isIncrease &&
          !isDecrease;

        if (existingHpf) {
          if (isIncrease || isDecrease) {
            const nextBal = Math.max(
              0,
              Number((existingHpf.shares + (isDecrease ? -amtInfo.amount : amtInfo.amount)).toFixed(2))
            );
            actions.push({
              id: makeId('local-hpf-delta', idx),
              selected: true,
              kind: 'update_holding',
              sourceEngine: 'local',
              holdingId: existingHpf.id,
              updates: { shares: nextBal, avg_cost: 1, manual_price: 1 },
              summary: `${existingHpf.name} ${isDecrease ? '提取/减少' : '缴存/增加'} ${amtInfo.amount} CNY → 余额 ${nextBal} CNY`,
            });
            return;
          }
          if (isSet) {
            const nextBal = Number(amtInfo.amount.toFixed(2));
            actions.push({
              id: makeId('local-hpf-set', idx),
              selected: true,
              kind: 'update_holding',
              sourceEngine: 'local',
              holdingId: existingHpf.id,
              updates: { shares: nextBal, avg_cost: 1, manual_price: 1 },
              summary: `更新 ${existingHpf.name} 余额 → ${nextBal} CNY`,
            });
            return;
          }
        } else if (amtInfo.amount > 0) {
          const sym = `HPF_${targetOwner.toUpperCase()}`;
          actions.push({
            id: makeId('local-hpf-create', idx),
            selected: true,
            kind: 'create_holding',
            sourceEngine: 'local',
            summary: `新增 ${ownerName}的公积金：${amtInfo.amount} CNY`,
            updates: {
              symbol: sym,
              name: `${ownerName}的公积金`,
              owner: targetOwner,
              platform: 'other',
              market: 'FIXED',
              underlying_class: 'OTHER',
              currency: 'CNY',
              shares: Number(amtInfo.amount.toFixed(2)),
              avg_cost: 1,
              manual_price: 1,
              tags: ['公积金', 'provident_fund'],
              notes: clause,
            },
          });
          return;
        }
      }
    }

    // 0. Dedicated Cash Balance commands: e.g. "我的现金改成50000元" / "男朋友现金增加了3000元" / "我的现金减少2000元"
    const mentionsCash = /(现金|活期|余额宝|可用资金)/.test(clause);
    if (mentionsCash && !hasCashFlowVerb) {
      const amtInfo = extractAmountAndCurrency(clause);
      if (amtInfo && amtInfo.amount > 0) {
        const targetOwner: OwnerKey = owner || 'me';
        const targetPlatform: PlatformKey = platform || 'other';
        const targetCurrency = detectCurrency(amtInfo.unit, PLATFORM_META[targetPlatform].defaultCurrency);
        const existingCash = params.holdings.find(
          (h) =>
            (h.market === 'CASH' || h.underlying_class === 'CASH') &&
            h.owner === targetOwner &&
            h.currency === targetCurrency &&
            (!platform || h.platform === platform)
        ) || params.holdings.find(
          (h) =>
            (h.market === 'CASH' || h.underlying_class === 'CASH') &&
            h.owner === targetOwner &&
            h.currency === targetCurrency
        );

        const isCashIncrease = /(增加|多了|加了|存入|买入|多买|加仓|多了)/.test(clause);
        const isCashDecrease = /(减少|少了|花了|扣了|减去|卖出|减仓|用了)/.test(clause);
        const isCashSet = /(改成|改为|更新为|更新成|设为|调整为|调整成|变成|为|是)/.test(clause) && !isCashIncrease && !isCashDecrease;

        if (existingCash) {
          if (isCashSet) {
            actions.push({
              id: makeId('local-cash-set', idx),
              selected: true,
              kind: 'update_holding',
              sourceEngine: 'local',
              holdingId: existingCash.id,
              updates: { shares: Number(amtInfo.amount.toFixed(2)), avg_cost: 1, manual_price: 1 },
              summary: `更新 ${existingCash.name} 余额 → ${amtInfo.amount} ${targetCurrency}`,
            });
            return;
          }
          if (isCashIncrease || isCashDecrease) {
            actions.push({
              id: makeId(isCashDecrease ? 'local-cash-sub' : 'local-cash-add', idx),
              selected: true,
              kind: isCashDecrease ? 'tx_sell' : 'tx_buy',
              sourceEngine: 'local',
              holdingId: existingCash.id,
              txDate,
              shares: Number(amtInfo.amount.toFixed(2)),
              price: 1,
              amountNative: Number(amtInfo.amount.toFixed(2)),
              fee: 0,
              thesis: clause,
              summary: `${existingCash.name} ${isCashDecrease ? '减少' : '增加'} ${amtInfo.amount} ${targetCurrency}`,
            });
            return;
          }
        } else if (isCashSet || isCashIncrease) {
          const sym = `CASH_${targetCurrency}`;
          actions.push({
            id: makeId('local-cash-create', idx),
            selected: true,
            kind: 'create_holding',
            sourceEngine: 'local',
            summary: `新增现金账户 ${sym}：${amtInfo.amount} ${targetCurrency}`,
            updates: {
              symbol: sym,
              name: `现金 (${targetCurrency})`,
              owner: targetOwner,
              platform: targetPlatform,
              market: 'CASH',
              underlying_class: 'CASH',
              currency: targetCurrency,
              shares: Number(amtInfo.amount.toFixed(2)),
              avg_cost: 1,
              manual_price: 1,
              notes: clause,
            },
          });
          return;
        }
      }
    }

    // 1. External Cash Flow (when explicitly cash flow and not a security buy/sell)
    if (hasCashFlowVerb && !hasTradeVerb) {
      const amtInfo = extractAmountAndCurrency(clause);
      if (amtInfo && amtInfo.amount > 0) {
        const isWithdraw = /(提现|出金|转出|取现)/.test(clause);
        const cfPlatform = platform || 'other';
        const cfCurrency = detectCurrency(amtInfo.unit, PLATFORM_META[cfPlatform].defaultCurrency);
        actions.push({
          id: makeId('local-cf', idx),
          selected: true,
          kind: 'cash_flow',
          sourceEngine: 'local',
          summary: `${isWithdraw ? '提现出金' : '外部转入'} ${amtInfo.amount} ${cfCurrency} (${PLATFORM_META[cfPlatform].short})`,
          cashFlow: {
            flow_type: isWithdraw ? 'withdraw' : 'deposit',
            owner: owner || 'me',
            platform: cfPlatform,
            flow_date: txDate,
            amount: amtInfo.amount,
            currency: cfCurrency,
            note: clause,
          },
        });
        return;
      }
    }

    const { holding } = findBestHolding(clause, params.holdings, owner, platform);

    // 2. Holding attribute updates (NAV, avg_cost, direct shares, notes)
    if (holding && !hasTradeVerb && (hasNavUpdate || hasCostUpdate || hasSharesSet || hasNoteUpdate)) {
      const updates: NonNullable<ProposedTextAction['updates']> = {};
      const parts: string[] = [];

      if (hasNavUpdate) {
        const nextNav = Number(hasNavUpdate[1]);
        if (nextNav > 0) {
          updates.manual_price = nextNav;
          parts.push(`净值 → ${nextNav}`);
        }
      }
      if (hasCostUpdate) {
        const nextCost = Number(hasCostUpdate[1]);
        if (nextCost > 0) {
          updates.avg_cost = nextCost;
          parts.push(`成本价 → ${nextCost}`);
        }
      }
      if (hasSharesSet) {
        const nextShares = parseNumberWithMultiplier(hasSharesSet[1], hasSharesSet[2]);
        if (nextShares >= 0) {
          updates.shares = nextShares;
          parts.push(`份额 → ${nextShares}`);
        }
      }
      if (hasNoteUpdate && hasNoteUpdate[1].trim()) {
        updates.notes = hasNoteUpdate[1].trim();
        parts.push(`备注 → ${updates.notes}`);
      }

      if (parts.length > 0) {
        actions.push({
          id: makeId('local-upd', idx),
          selected: true,
          kind: 'update_holding',
          sourceEngine: 'local',
          holdingId: holding.id,
          summary: `更新 ${holding.name}：${parts.join('，')}`,
          updates,
        });
        return;
      }
    }

    // 3. Dividend
    if (holding && /(分红|派息)/.test(clause)) {
      const amtInfo = extractAmountAndCurrency(clause);
      if (amtInfo && amtInfo.amount > 0) {
        const inputCurrency = detectCurrency(amtInfo.unit, holding.currency);
        const amountNative = convertToNativeCurrency(amtInfo.amount, inputCurrency, holding.currency, params.fxMap);
        actions.push({
          id: makeId('local-div', idx),
          selected: true,
          kind: 'tx_dividend',
          sourceEngine: 'local',
          holdingId: holding.id,
          txDate,
          shares: 1,
          price: Number(amountNative.toFixed(4)),
          amountNative: Number(amountNative.toFixed(2)),
          fee,
          thesis: clause,
          summary: `${holding.name} 现金分红 ${amountNative.toFixed(2)} ${holding.currency}`,
        });
        return;
      }
    }

    // 4. Buy or Sell transaction on matched holding
    const isSell = /(卖出|减仓|赎回|清仓|止盈|止损|卖掉|卖了)/.test(clause);
    const isBuy = /(买入|多买|加仓|申购|定投|补仓|买了|买进|建仓)/.test(clause);

    if (holding && (isSell || isBuy)) {
      const explicitPrice = extractExplicitPrice(clause);
      const unitPrice = explicitPrice || (holding.livePrice > 0 ? holding.livePrice : holding.avg_cost || 1);
      const sharesInfo = extractSharesAndUnit(clause);
      const amtInfo = extractAmountAndCurrency(clause);

      let shares = 0;
      let amountNative = 0;
      let warning: string | undefined;

      if (isSell && /(清仓|全卖|全部卖|全部赎回)/.test(clause)) {
        shares = holding.shares;
        amountNative = shares * unitPrice;
      } else if (isSell && /(一半|1\/2|半仓)/.test(clause)) {
        shares = holding.shares / 2;
        amountNative = shares * unitPrice;
      } else if (isSell && /(三分之一|1\/3)/.test(clause)) {
        shares = holding.shares / 3;
        amountNative = shares * unitPrice;
      } else if (sharesInfo) {
        shares =
          sharesInfo.unit === '手' && (holding.market === 'CN_STOCK' || holding.market === 'CN_ETF')
            ? sharesInfo.quantity * 100
            : sharesInfo.quantity;
        amountNative = shares * unitPrice;
      } else if (amtInfo) {
        const inputCurrency = detectCurrency(amtInfo.unit, holding.currency);
        amountNative = convertToNativeCurrency(amtInfo.amount, inputCurrency, holding.currency, params.fxMap);
        shares = unitPrice > 0 ? amountNative / unitPrice : 0;
        if (!explicitPrice && holding.market !== 'CASH') {
          warning = `按当前参考价 ${unitPrice.toFixed(unitPrice < 10 ? 4 : 2)} ${holding.currency} 折算份额，确认前可微调单价或份额`;
        }
      }

      if (shares > 0) {
        const roundedShares = Number(shares.toFixed(4));
        const roundedPrice = Number(unitPrice.toFixed(unitPrice < 10 ? 4 : 2));
        const roundedAmount = Number((roundedShares * roundedPrice).toFixed(2));
        actions.push({
          id: makeId(isSell ? 'local-sell' : 'local-buy', idx),
          selected: true,
          kind: isSell ? 'tx_sell' : 'tx_buy',
          sourceEngine: 'local',
          holdingId: holding.id,
          txDate,
          shares: roundedShares,
          price: roundedPrice,
          amountNative: roundedAmount,
          fee,
          thesis: clause,
          warning,
          summary: `${isSell ? '卖出/减仓' : '买入/加仓'} ${holding.name} ${roundedShares} ${holding.market === 'GOLD' && holding.currency === 'CNY' ? '克' : '份'}（约 ${roundedAmount} ${holding.currency}）`,
        });
        return;
      }
    }

    // 5. Fallback: buying a brand new holding if a clear ticker/symbol + amount/shares was mentioned
    if (!holding && isBuy) {
      const codeMatch = clause.match(/\b([A-Z]{2,5}|\d{6}|\d{5})\b/);
      const amtInfo = extractAmountAndCurrency(clause);
      const sharesInfo = extractSharesAndUnit(clause);
      const explicitPrice = extractExplicitPrice(clause);
      if (codeMatch && (amtInfo || sharesInfo)) {
        const sym = codeMatch[1].toUpperCase();
        const inferredPlatform = platform || (/^[A-Z]{2,5}$/.test(sym) ? 'schwab' : 'chuancai');
        const meta = inferAssetMeta(sym, clause, inferredPlatform);
        const price = explicitPrice || 1;
        let shares = 0;
        if (sharesInfo) {
          shares = sharesInfo.unit === '手' ? sharesInfo.quantity * 100 : sharesInfo.quantity;
        } else if (amtInfo) {
          const inputCur = detectCurrency(amtInfo.unit, meta.currency);
          const nativeAmt = convertToNativeCurrency(amtInfo.amount, inputCur, meta.currency, params.fxMap);
          shares = price > 0 ? nativeAmt / price : 0;
        }
        if (shares > 0) {
          actions.push({
            id: makeId('local-create', idx),
            selected: true,
            kind: 'create_holding',
            sourceEngine: 'local',
            warning: explicitPrice ? undefined : '未在现有持仓中找到该标的，将作为新持仓建仓；请确认名称与成本单价',
            summary: `新增持仓 ${sym}（${PLATFORM_META[inferredPlatform].short}）`,
            updates: {
              symbol: sym,
              name: sym,
              owner: owner || 'me',
              platform: inferredPlatform,
              market: meta.market,
              underlying_class: meta.underlying_class,
              currency: meta.currency,
              shares: Number(shares.toFixed(4)),
              avg_cost: price,
              notes: clause,
            },
          });
        }
      }
    }
  });

  return actions;
}

/**
 * OpenAI-compatible AI parser for complex multi-step natural language commands.
 */
export async function parseTextCommandsWithAI(params: {
  text: string;
  holdings: EnrichedHolding[];
  settings: AppSettings;
  fxMap: Record<string, number>;
  todayDate: string;
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
}): Promise<ProposedTextAction[]> {
  const endpoint = `${params.aiBaseUrl.replace(/\/$/, '')}/chat/completions`;
  const holdingContext = params.holdings.map((h) => ({
    id: h.id,
    owner: h.owner,
    owner_label:
      h.owner === 'me'
        ? params.settings.me_label
        : h.owner === 'partner'
          ? params.settings.partner_label
          : params.settings.joint_label,
    platform: h.platform,
    platform_label: PLATFORM_META[h.platform]?.label || h.platform,
    symbol: h.symbol,
    name: h.name,
    market: h.market,
    currency: h.currency,
    shares: h.shares,
    avg_cost: h.avg_cost,
    live_price: h.livePrice,
  }));

  const systemPrompt = [
    '你是个人投资组合调仓助手。请把用户的自然语言调仓或修改指令，严格解析为一个纯 JSON 数组（不要 Markdown 代码块、不要解释）。',
    `今天日期：${params.todayDate}。汇率：USD/CNY=${params.fxMap.USD_CNY || 7.25}, HKD/CNY=${params.fxMap.HKD_CNY || 0.93}。`,
    `归属人映射：me="${params.settings.me_label}", partner="${params.settings.partner_label}", joint="${params.settings.joint_label}"。`,
    '当前活跃持仓列表（请优先匹配已有 holding_id）：',
    JSON.stringify(holdingContext),
    '',
    '支持的 action kind：',
    '1. "tx_buy" | "tx_sell" | "tx_dividend"：对已有持仓做加仓/减仓/清仓/分红。必须同时返回准确的 holding_id、symbol 和 name 以便校验。字段：',
    '   {"kind":"tx_buy","holding_id":"已有id","symbol":"标的代码","name":"标的名称","tx_date":"YYYY-MM-DD","shares":数量,"price":成交单价(标的计价币种),"amount_native":成交金额(标的计价币种),"fee":0,"thesis":"一句话说明","summary":"中文摘要","warning":"可选提醒"}',
    '   注意：如果用户只说了金额（例如“多买入了1000元”），请用该持仓的 live_price 自动算出 shares = amount_native / live_price（如币种不同请先用汇率折算到标的币种），并在 warning 里注明“按参考价折算份额”。如果用户把“债券”口误写成“债权”，请优先匹配债券基金名称。',
    '2. "update_holding"：直接修改持仓属性（如更新私募净值 manual_price、修改成本 avg_cost、修改份额 shares、修改备注 notes、改归属 owner）。字段：',
    '   {"kind":"update_holding","holding_id":"已有id","symbol":"标的代码","name":"标的名称","updates":{"manual_price":1.198,"avg_cost":...,"shares":...,"notes":"...","owner":"me"},"summary":"中文摘要"}',
    '3. "create_holding"：用户买入了当前持仓列表中完全不存在的新标的。字段：',
    '   {"kind":"create_holding","updates":{"symbol":"代码","name":"名称","owner":"me","platform":"chuancai|gtht|chengqi|schwab|alipay|invesco|jd_gold|hsbc_hk|other","shares":数量,"avg_cost":成本单价,"notes":"备注"},"summary":"中文摘要"}',
    '4. "cash_flow"：外部资金转入投资池或提现消费（内部换股不是 cash_flow）。字段：',
    '   {"kind":"cash_flow","cash_flow":{"flow_type":"deposit|withdraw","owner":"me|partner|joint","platform":"...","flow_date":"YYYY-MM-DD","amount":金额,"currency":"CNY|USD|HKD","note":"备注"},"summary":"中文摘要"}',
  ].join('\n');

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.aiApiKey}`,
    },
    body: JSON.stringify({
      model: params.aiModel,
      temperature: 0.1,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: params.text },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`AI 解析请求失败 (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const data = await resp.json();
  const content: string = data?.choices?.[0]?.message?.content || '';
  const jsonMatch = content.match(/\[[\s\S]*\]/);
  if (!jsonMatch) {
    throw new Error('AI 返回格式中未包含 JSON 数组');
  }

  const rawItems = JSON.parse(jsonMatch[0]) as Array<Record<string, unknown>>;
  const holdingById = new Map(params.holdings.map((h) => [h.id, h]));
  const parsed: ProposedTextAction[] = [];

  const resolveAiTarget = (
    raw: Record<string, unknown>,
    itemCount: number
  ): { holding: EnrichedHolding | null; warning?: string } => {
    const hid = String(raw.holding_id || '').trim();
    const rawSym = String(raw.symbol || '').trim().toUpperCase();
    const rawName = String(raw.name || '').trim();
    const byId = hid ? holdingById.get(hid) : undefined;

    const candidateText =
      itemCount === 1
        ? params.text
        : [rawName, rawSym, String(raw.thesis || ''), String(raw.summary || '')].filter(Boolean).join(' ');
    const hintedOwner = detectOwner(candidateText, params.settings);
    const hintedPlatform = detectPlatform(candidateText);

    if (rawSym) {
      const symMatches = params.holdings.filter((item) => item.symbol.trim().toUpperCase() === rawSym);
      if (symMatches.length === 1 && (!byId || byId.id !== symMatches[0].id)) {
        const picked = symMatches[0];
        return {
          holding: picked,
          warning: byId
            ? `AI 返回的 holding_id 与代码 ${rawSym} 不一致，已自动校正为「${picked.name}」，请核对`
            : undefined,
        };
      }
    }

    const bestLocal = findBestHolding(candidateText, params.holdings, hintedOwner, hintedPlatform);
    if (byId) {
      const byIdScore = scoreHoldingMatch(candidateText, byId, hintedOwner, hintedPlatform);
      const nameMismatch =
        rawName.length >= 2 &&
        !normalizeStr(byId.name).includes(normalizeStr(rawName)) &&
        !normalizeStr(rawName).includes(normalizeStr(byId.name));
      if (
        bestLocal.holding &&
        bestLocal.holding.id !== byId.id &&
        bestLocal.score >= 60 &&
        (byIdScore < 38 || nameMismatch)
      ) {
        return {
          holding: bestLocal.holding,
          warning: `AI 原匹配「${byId.name}」与指令文字不符，已自动校正为「${bestLocal.holding.name}」，请核对`,
        };
      }
      return { holding: byId };
    }

    if (bestLocal.holding) {
      return {
        holding: bestLocal.holding,
        warning: `已按文字匹配到「${bestLocal.holding.name}」，请核对`,
      };
    }
    return { holding: null };
  };

  rawItems.forEach((raw, idx) => {
    const kind = String(raw.kind || '') as ParsedActionKind;
    if (!['tx_buy', 'tx_sell', 'tx_dividend', 'update_holding', 'create_holding', 'cash_flow'].includes(kind)) {
      return;
    }

    if (kind === 'tx_buy' || kind === 'tx_sell' || kind === 'tx_dividend') {
      const resolved = resolveAiTarget(raw, rawItems.length);
      const h = resolved.holding;
      if (!h) return;
      const useFallbackPrice = resolved.warning !== undefined || !(Number(raw.price) > 0);
      const price = useFallbackPrice ? h.livePrice || h.avg_cost || 1 : Number(raw.price);
      let shares = Number(raw.shares) || 0;
      let amountNative = Number(raw.amount_native) || 0;
      if (shares <= 0 && amountNative > 0 && price > 0) {
        shares = amountNative / price;
      }
      if (amountNative <= 0 && shares > 0) {
        amountNative = shares * price;
      } else if (resolved.warning && shares > 0) {
        amountNative = shares * price;
      }
      if (shares <= 0) return;

      const warnings: string[] = [];
      if (raw.warning) warnings.push(String(raw.warning));
      if (resolved.warning) warnings.push(resolved.warning);
      if (kind === 'tx_sell' && shares > h.shares + 1e-4) {
        warnings.push(
          `卖出份额 (${shares.toFixed(2)}) 超过「${h.name}」当前持仓 (${h.shares.toFixed(2)})，请核对是否匹配错标的`
        );
      }

      parsed.push({
        id: makeId('ai-tx', idx),
        selected: true,
        kind,
        sourceEngine: 'ai',
        holdingId: h.id,
        txDate: String(raw.tx_date || params.todayDate),
        shares: Number(shares.toFixed(4)),
        price: Number(price.toFixed(price < 10 ? 4 : 2)),
        amountNative: Number(amountNative.toFixed(2)),
        fee: Number(raw.fee) || 0,
        thesis: String(raw.thesis || params.text),
        warning: warnings.length > 0 ? warnings.join('；') : undefined,
        summary: resolved.warning
          ? `${kind === 'tx_sell' ? '卖出/减仓' : kind === 'tx_buy' ? '买入/加仓' : '分红'} ${h.name} ${Number(shares.toFixed(4))} 份`
          : String(raw.summary || `${h.name} ${kind}`),
      });
      return;
    }

    if (kind === 'update_holding') {
      const resolved = resolveAiTarget(raw, rawItems.length);
      const h = resolved.holding;
      if (!h || !raw.updates || typeof raw.updates !== 'object') return;
      const u = raw.updates as Record<string, unknown>;
      const updates: NonNullable<ProposedTextAction['updates']> = {};
      if (u.manual_price != null && Number(u.manual_price) > 0) updates.manual_price = Number(u.manual_price);
      if (u.avg_cost != null && Number(u.avg_cost) > 0) updates.avg_cost = Number(u.avg_cost);
      if (u.shares != null && Number(u.shares) >= 0) updates.shares = Number(u.shares);
      if (typeof u.notes === 'string') updates.notes = u.notes;
      if (u.owner === 'me' || u.owner === 'partner' || u.owner === 'joint') updates.owner = u.owner;
      if (Object.keys(updates).length === 0) return;

      const warnings: string[] = [];
      if (raw.warning) warnings.push(String(raw.warning));
      if (resolved.warning) warnings.push(resolved.warning);

      parsed.push({
        id: makeId('ai-upd', idx),
        selected: true,
        kind: 'update_holding',
        sourceEngine: 'ai',
        holdingId: h.id,
        updates,
        warning: warnings.length > 0 ? warnings.join('；') : undefined,
        summary: resolved.warning ? `更新 ${h.name}` : String(raw.summary || `更新 ${h.name}`),
      });
      return;
    }

    if (kind === 'create_holding') {
      const u = (raw.updates || {}) as Record<string, unknown>;
      const symbol = String(u.symbol || '').trim().toUpperCase();
      const name = String(u.name || symbol).trim();
      const shares = Number(u.shares) || 0;
      if (!symbol || shares <= 0) return;
      const platform = (PLATFORM_META[u.platform as PlatformKey] ? u.platform : 'other') as PlatformKey;
      const meta = inferAssetMeta(symbol, name, platform);
      parsed.push({
        id: makeId('ai-create', idx),
        selected: true,
        kind: 'create_holding',
        sourceEngine: 'ai',
        warning: raw.warning ? String(raw.warning) : undefined,
        summary: String(raw.summary || `新增持仓 ${name} (${symbol})`),
        updates: {
          symbol,
          name,
          owner: (u.owner === 'partner' || u.owner === 'joint' ? u.owner : 'me') as OwnerKey,
          platform,
          market: meta.market,
          underlying_class: meta.underlying_class,
          currency: meta.currency,
          shares: Number(shares.toFixed(4)),
          avg_cost: Number(u.avg_cost) > 0 ? Number(u.avg_cost) : 1,
          notes: typeof u.notes === 'string' ? u.notes : '',
        },
      });
      return;
    }

    if (kind === 'cash_flow') {
      const cf = (raw.cash_flow || {}) as Record<string, unknown>;
      const amount = Number(cf.amount) || 0;
      if (amount <= 0) return;
      const platform = (PLATFORM_META[cf.platform as PlatformKey] ? cf.platform : 'other') as PlatformKey;
      const currency = (['CNY', 'USD', 'HKD'].includes(String(cf.currency)) ? cf.currency : 'CNY') as CurrencyCode;
      parsed.push({
        id: makeId('ai-cf', idx),
        selected: true,
        kind: 'cash_flow',
        sourceEngine: 'ai',
        summary: String(raw.summary || `外部出入金 ${amount} ${currency}`),
        cashFlow: {
          flow_type: cf.flow_type === 'withdraw' ? 'withdraw' : 'deposit',
          owner: (cf.owner === 'partner' || cf.owner === 'joint' ? cf.owner : 'me') as OwnerKey,
          platform,
          flow_date: String(cf.flow_date || params.todayDate),
          amount,
          currency,
          note: String(cf.note || params.text),
        },
      });
    }
  });

  return parsed;
}

/**
 * Hybrid entry point: uses AI when API key + model are configured in Settings,
 * and falls back seamlessly to the local parser when AI is unconfigured or fails.
 */
export async function parseRebalanceTextCommand(params: {
  text: string;
  holdings: EnrichedHolding[];
  settings: AppSettings;
  fxMap: Record<string, number>;
  todayDate: string;
  aiBaseUrl?: string;
  aiApiKey?: string;
  aiModel?: string;
}): Promise<TextCommandParseResult> {
  const hasAi = Boolean(params.aiBaseUrl?.trim() && params.aiApiKey?.trim() && params.aiModel?.trim());
  if (hasAi) {
    try {
      const aiActions = await parseTextCommandsWithAI({
        text: params.text,
        holdings: params.holdings,
        settings: params.settings,
        fxMap: params.fxMap,
        todayDate: params.todayDate,
        aiBaseUrl: params.aiBaseUrl!,
        aiApiKey: params.aiApiKey!,
        aiModel: params.aiModel!,
      });
      if (aiActions.length > 0) {
        return { engine: 'ai', actions: aiActions };
      }
    } catch (err) {
      const localActions = parseTextCommandsLocally(params);
      return {
        engine: 'local',
        actions: localActions,
        fallbackReason: err instanceof Error ? err.message : 'AI 暂不可用，已切换本地解析',
      };
    }
  }

  const localActions = parseTextCommandsLocally(params);
  return { engine: 'local', actions: localActions };
}
