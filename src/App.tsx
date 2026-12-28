import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  FolderOpen,
  Briefcase,
  Eye,
  EyeOff,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  RotateCcw,
  Settings,
  Zap,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { buildFxMap, enrichHoldings, formatMoney, isInvestmentHolding, planCashPoolCredit, planCashPoolDeduction, resolveFundNavDisplayWindow, resolveQuotesForUsMode, summarizePortfolio, validateTradeAssetConservation } from './lib/calculations';
import {
  addCashFlow,
  addNoteComment,
  batchUpdateHoldingPrices,
  creditToCashPoolForInvestment,
  deductFromCashPoolForInvestment,
  deleteCashFlow,
  deleteHolding,
  deleteNote,
  executeOperationUndo,
  fetchLatestGithubSyncRun,
  fetchWorkspaceData,
  loadLocalPrefs,
  recordClosedHolding,
  recordTransactionAndAdjustHolding,
  resetDemoState,
  rollbackTransactionRecord,
  saveLocalPrefs,
  saveManualSnapshotNow,
  triggerGithubQuoteSync,
  triggerSchwabSyncWorkflow,
  updateAppSettings,
  upsertFxRate,
  upsertHolding,
  upsertNote,
  type WorkspaceData,
} from './lib/dataService';
import type { LocalPreferences, ScopeKey, UsQuoteMode } from './types';
import { LoginGate } from './components/LoginGate';
import { OverviewTab } from './components/OverviewTab';
import { HoldingsTab } from './components/HoldingsTab';
import { InformationNav, isInformationTab } from './components/InformationNav';
import { TrackingTab } from './components/TrackingTab';
import { JournalTab } from './components/JournalTab';
import { SettingsTab } from './components/SettingsTab';
import { NightDesk } from './components/NightDesk';
import { TradingCenterTab } from './components/TradingCenterTab';
import { ManualUpdateModal, type ManualUpdateTab } from './components/ManualUpdateModal';
import { RollbackModal } from './components/RollbackModal';
import { CashAccountResolveModal, type PendingSellCashResolution } from './components/CashAccountResolveModal';
import {
  clearUndoHistory,
  loadUndoHistory,
  pushUndoEntry,
  removeUndoEntry,
  toRawHolding,
  type HoldingUndoSnapshot,
  type OperationUndoEntry,
} from './lib/undoHistory';

