import { useMemo, useState } from 'react';
import { AlertTriangle, PlusCircle, ShieldCheck, Wallet, X } from 'lucide-react';
import { formatMoney, isPureCashBalanceHolding } from '../lib/calculations';
import {
  PLATFORM_META,
  type AppSettings,
  type CurrencyCode,
  type Holding,
  type MarketQuote,
  type OwnerKey,
  type PlatformKey,
} from '../types';

export interface PendingSellCashResolution {
  targetHolding: Holding;
  proceedsNative: number;
  currency: CurrencyCode;
  poolOwner: OwnerKey;
  platform: PlatformKey;
  suggestedAccountName: string;
  txDate: string;
  txLabel: string;
}

interface CashAccountResolveModalProps {
  pending: PendingSellCashResolution | null;
  holdings: Holding[];
  quotes: MarketQuote[];
  settings: AppSettings;
  onCreatePlatformCash: (pending: PendingSellCashResolution) => Promise<void>;
  onSelectExistingCash: (pending: PendingSellCashResolution, cashHoldingId: string) => Promise<void>;
  onSkip: () => void;
}

export function CashAccountResolveModal({
  pending,
  holdings,
  quotes,
  settings,
  onCreatePlatformCash,
  onSelectExistingCash,
  onSkip,
}: CashAccountResolveModalProps) {
  const [selectedCashId, setSelectedCashId] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ownerLabel = (owner: OwnerKey) =>
    owner === 'joint'
      ? settings.joint_label
      : owner === 'partner'
        ? settings.partner_label
        : settings.me_label;

  const eligibleCashHoldings = useMemo(() => {
    if (!pending) return [];
    return holdings
      .filter(
        (h) =>
          h.currency === pending.currency &&
          isPureCashBalanceHolding(h, quotes)
      )
      .sort((a, b) => {
        const score = (h: Holding) =>
          (h.owner === pending.poolOwner ? 0 : 10) +
          (h.platform === pending.platform ? 0 : h.platform === 'other' ? 1 : 2) +
          (h.is_active ? 0 : 20);
        return score(a) - score(b);
      });
  }, [pending, holdings, quotes]);

  if (!pending) return null;

  const platformName = PLATFORM_META[pending.platform]?.label || pending.platform;

  const handleCreate = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await onCreatePlatformCash(pending);
      setSelectedCashId('');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新建现金账户失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectExisting = async () => {
    if (!selectedCashId) {
      setErrorMsg('请先在下拉框中选择一个纯现金账户');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await onSelectExistingCash(pending, selectedCashId);
      setSelectedCashId('');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '入账失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSkip = () => {
    setSelectedCashId('');
    setErrorMsg(null);
    onSkip();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">未找到同平台纯现金账户</h2>
              <p className="text-[11px] text-slate-500">
                已按账户隔离规则拦截跨平台自动入账，请选择本次卖出回款的去向
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleSkip}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="rounded-xl bg-amber-50/80 border border-amber-200 px-3.5 py-3 space-y-1 text-amber-900">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>{pending.txLabel} 已记录，回款尚未入账现金池</span>
            </div>
            <div className="text-[11px] leading-relaxed text-amber-800">
              在「{ownerLabel(pending.poolOwner)} · {platformName}」下未找到{' '}
              <span className="font-semibold">{pending.currency}</span> 纯现金账户，无法自动入账{' '}
              <span className="font-semibold">
                {formatMoney(pending.proceedsNative, pending.currency)}
              </span>
              （系统已严格禁止跨平台入账或把现金累加为货币基金份额）。
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700 text-[11px]">
              {errorMsg}
            </div>
          )}

          <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>方案一：在「{platformName}」新建同币种现金账户（推荐）</span>
              </div>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              新建「{ownerLabel(pending.poolOwner)} · {pending.suggestedAccountName}」（单价恒定 1.00{' '}
              {pending.currency}）并入账{' '}
              <span className="font-semibold text-emerald-700">
                {formatMoney(pending.proceedsNative, pending.currency)}
              </span>
              ，严格保持平台账户隔离。
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreate()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{busy ? '处理中...' : `新建「${pending.suggestedAccountName}」并入账`}</span>
            </button>
          </div>

          {eligibleCashHoldings.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
              <div className="font-semibold text-slate-800">
                方案二：手动指定已有 {pending.currency} 纯现金账户（已自动过滤货币基金）
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={selectedCashId}
                  onChange={(e) => setSelectedCashId(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
                >
                  <option value="">-- 请选择纯现金账户 --</option>
                  {eligibleCashHoldings.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ownerLabel(ch.owner)} · {PLATFORM_META[ch.platform]?.short || ch.platform} · {ch.name}（当前 {formatMoney(Number(ch.shares) || 0, ch.currency)}）
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || !selectedCashId}
                  onClick={() => void handleSelectExisting()}
                  className="shrink-0 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  确认入账
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleSkip}
              className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs cursor-pointer"
            >
              暂不入账现金池（仅保留卖出流水）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
