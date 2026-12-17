import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  MessageSquareText,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { formatMoney, getFxToCny, isInvestmentHolding, isProvidentFundHolding, isReceivableHolding, isUsInvestmentHolding, resolveInvestmentCashPoolOwner } from '../lib/calculations';
import {
  parseRebalanceTextCommand,
  type ParsedActionKind,
  type ProposedTextAction,
} from '../lib/textCommandParser';
import type {
  AppSettings,
  CashFlow,
  CurrencyCode,
  EnrichedHolding,
  Holding,
  LocalPreferences,
  OwnerKey,
  PlatformKey,
} from '../types';
import { PLATFORM_META, PLATFORM_ORDER } from '../types';

interface TextRebalanceBarProps {
  allEnrichedHoldings: EnrichedHolding[];
  settings: AppSettings;
  prefs: LocalPreferences;
  fxMap: Record<string, number>;
  onSaveHolding: (
    holding: Omit<Holding, 'id'> & { id?: string },
    options?: { deductCash?: boolean; deductAmountNative?: number }
  ) => Promise<void>;
  onRecordTx: (
    holding: EnrichedHolding,
    tx: {
      tx_type: 'buy' | 'sell' | 'dividend' | 'adjust';
      tx_date: string;
      shares: number;
      price: number;
      fee: number;
      thesis: string;
    },
    options?: { syncCashPool?: boolean }
  ) => Promise<void>;
  onAddCashFlow: (cf: Omit<CashFlow, 'id' | 'created_at'>) => Promise<void>;
}

