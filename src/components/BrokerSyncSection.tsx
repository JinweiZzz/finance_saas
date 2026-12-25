import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Link2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  AppSettings,
  BrokerAccount,
  BrokerAccountSnapshot,
  BrokerConnection,
  BrokerReconciliationItem,
  BrokerSyncRun,
  LocalPreferences,
} from '../types';
import { formatMoney } from '../lib/calculations';

interface BrokerSyncSectionProps {
  settings: AppSettings;
  prefs: LocalPreferences;
  connections: BrokerConnection[];
  accounts: BrokerAccount[];
  snapshots: BrokerAccountSnapshot[];
  syncRuns: BrokerSyncRun[];
  reconciliationItems: BrokerReconciliationItem[];
  onTriggerSchwabSync: (dryRun: boolean) => Promise<void>;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  not_configured: { label: 'NOT_CONFIGURED · 待配置', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  ready_for_auth: { label: 'READY_FOR_AUTH · 待首次授权', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  connected: { label: 'CONNECTED · 已授权只读', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  authorization_required: { label: 'AUTHORIZATION_REQUIRED · 需重新授权', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  paused: { label: 'PAUSED · 已暂停', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  error: { label: 'ERROR · 最近同步异常', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

export function BrokerSyncSection({
  settings,
  prefs,
  connections,
  accounts,
  snapshots,
  syncRuns,
  reconciliationItems,
  onTriggerSchwabSync,
}: BrokerSyncSectionProps) {
  const [busyMode, setBusyMode] = useState<'dry' | 'live' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const schwabConn = connections.find((c) => c.broker === 'schwab');
  const statusKey = schwabConn?.status || 'not_configured';
  const badge = STATUS_BADGE[statusKey] || STATUS_BADGE.not_configured;

  const ownerLabel = (owner: string) =>
    owner === 'joint' ? settings.joint_label : owner === 'partner' ? settings.partner_label : settings.me_label;

  const refreshExpiresAt = schwabConn?.refresh_expires_at ? new Date(schwabConn.refresh_expires_at) : null;
  const hoursToExpiry = refreshExpiresAt ? (refreshExpiresAt.getTime() - Date.now()) / 3600000 : null;
  const showExpiryWarning = hoursToExpiry !== null && hoursToExpiry <= 24;

  const lastRun = syncRuns[0];
  const lastRunFailed =
    lastRun && ['reconcile_failed', 'needs_review', 'authorization_required', 'error'].includes(lastRun.status);

  async function handleTrigger(dryRun: boolean) {
    setBusyMode(dryRun ? 'dry' : 'live');
    setMsg(null);
    try {
      await onTriggerSchwabSync(dryRun);
      setMsg(
        dryRun
          ? '已向私有同步仓库发送 Schwab Dry-Run 对账预演指令（只读，不改动主账），约 20~30 秒后刷新查看结果。'
          : '已向私有同步仓库发送 Schwab 只读同步指令，通过多级对账后将原子写入持仓、现金与去重流水。'
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '触发同步失败');
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <div className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Link2 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">券商 API 连接 · Charles Schwab V2（只读同步）</h2>
            <p className="text-[11px] text-slate-500">
              凭证与 Token 仅存于后端加密表，前端不接触任何密钥；通过原生 USD 多级对账后才发布主账更新
            </p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-medium ${badge.cls}`}>
          {statusKey === 'connected' ? <ShieldCheck className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
          <span>{badge.label}</span>
        </span>
      </div>

      {showExpiryWarning && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">
              {hoursToExpiry! <= 0 ? 'Schwab 授权已到期，需重新授权' : `Schwab Refresh Token 将在 ${Math.max(1, Math.round(hoursToExpiry!))} 小时内到期`}
            </div>
            <div className="text-[11px] text-amber-800 mt-0.5">
              请在本地受保护终端运行 <code className="font-mono bg-amber-100 px-1 rounded">python3 schwab_auth_helper.py</code> 完成重新授权；授权失效期间保留最后一次成功持仓与流水，不会清零。
            </div>
          </div>
        </div>
      )}

      {lastRunFailed && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-900 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">最近一次同步未发布（状态：{lastRun.status}），当前展示为上次成功数据</div>
            <div className="text-[11px] text-rose-800 mt-0.5">
              {lastRun.error_summary || '对账差异超限或快照字段不完整，主账未受污染，请排查后重试。'}
            </div>
          </div>
        </div>
      )}

      {msg && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 text-xs text-sky-800">{msg}</div>
      )}

      {/* Bound Accounts & Native USD Reconciliation Cards */}
      {accounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600 space-y-1.5">
          <div className="font-medium text-slate-800">尚未绑定已授权的 Schwab 证券账户</div>
          <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600">
            <li>在 Supabase SQL Editor 执行 <code className="font-mono bg-white px-1 rounded border">supabase/migration_003_schwab_sync_and_trading.sql</code>。</li>
            <li>在私有仓库配置 <code className="font-mono bg-white px-1 rounded border">SCHWAB_CLIENT_ID</code> / <code className="font-mono bg-white px-1 rounded border">SCHWAB_CLIENT_SECRET</code> / <code className="font-mono bg-white px-1 rounded border">SCHWAB_TOKEN_ENCRYPTION_KEY</code>（回调固定 <code className="font-mono">https://127.0.0.1:8182</code>）。</li>
            <li>本地运行 <code className="font-mono bg-white px-1 rounded border">python3 schwab_auth_helper.py</code> 完成登录与账户绑定，再运行一次 Dry-Run 核对。</li>
          </ol>
        </div>
      ) : (
        <div className="space-y-3">
          {accounts.map((acct) => {
            const latestSnap = snapshots.find((s) => s.broker_account_id === acct.id && s.is_published)
              || snapshots.find((s) => s.broker_account_id === acct.id);
            const diffOk = latestSnap ? Math.abs(Number(latestSnap.reconcile_diff_usd || 0)) <= (schwabConn?.reconcile_tolerance_usd || 5) : false;

            return (
              <div key={acct.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">{acct.display_name}</span>
                    <span className="ml-2 font-mono text-[11px] text-slate-500">{acct.masked_account_number}</span>
                    <span className="ml-2 text-[11px] text-slate-500">
                      归属：{ownerLabel(acct.owner)} · 绑定平台：{acct.platform} ({acct.currency})
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      acct.last_reconcile_status === 'reconciled'
                        ? 'bg-emerald-50 text-emerald-700'
                        : acct.last_reconcile_status === 'dry_run_pass'
                          ? 'bg-sky-50 text-sky-700'
                          : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {acct.last_reconcile_status === 'reconciled' && <CheckCircle2 className="w-3 h-3" />}
                    <span>对账：{acct.last_reconcile_status}</span>
                  </span>
                </div>

                {latestSnap && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-2">
                      <div className="text-slate-400">券商原生净清算值</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {formatMoney(Number(latestSnap.liquidation_value_usd), 'USD')}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-2">
                      <div className="text-slate-400">看板对账总值 (USD)</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {formatMoney(Number(latestSnap.board_value_usd), 'USD')}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-2">
                      <div className="text-slate-400">纯现金 (CASH_USD)</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {formatMoney(Number(latestSnap.cash_balance_usd), 'USD')}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-2">
                      <div className="text-slate-400">对账差异</div>
                      <div className={`font-semibold mt-0.5 ${diffOk ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {formatMoney(Number(latestSnap.reconcile_diff_usd), 'USD')}
                      </div>
                    </div>
                  </div>
                )}

                <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                  <span>上次成功同步：{acct.last_successful_sync_at ? new Date(acct.last_successful_sync_at).toLocaleString() : '尚未完成'}</span>
                  <span>流水游标：{acct.sync_cursor_date || '待首次导入'}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pending Human Review Queue */}
      {reconciliationItems.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2 text-xs">
          <div className="font-semibold text-amber-900">
            待人工核对流水 / 对账异常队列（{reconciliationItems.length} 项，已隔离不重复计入收益）
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {reconciliationItems.slice(0, 10).map((it) => (
              <div key={it.id} className="rounded-lg bg-white border border-amber-100 px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-amber-700 mr-1.5">[{it.item_type}]</span>
                  <span className="text-slate-800">{it.summary}</span>
                </div>
                <span className="text-slate-400 shrink-0">{it.trade_date || ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="text-[11px] text-slate-500">
          {schwabConn?.last_attempt_at
            ? `最近尝试：${new Date(schwabConn.last_attempt_at).toLocaleString()}`
            : '只读同步通过私有仓库 sync-schwab.yml 执行（与行情同步独立解耦）'}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyMode !== null || !prefs.syncRepo || !prefs.syncToken}
            onClick={() => void handleTrigger(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyMode === 'dry' ? 'animate-spin' : ''}`} />
            Dry-Run 预演对账
          </button>
          <button
            type="button"
            disabled={busyMode !== null || !prefs.syncRepo || !prefs.syncToken}
            onClick={() => void handleTrigger(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyMode === 'live' ? 'animate-spin' : ''}`} />
            立即触发只读同步
          </button>
        </div>
      </div>
    </div>
  );
}