type TabKey = 'overview' | 'holdings' | 'trading' | 'journal' | 'tracking' | 'settings';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [demoMode, setDemoMode] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [currentUserRole, setCurrentUserRole] = useState<'me' | 'partner'>('me');

  const [tab, setTab] = useState<TabKey>('overview');
  const [scope, setScope] = useState<ScopeKey>('all');
  const [symbolNoteFilter, setSymbolNoteFilter] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<LocalPreferences>(() => loadLocalPrefs());
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState<string | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualModalTab, setManualModalTab] = useState<ManualUpdateTab>('cloud');
  const [rollbackModalOpen, setRollbackModalOpen] = useState(false);
  const [pendingSellCash, setPendingSellCash] = useState<PendingSellCashResolution | null>(null);
  const [undoHistory, setUndoHistory] = useState<OperationUndoEntry[]>(() => loadUndoHistory());
  const [toast, setToast] = useState<{ message: string; undoEntryId?: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string, undoEntryId?: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message: msg, undoEntryId });
    toastTimerRef.current = window.setTimeout(
      () => {
        setToast(null);
        toastTimerRef.current = null;
      },
      undoEntryId ? 7000 : 3500
    );
  }, []);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data: res }) => {
      setSession(res.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const verifyWhitelistAndLoad = useCallback(async (isDemo: boolean, activeSession: Session | null) => {
    setLoading(true);
    setAccessError(null);
    try {
      if (!isDemo && supabase && activeSession?.user?.email) {
        const { data: allowedRow, error: wlErr } = await supabase
          .from('allowed_users')
          .select('owner_key')
          .ilike('email', activeSession.user.email)
          .maybeSingle();

        if (wlErr || !allowedRow) {
          await supabase.auth.signOut();
          setAccessError('该邮箱不在白名单内，已被拒绝访问。');
          setData(null);
          return;
        }
        setCurrentUserRole(allowedRow.owner_key === 'partner' ? 'partner' : 'me');
      }
      const loaded = await fetchWorkspaceData(isDemo);
      setData(loaded);
    } catch (err) {
      setAccessError(err instanceof Error ? err.message : '加载数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (demoMode) {
      void verifyWhitelistAndLoad(true, null);
    } else if (session) {
      void verifyWhitelistAndLoad(false, session);
    } else {
      setData(null);
    }
  }, [demoMode, session, verifyWhitelistAndLoad]);

  const reload = useCallback(async () => {
    await verifyWhitelistAndLoad(demoMode, session);
  }, [demoMode, session, verifyWhitelistAndLoad]);

  const handleUpdatePrefs = useCallback((next: LocalPreferences) => {
    setPrefs(next);
    saveLocalPrefs(next);
  }, []);

  const usQuoteMode: UsQuoteMode = prefs.usQuoteMode === 'live' ? 'live' : 'settled';

  const settledQuotes = useMemo(
    () => resolveQuotesForUsMode(data?.quotes || [], 'settled'),
    [data?.quotes]
  );

  const effectiveQuotes = useMemo(
    () => resolveQuotesForUsMode(data?.quotes || [], usQuoteMode),
    [data?.quotes, usQuoteMode]
  );

  const handleChangeUsQuoteMode = useCallback(
    (mode: UsQuoteMode) => {
      if (mode === usQuoteMode) return;
      handleUpdatePrefs({ ...prefs, usQuoteMode: mode });
    },
    [usQuoteMode, prefs, handleUpdatePrefs]
  );

  const enrichedHoldings = useMemo(() => {
    if (!data) return [];
    return enrichHoldings(data.holdings, effectiveQuotes, data.fxRates, scope, new Date(), data.transactions);
  }, [data, effectiveQuotes, scope]);

  const allEnrichedHoldings = useMemo(() => {
    if (!data) return [];
    return enrichHoldings(data.holdings, effectiveQuotes, data.fxRates, 'all', new Date(), data.transactions);
  }, [data, effectiveQuotes]);

  const todayDateStr = useMemo(
    () => resolveFundNavDisplayWindow().displayTradingDate,
    []
  );

  const summary = useMemo(
    () =>
      summarizePortfolio(
        enrichedHoldings,
        data?.transactions || [],
        data?.fxRates || [],
        scope,
        effectiveQuotes,
        todayDateStr,
        data?.holdings || []
      ),
    [enrichedHoldings, data?.transactions, data?.fxRates, effectiveQuotes, data?.holdings, scope, todayDateStr]
  );

  const fxMap = useMemo(() => buildFxMap(data?.fxRates || []), [data?.fxRates]);
  const lastQuoteUpdatedAt = useMemo(() => {
    if (!data?.quotes.length) return undefined;
    const sorted = [...data.quotes]
      .map((q) => q.updated_at || q.quote_time || '')
      .filter(Boolean)
      .sort();
    return sorted[sorted.length - 1];
  }, [data?.quotes]);

  function openManualUpdate(initialTab: ManualUpdateTab = 'cloud') {
    setManualModalTab(initialTab);
    setManualModalOpen(true);
  }

  async function handleTriggerSync(overridePrefs?: LocalPreferences) {
    const activePrefs = overridePrefs || prefs;
    const prevTimestamp = lastQuoteUpdatedAt || '';
    const triggeredAtMs = Date.now();
    setSyncing(true);
    setSyncStatusText('正在通知云端同步任务...');
    try {
      await triggerGithubQuoteSync(activePrefs);
      showToast('已触发云端行情同步，正在自动等待结果...');
      setSyncStatusText('已触发云端任务，等待执行完成...');

      // Auto-poll for up to 75 seconds so user does not need to manually refresh
      const maxAttempts = 15;
      let finished = false;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        await new Promise((r) => setTimeout(r, 5000));
        const elapsed = Math.round((Date.now() - triggeredAtMs) / 1000);
        setSyncStatusText(`云端同步中（已等待 ${elapsed}s）...`);

        const run = await fetchLatestGithubSyncRun(activePrefs).catch(() => null);
        if (run && new Date(run.created_at).getTime() >= triggeredAtMs - 15000) {
          if (run.status === 'completed') {
            await reload();
            if (run.conclusion === 'success') {
              setSyncStatusText(`同步成功（耗时 ${elapsed}s），数据已自动刷新`);
              showToast('云端行情与快照同步完成，已自动刷新');
            } else {
              setSyncStatusText(`云端任务结束（${run.conclusion || '异常'}），请前往 GitHub Actions 查看`);
              showToast(`云端同步结束：${run.conclusion || '请查看日志'}`);
            }
            finished = true;
            break;
          }
        }

        // Also check directly if quotes updated in Supabase
        if (attempt % 2 === 0) {
          const fresh = await fetchWorkspaceData(demoMode).catch(() => null);
          if (fresh) {
            const latestFresh = [...fresh.quotes]
              .map((q) => q.updated_at || q.quote_time || '')
              .filter(Boolean)
              .sort()
              .pop();
            if (latestFresh && latestFresh > prevTimestamp) {
              setData(fresh);
              setSyncStatusText(`同步完成（耗时 ${elapsed}s），数据已自动刷新`);
              showToast('最新行情已自动同步到位');
              finished = true;
              break;
            }
          }
        }
      }

      if (!finished) {
        await reload();
        setSyncStatusText('云端仍在后台同步，稍后可点右上角刷新查看');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '同步触发失败';
      setSyncStatusText(msg);
      showToast(msg);
    } finally {
      setSyncing(false);
    }
  }

  async function handleSaveSnapshotNow() {
    if (!data) return;
    const todayStr = resolveFundNavDisplayWindow().displayTradingDate;
    await saveManualSnapshotNow(demoMode, {
      holdings: data.holdings,
      quotes: settledQuotes,
      fxRates: data.fxRates,
      snapshots: data.snapshots,
      cashFlows: data.cashFlows,
      transactions: data.transactions,
      todayDate: todayStr,
    });
    await reload();
    showToast('今日连续净值快照已保存');
  }

  async function handleSignOut() {
    if (demoMode) {
      setDemoMode(false);
      setData(null);
      return;
    }
    if (supabase) await supabase.auth.signOut();
    setData(null);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900 text-slate-300 text-sm">
        正在初始化安全连接...
      </div>
    );
  }

  if (!demoMode && !session) {
    return (
      <LoginGate
        accessError={accessError}
        onEnterDemo={() => {
          setAccessError(null);
          setDemoMode(true);
        }}
      />
    );
  }

  const handleUndoEntry = async (entry: OperationUndoEntry) => {
    await executeOperationUndo(demoMode, entry);
    setUndoHistory(removeUndoEntry(entry.id));
    await reload();
    showToast(`已回退：${entry.label}`);
  };

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-sm">
        {loading ? '正在加载家庭理财数据...' : accessError || '加载中...'}
      </div>
    );
  }

  function selectSection(key: TabKey) {
    setTab(key);
    if (isInformationTab(key)) window.scrollTo(0, 0);
  }

  const navItems: { key: TabKey; label: string; icon: typeof LayoutDashboard }[] = [
    { key: 'overview', label: '总览看板', icon: LayoutDashboard },
    { key: 'holdings', label: '持仓管理', icon: Briefcase },
    { key: 'trading', label: '交易中心', icon: Zap },
    { key: isInformationTab(tab) ? tab : 'tracking', label: '信息整理', icon: FolderOpen },
    { key: 'settings', label: '设置', icon: Settings },
  ];

  const scopeOptions: { key: ScopeKey; label: string }[] = [
    { key: 'all', label: '家庭合并' },
    { key: 'me', label: data.settings.me_label },
    { key: 'partner', label: data.settings.partner_label },
    { key: 'joint', label: data.settings.joint_label },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-20 xl:pb-8">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-slate-900 text-sky-400 flex items-center justify-center font-bold text-xs">
                PD
              </div>
              <div className="hidden sm:block">
                <div className="text-sm font-bold text-slate-900 leading-tight">Private Desk</div>
                <div className="text-[10px] text-slate-400 leading-tight">
                  {demoMode ? '本地演示模式' : session?.user?.email}
                </div>
              </div>
            </div>

            <nav className="hidden xl:flex items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => selectSection(item.key)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs whitespace-nowrap font-medium transition cursor-pointer ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {(tab === 'overview' || tab === 'holdings' || tab === 'journal') && (
              <>
                <div
                  className="hidden sm:inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-medium"
                  title="切换美股行情显示口径：结算美股=前一交易日美股+今日A股（与净值曲线一致）；实时美股=美股最新/盘中实时价"
                >
                  <button
                    type="button"
                    onClick={() => handleChangeUsQuoteMode('settled')}
                    className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                      usQuoteMode === 'settled'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    结算美股
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeUsQuoteMode('live')}
                    className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                      usQuoteMode === 'live'
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    实时美股
                  </button>
                </div>

                <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-medium">
                  {scopeOptions.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setScope(opt.key)}
                      className={`px-2 sm:px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        scope === opt.key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            <button
              type="button"
              title="操作回退 / 撤销误操作"
              onClick={() => setRollbackModalOpen(true)}
              className="relative inline-flex items-center gap-1 px-2 py-1.5 rounded-xl hover:bg-amber-50 text-slate-600 hover:text-amber-700 text-xs font-medium cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span className="hidden lg:inline">回退</span>
              {undoHistory.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
                  {undoHistory.length}
                </span>
              )}
            </button>

            <button
              type="button"
              title={prefs.hideAmounts ? '显示金额' : '隐藏金额'}
              onClick={() => handleUpdatePrefs({ ...prefs, hideAmounts: !prefs.hideAmounts })}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              {prefs.hideAmounts ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            <button
              type="button"
              title="重新拉取云端数据"
              onClick={() => void reload()}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              title="退出登录"
              onClick={() => void handleSignOut()}
              className="p-2 rounded-xl hover:bg-rose-50 text-slate-500 hover:text-rose-600 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed top-16 right-4 z-50 rounded-xl bg-slate-900 text-white text-xs px-4 py-2.5 shadow-lg flex items-center gap-3 max-w-md">
          <span className="leading-relaxed">{toast.message}</span>
          {toast.undoEntryId && (
            <button
              type="button"
              onClick={() => {
                const targetEntry = undoHistory.find((item) => item.id === toast.undoEntryId);
                setToast(null);
                if (targetEntry) {
                  void handleUndoEntry(targetEntry).catch((err) => {
                    showToast(err instanceof Error ? `回退失败：${err.message}` : '回退失败');
                  });
                }
              }}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>撤销</span>
            </button>
          )}
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 py-5">
        {tab === 'overview' && (
          <OverviewTab
            summary={summary}
            holdings={enrichedHoldings}
            snapshots={data.snapshots}
            benchmarks={data.benchmarks}
            allRawHoldings={data.holdings}
            quotes={effectiveQuotes}
            fxRates={data.fxRates}
            transactions={data.transactions}
            cashFlows={data.cashFlows}
            scope={scope}
            settings={data.settings}
            prefs={prefs}
            usdCnyRate={fxMap.USD_CNY || 7.25}
            lastQuoteUpdatedAt={lastQuoteUpdatedAt}
            onSelectSymbolNote={(sym) => {
              setSymbolNoteFilter(sym);
              setTab('journal');
            }}
            onOpenManualUpdate={openManualUpdate}
            onChangeUsQuoteMode={handleChangeUsQuoteMode}
            onTriggerSync={prefs.syncRepo && prefs.syncToken ? () => void handleTriggerSync() : undefined}
            syncing={syncing}
            syncStatusText={syncStatusText}
          />
        )}

        {tab === 'holdings' && (
          <HoldingsTab
            scope={scope}
            holdings={enrichedHoldings}
            allEnrichedHoldings={allEnrichedHoldings}
            allRawHoldings={data.holdings}
            quotes={effectiveQuotes}
            fxRates={data.fxRates}
            transactions={data.transactions}
            cashFlows={data.cashFlows}
            fxMap={fxMap}
            settings={data.settings}
            prefs={prefs}
            onSaveHolding={async (h, options) => {
              const existingBefore = h.id ? data.holdings.find((item) => item.id === h.id) : undefined;
              const saved = await upsertHolding(demoMode, h);
              const holdingSnaps: HoldingUndoSnapshot[] = [
                existingBefore
                  ? { id: existingBefore.id, existed: true, before: toRawHolding(existingBefore) }
                  : { id: saved.id, existed: false },
              ];
              let cashMsg = '';
              if (options?.deductCash && isInvestmentHolding(h)) {
                const deductAmt =
                  options.deductAmountNative !== undefined
                    ? options.deductAmountNative
                    : (Number(h.shares) || 0) * (Number(h.avg_cost) || 0);
                if (deductAmt > 0) {
                  const plan = await deductFromCashPoolForInvestment(demoMode, {
                    targetHolding: h,
                    amountNative: deductAmt,
                    currency: h.currency,
                    fxRates: data.fxRates,
                    quotes: effectiveQuotes,
                  });
                  for (const adj of plan.adjustments) {
                    const beforeCash = data.holdings.find((item) => item.id === adj.holding.id) || adj.holding;
                    if (!holdingSnaps.some((s) => s.id === beforeCash.id)) {
                      holdingSnaps.push({
                        id: beforeCash.id,
                        existed: true,
                        before: toRawHolding(beforeCash),
                      });
                    }
                  }
                  const poolLabel =
                    plan.poolOwner === 'joint'
                      ? data.settings.joint_label
                      : plan.poolOwner === 'partner'
                        ? data.settings.partner_label
                        : data.settings.me_label;
                  if (plan.totalDeductedCny > 0 && plan.shortfallCny <= 0) {
                    cashMsg = `，已从「${poolLabel}」现金池扣除 ${formatMoney(plan.totalDeductedCny, 'CNY')}`;
                  } else if (plan.totalDeductedCny > 0 && plan.shortfallCny > 0) {
                    cashMsg = `，已从「${poolLabel}」现金池扣除 ${formatMoney(plan.totalDeductedCny, 'CNY')}（余额不足，尚缺 ${formatMoney(plan.shortfallCny, 'CNY')}）`;
                  } else {
                    cashMsg = `（「${poolLabel}」现金池暂无可扣余额）`;
                  }
                }
              }
              const { entry, history } = pushUndoEntry({
                kind: 'holding_save',
                label: `${existingBefore ? '修改持仓' : '新增持仓'} ${saved.name} (${saved.symbol})`,
                detail: cashMsg ? cashMsg.replace(/^，/, '') : undefined,
                holdings: holdingSnaps,
                createdTransactionIds: [],
                createdCashFlowIds: [],
                deletedCashFlows: [],
              });
              setUndoHistory(history);
              await reload();
              showToast(`持仓已保存${cashMsg}`, entry.id);
            }}
            onDeleteHolding={async (id) => {
              const existingBefore = data.holdings.find((item) => item.id === id);
              await deleteHolding(demoMode, id);
              let undoId: string | undefined;
              if (existingBefore) {
                const { entry, history } = pushUndoEntry({
                  kind: 'holding_delete',
                  label: `删除持仓 ${existingBefore.name} (${existingBefore.symbol})`,
                  holdings: [{ id: existingBefore.id, existed: true, before: toRawHolding(existingBefore) }],
                  createdTransactionIds: [],
                  createdCashFlowIds: [],
                  deletedCashFlows: [],
                });
                setUndoHistory(history);
                undoId = entry.id;
              }
              await reload();
              showToast('持仓已删除', undoId);
            }}
            onRecordTx={async (h, tx, options) => {
              const rawBefore = data.holdings.find((item) => item.id === h.id) || h;
              const createdTx = await recordTransactionAndAdjustHolding(demoMode, h, tx, h.fxRateToCny);
              const holdingSnaps: HoldingUndoSnapshot[] = [
                { id: rawBefore.id, existed: true, before: toRawHolding(rawBefore) },
              ];
              let cashMsg = '';
              const shouldSyncCash =
                options?.syncCashPool !== undefined ? options.syncCashPool : tx.tx_type === 'buy' || tx.tx_type === 'sell';
              if (shouldSyncCash && isInvestmentHolding(h)) {
                if (tx.tx_type === 'buy') {
                  const buyAmtNative = tx.shares * tx.price + (tx.fee || 0);
                  if (buyAmtNative > 0) {
                    const simPlan = planCashPoolDeduction({
                      allHoldings: data.holdings,
                      targetHolding: h,
                      amountNative: buyAmtNative,
                      currency: h.currency,
                      fxRates: data.fxRates,
                      quotes: effectiveQuotes,
                    });
                    const adjById = new Map(simPlan.adjustments.map((a) => [a.holding.id, a.nextShares]));
                    const simPost = data.holdings.map((item) => {
                      if (item.id === h.id) {
                        const nextShares = (Number(item.shares) || 0) + tx.shares;
                        const nextCost =
                          nextShares > 0
                            ? ((Number(item.shares) || 0) * (Number(item.avg_cost) || 0) +
                                tx.shares * tx.price +
                                (tx.fee || 0)) /
                              nextShares
                            : Number(item.avg_cost) || 0;
                        return { ...item, shares: nextShares, avg_cost: nextCost, is_active: nextShares > 0 };
                      }
                      const adjShares = adjById.get(item.id);
                      if (adjShares !== undefined) {
                        return { ...item, shares: adjShares, is_active: adjShares > 0 };
                      }
                      return item;
                    });
                    const conservation = validateTradeAssetConservation({
                      txType: 'buy',
                      targetHolding: rawBefore,
                      tradeShares: tx.shares,
                      tradePrice: tx.price,
                      tradeFee: tx.fee || 0,
                      preHoldings: data.holdings,
                      postHoldings: simPost,
                      quotes: effectiveQuotes,
                      fxRates: data.fxRates,
                      cashShortfallCny: simPlan.shortfallCny,
                    });
                    if (!conservation.ok) {
                      cashMsg = `（⚠️ ${conservation.reason}）`;
                    } else {
                      const plan = await deductFromCashPoolForInvestment(demoMode, {
                        targetHolding: h,
                        amountNative: buyAmtNative,
                        currency: h.currency,
                        fxRates: data.fxRates,
                        quotes: effectiveQuotes,
                      });
                      for (const adj of plan.adjustments) {
                        const beforeCash = data.holdings.find((item) => item.id === adj.holding.id) || adj.holding;
                        if (!holdingSnaps.some((s) => s.id === beforeCash.id)) {
                          holdingSnaps.push({
                            id: beforeCash.id,
                            existed: true,
                            before: toRawHolding(beforeCash),
                          });
                        }
                      }
                      const poolLabel =
                        plan.poolOwner === 'joint'
                          ? data.settings.joint_label
                          : plan.poolOwner === 'partner'
                            ? data.settings.partner_label
                            : data.settings.me_label;
                      if (plan.totalDeductedCny > 0 && plan.shortfallCny <= 0) {
                        cashMsg = `，已从「${poolLabel}」现金池扣除 ${formatMoney(plan.totalDeductedCny, 'CNY')}`;
                      } else if (plan.totalDeductedCny > 0 && plan.shortfallCny > 0) {
                        cashMsg = `，已从「${poolLabel}」现金池扣除 ${formatMoney(plan.totalDeductedCny, 'CNY')}（余额不足，尚缺 ${formatMoney(plan.shortfallCny, 'CNY')}）`;
                      } else {
                        cashMsg = `（「${poolLabel}」现金池暂无可扣余额）`;
                      }
                    }
                  }
                } else if (tx.tx_type === 'sell') {
                  const proceedsNative = Math.max(0, tx.shares * tx.price - (tx.fee || 0));
                  if (proceedsNative > 0) {
                    const simCredit = planCashPoolCredit({
                      allHoldings: data.holdings,
                      targetHolding: h,
                      amountNative: proceedsNative,
                      currency: h.currency,
                      fxRates: data.fxRates,
                      quotes: effectiveQuotes,
                    });
                    if (simCredit && simCredit.status === 'missing_cash_account') {
                      setPendingSellCash({
                        targetHolding: toRawHolding(rawBefore),
                        proceedsNative,
                        currency: h.currency,
                        poolOwner: simCredit.poolOwner,
                        platform: simCredit.platform,
                        suggestedAccountName: simCredit.suggestedAccountName,
                        txDate: tx.tx_date,
                        txLabel: `卖出 ${h.name} (${h.symbol}) ${Number(tx.shares).toFixed(2)} 份`,
                      });
                      cashMsg = `（该平台暂无同币种纯现金账户，请在弹窗中新建或指定入账账户）`;
                    } else if (simCredit && simCredit.existingHolding) {
                      const simPost = data.holdings.map((item) => {
                        if (item.id === h.id) {
                          const nextShares = Math.max(0, (Number(item.shares) || 0) - tx.shares);
                          return { ...item, shares: nextShares, is_active: nextShares > 0 };
                        }
                        if (item.id === simCredit.existingHolding!.id) {
                          return { ...item, shares: simCredit.nextShares, is_active: simCredit.nextShares > 0 };
                        }
                        return item;
                      });
                      const conservation = validateTradeAssetConservation({
                        txType: 'sell',
                        targetHolding: rawBefore,
                        tradeShares: tx.shares,
                        tradePrice: tx.price,
                        tradeFee: tx.fee || 0,
                        preHoldings: data.holdings,
                        postHoldings: simPost,
                        quotes: effectiveQuotes,
                        fxRates: data.fxRates,
                      });
                      if (!conservation.ok) {
                        cashMsg = `（⚠️ ${conservation.reason}）`;
                      } else {
                        const creditPlan = await creditToCashPoolForInvestment(demoMode, {
                          targetHolding: h,
                          amountNative: proceedsNative,
                          currency: h.currency,
                          fxRates: data.fxRates,
                          quotes: effectiveQuotes,
                        });
                        if (creditPlan && creditPlan.applied) {
                          if (creditPlan.existingHolding) {
                            const beforeCash =
                              data.holdings.find((item) => item.id === creditPlan.existingHolding!.id) ||
                              creditPlan.existingHolding;
                            if (!holdingSnaps.some((s) => s.id === beforeCash.id)) {
                              holdingSnaps.push({
                                id: beforeCash.id,
                                existed: true,
                                before: toRawHolding(beforeCash),
                              });
                            }
                          }
                          const poolLabel =
                            creditPlan.poolOwner === 'joint'
                              ? data.settings.joint_label
                              : creditPlan.poolOwner === 'partner'
                                ? data.settings.partner_label
                                : data.settings.me_label;
                          cashMsg = `，回款 ${formatMoney(creditPlan.creditNative, creditPlan.currency)} 已入账「${poolLabel}」同平台现金账户`;
                        }
                      }
                    }
                  }
                }
              }
              const txVerb =
                tx.tx_type === 'buy'
                  ? '买入'
                  : tx.tx_type === 'sell'
                    ? '卖出'
                    : tx.tx_type === 'dividend'
                      ? '分红'
                      : '调账';
              const { entry, history } = pushUndoEntry({
                kind: 'tx',
                label: `${txVerb} ${h.name} (${h.symbol}) ${Number(tx.shares).toFixed(2)} 份`,
                detail: cashMsg ? cashMsg.replace(/^，/, '') : `单价 ${tx.price} ${h.currency}`,
                holdings: holdingSnaps,
                createdTransactionIds: createdTx?.id ? [createdTx.id] : [],
                createdCashFlowIds: [],
                deletedCashFlows: [],
              });
              setUndoHistory(history);
              await reload();
              showToast(`交易已入账${cashMsg || '，已实现盈亏与成本已同步更新'}`, entry.id);
            }}
            onRecordClosedHolding={async (payload) => {
              const created = await recordClosedHolding(demoMode, payload);
              const { entry, history } = pushUndoEntry({
                kind: 'closed_holding',
                label: `补录清仓 ${payload.name} (${payload.symbol})`,
                holdings: created.holdingId ? [{ id: created.holdingId, existed: false }] : [],
                createdTransactionIds: created.txId ? [created.txId] : [],
                createdCashFlowIds: [],
                deletedCashFlows: [],
              });
              setUndoHistory(history);
              await reload();
              showToast('已清仓产品已补录，收益率与投资复盘已同步更新', entry.id);
            }}
            onAddCashFlow={async (cf) => {
              const saved = await addCashFlow(demoMode, cf);
              const { entry, history } = pushUndoEntry({
                kind: 'cash_flow',
                label: `${cf.flow_type === 'withdraw' ? '资金出金' : '资金入金'} ${cf.amount} ${cf.currency}`,
                holdings: [],
                createdTransactionIds: [],
                createdCashFlowIds: [saved.id],
                deletedCashFlows: [],
              });
              setUndoHistory(history);
              await reload();
              showToast('外部出入金已登记，净值曲线已自动平滑', entry.id);
            }}
            onDeleteCashFlow={async (id) => {
              const existingCf = data.cashFlows.find((item) => item.id === id);
              await deleteCashFlow(demoMode, id);
              let undoId: string | undefined;
              if (existingCf) {
                const { entry, history } = pushUndoEntry({
                  kind: 'cash_flow',
                  label: `删除出入金 ${existingCf.amount} ${existingCf.currency}`,
                  holdings: [],
                  createdTransactionIds: [],
                  createdCashFlowIds: [],
                  deletedCashFlows: [existingCf],
                });
                setUndoHistory(history);
                undoId = entry.id;
              }
              await reload();
              showToast('出入金记录已删除', undoId);
            }}
            onOpenManualUpdate={openManualUpdate}
            onOpenSymbolNotes={(sym) => {
              setSymbolNoteFilter(sym);
              setTab('journal');
            }}
            onOpenRollback={() => setRollbackModalOpen(true)}
            undoCount={undoHistory.length}
          />
        )}

        {tab === 'trading' && (
          <div className="mb-5"><NightDesk demo={demoMode} hidden={prefs.hideAmounts} key={session?.user.id ?? 'demo'} /></div>
        )}
        {tab === 'trading' && (
          <TradingCenterTab holdings={data.holdings} quotes={effectiveQuotes} />
        )}

        {isInformationTab(tab) && <InformationNav current={tab} onSelect={setTab} />}
        {tab === 'tracking' && <TrackingTab trades={data.transactions} reload={reload} holdings={data.holdings} key={session?.user.id ?? 'demo'} demo={demoMode} hidden={prefs.hideAmounts} />}

        {tab === 'journal' && (
          <JournalTab
            notes={data.notes}
            comments={data.comments}
            holdings={data.holdings}
            quotes={effectiveQuotes}
            fxRates={data.fxRates}
            transactions={data.transactions}
            scope={scope}
            prefs={prefs}
            settings={data.settings}
            currentUserRole={currentUserRole}
            currentUserEmail={session?.user?.email}
            symbolFilter={symbolNoteFilter}
            onClearSymbolFilter={() => setSymbolNoteFilter(null)}
            onSaveNote={async (n) => {
              const saved = await upsertNote(demoMode, n);
              await reload();
              showToast('笔记已保存');
              return saved;
            }}
            onDeleteNote={async (id) => {
              await deleteNote(demoMode, id);
              await reload();
              showToast('笔记已删除');
            }}
            onAddComment={async (payload) => {
              await addNoteComment(demoMode, payload);
              await reload();
            }}
          />
        )}

        {tab === 'settings' && (
          <SettingsTab
            settings={data.settings}
            fxRates={data.fxRates}
            prefs={prefs}
            demoMode={demoMode}
            workspaceData={data}
            onSaveSettings={async (s) => {
              await updateAppSettings(demoMode, s);
              await reload();
            }}
            onSaveFx={async (pair, rate) => {
              await upsertFxRate(demoMode, pair, rate);
              await reload();
            }}
            onUpdatePrefs={handleUpdatePrefs}
            onTriggerSync={() => handleTriggerSync()}
            onTriggerSchwabSync={async (dryRun, overridePrefs) => {
              await triggerSchwabSyncWorkflow(overridePrefs || prefs, { dryRun });
              showToast(dryRun ? '已触发 Schwab Dry-Run 对账任务' : '已触发 Schwab 正式同步任务');
            }}
            onResetDemo={
              demoMode
                ? () => {
                    const next = resetDemoState();
                    setData(next);
                    showToast('演示数据已重置');
                  }
                : undefined
            }
          />
        )}
      </main>

      <ManualUpdateModal
        open={manualModalOpen}
        initialTab={manualModalTab}
        onClose={() => setManualModalOpen(false)}
        allEnrichedHoldings={allEnrichedHoldings}
        fxRates={data.fxRates}
        settings={data.settings}
        prefs={prefs}
        lastQuoteUpdatedAt={lastQuoteUpdatedAt}
        syncing={syncing}
        syncStatusText={syncStatusText}
        onUpdatePrefs={handleUpdatePrefs}
        onTriggerCloudSync={handleTriggerSync}
        onBatchSavePrices={async (updates, alsoSaveSnapshot) => {
          const beforeSnaps: HoldingUndoSnapshot[] = updates
            .map((u) => data.holdings.find((item) => item.id === u.holding.id) || u.holding)
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .map((item) => ({ id: item.id, existed: true, before: toRawHolding(item) }));
          await batchUpdateHoldingPrices(demoMode, updates);
          let batchUndoId: string | undefined;
          if (beforeSnaps.length > 0) {
            const { entry, history } = pushUndoEntry({
              kind: 'batch_prices',
              label: `批量更新 ${updates.length} 项净值/单价`,
              holdings: beforeSnaps,
              createdTransactionIds: [],
              createdCashFlowIds: [],
              deletedCashFlows: [],
            });
            setUndoHistory(history);
            batchUndoId = entry.id;
          }
          const fresh = await fetchWorkspaceData(demoMode);
          setData(fresh);
          if (alsoSaveSnapshot) {
            const todayStr = resolveFundNavDisplayWindow().displayTradingDate;
            await saveManualSnapshotNow(demoMode, {
              holdings: fresh.holdings,
              quotes: resolveQuotesForUsMode(fresh.quotes, 'settled'),
              fxRates: fresh.fxRates,
              snapshots: fresh.snapshots,
              cashFlows: fresh.cashFlows,
              transactions: fresh.transactions,
              todayDate: todayStr,
            });
            await reload();
          }
          showToast(`已批量更新 ${updates.length} 项净值/单价`, batchUndoId);
        }}
        onSaveFxRates={async (usd, hkd) => {
          await upsertFxRate(demoMode, 'USD_CNY', usd);
          await upsertFxRate(demoMode, 'HKD_CNY', hkd);
          await reload();
          showToast('汇率已更新');
        }}
        onSaveSnapshotNow={handleSaveSnapshotNow}
      />

      <RollbackModal
        open={rollbackModalOpen}
        onClose={() => setRollbackModalOpen(false)}
        undoEntries={undoHistory}
        transactions={data.transactions}
        holdings={data.holdings}
        fxRates={data.fxRates}
        settings={data.settings}
        prefs={prefs}
        onUndoEntry={handleUndoEntry}
        onClearUndoHistory={() => setUndoHistory(clearUndoHistory())}
        onRollbackTransaction={async (params) => {
          await rollbackTransactionRecord(demoMode, {
            ...params,
            fxRates: data.fxRates,
            quotes: effectiveQuotes,
          });
          await reload();
          showToast(
            `已回退交易：${params.tx.name} (${params.tx.symbol})${
              params.holding && params.tx.tx_type !== 'dividend'
                ? `，份额已恢复为 ${params.restoredShares.toFixed(2)}`
                : ''
            }`
          );
        }}
      />

      <CashAccountResolveModal
        pending={pendingSellCash}
        holdings={data.holdings}
        quotes={effectiveQuotes}
        settings={data.settings}
        onCreatePlatformCash={async (pending) => {
          const res = await creditToCashPoolForInvestment(demoMode, {
            targetHolding: pending.targetHolding,
            amountNative: pending.proceedsNative,
            currency: pending.currency,
            fxRates: data.fxRates,
            quotes: effectiveQuotes,
            createIfMissing: true,
            note: `${pending.txDate} ${pending.txLabel} 回款入账`,
          });
          if (res?.createdHoldingId) {
            const { entry, history } = pushUndoEntry({
              kind: 'holding_save',
              label: `新建现金账户 ${pending.suggestedAccountName} (+${pending.proceedsNative} ${pending.currency})`,
              holdings: [{ id: res.createdHoldingId, existed: false }],
              createdTransactionIds: [],
              createdCashFlowIds: [],
              deletedCashFlows: [],
            });
            setUndoHistory(history);
            setPendingSellCash(null);
            await reload();
            showToast(
              `已新建「${pending.suggestedAccountName}」并入账 ${formatMoney(pending.proceedsNative, pending.currency)}`,
              entry.id
            );
            return;
          }
          setPendingSellCash(null);
          await reload();
        }}
        onSelectExistingCash={async (pending, cashHoldingId) => {
          const beforeCash = data.holdings.find((item) => item.id === cashHoldingId);
          const res = await creditToCashPoolForInvestment(demoMode, {
            targetHolding: pending.targetHolding,
            amountNative: pending.proceedsNative,
            currency: pending.currency,
            fxRates: data.fxRates,
            quotes: effectiveQuotes,
            preferredCashHoldingId: cashHoldingId,
          });
          if (!res || !res.applied) {
            throw new Error('所选账户不是同币种 1:1 纯现金账户，已被拦截');
          }
          let undoId: string | undefined;
          if (beforeCash) {
            const { entry, history } = pushUndoEntry({
              kind: 'holding_save',
              label: `卖出回款入账 ${beforeCash.name} (+${pending.proceedsNative} ${pending.currency})`,
              holdings: [{ id: beforeCash.id, existed: true, before: toRawHolding(beforeCash) }],
              createdTransactionIds: [],
              createdCashFlowIds: [],
              deletedCashFlows: [],
            });
            setUndoHistory(history);
            undoId = entry.id;
          }
          setPendingSellCash(null);
          await reload();
          showToast(
            `已将 ${formatMoney(pending.proceedsNative, pending.currency)} 入账至「${beforeCash?.name || '现金账户'}」`,
            undoId
          );
        }}
        onSkip={() => {
          setPendingSellCash(null);
          showToast('已跳过本次回款自动入账（卖出流水已保留）');
        }}
      />

      <nav className="xl:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 px-1 py-1.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => selectSection(item.key)}
              className={`flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-medium cursor-pointer ${
                active ? 'text-slate-900 font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className={`w-4 h-4 mb-0.5 ${active ? 'text-sky-600' : ''}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
