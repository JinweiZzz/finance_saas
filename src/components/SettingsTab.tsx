import { useState, type FormEvent } from 'react';
import { Download, RefreshCw, RotateCcw, Save, Shield, Sparkles } from 'lucide-react';
import type { AppSettings, FxRate, LocalPreferences } from '../types';
import type { WorkspaceData } from '../lib/dataService';
import { BrokerSyncSection } from './BrokerSyncSection';

interface SettingsTabProps {
  settings: AppSettings;
  fxRates: FxRate[];
  prefs: LocalPreferences;
  demoMode: boolean;
  workspaceData: WorkspaceData;
  onSaveSettings: (s: Partial<AppSettings>) => Promise<void>;
  onSaveFx: (pair: string, rate: number) => Promise<void>;
  onUpdatePrefs: (next: LocalPreferences) => void;
  onTriggerSync: () => Promise<void>;
  onTriggerSchwabSync: (dryRun: boolean, overridePrefs?: LocalPreferences) => Promise<void>;
  onResetDemo?: () => void;
}

export function SettingsTab({
  settings,
  fxRates,
  prefs,
  demoMode,
  workspaceData,
  onSaveSettings,
  onSaveFx,
  onUpdatePrefs,
  onTriggerSync,
  onTriggerSchwabSync,
  onResetDemo,
}: SettingsTabProps) {
  const [meLabel, setMeLabel] = useState(settings.me_label);
  const [partnerLabel, setPartnerLabel] = useState(settings.partner_label);
  const [jointLabel, setJointLabel] = useState(settings.joint_label);

  const curUsd = fxRates.find((f) => f.pair === 'USD_CNY')?.rate ?? 7.25;
  const curHkd = fxRates.find((f) => f.pair === 'HKD_CNY')?.rate ?? 0.93;
  const [usdRate, setUsdRate] = useState(String(curUsd));
  const [hkdRate, setHkdRate] = useState(String(curHkd));

  const [localPrefs, setLocalPrefs] = useState<LocalPreferences>(prefs);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  async function handleSaveCloud(e: FormEvent) {
    e.preventDefault();
    await onSaveSettings({
      me_label: meLabel.trim() || '我',
      partner_label: partnerLabel.trim() || '男朋友',
      joint_label: jointLabel.trim() || '共同账户',
    });
    if (Number(usdRate) > 0) await onSaveFx('USD_CNY', Number(usdRate));
    if (Number(hkdRate) > 0) await onSaveFx('HKD_CNY', Number(hkdRate));
    setStatusMsg('云端显示昵称与汇率已保存');
  }

  function handleSaveLocal(e: FormEvent) {
    e.preventDefault();
    onUpdatePrefs(localPrefs);
    setStatusMsg('本机偏好与本地 API 配置已保存（仅存当前浏览器，不上传云端）');
  }

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(workspaceData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wealth-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleManualSync() {
    setSyncing(true);
    setStatusMsg(null);
    try {
      onUpdatePrefs(localPrefs);
      await onTriggerSync();
      setStatusMsg('已成功向私有仓库发送行情刷新指令，约 20~30 秒后刷新页面即可看到最新估值。');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '触发失败');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      {statusMsg && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-3 text-xs text-sky-800">
          {statusMsg}
        </div>
      )}

      {/* Shared cloud settings */}
      <form onSubmit={handleSaveCloud} className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">双人看板与汇率设置（云端同步）</h2>
          <p className="text-xs text-slate-500 mt-0.5">修改成员昵称与手动参考汇率，两个人会实时看到一致配置</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">成员 1 昵称 (me)</label>
            <input value={meLabel} onChange={(e) => setMeLabel(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">成员 2 昵称 (partner)</label>
            <input value={partnerLabel} onChange={(e) => setPartnerLabel(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">共同账户名称 (joint)</label>
            <input value={jointLabel} onChange={(e) => setJointLabel(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">USD / CNY 汇率（定时脚本也会自动更新）</label>
            <input type="number" step="0.0001" value={usdRate} onChange={(e) => setUsdRate(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">HKD / CNY 汇率</label>
            <input type="number" step="0.0001" value={hkdRate} onChange={(e) => setHkdRate(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
        </div>

        <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer">
          <Save className="w-3.5 h-3.5" />
          保存云端设置
        </button>
      </form>

      {/* Local-only browser preferences */}
      <form onSubmit={handleSaveLocal} className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-emerald-600" />
              本机隐私偏好 & 本地密钥配置
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              以下所有 Key 仅保存在当前设备的浏览器 localStorage 中，绝不写入数据库或公开仓库
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">涨跌配色习惯</label>
            <select
              value={localPrefs.colorScheme}
              onChange={(e) => setLocalPrefs({ ...localPrefs, colorScheme: e.target.value as 'cn' | 'us' })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
            >
              <option value="cn">红涨绿跌（国内习惯）</option>
              <option value="us">绿涨红跌（美股习惯）</option>
            </select>
          </div>
          <div className="flex items-end">
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 w-full cursor-pointer">
              <input
                type="checkbox"
                checked={localPrefs.hideAmounts}
                onChange={(e) => setLocalPrefs({ ...localPrefs, hideAmounts: e.target.checked })}
              />
              <span>公共场合隐藏具体金额（显示为 ****）</span>
            </label>
          </div>
        </div>

        {/* AI Screenshot OCR config */}
        <div className="pt-3 border-t border-slate-100 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-sky-600" />
              截图识别 & 对话调仓 AI 接口（OpenAI 兼容格式，选填）
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setLocalPrefs({ ...localPrefs, aiBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3' })}
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[11px] cursor-pointer"
              >
                火山方舟/豆包
              </button>
              <button
                type="button"
                onClick={() => setLocalPrefs({ ...localPrefs, aiBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', aiModel: 'qwen-vl-max' })}
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[11px] cursor-pointer"
              >
                通义千问
              </button>
              <button
                type="button"
                onClick={() => setLocalPrefs({ ...localPrefs, aiBaseUrl: 'https://api.openai.com/v1', aiModel: 'gpt-4o-mini' })}
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[11px] cursor-pointer"
              >
                OpenAI
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">Base URL</label>
              <input
                value={localPrefs.aiBaseUrl}
                onChange={(e) => setLocalPrefs({ ...localPrefs, aiBaseUrl: e.target.value })}
                placeholder="https://.../v1"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">视觉模型名 / Endpoint</label>
              <input
                value={localPrefs.aiModel}
                onChange={(e) => setLocalPrefs({ ...localPrefs, aiModel: e.target.value })}
                placeholder="如 gpt-4o-mini / doubao-1.5-vision"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">API Key</label>
              <input
                type="password"
                value={localPrefs.aiApiKey}
                onChange={(e) => setLocalPrefs({ ...localPrefs, aiApiKey: e.target.value })}
                placeholder="sk-..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>
        </div>

        {/* Manual GitHub Actions Trigger */}
        <div className="pt-3 border-t border-slate-100 space-y-3 text-xs">
          <div className="font-semibold text-slate-800">手动一键触发行情刷新（选填）</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">私有同步仓库 (owner/repo)</label>
              <input
                value={localPrefs.syncRepo}
                onChange={(e) => setLocalPrefs({ ...localPrefs, syncRepo: e.target.value })}
                placeholder="yourname/wealth-sync"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Workflow 文件名</label>
              <input
                value={localPrefs.syncWorkflow}
                onChange={(e) => setLocalPrefs({ ...localPrefs, syncWorkflow: e.target.value })}
                placeholder="sync-quotes.yml"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">GitHub PAT (仅 actions:write)</label>
              <input
                type="password"
                value={localPrefs.syncToken}
                onChange={(e) => setLocalPrefs({ ...localPrefs, syncToken: e.target.value })}
                placeholder="github_pat_..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer">
            <Save className="w-3.5 h-3.5" />
            保存本机配置
          </button>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncing || !localPrefs.syncRepo || !localPrefs.syncToken}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            测试触发行情同步
          </button>
        </div>
      </form>

      <BrokerSyncSection
        settings={settings}
        prefs={localPrefs}
        connections={workspaceData.brokerConnections || []}
        accounts={workspaceData.brokerAccounts || []}
        snapshots={workspaceData.brokerSnapshots || []}
        syncRuns={workspaceData.brokerSyncRuns || []}
        reconciliationItems={workspaceData.brokerReconciliationItems || []}
        onTriggerSchwabSync={async (dryRun) => {
          onUpdatePrefs(localPrefs);
          await onTriggerSchwabSync(dryRun, localPrefs);
        }}
      />

      {/* Data Backup */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">数据导出与备份</h2>
          <p className="text-xs text-slate-500 mt-0.5">随时将全部持仓、历史快照、交易流水与投资笔记导出为 JSON</p>
        </div>
        <div className="flex items-center gap-2">
          {demoMode && onResetDemo && (
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置演示数据
            </button>
          )}
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出 JSON 备份
          </button>
        </div>
      </div>
    </div>
  );
}
