import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type { Holding, MarketQuote, TradingOrderSide, TradingTriggerDirection } from '../types';
import { formatMoney } from '../lib/calculations';
import {
  computeReservedCashUsd,
  createDefaultPaperSandbox,
  createPaperSandboxFromSchwabSnapshot,
  expirePaperDayOrders,
  loadPaperSandboxState,
  previewPaperOrder,
  savePaperSandboxState,
  stepPaperQuoteReplay,
  submitPaperOrder,
  type PaperRuleItem,
  type PaperSandboxState,
} from '../lib/tradingEngine';

interface TradingCenterTabProps {
  holdings: Holding[];
  quotes: MarketQuote[];
}

export function TradingCenterTab({ holdings, quotes }: TradingCenterTabProps) {
  const [sandbox, setSandbox] = useState<PaperSandboxState>(() => loadPaperSandboxState());
  const [replayLogs, setReplayLogs] = useState<string[]>([]);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Manual order form state
  const [manualSymbol, setManualSymbol] = useState('QQQ');
  const [manualSide, setManualSide] = useState<TradingOrderSide>('BUY');
  const [manualQty, setManualQty] = useState('2');
  const [manualLimit, setManualLimit] = useState('500');

  // Automated rule builder state (disabled by default!)
  const [ruleSymbol, setRuleSymbol] = useState('DEMO');
  const [ruleSide, setRuleSide] = useState<TradingOrderSide>('BUY');
  const [ruleDir, setRuleDir] = useState<TradingTriggerDirection>('CROSS_BELOW');
  const [ruleTriggerPx, setRuleTriggerPx] = useState('100');
  const [ruleLimitPx, setRuleLimitPx] = useState('99');
  const [ruleQty, setRuleQty] = useState('5');

  // Deterministic quote replay inputs
  const [replaySymbol, setReplaySymbol] = useState('DEMO');
  const [replayBid, setReplayBid] = useState('98.40');
  const [replayAsk, setReplayAsk] = useState('98.50');
  const [replayAskSize, setReplayAskSize] = useState('2');

  const updateSandbox = (next: PaperSandboxState) => {
    setSandbox(next);
    savePaperSandboxState(next);
  };

  const reservedCash = useMemo(() => computeReservedCashUsd(sandbox.orders), [sandbox.orders]);
  const liveQuoteForManual = useMemo(
    () => quotes.find((q) => q.symbol.toUpperCase() === manualSymbol.trim().toUpperCase()),
    [quotes, manualSymbol]
  );

  const manualPreview = useMemo(
    () =>
      previewPaperOrder(sandbox, {
        mode: 'PAPER',
        symbol: manualSymbol,
        side: manualSide,
        quantity: Number(manualQty),
        limitPrice: Number(manualLimit),
        referencePrice: liveQuoteForManual?.price,
        triggerReason: '手工创建模拟限价单 (PAPER)',
      }),
    [sandbox, manualSymbol, manualSide, manualQty, manualLimit, liveQuoteForManual]
  );

  function handleSubmitManual(e: FormEvent) {
    e.preventDefault();
    const idem = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { nextState, order } = submitPaperOrder(sandbox, {
      idempotencyKey: idem,
      mode: 'PAPER',
      symbol: manualSymbol,
      side: manualSide,
      quantity: Number(manualQty),
      limitPrice: Number(manualLimit),
      referencePrice: liveQuoteForManual?.price,
      triggerReason: '手工创建模拟限价单 (PAPER)',
    });
    updateSandbox(nextState);
    setBannerMsg(
      order.status === 'REJECTED'
        ? `模拟委托被风控拦截：${order.rejectionReason}`
        : `已生成模拟委托 ${order.brokerOrderId}（${order.side} ${order.quantity} 股 ${order.symbol} @ $${order.limitPrice}，状态：${order.status}）`
    );
  }

  function handleCreateRule(e: FormEvent) {
    e.preventDefault();
    const sym = ruleSymbol.trim().toUpperCase();
    const trig = Number(ruleTriggerPx);
    const lim = Number(ruleLimitPx);
    const qty = Number(ruleQty);
    if (!sym || !Number.isInteger(qty) || qty <= 0 || trig <= 0 || lim <= 0) {
      setBannerMsg('规则参数无效：需为正整数整股及正数触发价/限价');
      return;
    }
    const newRule: PaperRuleItem = {
      id: `prule-${Date.now()}`,
      symbol: sym,
      side: ruleSide,
      triggerDirection: ruleDir,
      triggerPrice: trig,
      limitPrice: lim,
      quantity: qty,
      mode: 'PAPER',
      enabled: false, // Disabled by default per spec!
      ruleVersion: 1,
      baselinePrice: null,
      notes: '规则草稿默认停用，需手动启用并在收到首条行情建立基线后才触发穿越',
    };
    const nextSymbols = sandbox.risk.allowedSymbols.includes(sym)
      ? sandbox.risk.allowedSymbols
      : [...sandbox.risk.allowedSymbols, sym];
    updateSandbox({
      ...sandbox,
      risk: { ...sandbox.risk, allowedSymbols: nextSymbols },
      rules: [newRule, ...sandbox.rules],
    });
    setBannerMsg(`已创建规则草稿 ${sym}（默认停用，需手动点击启用）`);
  }

  function toggleRuleEnabled(ruleId: string) {
    updateSandbox({
      ...sandbox,
      rules: sandbox.rules.map((r) =>
        r.id === ruleId ? { ...r, enabled: !r.enabled, baselinePrice: null } : r
      ),
    });
  }

  function handleStepCustomQuote() {
    const bid = Number(replayBid);
    const ask = Number(replayAsk);
    const askSize = Number(replayAskSize);
    if (!(bid > 0) || !(ask > 0)) return;
    const { nextState, logMessages } = stepPaperQuoteReplay(sandbox, {
      symbol: replaySymbol,
      bid,
      ask,
      last: Number(((bid + ask) / 2).toFixed(2)),
      askSize: Math.max(0, Math.floor(askSize)),
      bidSize: Math.max(0, Math.floor(askSize)),
      timestampIso: new Date().toISOString(),
      source: 'deterministic_paper_replay',
    });
    updateSandbox(nextState);
    setReplayLogs((prev) => [...logMessages, ...prev].slice(0, 20));
  }

  function handleRunT24Demo() {
    let cur = createDefaultPaperSandbox();
    cur.cashUsd = 10000;
    cur.rules = [
      {
        id: 'demo-t24-rule',
        symbol: 'DEMO',
        side: 'BUY',
        triggerDirection: 'CROSS_BELOW',
        triggerPrice: 100,
        limitPrice: 99,
        quantity: 5,
        mode: 'PAPER',
        enabled: true,
        ruleVersion: 1,
        baselinePrice: null,
      },
    ];
    const logs: string[] = [];
    const s1 = stepPaperQuoteReplay(cur, {
      symbol: 'DEMO', bid: 101.9, ask: 102, last: 102, askSize: 10, bidSize: 10, timestampIso: '2026-12-22T15:30:00Z',
    });
    logs.push(...s1.logMessages);
    const s2 = stepPaperQuoteReplay(s1.nextState, {
      symbol: 'DEMO', bid: 99.9, ask: 100, last: 99.95, askSize: 10, bidSize: 10, timestampIso: '2026-12-22T15:30:15Z',
    });
    logs.push(...s2.logMessages);
    const s3 = stepPaperQuoteReplay(s2.nextState, {
      symbol: 'DEMO', bid: 98.4, ask: 98.5, last: 98.5, askSize: 2, bidSize: 10, timestampIso: '2026-12-22T15:30:30Z',
    });
    logs.push(...s3.logMessages);
    const s4 = expirePaperDayOrders(s3.nextState);
    logs.push(`收盘到期处理：${s4.expiredCount} 笔未全成委托已过期，剩余 3 股预占资金已释放为 $0.00`);
    updateSandbox(s4.nextState);
    setReplayLogs(logs.reverse());
    setBannerMsg('已完成 T23/T24 隔离模拟演示：基线建立 → 下穿触发 5 股限价 $99 → 卖一 $98.50×2 部分成交 2 股 → 收盘过期释放 3 股预占（真实账本 0 变动）。');
  }

  return (
    <div className="space-y-5">
      {/* Mode Authority & Isolation Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 to-slate-800 text-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              当前模式：PAPER 模拟交易（独立沙箱账本）
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-slate-200 text-[11px]">
              <Lock className="w-3 h-3" />
              LIVE_CONFIRM / LIVE_AUTO：后端已硬关闭（0 实盘写请求）
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = { ...sandbox, globalEmergencyPause: !sandbox.globalEmergencyPause };
                updateSandbox(next);
                setBannerMsg(
                  next.globalEmergencyPause
                    ? '已开启全局紧急暂停：拦截全部新委托；已挂单仍保留追踪且不会自动撤单。'
                    : '已解除全局紧急暂停（旧信号不会自动补发）。'
                );
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                sandbox.globalEmergencyPause
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-white/15 hover:bg-white/20 text-white'
              }`}
            >
              <PauseCircle className="w-3.5 h-3.5" />
              {sandbox.globalEmergencyPause ? '解除全局紧急暂停' : '全局紧急暂停'}
            </button>

            <button
              type="button"
              onClick={() => {
                const copied = createPaperSandboxFromSchwabSnapshot(holdings, quotes);
                updateSandbox(copied);
                setBannerMsg('已从当前 Schwab 只读快照复制初始模拟资金与仓位（后续所有模拟撮合完全隔离，不影响真实账本）。');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 text-sky-100 text-xs font-medium cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              从 Schwab 快照初始化模拟盘
            </button>

            <button
              type="button"
              onClick={() => {
                updateSandbox(createDefaultPaperSandbox());
                setReplayLogs([]);
                setBannerMsg('已重置模拟账户为 $100,000.00 USD');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-300 leading-relaxed">
          仅支持美股股票与 ETF 常规时段 (NORMAL) DAY 整股限价单 (LIMIT)，买入仅用可用现金，卖出仅减持可用多头（禁止反手做空）。所有模拟资金、持仓、委托与成交完全隔离于真实 holdings / transactions / portfolio_snapshots。
        </p>

        {sandbox.globalEmergencyPause && (
          <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 px-3.5 py-2 text-xs text-rose-100 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>全局紧急暂停生效中：停止发送任何新委托；已存在的挂单继续追踪，暂停不会自动撤掉券商挂单。</span>
          </div>
        )}
      </div>

      {bannerMsg && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2.5 text-xs text-sky-800">
          {bannerMsg}
        </div>
      )}

      {/* Paper Account Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
          <div className="text-[11px] text-slate-500">模拟账户 ({sandbox.maskedAccount})</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{formatMoney(sandbox.cashUsd, 'USD')}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {sandbox.copiedFromSnapshotAt
              ? `快照复制于 ${new Date(sandbox.copiedFromSnapshotAt).toLocaleTimeString()}`
              : '独立模拟可用现金'}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
          <div className="text-[11px] text-slate-500">在途预占资金</div>
          <div className="text-lg font-bold text-amber-600 mt-1">{formatMoney(reservedCash, 'USD')}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">最低保留现金 {formatMoney(sandbox.risk.minCashReserveUsd, 'USD')}</div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
          <div className="text-[11px] text-slate-500">今日模拟委托 / 买入额</div>
          <div className="text-lg font-bold text-slate-900 mt-1">
            {sandbox.dailyOrdersUsed} / {sandbox.risk.maxDailyOrders} 笔
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            已用 {formatMoney(sandbox.dailyBuyUsedUsd, 'USD')} / {formatMoney(sandbox.risk.maxDailyBuyUsd, 'USD')}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
          <div className="text-[11px] text-slate-500">模拟持仓 / 挂单</div>
          <div className="text-lg font-bold text-slate-900 mt-1">
            {sandbox.positions.length} 标的 · {sandbox.orders.filter((o) => o.status === 'WORKING' || o.status === 'PARTIALLY_FILLED').length} 在途
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">单笔上限 {formatMoney(sandbox.risk.maxOrderNotionalUsd, 'USD')}</div>
        </div>
      </div>

      {/* Main 2-Column Grid: Manual Order + Preview | Rule Builder + Quote Replay */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Manual Limit Order + Live Risk Preview */}
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">手工模拟限价单 & 风险预览</h3>
          <form onSubmit={handleSubmitManual} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-slate-500 mb-1">标的 (US)</label>
                <input
                  value={manualSymbol}
                  onChange={(e) => setManualSymbol(e.target.value.toUpperCase())}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-2 font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">方向</label>
                <select
                  value={manualSide}
                  onChange={(e) => setManualSide(e.target.value as TradingOrderSide)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-2 bg-white"
                >
                  <option value="BUY">买入 BUY</option>
                  <option value="SELL">卖出 SELL</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">整股数量</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={manualQty}
                  onChange={(e) => setManualQty(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">限价 (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={manualLimit}
                  onChange={(e) => setManualLimit(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            {/* Order Preview Box */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-[11px]">
              <div className="flex items-center justify-between font-semibold text-slate-800">
                <span>订单预览（不提交）· {manualPreview.previewSource}</span>
                <span className={manualPreview.riskPassed ? 'text-emerald-700' : 'text-rose-600'}>
                  {manualPreview.riskPassed ? '风控通过' : '风控拦截'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-600">
                <span>账户：{manualPreview.maskedAccount} ({manualPreview.mode})</span>
                <span>时段/有效期：{manualPreview.session} · {manualPreview.timeInForce}</span>
                <span>预计成交额：{formatMoney(manualPreview.estimatedNotionalUsd, 'USD')}</span>
                <span>预计现金变动：{formatMoney(manualPreview.projectedCashDeltaUsd, 'USD')}</span>
                <span className="col-span-2 text-slate-500">费用依据：{manualPreview.feeBasis}</span>
              </div>
              {manualPreview.riskReasons.length > 0 && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-2 text-rose-700 space-y-0.5">
                  {manualPreview.riskReasons.map((r, idx) => (
                    <div key={idx} className="flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{r}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              提交模拟委托 (PAPER)
            </button>
          </form>
        </div>

        {/* Price-Cross Rule Builder & Deterministic Quote Replay */}
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">条件触发规则 & 确定性行情回放</h3>
            <button
              type="button"
              onClick={handleRunT24Demo}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-medium cursor-pointer"
            >
              <Play className="w-3 h-3" />
              一键演示 T23/T24 部分成交
            </button>
          </div>

          <form onSubmit={handleCreateRule} className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
            <input
              value={ruleSymbol}
              onChange={(e) => setRuleSymbol(e.target.value.toUpperCase())}
              placeholder="代码"
              className="rounded-xl border border-slate-200 px-2.5 py-1.5 font-mono uppercase"
            />
            <select
              value={ruleDir}
              onChange={(e) => setRuleDir(e.target.value as TradingTriggerDirection)}
              className="rounded-xl border border-slate-200 px-2 py-1.5 bg-white"
            >
              <option value="CROSS_BELOW">下穿 ≤</option>
              <option value="CROSS_ABOVE">上穿 ≥</option>
            </select>
            <input
              type="number"
              step="0.01"
              value={ruleTriggerPx}
              onChange={(e) => setRuleTriggerPx(e.target.value)}
              placeholder="触发价"
              className="rounded-xl border border-slate-200 px-2 py-1.5 font-mono"
            />
            <select
              value={ruleSide}
              onChange={(e) => setRuleSide(e.target.value as TradingOrderSide)}
              className="rounded-xl border border-slate-200 px-2 py-1.5 bg-white"
            >
              <option value="BUY">买</option>
              <option value="SELL">卖</option>
            </select>
            <input
              type="number"
              step="0.01"
              value={ruleLimitPx}
              onChange={(e) => setRuleLimitPx(e.target.value)}
              placeholder="限价"
              className="rounded-xl border border-slate-200 px-2 py-1.5 font-mono"
            />
            <div className="flex gap-1">
              <input
                type="number"
                step="1"
                min="1"
                value={ruleQty}
                onChange={(e) => setRuleQty(e.target.value)}
                placeholder="股数"
                className="w-full rounded-xl border border-slate-200 px-2 py-1.5 font-mono"
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                title="新建规则草稿（默认停用）"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          {sandbox.rules.length > 0 && (
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {sandbox.rules.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-slate-900 mr-1.5">{r.symbol}</span>
                    <span className="text-slate-600">
                      {r.triggerDirection === 'CROSS_BELOW' ? '下穿' : '上穿'} ${r.triggerPrice} → {r.side} {r.quantity} 股 @ ${r.limitPrice}
                    </span>
                    <span className="ml-2 text-slate-400">
                      基线：{r.baselinePrice !== null ? `$${r.baselinePrice}` : '待首条报价'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleRuleEnabled(r.id)}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer ${
                      r.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {r.enabled ? '已启用' : '已停用'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Deterministic Quote Stepper */}
          <div className="rounded-xl border border-slate-200 p-3 space-y-2 text-xs bg-slate-50/40">
            <div className="text-[11px] font-semibold text-slate-700">确定性买卖报价回放（验证未成 / 部分成交 / 收盘释放预占）</div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <input
                value={replaySymbol}
                onChange={(e) => setReplaySymbol(e.target.value.toUpperCase())}
                placeholder="标的"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono uppercase"
              />
              <input
                type="number"
                step="0.01"
                value={replayBid}
                onChange={(e) => setReplayBid(e.target.value)}
                placeholder="买一 Bid"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono"
              />
              <input
                type="number"
                step="0.01"
                value={replayAsk}
                onChange={(e) => setReplayAsk(e.target.value)}
                placeholder="卖一 Ask"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono"
              />
              <input
                type="number"
                step="1"
                value={replayAskSize}
                onChange={(e) => setReplayAskSize(e.target.value)}
                placeholder="可成股数"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono"
              />
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={handleStepCustomQuote}
                  className="flex-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white px-2 py-1 text-[11px] font-medium cursor-pointer"
                >
                  推送报价
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const { nextState, expiredCount } = expirePaperDayOrders(sandbox);
                    updateSandbox(nextState);
                    setReplayLogs((prev) => [`DAY 收盘到期：${expiredCount} 笔挂单已过期并释放预占`, ...prev].slice(0, 20));
                  }}
                  className="rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 px-2 py-1 text-[11px] cursor-pointer"
                >
                  收盘
                </button>
              </div>
            </div>
            {replayLogs.length > 0 && (
              <div className="rounded-lg bg-white border border-slate-200/80 p-2 max-h-28 overflow-y-auto space-y-1 text-[11px] font-mono text-slate-700">
                {replayLogs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Paper Positions & Order History */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">模拟持仓（隔离账本）</h3>
          {sandbox.positions.length === 0 ? (
            <div className="text-xs text-slate-400 py-4 text-center">暂无模拟持仓</div>
          ) : (
            <div className="space-y-2 text-xs">
              {sandbox.positions.map((p) => (
                <div key={p.symbol} className="rounded-xl border border-slate-200/80 px-3 py-2 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-900">{p.symbol}</div>
                    <div className="text-[11px] text-slate-500">均价 ${p.avgCost.toFixed(2)}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-slate-900">{p.shares} 股</div>
                    <div className="text-[11px] text-slate-500">{formatMoney(p.shares * p.avgCost, 'USD')}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200/80 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">模拟订单与风控审计历史</h3>
          {sandbox.orders.length === 0 ? (
            <div className="text-xs text-slate-400 py-4 text-center">暂无模拟委托，可点击右上角「一键演示 T23/T24 部分成交」快速体验</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] text-slate-400">
                    <th className="py-1.5 pr-2">订单号</th>
                    <th className="py-1.5 pr-2">方向/标的</th>
                    <th className="py-1.5 pr-2">数量/限价</th>
                    <th className="py-1.5 pr-2">已成/均价</th>
                    <th className="py-1.5 pr-2">状态</th>
                    <th className="py-1.5">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sandbox.orders.slice(0, 20).map((o) => (
                    <tr key={o.id}>
                      <td className="py-2 pr-2 font-mono text-[11px] text-slate-600">{o.brokerOrderId}</td>
                      <td className="py-2 pr-2 font-semibold text-slate-900">
                        {o.side} {o.symbol}
                      </td>
                      <td className="py-2 pr-2 font-mono">
                        {o.quantity} @ ${o.limitPrice}
                      </td>
                      <td className="py-2 pr-2 font-mono text-slate-700">
                        {o.filledQuantity}/{o.quantity}
                        {o.avgFillPrice ? ` ($${o.avgFillPrice})` : ''}
                      </td>
                      <td className="py-2 pr-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            o.status === 'FILLED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : o.status === 'REJECTED'
                                ? 'bg-rose-50 text-rose-700'
                                : o.status === 'PARTIALLY_FILLED' || o.status === 'WORKING'
                                  ? 'bg-sky-50 text-sky-700'
                                  : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {o.status === 'FILLED' && <CheckCircle2 className="w-3 h-3" />}
                          {o.status}
                        </span>
                      </td>
                      <td className="py-2 text-[11px] text-slate-500 max-w-xs truncate" title={o.rejectionReason || o.triggerReason}>
                        {o.rejectionReason || o.triggerReason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