const KIND_BADGE: Record<ParsedActionKind, { label: string; cls: string }> = {
  tx_buy: { label: '买入 / 加仓', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  tx_sell: { label: '卖出 / 减仓', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  tx_dividend: { label: '现金分红', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  update_holding: { label: '修改持仓 / 净值', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  create_holding: { label: '新增持仓', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  cash_flow: { label: '外部出入金', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
};

export function TextRebalanceBar({
  allEnrichedHoldings,
  settings,
  prefs,
  fxMap,
  onSaveHolding,
  onRecordTx,
  onAddCashFlow,
}: TextRebalanceBarProps) {
  const [inputText, setInputText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [autoDeductCash, setAutoDeductCash] = useState(true);
  const [actions, setActions] = useState<ProposedTextAction[]>([]);
  const [parseEngine, setParseEngine] = useState<'ai' | 'local' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  const todayDate = useMemo(
    () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }),
    []
  );

  const hasAiConfigured = Boolean(
    prefs.aiBaseUrl?.trim() && prefs.aiApiKey?.trim() && prefs.aiModel?.trim()
  );

  const holdingById = useMemo(
    () => new Map(allEnrichedHoldings.map((h) => [h.id, h])),
    [allEnrichedHoldings]
  );

  const quickExamples = useMemo(() => {
    const examples: string[] = [];
    const firstStockOrFund = allEnrichedHoldings.find((h) => h.market !== 'PRIVATE_FUND' && h.market !== 'CASH' && !isReceivableHolding(h) && !isProvidentFundHolding(h));
    const firstPrivate = allEnrichedHoldings.find((h) => h.market === 'PRIVATE_FUND');
    const secondHolding = allEnrichedHoldings.find(
      (h) => h.id !== firstStockOrFund?.id && h.market !== 'PRIVATE_FUND' && h.market !== 'CASH' && !isReceivableHolding(h) && !isProvidentFundHolding(h)
    );

    if (firstStockOrFund) {
      examples.push(`我的${firstStockOrFund.name}多买入了1000元`);
    } else {
      examples.push('我的沪深300ETF多买入了1000元');
    }

    if (firstPrivate) {
      const nextNav = Number((firstPrivate.livePrice * 1.01).toFixed(4));
      examples.push(`${firstPrivate.name}最新净值更新为${nextNav}`);
    } else {
      examples.push('诚奇中证500最新净值更新为1.198');
    }

    if (secondHolding) {
      examples.push(`卖出${secondHolding.name}一半`);
    } else {
      examples.push('卖出QQQ 5股，单价530');
    }

    examples.push('今天外部转入10000元到川财证券');
    return examples;
  }, [allEnrichedHoldings]);

  async function handleParse() {
    const trimmed = inputText.trim();
    if (!trimmed) return;
    setError(null);
    setInfoNotice(null);
    setParsing(true);
    try {
      const result = await parseRebalanceTextCommand({
        text: trimmed,
        holdings: allEnrichedHoldings,
        settings,
        fxMap,
        todayDate,
        aiBaseUrl: prefs.aiBaseUrl,
        aiApiKey: prefs.aiApiKey,
        aiModel: prefs.aiModel,
      });
      setParseEngine(result.engine);
      setActions(result.actions);
      if (result.fallbackReason) {
        setInfoNotice(`AI 解析暂不可用（${result.fallbackReason}），已自动切换本地规则解析。`);
      }
      if (result.actions.length === 0) {
        setError(
          '未能识别到可执行的调仓或修改指令。请尽量包含「标的/名称 + 动作 + 金额或数量」，例如：我的沪深300ETF多买入了1000元。'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '指令解析失败');
    } finally {
      setParsing(false);
    }
  }

  function updateAction(id: string, updater: (prev: ProposedTextAction) => ProposedTextAction) {
    setActions((prev) => prev.map((a) => (a.id === id ? updater(a) : a)));
  }

  function removeAction(id: string) {
    setActions((prev) => prev.filter((a) => a.id !== id));
  }

  async function handleApplyAll() {
    const selected = actions.filter((a) => a.selected);
    if (selected.length === 0) return;
    setError(null);
    setApplying(true);
    try {
      for (const act of selected) {
        if (act.kind === 'tx_buy' || act.kind === 'tx_sell' || act.kind === 'tx_dividend') {
          const target = act.holdingId ? holdingById.get(act.holdingId) : undefined;
          if (!target) continue;
          const txType =
            act.kind === 'tx_buy' ? 'buy' : act.kind === 'tx_sell' ? 'sell' : 'dividend';
          await onRecordTx(
            target,
            {
              tx_type: txType,
              tx_date: act.txDate || todayDate,
              shares: Number(act.shares) || 0,
              price: Number(act.price) || 0,
              fee: Number(act.fee) || 0,
              thesis: act.thesis || inputText.trim(),
            },
            { syncCashPool: txType === 'buy' || txType === 'sell' ? autoDeductCash : false }
          );
        } else if (act.kind === 'update_holding' && act.holdingId && act.updates) {
          const target = holdingById.get(act.holdingId);
          if (!target) continue;
          await onSaveHolding({
            id: target.id,
            owner: act.updates.owner ?? target.owner,
            platform: act.updates.platform ?? target.platform,
            symbol: target.symbol,
            name: act.updates.name ?? target.name,
            market: target.market,
            underlying_class: target.underlying_class,
            currency: target.currency,
            shares: act.updates.shares ?? target.shares,
            avg_cost: act.updates.avg_cost ?? target.avg_cost,
            manual_price:
              act.updates.manual_price !== undefined ? act.updates.manual_price : target.manual_price ?? null,
            quote_symbol: target.quote_symbol || target.symbol,
            tags: target.tags || [],
            notes: act.updates.notes ?? target.notes ?? '',
            is_active: (act.updates.shares ?? target.shares) > 0,
          });
        } else if (act.kind === 'create_holding' && act.updates?.symbol) {
          const u = act.updates;
          const symbol = act.updates.symbol.trim().toUpperCase();
          const nextHolding = {
            owner: u.owner || 'me',
            platform: u.platform || 'other',
            symbol,
            name: (u.name || symbol).trim(),
            market: u.market || 'CN_STOCK',
            underlying_class: u.underlying_class || 'CN_EQUITY',
            currency: u.currency || 'CNY',
            shares: Number(u.shares) || 0,
            avg_cost: Number(u.avg_cost) || 0,
            manual_price: u.manual_price ?? null,
            quote_symbol: symbol,
            tags: u.tags || [],
            notes: u.notes || '',
            is_active: true,
          };
          await onSaveHolding(nextHolding, {
            deductCash: autoDeductCash && isInvestmentHolding(nextHolding),
          });
        } else if (act.kind === 'cash_flow' && act.cashFlow) {
          const cf = act.cashFlow;
          const rate = getFxToCny(cf.currency, fxMap);
          await onAddCashFlow({
            owner: cf.owner,
            platform: cf.platform,
            flow_type: cf.flow_type,
            flow_date: cf.flow_date || todayDate,
            amount: Number(cf.amount) || 0,
            currency: cf.currency,
            amount_cny: Number(((Number(cf.amount) || 0) * rate).toFixed(2)),
            note: cf.note || inputText.trim(),
          });
        }
      }
      setActions([]);
      setInputText('');
      setInfoNotice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '执行调仓失败');
    } finally {
      setApplying(false);
    }
  }

  const selectedCount = actions.filter((a) => a.selected).length;

  return (
    <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-sky-950 text-white p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center">
            <MessageSquareText className="w-4 h-4 text-sky-300" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">一句话快捷调仓 / 修改持仓</h3>
            <p className="text-[11px] text-slate-300">
              直接用大白话输入加仓、减仓、清仓、更新私募净值、改成本或出入金，解析确认后再入账（自动联动连续净值与落袋收益）
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
            hasAiConfigured
              ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30'
              : 'bg-white/10 text-slate-200 border-white/15'
          }`}
        >
          <Sparkles className="w-3 h-3" />
          {hasAiConfigured ? 'AI 语义 + 本地双引擎就绪' : '本地秒级解析（设置页配 AI Key 可解复杂多句）'}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <textarea
          rows={2}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleParse();
            }
          }}
          placeholder="例如：我的沪深300ETF多买入了1000元；或者：卖出贵州茅台5股，再把诚奇500净值更新为1.198（Ctrl/⌘ + Enter 快速解析）"
          className="flex-1 rounded-xl bg-white/10 border border-white/15 px-3 py-2 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/50 resize-none"
        />
        <button
          type="button"
          disabled={parsing || !inputText.trim()}
          onClick={() => void handleParse()}
          className="sm:w-28 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition cursor-pointer shrink-0"
        >
          {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          <span>{parsing ? '解析中' : '解析预览'}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-400">试试点一下：</span>
        {quickExamples.map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => setInputText(ex)}
            className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-slate-200 transition cursor-pointer"
          >
            “{ex}”
          </button>
        ))}
      </div>

      {infoNotice && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-100">
          {infoNotice}
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/30 px-3 py-2 text-xs text-rose-100 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {actions.length > 0 && (
        <div className="rounded-xl bg-white text-slate-900 p-3.5 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <span>已解析 {actions.length} 条操作（确认前可任意微调数值）</span>
              {parseEngine && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-normal">
                  {parseEngine === 'ai' ? 'AI 语义解析' : '本地规则解析'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoDeductCash}
                  onChange={(e) => setAutoDeductCash(e.target.checked)}
                />
                <span>买卖/新增投资自动联动现金池（买入扣减、卖出回款入账；美股走{settings.joint_label}，其余走个人现金）</span>
              </label>
              <button
                type="button"
                onClick={() => setActions([])}
                className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                清空预览
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {actions.map((act) => {
              const badge = KIND_BADGE[act.kind];
              const target = act.holdingId ? holdingById.get(act.holdingId) : undefined;
              const isTx = act.kind === 'tx_buy' || act.kind === 'tx_sell' || act.kind === 'tx_dividend';
              const isOversell =
                Boolean(target) &&
                act.kind === 'tx_sell' &&
                (Number(act.shares) || 0) > (target?.shares || 0) + 1e-4;

              // Live impact calculation for buy/sell/dividend
              let impactText = '';
              if (target && act.kind === 'tx_buy') {
                const addShares = Number(act.shares) || 0;
                const px = Number(act.price) || 0;
                const nextShares = target.shares + addShares;
                const nextAvg =
                  nextShares > 0
                    ? (target.shares * target.avg_cost + addShares * px + (Number(act.fee) || 0)) / nextShares
                    : target.avg_cost;
                const buyNative = addShares * px + (Number(act.fee) || 0);
                const poolOwner = resolveInvestmentCashPoolOwner(target);
                const poolName =
                  poolOwner === 'joint'
                    ? settings.joint_label
                    : poolOwner === 'partner'
                      ? settings.partner_label
                      : settings.me_label;
                const cashHint =
                  autoDeductCash && isInvestmentHolding(target) && buyNative > 0
                    ? ` · 扣减「${poolName}」现金池 ${formatMoney(buyNative, target.currency, { hide: prefs.hideAmounts })}${isUsInvestmentHolding(target) ? '（美股→共同账户）' : ''}`
                    : '';
                impactText = `份额 ${target.shares.toFixed(2)} → ${nextShares.toFixed(2)} · 摊薄成本 ${target.avg_cost.toFixed(4)} → ${nextAvg.toFixed(4)}${cashHint}`;
              } else if (target && act.kind === 'tx_sell') {
                const sellShares = Math.min(target.shares, Number(act.shares) || 0);
                const px = Number(act.price) || 0;
                const nextShares = Math.max(0, target.shares - (Number(act.shares) || 0));
                const realizedCny = ((px - target.avg_cost) * sellShares - (Number(act.fee) || 0)) * target.fxRateToCny;
                const proceedsNative = Math.max(0, (Number(act.shares) || 0) * px - (Number(act.fee) || 0));
                const poolOwner = resolveInvestmentCashPoolOwner(target);
                const poolName =
                  poolOwner === 'joint'
                    ? settings.joint_label
                    : poolOwner === 'partner'
                      ? settings.partner_label
                      : settings.me_label;
                const cashHint =
                  autoDeductCash && isInvestmentHolding(target) && proceedsNative > 0
                    ? ` · 回款入账「${poolName}」现金池 +${formatMoney(proceedsNative, target.currency, { hide: prefs.hideAmounts })}${isUsInvestmentHolding(target) ? '（美股→共同账户）' : ''}`
                    : '';
                impactText = `份额 ${target.shares.toFixed(2)} → ${nextShares.toFixed(2)} · 永久计入落袋收益 ${formatMoney(realizedCny, 'CNY', { signed: true, hide: prefs.hideAmounts })}${nextShares <= 0 ? '（清仓归档，曲线不断层）' : ''}${cashHint}`;
              } else if (target && act.kind === 'tx_dividend') {
                const divCny = ((Number(act.shares) || 1) * (Number(act.price) || 0) - (Number(act.fee) || 0)) * target.fxRateToCny;
                impactText = `永久计入落袋分红 ${formatMoney(divCny, 'CNY', { signed: true, hide: prefs.hideAmounts })}`;
              }

              return (
                <div
                  key={act.id}
                  className={`rounded-xl border p-3 text-xs space-y-2.5 transition ${
                    isOversell && act.selected
                      ? 'border-rose-300 bg-rose-50/40'
                      : act.selected
                        ? 'border-slate-200 bg-slate-50/70'
                        : 'border-slate-100 bg-slate-50/30 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={act.selected}
                        onChange={(e) => updateAction(act.id, (prev) => ({ ...prev, selected: e.target.checked }))}
                      />
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium shrink-0 ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="font-medium text-slate-800 truncate">{act.summary}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => removeAction(act.id)}
                      className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isOversell && target && (
                    <div className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-300 rounded-lg px-2.5 py-1.5">
                      ⚠️ 卖出份额 ({Number(act.shares || 0).toFixed(2)}) 超过「{target.name}」当前持仓 ({target.shares.toFixed(2)})，执行后该持仓将被清零！请先核对目标持仓是否匹配错误。
                    </div>
                  )}

                  {act.warning && (
                    <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200/70 rounded-lg px-2.5 py-1.5">
                      {act.warning}
                    </div>
                  )}

                  {isTx && (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">目标持仓</label>
                        <select
                          value={act.holdingId || ''}
                          onChange={(e) => {
                            const nextH = holdingById.get(e.target.value);
                            if (!nextH) return;
                            const nextPrice = nextH.livePrice > 0 ? nextH.livePrice : nextH.avg_cost || 1;
                            const amt = Number(act.amountNative) || 0;
                            const nextShares = amt > 0 && nextPrice > 0 ? Number((amt / nextPrice).toFixed(4)) : act.shares;
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              holdingId: nextH.id,
                              price: Number(nextPrice.toFixed(nextPrice < 10 ? 4 : 2)),
                              shares: nextShares,
                            }));
                          }}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          {allEnrichedHoldings.map((h) => (
                            <option key={h.id} value={h.id}>
                              {PLATFORM_META[h.platform]?.short} · {h.name} ({h.symbol})
                            </option>
                          ))}
                        </select>
                      </div>

                      {act.kind !== 'tx_dividend' ? (
                        <>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              金额 ({target?.currency || 'CNY'})
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={act.amountNative ?? ''}
                              onChange={(e) => {
                                const amt = Number(e.target.value);
                                const px = Number(act.price) || 0;
                                updateAction(act.id, (prev) => ({
                                  ...prev,
                                  amountNative: amt,
                                  shares: px > 0 ? Number((amt / px).toFixed(4)) : prev.shares,
                                }));
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              成交单价 ({target?.currency || 'CNY'})
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={act.price ?? ''}
                              onChange={(e) => {
                                const px = Number(e.target.value);
                                const amt = Number(act.amountNative) || 0;
                                updateAction(act.id, (prev) => ({
                                  ...prev,
                                  price: px,
                                  shares: px > 0 && amt > 0 ? Number((amt / px).toFixed(4)) : prev.shares,
                                }));
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              数量 ({target?.market === 'GOLD' && target.currency === 'CNY' ? '克' : '份/股'})
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={act.shares ?? ''}
                              onChange={(e) => {
                                const sh = Number(e.target.value);
                                const px = Number(act.price) || 0;
                                updateAction(act.id, (prev) => ({
                                  ...prev,
                                  shares: sh,
                                  amountNative: Number((sh * px).toFixed(2)),
                                }));
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                            />
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              分红金额 ({target?.currency || 'CNY'})
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={act.price ?? ''}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateAction(act.id, (prev) => ({
                                  ...prev,
                                  shares: 1,
                                  price: val,
                                  amountNative: val,
                                }));
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">日期</label>
                            <input
                              type="date"
                              value={act.txDate || todayDate}
                              onChange={(e) => updateAction(act.id, (prev) => ({ ...prev, txDate: e.target.value }))}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {act.kind === 'update_holding' && act.updates && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[10px] text-slate-500 mb-0.5">目标持仓</label>
                        <select
                          value={act.holdingId || ''}
                          onChange={(e) => updateAction(act.id, (prev) => ({ ...prev, holdingId: e.target.value }))}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          {allEnrichedHoldings.map((h) => (
                            <option key={h.id} value={h.id}>
                              {PLATFORM_META[h.platform]?.short} · {h.name} ({h.symbol})
                            </option>
                          ))}
                        </select>
                      </div>
                      {act.updates.manual_price !== undefined && (
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-0.5">最新净值 / 手动价</label>
                          <input
                            type="number"
                            step="any"
                            value={act.updates.manual_price ?? ''}
                            onChange={(e) =>
                              updateAction(act.id, (prev) => ({
                                ...prev,
                                updates: { ...prev.updates, manual_price: Number(e.target.value) },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      {act.updates.avg_cost !== undefined && (
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-0.5">新成本单价</label>
                          <input
                            type="number"
                            step="any"
                            value={act.updates.avg_cost}
                            onChange={(e) =>
                              updateAction(act.id, (prev) => ({
                                ...prev,
                                updates: { ...prev.updates, avg_cost: Number(e.target.value) },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      {act.updates.shares !== undefined && (
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-0.5">新持有份额</label>
                          <input
                            type="number"
                            step="any"
                            value={act.updates.shares}
                            onChange={(e) =>
                              updateAction(act.id, (prev) => ({
                                ...prev,
                                updates: { ...prev.updates, shares: Number(e.target.value) },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      {act.updates.notes !== undefined && (
                        <div className="col-span-2">
                          <label className="block text-[10px] text-slate-500 mb-0.5">备注</label>
                          <input
                            value={act.updates.notes}
                            onChange={(e) =>
                              updateAction(act.id, (prev) => ({
                                ...prev,
                                updates: { ...prev.updates, notes: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {act.kind === 'create_holding' && act.updates && (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">代码</label>
                        <input
                          value={act.updates.symbol || ''}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              updates: { ...prev.updates, symbol: e.target.value.toUpperCase() },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">名称</label>
                        <input
                          value={act.updates.name || ''}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              updates: { ...prev.updates, name: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">平台</label>
                        <select
                          value={act.updates.platform || 'other'}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              updates: { ...prev.updates, platform: e.target.value as PlatformKey },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          {PLATFORM_ORDER.map((p) => (
                            <option key={p} value={p}>
                              {PLATFORM_META[p].short}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">份额</label>
                        <input
                          type="number"
                          step="any"
                          value={act.updates.shares ?? ''}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              updates: { ...prev.updates, shares: Number(e.target.value) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">成本单价</label>
                        <input
                          type="number"
                          step="any"
                          value={act.updates.avg_cost ?? ''}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              updates: { ...prev.updates, avg_cost: Number(e.target.value) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  )}

                  {act.kind === 'cash_flow' && act.cashFlow && (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">方向</label>
                        <select
                          value={act.cashFlow.flow_type}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              cashFlow: {
                                ...prev.cashFlow!,
                                flow_type: e.target.value as 'deposit' | 'withdraw',
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          <option value="deposit">外部转入 (+)</option>
                          <option value="withdraw">提现出金 (-)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">归属人</label>
                        <select
                          value={act.cashFlow.owner}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              cashFlow: { ...prev.cashFlow!, owner: e.target.value as OwnerKey },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          <option value="me">{settings.me_label}</option>
                          <option value="partner">{settings.partner_label}</option>
                          <option value="joint">{settings.joint_label}</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">平台</label>
                        <select
                          value={act.cashFlow.platform}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              cashFlow: { ...prev.cashFlow!, platform: e.target.value as PlatformKey },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          {PLATFORM_ORDER.map((p) => (
                            <option key={p} value={p}>
                              {PLATFORM_META[p].short}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">金额</label>
                        <input
                          type="number"
                          step="any"
                          value={act.cashFlow.amount}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              cashFlow: { ...prev.cashFlow!, amount: Number(e.target.value) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">币种</label>
                        <select
                          value={act.cashFlow.currency}
                          onChange={(e) =>
                            updateAction(act.id, (prev) => ({
                              ...prev,
                              cashFlow: { ...prev.cashFlow!, currency: e.target.value as CurrencyCode },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                        >
                          <option value="CNY">CNY</option>
                          <option value="USD">USD</option>
                          <option value="HKD">HKD</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {impactText && (
                    <div className="text-[11px] text-slate-600 bg-white rounded-lg border border-slate-200/70 px-2.5 py-1.5">
                      {impactText}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActions([])}
              className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={applying || selectedCount === 0}
              onClick={() => void handleApplyAll()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
            >
              {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{applying ? '正在执行...' : `确认执行 (${selectedCount} 条)`}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
