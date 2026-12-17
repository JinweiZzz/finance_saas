import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  History,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  computeTransactionRollback,
  formatMoney,
  type TransactionRollbackPlan,
} from '../lib/calculations';
import type { OperationUndoEntry, UndoOperationKind } from '../lib/undoHistory';
import {
  PLATFORM_META,
  type AppSettings,
  type FxRate,
  type Holding,
  type LocalPreferences,
  type Transaction,
} from '../types';

export type RollbackModalTab = 'recent' | 'transactions';

interface RollbackModalProps {
  open: boolean;
  initialTab?: RollbackModalTab;
  onClose: () => void;
  undoEntries: OperationUndoEntry[];
  transactions: Transaction[];
  holdings: Holding[];
  fxRates: FxRate[];
  settings: AppSettings;
  prefs: LocalPreferences;
  onUndoEntry: (entry: OperationUndoEntry) => Promise<void>;
  onClearUndoHistory: () => void;
  onRollbackTransaction: (params: {
    tx: Transaction;
    holding: Holding | null;
    restoredShares: number;
    restoredAvgCost: number;
    restoredIsActive: boolean;
    syncCashPool: boolean;
    cashPoolDirection: 'none' | 'refund_to_cash' | 'deduct_from_cash';
    cashPoolAmountNative: number;
  }) => Promise<void>;
}

