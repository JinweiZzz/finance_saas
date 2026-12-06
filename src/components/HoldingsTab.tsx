import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Edit3,
  Plus,
  RefreshCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatMoney,
  formatPct,
  pnlColorClass,
} from '../lib/calculations';
import type {
  AppSettings,
  CurrencyCode,
  EnrichedHolding,
  Holding,
  LocalPreferences,
  MarketType,
  OwnerKey,
  PlatformKey,
  UnderlyingClass,
} from '../types';
import { MARKET_META, PLATFORM_META, PLATFORM_ORDER, UNDERLYING_META } from '../types';
import { ImportModal } from './ImportModal';
import type { ParsedHoldingCandidate } from '../lib/parsers';

interface HoldingsTabProps {
  holdings: EnrichedHolding[];
  allRawHoldings: Holding[];
  settings: AppSettings;
  prefs: LocalPreferences;
  onSaveHolding: (holding: Omit<Holding, 'id'> & { id?: string }) => Promise<void>;
  onDeleteHolding: (id: string) => Promise<void>;
  onRecordTx: (
    holding: Holding,
    tx: { tx_type: 'buy' | 'sell' | 'dividend' | 'adjust'; tx_date: string; shares: number; price: number; fee: number; thesis: string }
  ) => Promise<void>;
  onOpenSymbolNotes: (symbol: string, name: string) => void;
}

const EMPTY_FORM = {
  id: '' as string,
  owner: 'me' as OwnerKey,
  platform: 'chuancai' as PlatformKey,
  symbol: '',
  name: '',
  market: 'CN_STOCK' as MarketType,
  underlying_class: 'CN_EQUITY' as UnderlyingClass,
  currency: 'CNY' as CurrencyCode,
  shares: '',
  avg_cost: '',
  manual_price: '',
  quote_symbol: '',
  tags: '',
  notes: '',
};

