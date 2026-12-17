import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  Loader2,
  RefreshCw,
  Save,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { formatMoney, formatPct, isProvidentFundHolding, isReceivableHolding, pnlColorClass } from '../lib/calculations';
import type {
  AppSettings,
  EnrichedHolding,
  FxRate,
  Holding,
  LocalPreferences,
} from '../types';
import { MARKET_META, PLATFORM_META } from '../types';

export type ManualUpdateTab = 'cloud' | 'prices' | 'snapshot';

interface ManualUpdateModalProps {
  open: boolean;
  initialTab?: ManualUpdateTab;
  onClose: () => void;
  allEnrichedHoldings: EnrichedHolding[];
  fxRates: FxRate[];
  settings: AppSettings;
  prefs: LocalPreferences;
  lastQuoteUpdatedAt?: string;
  syncing: boolean;
  syncStatusText?: string | null;
  onUpdatePrefs: (next: LocalPreferences) => void;
  onTriggerCloudSync: (overridePrefs?: LocalPreferences) => Promise<void>;
  onBatchSavePrices: (
    updates: Array<{ holding: Holding; nextPrice: number }>,
    alsoSaveSnapshot: boolean
  ) => Promise<void>;
  onSaveFxRates: (usdCny: number, hkdCny: number) => Promise<void>;
  onSaveSnapshotNow: () => Promise<void>;
}