const KIND_META: Record<UndoOperationKind, { label: string; cls: string }> = {
  tx: { label: '交易', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  holding_save: { label: '持仓修改', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  holding_delete: { label: '删除持仓', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  closed_holding: { label: '清仓补录', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  cash_flow: { label: '出入金', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  batch_prices: { label: '批量改价', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
};

const TX_TYPE_META: Record<Transaction['tx_type'], { label: string; cls: string }> = {
  buy: { label: '买入', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  sell: { label: '卖出', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  dividend: { label: '分红', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  adjust: { label: '调账', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  deposit: { label: '入金', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  withdraw: { label: '出金', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

function formatTimeLabel(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function RollbackModal({
  open,
  initialTab,
  onClose,
  undoEntries,
  transactions,
  holdings,
  fxRates,
  settings,
  prefs,
  onUndoEntry,
  onClearUndoHistory,
  onRollbackTransaction,
}: RollbackModalProps) {
  const [activeTab, setActiveTab] = useState<RollbackModalTab>(
    initialTab || (undoEntries.length > 0 ? 'recent' : 'transactions')
  );
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const [editShares, setEditShares] = useState('');
  const [editAvgCost, setEditAvgCost] = useState('');
  const [syncCashPool, setSyncCashPool] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSelectedTxId(null);
    setActiveTab(initialTab || (undoEntries.length > 0 ? 'recent' : 'transactions'));
  }, [open, initialTab, undoEntries.length]);

  const holdingById = useMemo(() => new Map(holdings.map((h) => [h.id, h])), [holdings]);
  const holdingByComposite = useMemo(() => {
    const map = new Map<string, Holding>();
    for (const h of holdings) {
      map.set(`${h.owner}::${h.platform}::${h.symbol.trim().toUpperCase()}`, h);
    }
    return map;
  }, [holdings]);

  const findHoldingForTx = (tx: Transaction): Holding | null => {
    if (tx.holding_id) {
      const exact = holdingById.get(tx.holding_id);
      if (exact) return exact;
    }
    return (
      holdingByComposite.get(`${tx.owner}::${tx.platform}::${tx.symbol.trim().toUpperCase()}`) ||
      null
    );
  };

  const ownerLabel = (owner: 'me' | 'partner' | 'joint'): string => {
    if (owner === 'partner') return settings.partner_label;
    if (owner === 'joint') return settings.joint_label;
    return settings.me_label;
  };

  const filteredTransactions = useMemo(() => {
    const kw = search.trim().toLowerCase();
    const sorted = [...transactions].sort((a, b) => {
      const timeA = a.created_at || `${a.tx_date}T00:00:00Z`;
      const timeB = b.created_at || `${b.tx_date}T00:00:00Z`;
      return timeB.localeCompare(timeA);
    });
    if (!kw) return sorted;
    return sorted.filter((tx) => {
      const hay = `${tx.symbol} ${tx.name} ${tx.tx_date} ${tx.thesis || ''} ${PLATFORM_META[tx.platform]?.label || tx.platform}`.toLowerCase();
      return hay.includes(kw);
    });
  }, [transactions, search]);

  const activeTxPlan: TransactionRollbackPlan | null = useMemo(() => {
    if (!selectedTxId) return null;
    const tx = transactions.find((t) => t.id === selectedTxId);
    if (!tx) return null;
    return computeTransactionRollback(tx, findHoldingForTx(tx), fxRates);
  }, [selectedTxId, transactions, holdingById, holdingByComposite, fxRates]);

  const openTxRollbackConfirm = (tx: Transaction) => {
    setErrorMsg(null);
    if (selectedTxId === tx.id) {
      setSelectedTxId(null);
      return;
    }
    const plan = computeTransactionRollback(tx, findHoldingForTx(tx), fxRates);
    setSelectedTxId(tx.id);
    setEditShares(String(Number(plan.restoredShares.toFixed(4))));
    setEditAvgCost(String(Number(plan.restoredAvgCost.toFixed(4))));
    setSyncCashPool(plan.cashPoolDirection === 'refund_to_cash');
  };

  const handleRunUndoEntry = async (entry: OperationUndoEntry) => {
    setBusyId(entry.id);
    setErrorMsg(null);
    try {
      await onUndoEntry(entry);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '回退失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmTxRollback = async () => {
    if (!activeTxPlan) return;
    const parsedShares = Number(editShares);
    const parsedAvgCost = Number(editAvgCost);
    if (activeTxPlan.canRestoreHolding && activeTxPlan.tx.tx_type !== 'dividend') {
      if (!Number.isFinite(parsedShares) || parsedShares < 0) {
        setErrorMsg('请输入有效的回退后份额（大于等于 0）');
        return;
      }
      if (!Number.isFinite(parsedAvgCost) || parsedAvgCost < 0) {
        setErrorMsg('请输入有效的回退后成本价');
        return;
      }
    }

    setBusyId(activeTxPlan.tx.id);
    setErrorMsg(null);
    try {
      await onRollbackTransaction({
        tx: activeTxPlan.tx,
        holding: activeTxPlan.holding,
        restoredShares: activeTxPlan.canRestoreHolding ? parsedShares : 0,
        restoredAvgCost: activeTxPlan.canRestoreHolding ? parsedAvgCost : 0,
        restoredIsActive: activeTxPlan.canRestoreHolding ? parsedShares > 0 : false,
        syncCashPool: activeTxPlan.cashPoolDirection !== 'none' ? syncCashPool : false,
        cashPoolDirection: activeTxPlan.cashPoolDirection,
        cashPoolAmountNative: activeTxPlan.cashPoolAmountNative,
      });
      setSelectedTxId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '交易回退失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">操作回退 / 撤销误操作</h2>
              <p className="text-[11px] text-slate-500">
                支持一键精确回退最近操作（含联动现金池），或按云端交易流水反向恢复持仓份额
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('recent');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
                activeTab === 'recent'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>最近操作回退（精确快照）</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-600">
                {undoEntries.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('transactions');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
                activeTab === 'transactions'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>历史交易流水回退（云端记录）</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-600">
                {transactions.length}
              </span>
            </button>
          </div>
          {activeTab === 'recent' && undoEntries.length > 0 && (
            <button
              type="button"
              onClick={onClearUndoHistory}
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-600 pb-1.5 cursor-pointer"
              title="仅清空本机最近操作记录，不影响已有持仓数据"
            >
              <Trash2 className="w-3 h-3" />
              <span>清空记录</span>
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="mx-5 mt-3 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {activeTab === 'recent' ? (
            undoEntries.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <div className="text-xs font-medium text-slate-600">暂无本机最近操作快照</div>
                <p className="text-[11px] text-slate-400 max-w-md mx-auto leading-relaxed">
                  之后的每一次交易、新增/修改/删除持仓、出入金及批量改价都会自动保存操作前精确快照（包含联动的现金池），支持一键完整撤销。
                  如需回退此前已提交的云端交易，请切换至「历史交易流水回退」。
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('transactions')}
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>查看云端交易流水</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {undoEntries.map((entry) => {
                  const meta = KIND_META[entry.kind] || KIND_META.tx;
                  const isBusy = busyId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-medium ${meta.cls}`}>
                            {meta.label}
                          </span>
                          <span className="text-xs font-semibold text-slate-800 truncate">
                            {entry.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 flex-wrap">
                          <span>{formatTimeLabel(entry.createdAt)}</span>
                          {entry.detail && <span>· {entry.detail}</span>}
                          {entry.holdings.length > 0 && (
                            <span>· 涉及 {entry.holdings.length} 项持仓/现金池恢复</span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => void handleRunUndoEntry(entry)}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-medium disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        <span>{isBusy ? '回退中...' : '回退此操作'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索代码、名称、日期或备注（如 005947 / 德邦 / 稳悦）..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-2 text-xs focus:bg-white focus:outline-none focus:border-slate-400"
                />
              </div>

              {filteredTransactions.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  未找到匹配的交易记录
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredTransactions.map((tx) => {
                    const typeMeta = TX_TYPE_META[tx.tx_type] || TX_TYPE_META.adjust;
                    const isExpanded = selectedTxId === tx.id && activeTxPlan?.tx.id === tx.id;
                    const isBusy = busyId === tx.id;
                    const matched = findHoldingForTx(tx);
                    const totalNative = (Number(tx.shares) || 0) * (Number(tx.price) || 0);

                    return (
                      <div
                        key={tx.id}
                        className={`rounded-xl border transition ${
                          isExpanded
                            ? 'border-amber-300 bg-amber-50/30'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${typeMeta.cls}`}
                              >
                                {typeMeta.label}
                              </span>
                              <span className="text-xs font-semibold text-slate-900">
                                {tx.name}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                {tx.symbol}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                {PLATFORM_META[tx.platform]?.short || tx.platform} · {ownerLabel(tx.owner)}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-500 flex-wrap">
                              <span>日期 {tx.tx_date}</span>
                              <span>·</span>
                              <span>
                                {Number(tx.shares).toFixed(2)} 份 × {Number(tx.price).toFixed(4)} {tx.currency}
                                （约 {formatMoney(totalNative, tx.currency, { hide: prefs.hideAmounts })}）
                              </span>
                              {tx.realized_pnl_cny != null && Math.abs(Number(tx.realized_pnl_cny)) > 0.005 && (
                                <>
                                  <span>·</span>
                                  <span>
                                    落袋 {formatMoney(Number(tx.realized_pnl_cny), 'CNY', { signed: true, hide: prefs.hideAmounts })}
                                  </span>
                                </>
                              )}
                            </div>
                            {tx.thesis && (
                              <div className="text-[11px] text-slate-400 truncate max-w-xl">
                                备注：{tx.thesis}
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => openTxRollbackConfirm(tx)}
                            className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
                              isExpanded
                                ? 'border-slate-300 bg-white text-slate-700'
                                : 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                            }`}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{isExpanded ? '收起' : '回退此笔'}</span>
                          </button>
                        </div>

                        {isExpanded && activeTxPlan && (
                          <div className="px-3.5 pb-3.5 pt-2 border-t border-amber-200/70 space-y-3 text-xs">
                            {activeTxPlan.warning && (
                              <div className="rounded-lg bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2 leading-relaxed">
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                <span>{activeTxPlan.warning}</span>
                              </div>
                            )}
                            {activeTxPlan.note && (
                              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
                                {activeTxPlan.note}
                              </div>
                            )}

                            {activeTxPlan.canRestoreHolding && tx.tx_type !== 'dividend' && (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white rounded-xl border border-slate-200 p-3">
                                <div>
                                  <div className="text-[10px] text-slate-400 mb-0.5">当前持仓份额</div>
                                  <div className="font-semibold text-slate-800">
                                    {activeTxPlan.currentShares.toFixed(4)} 份
                                    {matched && !matched.is_active && (
                                      <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                        已归档
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div>
                                  <label className="block text-[10px] text-slate-500 mb-0.5">
                                    回退后恢复份额（可微调）
                                  </label>
                                  <input
                                    type="number"
                                    step="any"
                                    value={editShares}
                                    onChange={(e) => setEditShares(e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-slate-500 mb-0.5">
                                    回退后成本价 ({tx.currency})
                                  </label>
                                  <input
                                    type="number"
                                    step="any"
                                    value={editAvgCost}
                                    onChange={(e) => setEditAvgCost(e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900"
                                  />
                                </div>
                              </div>
                            )}

                            {activeTxPlan.cashPoolDirection !== 'none' && activeTxPlan.cashPoolAmountNative > 0 && (
                              <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={syncCashPool}
                                  onChange={(e) => setSyncCashPool(e.target.checked)}
                                />
                                <span>
                                  {activeTxPlan.cashPoolDirection === 'refund_to_cash'
                                    ? `同步将 ${formatMoney(activeTxPlan.cashPoolAmountNative, tx.currency, { hide: prefs.hideAmounts })} 退回「${ownerLabel(activeTxPlan.cashPoolOwner)}」现金池`
                                    : `同步从「${ownerLabel(activeTxPlan.cashPoolOwner)}」现金池扣回 ${formatMoney(activeTxPlan.cashPoolAmountNative, tx.currency, { hide: prefs.hideAmounts })} 卖出回款（若卖出时未入账现金池请勿勾选）`}
                                </span>
                              </label>
                            )}

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedTxId(null)}
                                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 text-xs cursor-pointer"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmTxRollback()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                              >
                                <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                                <span>{isBusy ? '回退中...' : '确认回退该笔交易'}</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