export function HoldingsTab({
  holdings,
  allRawHoldings,
  settings,
  prefs,
  onSaveHolding,
  onDeleteHolding,
  onRecordTx,
  onOpenSymbolNotes,
}: HoldingsTabProps) {
  const [platformFilter, setPlatformFilter] = useState<'all' | PlatformKey>('all');
  const [search, setSearch] = useState('');
  const [showImport, setShowImport] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);

  const [txHolding, setTxHolding] = useState<EnrichedHolding | null>(null);
  const [txForm, setTxForm] = useState({
    tx_type: 'buy' as 'buy' | 'sell' | 'dividend' | 'adjust',
    tx_date: new Date().toISOString().slice(0, 10),
    shares: '',
    price: '',
    fee: '0',
    thesis: '',
  });

  const hide = prefs.hideAmounts;
  const scheme = prefs.colorScheme;

  const ownerLabel = (owner: OwnerKey) =>
    owner === 'me' ? settings.me_label : owner === 'partner' ? settings.partner_label : settings.joint_label;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return holdings.filter((h) => {
      if (platformFilter !== 'all' && h.platform !== platformFilter) return false;
      if (q && !h.symbol.toLowerCase().includes(q) && !h.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [holdings, platformFilter, search]);

  function openNew() {
    setForm({ ...EMPTY_FORM });
    setEditOpen(true);
  }

  function openEdit(h: EnrichedHolding) {
    setForm({
      id: h.id,
      owner: h.owner,
      platform: h.platform,
      symbol: h.symbol,
      name: h.name,
      market: h.market,
      underlying_class: h.underlying_class,
      currency: h.currency,
      shares: String(h.shares),
      avg_cost: String(h.avg_cost),
      manual_price: h.manual_price != null ? String(h.manual_price) : '',
      quote_symbol: h.quote_symbol || '',
      tags: (h.tags || []).join(', '),
      notes: h.notes || '',
    });
    setEditOpen(true);
  }

  async function handleQuickNavUpdate(h: EnrichedHolding) {
    const input = window.prompt(
      `更新「${h.name}」最新单位净值（当前：${h.livePrice}）：`,
      String(h.livePrice)
    );
    if (input === null) return;
    const nextPrice = Number(input.trim());
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) return;
    await onSaveHolding({
      id: h.id,
      owner: h.owner,
      platform: h.platform,
      symbol: h.symbol,
      name: h.name,
      market: h.market,
      underlying_class: h.underlying_class,
      currency: h.currency,
      shares: h.shares,
      avg_cost: h.avg_cost,
      manual_price: nextPrice,
      quote_symbol: h.quote_symbol || h.symbol,
      tags: h.tags || [],
      notes: h.notes || '',
      is_active: true,
    });
  }

  async function handleSaveForm(e: FormEvent) {
    e.preventDefault();
    if (!form.symbol.trim() || !form.name.trim()) return;
    setSaving(true);
    try {
      await onSaveHolding({
        id: form.id || undefined,
        owner: form.owner,
        platform: form.platform,
        symbol: form.symbol.trim().toUpperCase(),
        name: form.name.trim(),
        market: form.market,
        underlying_class: form.underlying_class,
        currency: form.currency,
        shares: Number(form.shares) || 0,
        avg_cost: Number(form.avg_cost) || 0,
        manual_price: form.manual_price.trim() ? Number(form.manual_price) : null,
        quote_symbol: form.quote_symbol.trim() || form.symbol.trim().toUpperCase(),
        tags: form.tags
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        notes: form.notes.trim(),
        is_active: true,
      });
      setEditOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleImportConfirm(items: ParsedHoldingCandidate[]) {
    for (const item of items) {
      const existing = allRawHoldings.find(
        (h) =>
          h.platform === item.platform &&
          h.owner === item.owner &&
          h.symbol.toUpperCase() === item.symbol.toUpperCase()
      );
      await onSaveHolding({
        id: existing?.id,
        owner: item.owner,
        platform: item.platform,
        symbol: item.symbol.toUpperCase(),
        name: item.name,
        market: item.market,
        underlying_class: item.underlying_class,
        currency: item.currency,
        shares: item.shares,
        avg_cost: item.avg_cost,
        manual_price: item.manual_price ?? existing?.manual_price ?? null,
        quote_symbol: item.symbol.toUpperCase(),
        tags: existing?.tags || [],
        notes: existing?.notes || '',
        is_active: true,
      });
    }
  }

  async function handleSubmitTx(e: FormEvent) {
    e.preventDefault();
    if (!txHolding) return;
    setSaving(true);
    try {
      await onRecordTx(txHolding, {
        tx_type: txForm.tx_type,
        tx_date: txForm.tx_date,
        shares: Number(txForm.shares) || 0,
        price: Number(txForm.price) || 0,
        fee: Number(txForm.fee) || 0,
        thesis: txForm.thesis.trim(),
      });
      setTxHolding(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜代码 / 名称..."
              className="pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs w-48 sm:w-64 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>截图识别 / CSV导入</span>
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新增持仓</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPlatformFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
              platformFilter === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            全部平台
          </button>
          {PLATFORM_ORDER.filter((p) => p !== 'other').map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatformFilter(p)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                platformFilter === p
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {PLATFORM_META[p].short}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200/80 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 text-left font-medium">标的 / 平台</th>
                <th className="py-3 px-3 text-right font-medium">最新价 / 净值</th>
                <th className="py-3 px-3 text-right font-medium">持仓 / 成本</th>
                <th className="py-3 px-3 text-right font-medium">市值 (CNY)</th>
                <th className="py-3 px-3 text-right font-medium">今日盈亏</th>
                <th className="py-3 px-3 text-right font-medium">累计盈亏</th>
                <th className="py-3 px-4 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((h) => {
                const pMeta = PLATFORM_META[h.platform] || PLATFORM_META.other;
                return (
                  <tr key={h.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 text-sm">{h.name}</span>
                        <span className="font-mono text-[11px] text-slate-400">{h.symbol}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className="px-1.5 py-0.5 rounded text-white font-medium"
                          style={{ backgroundColor: pMeta.color }}
                        >
                          {pMeta.short}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {ownerLabel(h.owner)}
                        </span>
                        <span className="text-slate-400">
                          {UNDERLYING_META[h.underlying_class].label}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="font-medium text-slate-900">
                        {h.currency === 'USD' ? '$' : h.currency === 'HKD' ? 'HK$' : '¥'}
                        {h.livePrice.toFixed(h.livePrice < 10 ? 4 : 2)}
                      </div>
                      <div className={`text-[11px] ${pnlColorClass(h.changePct, scheme)}`}>
                        {h.market === 'PRIVATE_FUND' ? (
                          <button
                            type="button"
                            onClick={() => void handleQuickNavUpdate(h)}
                            className="inline-flex items-center gap-0.5 text-purple-600 hover:underline cursor-pointer"
                          >
                            <RefreshCcw className="w-2.5 h-2.5" />
                            <span>更新私募净值</span>
                          </button>
                        ) : (
                          <>
                            {formatPct(h.changePct)}
                            {h.isEstimated && <span className="ml-1 text-amber-600">(估)</span>}
                          </>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="text-slate-800">
                        {hide ? '****' : h.shares.toLocaleString('zh-CN', { maximumFractionDigits: 4 })}
                        {h.market === 'GOLD' && h.currency === 'CNY' ? ' 克' : ''}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        均价 {h.avg_cost.toFixed(h.avg_cost < 10 ? 4 : 2)}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatMoney(h.marketValueCny, 'CNY', { hide })}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {h.currency !== 'CNY'
                          ? `${formatMoney(h.marketValueNative, h.currency, { hide })} · `
                          : ''}
                        占比 {h.weightPct.toFixed(1)}%
                      </div>
                    </td>

                    <td className={`py-3 px-3 text-right whitespace-nowrap font-medium ${pnlColorClass(h.dailyPnlCny, scheme)}`}>
                      {formatMoney(h.dailyPnlCny, 'CNY', { signed: true, hide })}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className={`font-semibold ${pnlColorClass(h.totalPnlCny, scheme)}`}>
                        {formatMoney(h.totalPnlCny, 'CNY', { signed: true, hide })}
                      </div>
                      <div className={`text-[11px] ${pnlColorClass(h.totalPnlPct, scheme)}`}>
                        {formatPct(h.totalPnlPct)}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="记一笔买卖/调仓"
                          onClick={() => {
                            setTxHolding(h);
                            setTxForm({
                              tx_type: 'buy',
                              tx_date: new Date().toISOString().slice(0, 10),
                              shares: '',
                              price: String(h.livePrice),
                              fee: '0',
                              thesis: '',
                            });
                          }}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="查看/写该标的决策日志"
                          onClick={() => onOpenSymbolNotes(h.symbol, h.name)}
                          className="p-1.5 rounded-lg hover:bg-sky-50 text-sky-600 cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="编辑持仓"
                          onClick={() => openEdit(h)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="删除持仓"
                          onClick={() => {
                            if (window.confirm(`确定删除 ${h.name} (${h.symbol}) 吗？`)) {
                              void onDeleteHolding(h.id);
                            }
                          }}
                          className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    暂无符合条件的持仓，点击右上角「新增持仓」或「截图识别 / CSV导入」开始记录。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form
            onSubmit={handleSaveForm}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {form.id ? '编辑持仓' : '新增持仓'}
              </h3>
              <button type="button" onClick={() => setEditOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label className="block text-slate-600 mb-1 font-medium">平台 / 券商</label>
                <select
                  value={form.platform}
                  onChange={(e) => {
                    const p = e.target.value as PlatformKey;
                    const meta = PLATFORM_META[p];
                    const mMeta = MARKET_META[meta.defaultMarket];
                    setForm({
                      ...form,
                      platform: p,
                      market: meta.defaultMarket,
                      currency: meta.defaultCurrency,
                      underlying_class: mMeta.defaultUnderlying,
                    });
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  {PLATFORM_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {PLATFORM_META[k].group} · {PLATFORM_META[k].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">归属人</label>
                <select
                  value={form.owner}
                  onChange={(e) => setForm({ ...form, owner: e.target.value as OwnerKey })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="me">{settings.me_label}</option>
                  <option value="partner">{settings.partner_label}</option>
                  <option value="joint">{settings.joint_label}</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">市场 / 资产类型</label>
                <select
                  value={form.market}
                  onChange={(e) => {
                    const m = e.target.value as MarketType;
                    setForm({
                      ...form,
                      market: m,
                      currency: MARKET_META[m].defaultCurrency,
                      underlying_class: MARKET_META[m].defaultUnderlying,
                    });
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  {Object.entries(MARKET_META).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">底层资产穿透归类</label>
                <select
                  value={form.underlying_class}
                  onChange={(e) => setForm({ ...form, underlying_class: e.target.value as UnderlyingClass })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  {Object.entries(UNDERLYING_META).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">
                  代码 (股票/6位基金/京东黄金填 AU9999)
                </label>
                <input
                  required
                  value={form.symbol}
                  onChange={(e) => setForm({ ...form, symbol: e.target.value })}
                  placeholder="如 QQQ / 600519 / 260108 / AU9999 / 00700"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">标的名称</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="例如：诚奇中证500指增 / 京东黄金"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">
                  持有份额 / 股数 / 黄金克数 (现金填金额)
                </label>
                <input
                  required
                  type="number"
                  step="any"
                  value={form.shares}
                  onChange={(e) => setForm({ ...form, shares: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">成本单价 (现金填 1)</label>
                <input
                  required
                  type="number"
                  step="any"
                  value={form.avg_cost}
                  onChange={(e) => setForm({ ...form, avg_cost: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">计价币种</label>
                <select
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value as CurrencyCode })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="CNY">CNY (人民币)</option>
                  <option value="USD">USD (美元)</option>
                  <option value="HKD">HKD (港币)</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">
                  最新净值 / 手动价 (私募如诚奇500必填)
                </label>
                <input
                  type="number"
                  step="any"
                  value={form.manual_price}
                  onChange={(e) => setForm({ ...form, manual_price: e.target.value })}
                  placeholder="公募/股票/黄金留空则自动拉行情"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-slate-600 mb-1 font-medium">备注</label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="例如：川财证券底仓、景顺定投、汇丰香港离岸账户"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-600 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
              >
                {saving ? '保存中...' : '保存持仓'}
              </button>
            </div>
          </form>
        </div>
      )}

      {txHolding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form onSubmit={handleSubmitTx} className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  记一笔交易 · {txHolding.name}
                </h3>
                <p className="text-[11px] text-slate-500">提交后会自动重算持有份额与摊薄成本价</p>
              </div>
              <button type="button" onClick={() => setTxHolding(null)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">类型</label>
                  <select
                    value={txForm.tx_type}
                    onChange={(e) => setTxForm({ ...txForm, tx_type: e.target.value as 'buy' | 'sell' | 'dividend' | 'adjust' })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="buy">买入 / 加仓</option>
                    <option value="sell">卖出 / 减仓</option>
                    <option value="dividend">现金分红</option>
                    <option value="adjust">核对校对 (直接设份额)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">日期</label>
                  <input
                    type="date"
                    required
                    value={txForm.tx_date}
                    onChange={(e) => setTxForm({ ...txForm, tx_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">数量/份额</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={txForm.shares}
                    onChange={(e) => setTxForm({ ...txForm, shares: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">成交单价</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={txForm.price}
                    onChange={(e) => setTxForm({ ...txForm, price: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">手续费</label>
                  <input
                    type="number"
                    step="any"
                    value={txForm.fee}
                    onChange={(e) => setTxForm({ ...txForm, fee: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">本次操作一句话逻辑</label>
                <input
                  value={txForm.thesis}
                  onChange={(e) => setTxForm({ ...txForm, thesis: e.target.value })}
                  placeholder="例如：回踩均线按计划加仓"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button type="button" onClick={() => setTxHolding(null)} className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs cursor-pointer">
                取消
              </button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-medium cursor-pointer">
                {saving ? '记录中...' : '确认入账'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ImportModal
        open={showImport}
        onClose={() => setShowImport(false)}
        settings={settings}
        prefs={prefs}
        onImportConfirm={handleImportConfirm}
      />
    </div>
  );
}