export function ManualUpdateModal({
  open,
  initialTab = 'cloud',
  onClose,
  allEnrichedHoldings,
  fxRates,
  settings,
  prefs,
  lastQuoteUpdatedAt,
  syncing,
  syncStatusText,
  onUpdatePrefs,
  onTriggerCloudSync,
  onBatchSavePrices,
  onSaveFxRates,
  onSaveSnapshotNow,
}: ManualUpdateModalProps) {
  const [activeTab, setActiveTab] = useState<ManualUpdateTab>(initialTab);
  const [showAllHoldings, setShowAllHoldings] = useState(false);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [alsoSnapshot, setAlsoSnapshot] = useState(true);
  const [savingPrices, setSavingPrices] = useState(false);

  const [repoInput, setRepoInput] = useState(prefs.syncRepo);
  const [workflowInput, setWorkflowInput] = useState(prefs.syncWorkflow || 'sync-quotes.yml');
  const [tokenInput, setTokenInput] = useState(prefs.syncToken);
  const [editingSyncConfig, setEditingSyncConfig] = useState(!prefs.syncRepo || !prefs.syncToken);

  const curUsd = fxRates.find((f) => f.pair === 'USD_CNY')?.rate ?? 7.25;
  const curHkd = fxRates.find((f) => f.pair === 'HKD_CNY')?.rate ?? 0.93;
  const [usdDraft, setUsdDraft] = useState(String(curUsd));
  const [hkdDraft, setHkdDraft] = useState(String(curHkd));
  const [savingFx, setSavingFx] = useState(false);
  const [savingSnap, setSavingSnap] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setPriceDrafts({});
      setFeedback(null);
      setRepoInput(prefs.syncRepo);
      setWorkflowInput(prefs.syncWorkflow || 'sync-quotes.yml');
      setTokenInput(prefs.syncToken);
      setEditingSyncConfig(!prefs.syncRepo || !prefs.syncToken);
      setUsdDraft(String(curUsd));
      setHkdDraft(String(curHkd));
    }
  }, [open, initialTab, prefs.syncRepo, prefs.syncWorkflow, prefs.syncToken, curUsd, curHkd]);

  const ownerLabel = (owner: 'me' | 'partner' | 'joint') =>
    owner === 'me' ? settings.me_label : owner === 'partner' ? settings.partner_label : settings.joint_label;

  const manualCandidates = useMemo(() => {
    const nonCash = allEnrichedHoldings.filter((h) => h.market !== 'CASH' && !isReceivableHolding(h) && !isProvidentFundHolding(h));
    if (showAllHoldings) return nonCash;
    return nonCash.filter(
      (h) =>
        h.market === 'PRIVATE_FUND' ||
        h.market === 'FIXED' ||
        h.quoteSource === 'manual' ||
        h.quoteSource === 'manual_nav' ||
        h.quoteSource === 'cost'
    );
  }, [allEnrichedHoldings, showAllHoldings]);

  const modifiedEntries = useMemo(() => {
    const list: Array<{ holding: EnrichedHolding; nextPrice: number }> = [];
    for (const h of allEnrichedHoldings) {
      const raw = priceDrafts[h.id];
      if (raw == null || raw.trim() === '') continue;
      const val = Number(raw.trim());
      if (Number.isFinite(val) && val > 0 && Math.abs(val - h.livePrice) > 1e-6) {
        list.push({ holding: h, nextPrice: val });
      }
    }
    return list;
  }, [allEnrichedHoldings, priceDrafts]);

  if (!open) return null;

  const hasCloudConfigured = Boolean(prefs.syncRepo.trim() && prefs.syncToken.trim());

  async function handleSaveCloudConfigAndRun(e: FormEvent) {
    e.preventDefault();
    const nextPrefs: LocalPreferences = {
      ...prefs,
      syncRepo: repoInput.trim(),
      syncWorkflow: workflowInput.trim() || 'sync-quotes.yml',
      syncToken: tokenInput.trim(),
    };
    onUpdatePrefs(nextPrefs);
    setEditingSyncConfig(false);
    setFeedback('已保存本机同步配置');
    if (nextPrefs.syncRepo && nextPrefs.syncToken) {
      await onTriggerCloudSync(nextPrefs);
    }
  }

  async function handleSubmitPrices(e: FormEvent) {
    e.preventDefault();
    if (modifiedEntries.length === 0) return;
    setSavingPrices(true);
    setFeedback(null);
    try {
      await onBatchSavePrices(
        modifiedEntries.map((item) => ({ holding: item.holding, nextPrice: item.nextPrice })),
        alsoSnapshot
      );
      setPriceDrafts({});
      setFeedback(
        alsoSnapshot
          ? `已更新 ${modifiedEntries.length} 项净值/单价，并同步写入今日净值快照`
          : `已更新 ${modifiedEntries.length} 项净值/单价`
      );
    } finally {
      setSavingPrices(false);
    }
  }

  async function handleSaveFx(e: FormEvent) {
    e.preventDefault();
    const u = Number(usdDraft);
    const h = Number(hkdDraft);
    if (!Number.isFinite(u) || u <= 0 || !Number.isFinite(h) || h <= 0) return;
    setSavingFx(true);
    setFeedback(null);
    try {
      await onSaveFxRates(u, h);
      setFeedback(`汇率已更新：USD/CNY ${u.toFixed(4)} · HKD/CNY ${h.toFixed(4)}`);
    } finally {
      setSavingFx(false);
    }
  }

  async function handleSnapshotClick() {
    setSavingSnap(true);
    setFeedback(null);
    try {
      await onSaveSnapshotNow();
      setFeedback('今日连续净值快照已写入云端，收益曲线已同步更新');
    } finally {
      setSavingSnap(false);
    }
  }

  const actionsUrl = repoInput.trim()
    ? `https://github.com/${repoInput.trim()}/actions`
    : 'https://github.com/';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">手动更新中心</h3>
            <p className="text-xs text-slate-500">
              云端一键刷新行情、批量更新私募/定期净值、或立即固化今日收益快照
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-100 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('cloud')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
              activeTab === 'cloud'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <CloudDownload className="w-3.5 h-3.5" />
            <span>云端行情同步</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('prices')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
              activeTab === 'prices'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>批量改净值/单价</span>
            {manualCandidates.length > 0 && !showAllHoldings && (
              <span className="px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-700 text-[10px]">
                {manualCandidates.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('snapshot')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
              activeTab === 'snapshot'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>汇率与今日快照</span>
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {feedback && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}

          {activeTab === 'cloud' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] text-slate-500">最近一次行情同步时间</div>
                  <div className="mt-0.5 text-sm font-semibold text-slate-900">
                    {lastQuoteUpdatedAt
                      ? new Date(lastQuoteUpdatedAt).toLocaleString('zh-CN', {
                          year: 'numeric',
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '暂未同步'}
                  </div>
                  {syncStatusText && (
                    <div className="mt-1 text-[11px] text-sky-700 font-medium">{syncStatusText}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {hasCloudConfigured && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => void onTriggerCloudSync()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                    >
                      {syncing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>{syncing ? '云端同步中...' : '立即刷新全市场行情'}</span>
                    </button>
                  )}
                  <a
                    href={actionsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                  >
                    <span>去 GitHub Actions</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {hasCloudConfigured && !editingSyncConfig ? (
                <div className="flex items-center justify-between rounded-xl border border-slate-200/80 px-3.5 py-2.5 text-[11px] text-slate-600">
                  <span>
                    已连接私有同步仓库：<code className="font-mono text-slate-900">{prefs.syncRepo}</code>（触发后自动轮询并刷新页面数据）
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingSyncConfig(true)}
                    className="text-sky-600 hover:underline font-medium cursor-pointer shrink-0 ml-2"
                  >
                    修改配置
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleSaveCloudConfigAndRun}
                  className="rounded-xl border border-sky-200/80 bg-sky-50/40 p-4 space-y-3"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      开启网页端「一键触发云端行情同步」（仅保存在本机浏览器）
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      填入私有同步仓库名称与仅含 <code className="font-mono">Actions: Read &amp; Write</code> 权限的 GitHub Fine-grained PAT，即可在网页里随时一键拉取 A股/美股/港股/基金/黄金实时行情并自动刷新。
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-slate-600 mb-1">私有仓库 (owner/repo)</label>
                      <input
                        required
                        value={repoInput}
                        onChange={(e) => setRepoInput(e.target.value)}
                        placeholder="owner/finance_agent"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Workflow 文件名</label>
                      <input
                        value={workflowInput}
                        onChange={(e) => setWorkflowInput(e.target.value)}
                        placeholder="sync-quotes.yml"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">GitHub PAT</label>
                      <input
                        required
                        type="password"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        placeholder="github_pat_..."
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <a
                      href="https://github.com/settings/personal-access-tokens/new"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-sky-700 hover:underline"
                    >
                      <span>去 GitHub 生成 Fine-grained PAT（仅选同步仓库 + Actions 读写）</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <div className="flex items-center gap-2">
                      {hasCloudConfigured && (
                        <button
                          type="button"
                          onClick={() => setEditingSyncConfig(false)}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 cursor-pointer"
                        >
                          取消
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={syncing}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>保存并立即同步</span>
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          )}

          {activeTab === 'prices' && (
            <form onSubmit={handleSubmitPrices} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">
                  集中更新私募净值（如指增基金）、定期理财或暂未命中行情的标的，一次填完批量保存。
                </p>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={showAllHoldings}
                    onChange={(e) => setShowAllHoldings(e.target.checked)}
                  />
                  <span>显示全部活跃持仓</span>
                </label>
              </div>

              {manualCandidates.length > 0 ? (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {manualCandidates.map((h) => {
                      const draftVal = priceDrafts[h.id] ?? '';
                      const numDraft = draftVal.trim() ? Number(draftVal) : null;
                      const diffPct =
                        numDraft && numDraft > 0 && h.livePrice > 0
                          ? ((numDraft - h.livePrice) / h.livePrice) * 100
                          : null;
                      return (
                        <div
                          key={h.id}
                          className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900 truncate">{h.name}</span>
                              <span className="font-mono text-[10px] text-slate-400">{h.symbol}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                              <span>{PLATFORM_META[h.platform]?.short}</span>
                              <span>·</span>
                              <span>{ownerLabel(h.owner)}</span>
                              <span>·</span>
                              <span>{MARKET_META[h.market]?.label}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right">
                              <div className="text-[10px] text-slate-400">当前价</div>
                              <div className="font-mono font-medium text-slate-700">
                                {h.currency === 'USD' ? '$' : h.currency === 'HKD' ? 'HK$' : '¥'}
                                {h.livePrice.toFixed(h.livePrice < 10 ? 4 : 2)}
                              </div>
                            </div>
                            <div className="w-28">
                              <input
                                type="number"
                                step="any"
                                min="0.0001"
                                placeholder="新单价/净值"
                                value={draftVal}
                                onChange={(e) =>
                                  setPriceDrafts((prev) => ({ ...prev, [h.id]: e.target.value }))
                                }
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-right font-mono focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                              />
                              {diffPct !== null && (
                                <div className={`text-[10px] text-right mt-0.5 ${pnlColorClass(diffPct, prefs.colorScheme)}`}>
                                  {formatPct(diffPct)}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-slate-50 border border-slate-200/70 py-8 text-center text-slate-500">
                  当前没有需要手动维护净值的标的；如需临时覆盖其他持仓价格，可勾选右上角「显示全部活跃持仓」。
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoSnapshot}
                    onChange={(e) => setAlsoSnapshot(e.target.checked)}
                  />
                  <span>保存净值后，顺便立即写入今日收益曲线快照</span>
                </label>
                <button
                  type="submit"
                  disabled={savingPrices || modifiedEntries.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium cursor-pointer"
                >
                  {savingPrices ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>
                    {savingPrices ? '保存中...' : `保存修改 (${modifiedEntries.length} 项)`}
                  </span>
                </button>
              </div>
            </form>
          )}

          {activeTab === 'snapshot' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 space-y-3">
                <div>
                  <div className="font-semibold text-slate-900">立即固化今日连续净值快照</div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    刚调完仓、更新完私募净值或现金余额后，如果不想等定时任务，可直接把当前估值按「基金净值法」写入今天的 `portfolio_snapshots`（同一天多次点击会自动覆盖更新，保持曲线连贯）。
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] text-slate-600">
                    当前全组合估值：
                    <span className="font-semibold text-slate-900 ml-1">
                      {formatMoney(
                        allEnrichedHoldings.reduce((s, h) => s + h.marketValueCny, 0),
                        'CNY',
                        { hide: prefs.hideAmounts }
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={savingSnap}
                    onClick={() => void handleSnapshotClick()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium cursor-pointer"
                  >
                    {savingSnap ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                    <span>{savingSnap ? '写入中...' : '立即写入今日快照'}</span>
                  </button>
                </div>
              </div>

              <form onSubmit={handleSaveFx} className="rounded-xl border border-slate-200/80 p-4 space-y-3">
                <div className="font-semibold text-slate-900">手动调整汇率（CNY 基准）</div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 mb-1">USD / CNY</label>
                    <input
                      type="number"
                      step="0.0001"
                      value={usdDraft}
                      onChange={(e) => setUsdDraft(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">HKD / CNY</label>
                    <input
                      type="number"
                      step="0.0001"
                      value={hkdDraft}
                      onChange={(e) => setHkdDraft(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingFx}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingFx ? '保存中...' : '保存汇率'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
