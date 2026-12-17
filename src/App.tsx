import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  BookOpen,
  Briefcase,
  Eye,
  EyeOff,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { buildFxMap, enrichHoldings, formatMoney, isInvestmentHolding, resolveFundNavDisplayWindow, resolveQuotesForUsMode, summarizePortfolio } from './lib/calculations';
import {
  addCashFlow,
  addNoteComment,
  batchUpdateHoldingPrices,
  creditToCashPoolForInvestment,
  deductFromCashPoolForInvestment,
  deleteCashFlow,
  deleteHolding,
  deleteNote,
  fetchLatestGithubSyncRun,
  fetchWorkspaceData,
  loadLocalPrefs,
  recordClosedHolding,
  recordTransactionAndAdjustHolding,
  resetDemoState,
  saveLocalPrefs,
  saveManualSnapshotNow,
  triggerGithubQuoteSync,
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
import { JournalTab } from './components/JournalTab';
import { SettingsTab } from './components/SettingsTab';
import { ManualUpdateModal, type ManualUpdateTab } from './components/ManualUpdateModal';

type TabKey = 'overview' | 'holdings' | 'journal' | 'settings';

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
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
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
    return enrichHoldings(data.holdings, effectiveQuotes, data.fxRates, scope);
  }, [data, effectiveQuotes, scope]);

  const allEnrichedHoldings = useMemo(() => {
    if (!data) return [];
    return enrichHoldings(data.holdings, effectiveQuotes, data.fxRates, 'all');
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

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-sm">
        {loading ? '正在加载家庭理财数据...' : accessError || '加载中...'}
      </div>
    );
  }

  const navItems: { key: TabKey; label: string; icon: typeof LayoutDashboard }[] = [
    { key: 'overview', label: '总览看板', icon: LayoutDashboard },
    { key: 'holdings', label: '持仓管理', icon: Briefcase },
    { key: 'journal', label: '投资复盘', icon: BookOpen },
    { key: 'settings', label: '设置', icon: Settings },
  ];

  const scopeOptions: { key: ScopeKey; label: string }[] = [
    { key: 'all', label: '家庭合并' },
    { key: 'me', label: data.settings.me_label },
    { key: 'partner', label: data.settings.partner_label },
    { key: 'joint', label: data.settings.joint_label },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-20 md:pb-8">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-6">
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

            <nav className="hidden md:flex items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${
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
        <div className="fixed top-16 right-4 z-50 rounded-xl bg-slate-900 text-white text-xs px-4 py-2.5 shadow-lg">
          {toast}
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
              await upsertHolding(demoMode, h);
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
                  });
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
              await reload();
              showToast(`持仓已保存${cashMsg}`);
            }}
            onDeleteHolding={async (id) => {
              await deleteHolding(demoMode, id);
              await reload();
              showToast('持仓已删除');
            }}
            onRecordTx={async (h, tx, options) => {
              await recordTransactionAndAdjustHolding(demoMode, h, tx, h.fxRateToCny);
              let cashMsg = '';
              const shouldSyncCash =
                options?.syncCashPool !== undefined ? options.syncCashPool : tx.tx_type === 'buy';
              if (shouldSyncCash && isInvestmentHolding(h)) {
                if (tx.tx_type === 'buy') {
                  const buyAmtNative = tx.shares * tx.price + (tx.fee || 0);
                  if (buyAmtNative > 0) {
                    const plan = await deductFromCashPoolForInvestment(demoMode, {
                      targetHolding: h,
                      amountNative: buyAmtNative,
                      currency: h.currency,
                      fxRates: data.fxRates,
                    });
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
                } else if (tx.tx_type === 'sell') {
                  const proceedsNative = Math.max(0, tx.shares * tx.price - (tx.fee || 0));
                  if (proceedsNative > 0) {
                    const creditPlan = await creditToCashPoolForInvestment(demoMode, {
                      targetHolding: h,
                      amountNative: proceedsNative,
                      currency: h.currency,
                      fxRates: data.fxRates,
                    });
                    if (creditPlan) {
                      const poolLabel =
                        creditPlan.poolOwner === 'joint'
                          ? data.settings.joint_label
                          : creditPlan.poolOwner === 'partner'
                            ? data.settings.partner_label
                            : data.settings.me_label;
                      cashMsg = `，回款 ${formatMoney(creditPlan.creditNative, creditPlan.currency)} 已入账「${poolLabel}」现金池`;
                    }
                  }
                }
              }
              await reload();
              showToast(`交易已入账${cashMsg || '，已实现盈亏与成本已同步更新'}`);
            }}
            onRecordClosedHolding={async (payload) => {
              await recordClosedHolding(demoMode, payload);
              await reload();
              showToast('已清仓产品已补录，收益率与投资复盘已同步更新');
            }}
            onAddCashFlow={async (cf) => {
              await addCashFlow(demoMode, cf);
              await reload();
              showToast('外部出入金已登记，净值曲线已自动平滑');
            }}
            onDeleteCashFlow={async (id) => {
              await deleteCashFlow(demoMode, id);
              await reload();
              showToast('出入金记录已删除');
            }}
            onOpenManualUpdate={openManualUpdate}
            onOpenSymbolNotes={(sym) => {
              setSymbolNoteFilter(sym);
              setTab('journal');
            }}
          />
        )}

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
          await batchUpdateHoldingPrices(demoMode, updates);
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
          showToast(`已批量更新 ${updates.length} 项净值/单价`);
        }}
        onSaveFxRates={async (usd, hkd) => {
          await upsertFxRate(demoMode, 'USD_CNY', usd);
          await upsertFxRate(demoMode, 'HKD_CNY', hkd);
          await reload();
          showToast('汇率已更新');
        }}
        onSaveSnapshotNow={handleSaveSnapshotNow}
      />

      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-4 px-2 py-1.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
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
