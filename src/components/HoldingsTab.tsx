import { useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowDownCircle,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpCircle,
  ArrowUpDown,
  Banknote,
  BookOpen,
  Building2,
  ChevronRight,
  Edit3,
  HandCoins,
  Plus,
  RefreshCcw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildPlatformInvestmentSummaries,
  buildProductReviewSummary,
  formatMoney,
  formatPct,
  getFxToCny,
  isInvestmentHolding,
  isProvidentFundHolding,
  isReceivableHolding,
  isUsInvestmentHolding,
  pnlColorClass,
  resolveFundNavDisplayWindow,
  resolveInvestmentCashPoolOwner,
} from '../lib/calculations';
import type {
  AppSettings,
  CashFlow,
  CurrencyCode,
  EnrichedHolding,
  FxRate,
  Holding,
  MarketQuote,
  LocalPreferences,
  MarketType,
  OwnerKey,
  PlatformKey,
  ScopeKey,
  Transaction,
  UnderlyingClass,
} from '../types';
import { MARKET_META, PLATFORM_META, PLATFORM_ORDER, UNDERLYING_META } from '../types';
import { ImportModal } from './ImportModal';
import { TextRebalanceBar } from './TextRebalanceBar';
import type { ParsedHoldingCandidate } from '../lib/parsers';

interface HoldingsTabProps {
  scope: ScopeKey;
  holdings: EnrichedHolding[];
  allEnrichedHoldings: EnrichedHolding[];
  allRawHoldings: Holding[];
  quotes?: MarketQuote[];
  fxRates?: FxRate[];
  transactions?: Transaction[];
  cashFlows: CashFlow[];
  fxMap: Record<string, number>;
  settings: AppSettings;
  prefs: LocalPreferences;
  onSaveHolding: (
    holding: Omit<Holding, 'id'> & { id?: string },
    options?: { deductCash?: boolean; deductAmountNative?: number }
  ) => Promise<void>;
  onDeleteHolding: (id: string) => Promise<void>;
  onRecordTx: (
    holding: EnrichedHolding,
    tx: { tx_type: 'buy' | 'sell' | 'dividend' | 'adjust'; tx_date: string; shares: number; price: number; fee: number; thesis: string },
    options?: { syncCashPool?: boolean }
  ) => Promise<void>;
  onRecordClosedHolding?: (payload: {
    owner: OwnerKey;
    platform: PlatformKey;
    symbol: string;
    name: string;
    market: MarketType;
    underlying_class: UnderlyingClass;
    currency: CurrencyCode;
    shares: number;
    avg_cost: number;
    sell_price: number;
    fee: number;
    close_date: string;
    realized_pnl_cny: number;
    thesis: string;
  }) => Promise<void>;
  onAddCashFlow: (cf: Omit<CashFlow, 'id' | 'created_at'>) => Promise<void>;
  onDeleteCashFlow: (id: string) => Promise<void>;
  onOpenManualUpdate: (tab?: 'cloud' | 'prices' | 'snapshot') => void;
  onOpenSymbolNotes: (symbol: string, name: string) => void;
  onOpenRollback?: () => void;
  undoCount?: number;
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
  scope,
  holdings,
  allEnrichedHoldings,
  allRawHoldings,
  quotes = [],
  fxRates = [],
  transactions = [],
  cashFlows,
  fxMap,
  settings,
  prefs,
  onSaveHolding,
  onDeleteHolding,
  onRecordTx,
  onRecordClosedHolding,
  onAddCashFlow,
  onDeleteCashFlow,
  onOpenManualUpdate,
  onOpenSymbolNotes,
  onOpenRollback,
  undoCount = 0,
}: HoldingsTabProps) {
  const [platformFilter, setPlatformFilter] = useState<'all' | 'cash' | 'provident' | 'receivable' | 'closed' | PlatformKey>('all');
  const [closedModalOpen, setClosedModalOpen] = useState(false);
  const [closedForm, setClosedForm] = useState({
    owner: 'me' as OwnerKey,
    platform: 'schwab' as PlatformKey,
    symbol: '',
    name: '',
    market: 'US_STOCK' as MarketType,
    underlying_class: 'US_EQUITY' as UnderlyingClass,
    currency: 'USD' as CurrencyCode,
    shares: '',
    avg_cost: '',
    sell_price: '',
    fee: '0',
    close_date: new Date().toISOString().slice(0, 10),
    realized_pnl_override: '',
    thesis: '',
  });
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<
    'marketValueCny' | 'dailyPnlCny' | 'changePct' | 'totalPnlCny' | 'totalPnlPct' | 'costBasisCny' | 'name'
  >('marketValueCny');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [closedSortBy, setClosedSortBy] = useState<'lastTxDate' | 'investedCostCny' | 'totalPnlCny' | 'returnPct'>('lastTxDate');
  const [closedSortDir, setClosedSortDir] = useState<'desc' | 'asc'>('desc');

  function toggleSort(
    key: 'marketValueCny' | 'dailyPnlCny' | 'changePct' | 'totalPnlCny' | 'totalPnlPct' | 'costBasisCny' | 'name'
  ) {
    if (sortBy === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  }

  function toggleClosedSort(key: 'lastTxDate' | 'investedCostCny' | 'totalPnlCny' | 'returnPct') {
    if (closedSortBy === key) {
      setClosedSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setClosedSortBy(key);
      setClosedSortDir('desc');
    }
  }
  const [showImport, setShowImport] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [formDeductCash, setFormDeductCash] = useState(true);
  const [editInitialCostNative, setEditInitialCostNative] = useState(0);
  const [saving, setSaving] = useState(false);

  const [txHolding, setTxHolding] = useState<EnrichedHolding | null>(null);
  const [txSyncCashPool, setTxSyncCashPool] = useState(true);
  const [txForm, setTxForm] = useState({
    tx_type: 'buy' as 'buy' | 'sell' | 'dividend' | 'adjust',
    tx_date: new Date().toISOString().slice(0, 10),
    shares: '',
    price: '',
    fee: '0',
    thesis: '',
  });

  const [cfOpen, setCfOpen] = useState(false);
  const [cfForm, setCfForm] = useState({
    flow_type: 'deposit' as 'deposit' | 'withdraw',
    owner: 'me' as OwnerKey,
    platform: 'chuancai' as PlatformKey,
    flow_date: new Date().toISOString().slice(0, 10),
    amount: '',
    currency: 'CNY' as CurrencyCode,
    note: '',
  });

  const [cashModalOpen, setCashModalOpen] = useState(false);
  const [cashForm, setCashForm] = useState({
    id: '',
    owner: 'me' as OwnerKey,
    platform: 'other' as PlatformKey,
    currency: 'CNY' as CurrencyCode,
    name: '现金 (CNY)',
    amount: '',
    note: '',
  });

  const [providentModalOpen, setProvidentModalOpen] = useState(false);
  const [providentAddAmount, setProvidentAddAmount] = useState('');
  const [providentForm, setProvidentForm] = useState({
    id: '',
    symbol: '',
    owner: 'me' as 'me' | 'partner',
    name: '',
    amount: '',
    note: '',
  });

  const [receivableModalOpen, setReceivableModalOpen] = useState(false);
  const [repayAmount, setRepayAmount] = useState('');
  const [receivableForm, setReceivableForm] = useState({
    id: '',
    symbol: '',
    owner: 'me' as OwnerKey,
    currency: 'CNY' as CurrencyCode,
    name: '',
    amount: '',
    note: '',
  });

  const hide = prefs.hideAmounts;
  const scheme = prefs.colorScheme;

  const ownerLabel = (owner: OwnerKey) =>
    owner === 'me' ? settings.me_label : owner === 'partner' ? settings.partner_label : settings.joint_label;

  const reviewSummary = useMemo(
    () =>
      buildProductReviewSummary({
        holdings: allRawHoldings,
        quotes,
        fxRates,
        transactions,
        scope,
      }),
    [allRawHoldings, quotes, fxRates, transactions, scope]
  );

  const closedProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = reviewSummary.closedItems.filter((item) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.symbol.toLowerCase().includes(q) ||
        (PLATFORM_META[item.platform]?.label || '').toLowerCase().includes(q)
      );
    });
    const factor = closedSortDir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (closedSortBy === 'lastTxDate') {
        return (a.lastTxDate || '').localeCompare(b.lastTxDate || '') * factor;
      }
      return ((a[closedSortBy] || 0) - (b[closedSortBy] || 0)) * factor;
    });
  }, [reviewSummary.closedItems, search, closedSortBy, closedSortDir]);

  const navWindow = useMemo(() => resolveFundNavDisplayWindow(), []);
  const todayDateStr = navWindow.displayTradingDate;
  const displayDateShort = navWindow.displayTradingDate.slice(5);
  const expectedNavShort = navWindow.expectedNavDate.slice(5);
  const dailyHeaderLabel = navWindow.isWeekend ? `周五盈亏 (${displayDateShort})` : '今日盈亏';

  const platformSummaries = useMemo(() => {
    const raw = buildPlatformInvestmentSummaries({
      enrichedHoldings: holdings,
      allRawHoldings,
      quotes,
      fxRates,
      transactions,
      scope,
      todayDate: todayDateStr,
    });
    const q = search.trim().toLowerCase();
    const list = raw.filter((row) => {
      if (!q) return true;
      return (
        row.label.toLowerCase().includes(q) ||
        row.short.toLowerCase().includes(q) ||
        row.platform.toLowerCase().includes(q) ||
        row.holdingNames.some((n) => n.toLowerCase().includes(q)) ||
        row.holdingSymbols.some((s) => s.toLowerCase().includes(q))
      );
    });
    const factor = sortDir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sortBy === 'name') {
        return a.label.localeCompare(b.label, 'zh-CN') * factor;
      }
      if (sortBy === 'changePct') {
        return ((a.dailyPnlPct || 0) - (b.dailyPnlPct || 0)) * factor;
      }
      return ((a[sortBy] || 0) - (b[sortBy] || 0)) * factor;
    });
  }, [holdings, allRawHoldings, quotes, fxRates, transactions, scope, todayDateStr, search, sortBy, sortDir]);

  const platformGrandTotal = useMemo(() => {
    const holdingCount = platformSummaries.reduce((sum, r) => sum + r.holdingCount, 0);
    const closedCount = platformSummaries.reduce((sum, r) => sum + r.closedCount, 0);
    const marketValueCny = platformSummaries.reduce((sum, r) => sum + r.marketValueCny, 0);
    const costBasisCny = platformSummaries.reduce((sum, r) => sum + r.costBasisCny, 0);
    const totalInvestedCostCny = platformSummaries.reduce((sum, r) => sum + r.totalInvestedCostCny, 0);
    const dailyPnlCny = platformSummaries.reduce((sum, r) => sum + r.dailyPnlCny, 0);
    const unrealizedPnlCny = platformSummaries.reduce((sum, r) => sum + r.unrealizedPnlCny, 0);
    const realizedPnlCny = platformSummaries.reduce((sum, r) => sum + r.realizedPnlCny, 0);
    const totalPnlCny = unrealizedPnlCny + realizedPnlCny;
    const prevValueCny = platformSummaries.reduce((sum, r) => sum + r.prevCloseValueCny, 0);
    const dailyPnlPct = prevValueCny > 0 ? (dailyPnlCny / prevValueCny) * 100 : 0;
    const totalPnlPct = totalInvestedCostCny > 0 ? (totalPnlCny / totalInvestedCostCny) * 100 : 0;
    const pendingNavCount = platformSummaries.reduce((sum, r) => sum + r.pendingNavCount, 0);
    const allNavPending =
      platformSummaries.length > 0 &&
      holdingCount > 0 &&
      platformSummaries.every((r) => r.allNavPending);
    return {
      platformCount: platformSummaries.length,
      holdingCount,
      closedCount,
      marketValueCny,
      costBasisCny,
      totalInvestedCostCny,
      dailyPnlCny,
      dailyPnlPct,
      unrealizedPnlCny,
      realizedPnlCny,
      totalPnlCny,
      totalPnlPct,
      pendingNavCount,
      allNavPending,
    };
  }, [platformSummaries]);

  const filtered = useMemo(() => {
    if (platformFilter === 'closed' || platformFilter === 'all') return [];
    const q = search.trim().toLowerCase();
    const list = holdings.filter((h) => {
      if (platformFilter === 'cash') {
        if (h.market !== 'CASH' && h.underlying_class !== 'CASH') return false;
      } else if (platformFilter === 'provident') {
        if (!isProvidentFundHolding(h)) return false;
      } else if (platformFilter === 'receivable') {
        if (!isReceivableHolding(h)) return false;
      } else {
        if (isReceivableHolding(h) || isProvidentFundHolding(h)) return false;
        if (h.platform !== platformFilter) return false;
      }
      if (q && !h.symbol.toLowerCase().includes(q) && !h.name.toLowerCase().includes(q)) return false;
      return true;
    });
    const factor = sortDir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name, 'zh-CN') * factor;
      }
      return ((a[sortBy] || 0) - (b[sortBy] || 0)) * factor;
    });
  }, [holdings, platformFilter, search, sortBy, sortDir]);

  const cashCards = useMemo(() => {
    const owners: OwnerKey[] = scope === 'all' ? ['me', 'partner', 'joint'] : [scope];
    return owners.map((ownerKey) => {
      const items = allEnrichedHoldings.filter(
        (h) => h.owner === ownerKey && (h.market === 'CASH' || h.underlying_class === 'CASH')
      );
      const totalCny = items.reduce((sum, item) => sum + item.marketValueCny, 0);
      return {
        owner: ownerKey,
        label: ownerLabel(ownerKey),
        totalCny,
        items,
      };
    });
  }, [allEnrichedHoldings, scope, settings]);

  function openCashModal(ownerKey: OwnerKey, existing?: EnrichedHolding) {
    if (existing) {
      setCashForm({
        id: existing.id,
        owner: existing.owner,
        platform: existing.platform,
        currency: existing.currency,
        name: existing.name,
        amount: String(existing.shares),
        note: existing.notes || '',
      });
    } else {
      const defaultCash = allEnrichedHoldings.find(
        (h) => h.owner === ownerKey && h.market === 'CASH' && h.currency === 'CNY' && h.platform === 'other'
      );
      setCashForm({
        id: defaultCash?.id || '',
        owner: ownerKey,
        platform: defaultCash?.platform || 'other',
        currency: defaultCash?.currency || 'CNY',
        name: defaultCash?.name || '现金 (CNY)',
        amount: defaultCash ? String(defaultCash.shares) : '',
        note: defaultCash?.notes || '',
      });
    }
    setCashModalOpen(true);
  }

  async function handleSaveCash(e: FormEvent) {
    e.preventDefault();
    const amt = Number(cashForm.amount);
    if (!Number.isFinite(amt) || amt < 0) return;
    setSaving(true);
    try {
      const sym = `CASH_${cashForm.currency}`;
      const matchedExisting =
        cashForm.id ||
        allRawHoldings.find(
          (h) =>
            h.owner === cashForm.owner &&
            h.platform === cashForm.platform &&
            h.market === 'CASH' &&
            h.currency === cashForm.currency
        )?.id;

      await onSaveHolding({
        id: matchedExisting || undefined,
        owner: cashForm.owner,
        platform: cashForm.platform,
        symbol: sym,
        name: cashForm.name.trim() || `现金 (${cashForm.currency})`,
        market: 'CASH',
        underlying_class: 'CASH',
        currency: cashForm.currency,
        shares: Number(amt.toFixed(2)),
        avg_cost: 1,
        manual_price: 1,
        quote_symbol: sym,
        tags: ['现金储备'],
        notes: cashForm.note.trim(),
        is_active: amt > 0,
      });
      setCashModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  const providentCards = useMemo(() => {
    const owners: ('me' | 'partner')[] =
      scope === 'me' ? ['me'] : scope === 'partner' ? ['partner'] : ['me', 'partner'];
    return owners.map((ownerKey) => {
      const items = allEnrichedHoldings.filter(
        (h) => h.owner === ownerKey && isProvidentFundHolding(h)
      );
      const totalCny = items.reduce((sum, item) => sum + item.marketValueCny, 0);
      return {
        owner: ownerKey,
        label: ownerLabel(ownerKey),
        totalCny,
        items,
      };
    });
  }, [allEnrichedHoldings, scope, settings]);

  const providentTotalCny = useMemo(
    () => providentCards.reduce((sum, card) => sum + card.totalCny, 0),
    [providentCards]
  );

  function openProvidentModal(ownerKey: 'me' | 'partner', existing?: EnrichedHolding) {
    setProvidentAddAmount('');
    if (existing) {
      setProvidentForm({
        id: existing.id,
        symbol: existing.symbol,
        owner: existing.owner === 'partner' ? 'partner' : 'me',
        name: existing.name,
        amount: String(existing.shares),
        note: existing.notes || '',
      });
    } else {
      const matched = allEnrichedHoldings.find(
        (h) => h.owner === ownerKey && isProvidentFundHolding(h)
      );
      setProvidentForm({
        id: matched?.id || '',
        symbol: matched?.symbol || `HPF_${ownerKey.toUpperCase()}`,
        owner: ownerKey,
        name: matched?.name || `${ownerLabel(ownerKey)}的公积金`,
        amount: matched ? String(matched.shares) : '',
        note: matched?.notes || '',
      });
    }
    setProvidentModalOpen(true);
  }

  async function handleSaveProvident(e: FormEvent) {
    e.preventDefault();
    const amt = Number(providentForm.amount);
    if (!Number.isFinite(amt) || amt < 0) return;

    setSaving(true);
    try {
      const sym = providentForm.symbol || `HPF_${providentForm.owner.toUpperCase()}`;
      const matchedExisting =
        providentForm.id ||
        allRawHoldings.find(
          (h) =>
            h.owner === providentForm.owner &&
            (isProvidentFundHolding(h) || h.symbol.trim().toUpperCase() === sym)
        )?.id;

      await onSaveHolding({
        id: matchedExisting || undefined,
        owner: providentForm.owner,
        platform: 'other',
        symbol: sym,
        name: providentForm.name.trim() || `${ownerLabel(providentForm.owner)}的公积金`,
        market: 'FIXED',
        underlying_class: 'OTHER',
        currency: 'CNY',
        shares: Number(amt.toFixed(2)),
        avg_cost: 1,
        manual_price: 1,
        quote_symbol: sym,
        tags: ['公积金', 'provident_fund'],
        notes: providentForm.note.trim(),
        is_active: amt > 0,
      });
      setProvidentModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  const receivableCards = useMemo(() => {
    const owners: OwnerKey[] = scope === 'all' ? ['me', 'partner', 'joint'] : [scope];
    return owners.map((ownerKey) => {
      const items = allEnrichedHoldings.filter(
        (h) => h.owner === ownerKey && isReceivableHolding(h)
      );
      const totalCny = items.reduce((sum, item) => sum + item.marketValueCny, 0);
      return {
        owner: ownerKey,
        label: ownerLabel(ownerKey),
        totalCny,
        items,
      };
    });
  }, [allEnrichedHoldings, scope, settings]);

  function openReceivableModal(ownerKey: OwnerKey, existing?: EnrichedHolding) {
    setRepayAmount('');
    if (existing) {
      setReceivableForm({
        id: existing.id,
        symbol: existing.symbol,
        owner: existing.owner,
        currency: existing.currency,
        name: existing.name,
        amount: String(existing.shares),
        note: existing.notes || '',
      });
    } else {
      setReceivableForm({
        id: '',
        symbol: '',
        owner: ownerKey,
        currency: 'CNY',
        name: '',
        amount: '',
        note: '',
      });
    }
    setReceivableModalOpen(true);
  }

  async function handleSaveReceivable(e: FormEvent, overrideAmount?: number) {
    e.preventDefault();
    const amt = overrideAmount !== undefined ? overrideAmount : Number(receivableForm.amount);
    if (!Number.isFinite(amt) || amt < 0) return;
    const cleanName = receivableForm.name.trim();
    if (!cleanName) return;

    setSaving(true);
    try {
      const sym =
        receivableForm.symbol ||
        `LOAN_${receivableForm.owner.toUpperCase()}_${Date.now().toString(36).toUpperCase()}`;

      await onSaveHolding({
        id: receivableForm.id || undefined,
        owner: receivableForm.owner,
        platform: 'other',
        symbol: sym,
        name: cleanName,
        market: 'FIXED',
        underlying_class: 'OTHER',
        currency: receivableForm.currency,
        shares: Number(amt.toFixed(2)),
        avg_cost: 1,
        manual_price: 1,
        quote_symbol: sym,
        tags: ['债权', 'receivable'],
        notes: receivableForm.note.trim(),
        is_active: amt > 0,
      });
      setReceivableModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  function getCashPoolBalanceCny(ownerKey: OwnerKey): number {
    return allEnrichedHoldings
      .filter(
        (h) =>
          h.owner === ownerKey &&
          (h.market === 'CASH' || h.underlying_class === 'CASH') &&
          !isReceivableHolding(h) &&
          !isProvidentFundHolding(h)
      )
      .reduce((sum, item) => sum + item.marketValueCny, 0);
  }

  function openNew() {
    setForm({ ...EMPTY_FORM });
    setFormDeductCash(true);
    setEditInitialCostNative(0);
    setEditOpen(true);
  }

  function openEdit(h: EnrichedHolding) {
    setFormDeductCash(false);
    setEditInitialCostNative((Number(h.shares) || 0) * (Number(h.avg_cost) || 0));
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
      quote_symbol:
        h.quote_symbol && h.quote_symbol.trim().toUpperCase() !== h.symbol.trim().toUpperCase()
          ? h.quote_symbol.trim().toUpperCase()
          : '',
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
      const sharesNum = Number(form.shares) || 0;
      const avgCostNum = Number(form.avg_cost) || 0;
      const parsedTags = form.tags
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const payload = {
        id: form.id || undefined,
        owner: form.owner,
        platform: form.platform,
        symbol: form.symbol.trim().toUpperCase(),
        name: form.name.trim(),
        market: form.market,
        underlying_class: form.underlying_class,
        currency: form.currency,
        shares: sharesNum,
        avg_cost: avgCostNum,
        manual_price: form.manual_price.trim() ? Number(form.manual_price) : null,
        quote_symbol: form.quote_symbol.trim().toUpperCase() || form.symbol.trim().toUpperCase(),
        tags: parsedTags,
        notes: form.notes.trim(),
        is_active: true,
      };
      const nextCostNative = sharesNum * avgCostNum;
      const deductAmt = form.id ? Math.max(0, nextCostNative - editInitialCostNative) : nextCostNative;
      await onSaveHolding(payload, {
        deductCash: formDeductCash && isInvestmentHolding(payload) && deductAmt > 0,
        deductAmountNative: deductAmt,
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

  async function handleSubmitClosedHolding(e: FormEvent) {
    e.preventDefault();
    if (!onRecordClosedHolding || !closedForm.symbol.trim() || !closedForm.name.trim()) return;
    const shares = Math.max(0, Number(closedForm.shares) || 0);
    const avgCost = Math.max(0, Number(closedForm.avg_cost) || 0);
    const sellPrice = Math.max(0, Number(closedForm.sell_price) || 0);
    const fee = Math.max(0, Number(closedForm.fee) || 0);
    const fx = closedForm.currency === 'CNY' ? 1 : fxMap[`${closedForm.currency}_CNY`] || (closedForm.currency === 'USD' ? 7.25 : 0.93);
    const computedPnlCny = ((sellPrice - avgCost) * shares - fee) * fx;
    const overrideStr = closedForm.realized_pnl_override.trim();
    const realizedPnlCny = overrideStr !== '' && Number.isFinite(Number(overrideStr)) ? Number(overrideStr) : computedPnlCny;

    setSaving(true);
    try {
      await onRecordClosedHolding({
        owner: closedForm.owner,
        platform: closedForm.platform,
        symbol: closedForm.symbol.trim().toUpperCase(),
        name: closedForm.name.trim(),
        market: closedForm.market,
        underlying_class: closedForm.underlying_class,
        currency: closedForm.currency,
        shares,
        avg_cost: avgCost,
        sell_price: sellPrice,
        fee,
        close_date: closedForm.close_date,
        realized_pnl_cny: Number(realizedPnlCny.toFixed(2)),
        thesis: closedForm.thesis.trim(),
      });
      setClosedModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitTx(e: FormEvent) {
    e.preventDefault();
    if (!txHolding) return;
    setSaving(true);
    try {
      await onRecordTx(
        txHolding,
        {
          tx_type: txForm.tx_type,
          tx_date: txForm.tx_date,
          shares: Number(txForm.shares) || 0,
          price: Number(txForm.price) || 0,
          fee: Number(txForm.fee) || 0,
          thesis: txForm.thesis.trim(),
        },
        { syncCashPool: txSyncCashPool }
      );
      setTxHolding(null);
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitCashFlow(e: FormEvent) {
    e.preventDefault();
    const amt = Number(cfForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const rate = cfForm.currency === 'CNY' ? 1 : fxMap[`${cfForm.currency}_CNY`] || 1;
    setSaving(true);
    try {
      await onAddCashFlow({
        owner: cfForm.owner,
        platform: cfForm.platform,
        flow_type: cfForm.flow_type,
        flow_date: cfForm.flow_date,
        amount: amt,
        currency: cfForm.currency,
        amount_cny: Number((amt * rate).toFixed(2)),
        note: cfForm.note.trim(),
      });
      setCfOpen(false);
      setCfForm({
        flow_type: 'deposit',
        owner: 'me',
        platform: 'chuancai',
        flow_date: new Date().toISOString().slice(0, 10),
        amount: '',
        currency: 'CNY',
        note: '',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <TextRebalanceBar
        allEnrichedHoldings={allEnrichedHoldings}
        settings={settings}
        prefs={prefs}
        fxMap={fxMap}
        onSaveHolding={onSaveHolding}
        onRecordTx={onRecordTx}
        onAddCashFlow={onAddCashFlow}
      />

      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Banknote className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">双人现金账户（活期 / 货基 / 券商可用资金）</h3>
          </div>
          <span className="text-[11px] text-slate-400">
            每人独立维护现金余额，自动计入总资产与底层「现金」占比
          </span>
        </div>

        <div className={`grid grid-cols-1 ${cashCards.length >= 3 ? 'md:grid-cols-3' : cashCards.length === 2 ? 'md:grid-cols-2' : ''} gap-3`}>
          {cashCards.map((card) => (
            <div
              key={card.owner}
              className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-900">{card.label}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                      现金
                    </span>
                  </div>
                  <div className="mt-1.5 text-lg font-bold tracking-tight text-slate-900">
                    {formatMoney(card.totalCny, 'CNY', { hide })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openCashModal(card.owner)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer shrink-0"
                >
                  {card.items.length > 0 ? '更新现金' : '+ 设置现金'}
                </button>
              </div>

              {card.items.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {card.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openCashModal(card.owner, item)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200/80 hover:border-sky-300 text-[11px] text-slate-600 cursor-pointer"
                    >
                      <span>{item.platform === 'other' ? item.name : `${PLATFORM_META[item.platform]?.short}·${item.currency}`}</span>
                      <span className="font-semibold text-slate-900">
                        {formatMoney(item.marketValueNative, item.currency, { hide })}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setCashForm({
                        id: '',
                        owner: card.owner,
                        platform: 'other',
                        currency: 'USD',
                        name: '现金 (USD)',
                        amount: '',
                        note: '',
                      });
                      setCashModalOpen(true);
                    }}
                    className="px-2 py-0.5 rounded-md border border-dashed border-slate-300 hover:border-slate-400 text-[11px] text-slate-500 cursor-pointer"
                  >
                    + 加外币/分平台现金
                  </button>
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">
                  暂未登记现金，点右上角可快速填入活期或可用资金余额
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-cyan-600" />
            <h3 className="text-sm font-semibold text-slate-900">住房公积金（两人分别登记）</h3>
            {providentTotalCny > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200/70">
                合计 {formatMoney(providentTotalCny, 'CNY', { hide })}
              </span>
            )}
          </div>
          <span className="text-[11px] text-slate-400">
            独立于现金与投资账户，分别记录两人公积金余额；计入总资产，不影响投资收益率
          </span>
        </div>

        <div className={`grid grid-cols-1 ${providentCards.length >= 2 ? 'md:grid-cols-2' : ''} gap-3`}>
          {providentCards.map((card) => (
            <div
              key={card.owner}
              className="rounded-xl border border-cyan-200/70 bg-cyan-50/35 p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-slate-600">{card.label} 的公积金</div>
                  <div className="text-lg font-bold text-slate-900 mt-0.5">
                    {formatMoney(card.totalCny, 'CNY', { hide })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openProvidentModal(card.owner, card.items[0])}
                  className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-[11px] font-medium cursor-pointer shrink-0"
                >
                  {card.items.length > 0 ? '更新余额' : '+ 登记公积金'}
                </button>
              </div>

              {card.items.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {card.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openProvidentModal(card.owner, item)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-white border border-cyan-200 hover:border-cyan-400 text-[11px] text-slate-700 cursor-pointer"
                      title={item.notes ? `${item.notes}（点击更新余额或累加本月缴存）` : '点击更新余额或累加本月缴存'}
                    >
                      <span>{item.name}</span>
                      <span className="font-semibold text-cyan-700">
                        {formatMoney(item.shares, 'CNY', { hide })}
                      </span>
                      {item.notes && (
                        <span className="text-[10px] text-slate-400 max-w-[160px] truncate">
                          · {item.notes}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">
                  暂未登记公积金余额，点右上角可填写个人住房公积金余额及月缴存备注
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HandCoins className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-semibold text-slate-900">对外债权 / 借出款（借给别人的钱）</h3>
          </div>
          <span className="text-[11px] text-slate-400">
            独立于现金与债券基金记录每笔借出本金，计入总资产，支持部分还款与一键结清
          </span>
        </div>

        <div className={`grid grid-cols-1 ${receivableCards.length >= 3 ? 'md:grid-cols-3' : receivableCards.length === 2 ? 'md:grid-cols-2' : ''} gap-3`}>
          {receivableCards.map((card) => (
            <div
              key={card.owner}
              className="rounded-xl border border-amber-200/70 bg-amber-50/35 p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-slate-600">{card.label} 的对外债权</div>
                  <div className="text-lg font-bold text-slate-900 mt-0.5">
                    {formatMoney(card.totalCny, 'CNY', { hide })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openReceivableModal(card.owner)}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium cursor-pointer shrink-0"
                >
                  + 记一笔借出
                </button>
              </div>

              {card.items.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {card.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openReceivableModal(card.owner, item)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-amber-200 hover:border-amber-400 text-[11px] text-slate-700 cursor-pointer"
                      title={item.notes ? `${item.notes}（点击编辑或记录还款）` : '点击编辑或记录还款'}
                    >
                      <span>{item.name}</span>
                      <span className="font-semibold text-amber-700">
                        {formatMoney(item.shares, item.currency, { hide })}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">
                  暂无未结清借出款，点右上角可记录借给亲友/他人的款项
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={platformFilter === 'all' ? '搜平台 / 标的...' : '搜代码 / 名称...'}
                className="pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs w-44 sm:w-56 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
            {platformFilter !== 'closed' && (
              <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs">
                <span className="text-[11px] text-slate-500">排序:</span>
                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(
                      e.target.value as
                        | 'marketValueCny'
                        | 'dailyPnlCny'
                        | 'changePct'
                        | 'totalPnlCny'
                        | 'totalPnlPct'
                        | 'costBasisCny'
                        | 'name'
                    )
                  }
                  className="bg-transparent text-xs font-medium text-slate-700 focus:outline-none cursor-pointer"
                >
                  <option value="marketValueCny">市值 (CNY)</option>
                  <option value="dailyPnlCny">今日盈亏 (¥)</option>
                  <option value="changePct">今日涨跌幅 (%)</option>
                  <option value="totalPnlCny">累计盈亏 (¥)</option>
                  <option value="totalPnlPct">累计收益率 (%)</option>
                  <option value="costBasisCny">持仓成本 (¥)</option>
                  <option value="name">{platformFilter === 'all' ? '平台名称' : '标的名称'}</option>
                </select>
                <button
                  type="button"
                  onClick={() => setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                  title={sortDir === 'desc' ? '当前降序，点击切换升序' : '当前升序，点击切换降序'}
                  className="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-0.5 hover:bg-white text-slate-600 cursor-pointer"
                >
                  {sortDir === 'desc' ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />}
                  <span className="text-[10px]">{sortDir === 'desc' ? '降序' : '升序'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenRollback && (
              <button
                type="button"
                onClick={onOpenRollback}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-medium text-amber-800 cursor-pointer"
                title="回退最近误操作或撤销历史交易流水"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>回退操作</span>
                {undoCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-amber-200/80 text-amber-900 text-[10px] font-semibold">
                    {undoCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenManualUpdate('prices')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-xs font-medium text-purple-700 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>手动更新净值/行情</span>
            </button>
            <button
              type="button"
              onClick={() => setCfOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 text-xs font-medium text-sky-700 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>记一笔出入金</span>
            </button>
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
          {PLATFORM_ORDER.filter(
            (p) => p !== 'other' || platformFilter === 'other' || platformSummaries.some((row) => row.platform === 'other')
          ).map((p) => (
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
          <button
            type="button"
            onClick={() => setPlatformFilter('cash')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
              platformFilter === 'cash'
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            现金
          </button>
          <button
            type="button"
            onClick={() => setPlatformFilter('provident')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
              platformFilter === 'provident'
                ? 'bg-cyan-600 text-white'
                : 'bg-cyan-50 text-cyan-700 hover:bg-cyan-100'
            }`}
          >
            公积金
          </button>
          <button
            type="button"
            onClick={() => setPlatformFilter('receivable')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
              platformFilter === 'receivable'
                ? 'bg-amber-600 text-white'
                : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
            }`}
          >
            债权/借出
          </button>
          <button
            type="button"
            onClick={() => setPlatformFilter('closed')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
              platformFilter === 'closed'
                ? 'bg-violet-600 text-white'
                : 'bg-violet-50 text-violet-700 hover:bg-violet-100'
            }`}
          >
            已清仓 ({reviewSummary.closedItems.length})
          </button>
        </div>
      </div>

      {platformFilter === 'all' && (
      <div className="rounded-2xl bg-white border border-slate-200/80 overflow-hidden shadow-xs">
        <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            按平台汇总总投资数据（不含现金、公积金与对外债权）；点击任意平台行可展开查看该平台下的产品明细
            {navWindow.isWeekend
              ? ` · 周末显示周五 (${displayDateShort}) 净值与盈亏`
              : navWindow.isEveningOfficialMode
                ? ` · 18:00后显示当日 (${expectedNavShort}) 净值，未出显示 --`
                : ''}
          </span>
          <span className="font-medium text-slate-700">
            共 {platformGrandTotal.platformCount} 个平台 · {platformGrandTotal.holdingCount} 只在持标的
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className={`inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'name' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>投资平台</span>
                    {sortBy === 'name' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('costBasisCny')}
                    className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'costBasisCny' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>在持成本 (CNY)</span>
                    {sortBy === 'costBasisCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('marketValueCny')}
                    className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'marketValueCny' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>当前市值 (CNY) / 占比</span>
                    {sortBy === 'marketValueCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <div className="inline-flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => toggleSort('dailyPnlCny')}
                      className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${sortBy === 'dailyPnlCny' ? 'text-slate-900 font-semibold' : ''}`}
                    >
                      <span>{dailyHeaderLabel}</span>
                      {sortBy === 'dailyPnlCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                    </button>
                    <span className="text-slate-300">/</span>
                    <button
                      type="button"
                      onClick={() => toggleSort('changePct')}
                      title="按平台今日涨跌幅排序"
                      className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${sortBy === 'changePct' ? 'text-slate-900 font-semibold' : ''}`}
                    >
                      <span>%</span>
                      {sortBy === 'changePct' && (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                    </button>
                  </div>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <div className="inline-flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => toggleSort('totalPnlCny')}
                      className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${sortBy === 'totalPnlCny' ? 'text-slate-900 font-semibold' : ''}`}
                    >
                      <span>累计盈亏</span>
                      {sortBy === 'totalPnlCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                    </button>
                    <span className="text-slate-300">/</span>
                    <button
                      type="button"
                      onClick={() => toggleSort('totalPnlPct')}
                      title="按平台累计收益率排序"
                      className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${sortBy === 'totalPnlPct' ? 'text-slate-900 font-semibold' : ''}`}
                    >
                      <span>%</span>
                      {sortBy === 'totalPnlPct' && (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                    </button>
                  </div>
                </th>
                <th className="py-3 px-4 text-right font-medium">明细</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {platformSummaries.map((row) => (
                <tr
                  key={row.platform}
                  onClick={() => setPlatformFilter(row.platform)}
                  className="hover:bg-slate-50/80 transition cursor-pointer group"
                >
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: row.color }}
                      />
                      <span className="font-semibold text-slate-900 text-sm">{row.label}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                        {row.holdingCount} 只在持
                      </span>
                      {row.closedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700">
                          含 {row.closedCount} 只已清仓
                        </span>
                      )}
                      {row.owners.map((ow) => (
                        <span key={ow} className="px-1.5 py-0.5 rounded bg-slate-100/80 text-slate-500">
                          {ownerLabel(ow)}
                        </span>
                      ))}
                    </div>
                  </td>

                  <td className="py-3.5 px-3 text-right whitespace-nowrap">
                    <div className="font-medium text-slate-800">
                      {formatMoney(row.costBasisCny, 'CNY', { hide })}
                    </div>
                    {row.totalInvestedCostCny > row.costBasisCny + 1 && (
                      <div className="text-[11px] text-slate-400">
                        含清仓投入 {formatMoney(row.totalInvestedCostCny, 'CNY', { hide, compact: true })}
                      </div>
                    )}
                  </td>

                  <td className="py-3.5 px-3 text-right whitespace-nowrap">
                    <div className="font-semibold text-slate-900">
                      {formatMoney(row.marketValueCny, 'CNY', { hide })}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      占投资 {row.weightPct.toFixed(1)}%
                    </div>
                  </td>

                  <td className="py-3.5 px-3 text-right whitespace-nowrap">
                    {row.allNavPending ? (
                      <>
                        <div className="font-medium text-slate-400">--</div>
                        <div className="text-[11px] text-amber-600">待出 {expectedNavShort} 净值</div>
                      </>
                    ) : (
                      <>
                        <div className={`font-medium ${pnlColorClass(row.dailyPnlCny, scheme)}`}>
                          {formatMoney(row.dailyPnlCny, 'CNY', { signed: true, hide })}
                        </div>
                        <div className={`text-[11px] ${pnlColorClass(row.dailyPnlPct, scheme)}`}>
                          {formatPct(row.dailyPnlPct)}
                          {row.pendingNavCount > 0 && (
                            <span className="ml-1 text-amber-600">({row.pendingNavCount}只待出)</span>
                          )}
                        </div>
                      </>
                    )}
                  </td>

                  <td className="py-3.5 px-3 text-right whitespace-nowrap">
                    <div className={`font-semibold ${pnlColorClass(row.totalPnlCny, scheme)}`}>
                      {formatMoney(row.totalPnlCny, 'CNY', { signed: true, hide })}
                    </div>
                    <div className={`text-[11px] ${pnlColorClass(row.totalPnlPct, scheme)}`}>
                      {formatPct(row.totalPnlPct)}
                      {Math.abs(row.realizedPnlCny) > 0.01 && (
                        <span className="ml-1 text-slate-400">
                          (含落袋 {formatMoney(row.realizedPnlCny, 'CNY', { signed: true, hide, compact: true })})
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPlatformFilter(row.platform);
                      }}
                      className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg bg-slate-100 group-hover:bg-slate-900 group-hover:text-white text-slate-600 text-[11px] font-medium transition cursor-pointer"
                    >
                      <span>看产品</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {platformSummaries.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    当前筛选条件下暂无投资平台数据（现金、公积金与对外债权请在上方或对应标签页查看）
                  </td>
                </tr>
              )}
            </tbody>
            {platformSummaries.length > 0 && (
              <tfoot className="bg-slate-50/90 border-t border-slate-200 font-semibold text-slate-900">
                <tr>
                  <td className="py-3 px-4">
                    <div>合计（纯投资，不含现金、公积金与债权）</div>
                    <div className="text-[11px] font-normal text-slate-500">
                      {platformGrandTotal.platformCount} 个平台 · {platformGrandTotal.holdingCount} 只在持
                      {platformGrandTotal.closedCount > 0 ? ` · ${platformGrandTotal.closedCount} 只已清仓` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <div>{formatMoney(platformGrandTotal.costBasisCny, 'CNY', { hide })}</div>
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <div>{formatMoney(platformGrandTotal.marketValueCny, 'CNY', { hide })}</div>
                    <div className="text-[11px] font-normal text-slate-400">100.0%</div>
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    {platformGrandTotal.allNavPending ? (
                      <>
                        <div className="text-slate-400">--</div>
                        <div className="text-[11px] font-normal text-amber-600">
                          待出 {expectedNavShort} 净值
                        </div>
                      </>
                    ) : (
                      <>
                        <div className={pnlColorClass(platformGrandTotal.dailyPnlCny, scheme)}>
                          {formatMoney(platformGrandTotal.dailyPnlCny, 'CNY', { signed: true, hide })}
                        </div>
                        <div className={`text-[11px] font-normal ${pnlColorClass(platformGrandTotal.dailyPnlPct, scheme)}`}>
                          {formatPct(platformGrandTotal.dailyPnlPct)}
                          {platformGrandTotal.pendingNavCount > 0 && (
                            <span className="ml-1 text-amber-600">
                              ({platformGrandTotal.pendingNavCount}只待出)
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <div className={pnlColorClass(platformGrandTotal.totalPnlCny, scheme)}>
                      {formatMoney(platformGrandTotal.totalPnlCny, 'CNY', { signed: true, hide })}
                    </div>
                    <div className={`text-[11px] font-normal ${pnlColorClass(platformGrandTotal.totalPnlPct, scheme)}`}>
                      {formatPct(platformGrandTotal.totalPnlPct)}
                    </div>
                  </td>
                  <td className="py-3 px-4" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      )}

      {platformFilter !== 'closed' && platformFilter !== 'all' && (
      <div className="rounded-2xl bg-white border border-slate-200/80 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className={`inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'name' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>标的 / 平台</span>
                    {sortBy === 'name' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('changePct')}
                    title="按今日涨跌幅排序"
                    className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'changePct' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>最新价 / 涨跌%</span>
                    {sortBy === 'changePct' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('costBasisCny')}
                    title="按持仓成本排序"
                    className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'costBasisCny' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>持仓 / 成本</span>
                    {sortBy === 'costBasisCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('marketValueCny')}
                    className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'marketValueCny' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>市值 (CNY)</span>
                    {sortBy === 'marketValueCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('dailyPnlCny')}
                    className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 cursor-pointer ${sortBy === 'dailyPnlCny' ? 'text-slate-900 font-semibold' : ''}`}
                  >
                    <span>{dailyHeaderLabel}</span>
                    {sortBy === 'dailyPnlCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-medium">
                  <div className="inline-flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleSort('totalPnlCny')}
                      className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${sortBy === 'totalPnlCny' ? 'text-slate-900 font-semibold' : ''}`}
                    >
                      <span>累计盈亏</span>
                      {sortBy === 'totalPnlCny' ? (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                    </button>
                    <span className="text-slate-300">/</span>
                    <button
                      type="button"
                      onClick={() => toggleSort('totalPnlPct')}
                      title="按累计收益率排序"
                      className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${sortBy === 'totalPnlPct' ? 'text-slate-900 font-semibold' : ''}`}
                    >
                      <span>%</span>
                      {sortBy === 'totalPnlPct' && (sortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                    </button>
                  </div>
                </th>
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
                        {isReceivableHolding(h) ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                            对外债权/借出
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            {UNDERLYING_META[h.underlying_class].label}
                          </span>
                        )}
                      </div>
                    </td>

                    <td
                      className="py-3 px-3 text-right whitespace-nowrap"
                      title={
                        h.isNavPending
                          ? `待出 ${h.expectedNavDate || navWindow.expectedNavDate} 官方净值 ｜ 最近已知净值：${h.livePrice.toFixed(h.livePrice < 10 ? 4 : 2)}${h.quoteNavDate ? ` (${h.quoteNavDate})` : ''} ｜ 来源：${h.quoteSource}`
                          : `价格来源：${h.quoteSource}${h.quoteNavDate ? ` ｜ 净值日期：${h.quoteNavDate}` : ''}${h.quoteUpdatedAt ? ` ｜ 更新：${h.quoteUpdatedAt.slice(0, 16).replace('T', ' ')}` : ''}`
                      }
                    >
                      {h.isNavPending ? (
                        <>
                          <div className="font-medium text-slate-400">--</div>
                          <div className="text-[11px] text-amber-600">
                            待出 {(h.expectedNavDate || navWindow.expectedNavDate).slice(5) || expectedNavShort} 净值
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="font-medium text-slate-900">
                            {h.currency === 'USD' ? '$' : h.currency === 'HKD' ? 'HK$' : '¥'}
                            {h.livePrice.toFixed(h.livePrice < 10 ? 4 : 2)}
                          </div>
                          <div className={`text-[11px] ${pnlColorClass(h.changePct, scheme)}`}>
                            {h.market === 'PRIVATE_FUND' && ['manual', 'manual_nav', 'cost'].includes(h.quoteSource) ? (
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
                                {h.quoteNavDate && !h.isEstimated && (
                                  <span className="ml-1 text-[10px] text-slate-400">
                                    {h.quoteNavDate.slice(5)}
                                  </span>
                                )}
                                {!isReceivableHolding(h) &&
                                  !isProvidentFundHolding(h) &&
                                  h.market !== 'CASH' &&
                                  (h.quoteSource === 'cost' || h.quoteSource === 'manual') && (
                                    <span className="ml-1 text-[10px] px-1 py-0.2 rounded bg-amber-100 text-amber-700">
                                      {h.quoteSource === 'cost' ? '成本兜底' : '手动价'}
                                    </span>
                                  )}
                              </>
                            )}
                          </div>
                        </>
                      )}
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

                    <td
                      className={`py-3 px-3 text-right whitespace-nowrap font-medium ${
                        h.isNavPending || (h.market === 'PRIVATE_FUND' && Math.abs(h.dailyPnlCny) < 1e-6)
                          ? 'text-slate-400'
                          : pnlColorClass(h.dailyPnlCny, scheme)
                      }`}
                    >
                      {h.isNavPending || (h.market === 'PRIVATE_FUND' && Math.abs(h.dailyPnlCny) < 1e-6)
                        ? '--'
                        : formatMoney(h.dailyPnlCny, 'CNY', { signed: true, hide })}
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
                            setTxSyncCashPool(true);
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
                          title={
                            isReceivableHolding(h)
                              ? '编辑债权 / 记录还款'
                              : isProvidentFundHolding(h)
                                ? '更新公积金余额'
                                : '编辑持仓'
                          }
                          onClick={() =>
                            isReceivableHolding(h)
                              ? openReceivableModal(h.owner, h)
                              : isProvidentFundHolding(h)
                                ? openProvidentModal(h.owner === 'partner' ? 'partner' : 'me', h)
                                : openEdit(h)
                          }
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {h.market !== 'CASH' && !isReceivableHolding(h) && !isProvidentFundHolding(h) && (
                          <button
                            type="button"
                            title="一键清仓归档（保留历史收益与复盘记录）"
                            onClick={() => {
                              setTxHolding(h);
                              setTxSyncCashPool(true);
                              setTxForm({
                                tx_type: 'sell',
                                tx_date: new Date().toISOString().slice(0, 10),
                                shares: String(h.shares),
                                price: String(h.livePrice),
                                fee: '0',
                                thesis: '清仓归档',
                              });
                            }}
                            className="p-1.5 rounded-lg hover:bg-violet-50 text-violet-600 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          title="彻底删除（仅用于误录，会清除该标的历史交易记录）"
                          onClick={() => {
                            if (
                              window.confirm(
                                `确定彻底删除 ${h.name} (${h.symbol}) 吗？\n\n⚠️ 注意：彻底删除会同时抹除该标的的历史交易与已实现盈亏！\n如果只是卖完清仓，请取消并点击紫色「一键清仓归档」图标，即可永久计入收益率与投资复盘。`
                              )
                            ) {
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
      )}

      {(platformFilter === 'closed' || platformFilter === 'all' || closedProducts.length > 0) && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Archive className="w-4 h-4 text-violet-600" />
                <span>已清仓历史产品 ({closedProducts.length})</span>
                {closedProducts.length > 0 && (
                  <span className={`text-xs font-semibold ${pnlColorClass(reviewSummary.stats.closedRealizedPnlCny, scheme)}`}>
                    累计落袋 {formatMoney(reviewSummary.stats.closedRealizedPnlCny, 'CNY', { signed: true, hide })}
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                所有已清仓产品均永久计入组合累计收益率、平台盈亏与「投资复盘」页，不再因清仓消失。
              </p>
            </div>
            {onRecordClosedHolding && (
              <button
                type="button"
                onClick={() => {
                  setClosedForm({
                    owner: scope === 'all' ? 'me' : scope,
                    platform: 'schwab',
                    symbol: '',
                    name: '',
                    market: 'US_STOCK',
                    underlying_class: 'US_EQUITY',
                    currency: 'USD',
                    shares: '',
                    avg_cost: '',
                    sell_price: '',
                    fee: '0',
                    close_date: new Date().toISOString().slice(0, 10),
                    realized_pnl_override: '',
                    thesis: '',
                  });
                  setClosedModalOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>补录已清仓产品</span>
              </button>
            )}
          </div>

          {closedProducts.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-y border-slate-200/80">
                  <tr>
                    <th className="py-2.5 px-3 text-left font-medium">标的 / 平台</th>
                    <th className="py-2.5 px-3 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleClosedSort('lastTxDate')}
                        className={`inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ${closedSortBy === 'lastTxDate' ? 'text-slate-900 font-semibold' : ''}`}
                      >
                        <span>清仓日期</span>
                        {closedSortBy === 'lastTxDate' ? (closedSortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right font-medium">卖出份额 / 成本均价</th>
                    <th className="py-2.5 px-3 text-right font-medium">卖出均价</th>
                    <th className="py-2.5 px-3 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleClosedSort('investedCostCny')}
                        className={`inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ${closedSortBy === 'investedCostCny' ? 'text-slate-900 font-semibold' : ''}`}
                      >
                        <span>累计投入本金</span>
                        {closedSortBy === 'investedCostCny' ? (closedSortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right font-medium">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleClosedSort('totalPnlCny')}
                          className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${closedSortBy === 'totalPnlCny' ? 'text-slate-900 font-semibold' : ''}`}
                        >
                          <span>已落袋盈亏</span>
                          {closedSortBy === 'totalPnlCny' ? (closedSortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                        </button>
                        <span className="text-slate-300">/</span>
                        <button
                          type="button"
                          onClick={() => toggleClosedSort('returnPct')}
                          className={`inline-flex items-center gap-0.5 hover:text-slate-900 cursor-pointer ${closedSortBy === 'returnPct' ? 'text-slate-900 font-semibold' : ''}`}
                        >
                          <span>%</span>
                          {closedSortBy === 'returnPct' && (closedSortDir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                        </button>
                      </div>
                    </th>
                    <th className="py-2.5 px-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {closedProducts.map((item) => {
                    const pMeta = PLATFORM_META[item.platform] || PLATFORM_META.other;
                    return (
                      <tr key={item.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-800">{item.name}</span>
                            <span className="font-mono text-[11px] text-slate-400">{item.symbol}</span>
                            <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 text-[10px] font-medium">已清仓</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span className="px-1.5 py-0.5 rounded text-white font-medium text-[10px]" style={{ backgroundColor: pMeta.color }}>
                              {pMeta.short}
                            </span>
                            <span>{ownerLabel(item.owner)}</span>
                            <span>· {item.sellCount} 笔卖出</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">{item.lastTxDate || '—'}</td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          <div>{item.soldShares > 0 ? item.soldShares.toLocaleString('zh-CN', { maximumFractionDigits: 4 }) : '—'}</div>
                          <div className="text-[11px] text-slate-400">
                            均价 {item.avgCost > 0 ? item.avgCost.toFixed(4).replace(/\.?0+$/, '') : '—'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-medium text-slate-700">
                          {item.avgSellPrice > 0 ? item.avgSellPrice.toFixed(4).replace(/\.?0+$/, '') : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700">
                          {formatMoney(item.investedCostCny, 'CNY', { hide })}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className={`font-semibold ${pnlColorClass(item.totalPnlCny, scheme)}`}>
                            {formatMoney(item.totalPnlCny, 'CNY', { signed: true, hide })}
                          </div>
                          <div className={`text-[11px] ${pnlColorClass(item.returnPct, scheme)}`}>
                            {formatPct(item.returnPct)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenSymbolNotes(item.symbol, item.name)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-medium cursor-pointer"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>复盘</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-3">
              暂无已清仓产品。当你在上方点击「一键清仓归档」或通过「卖出」将份额减为 0，或点击右上角「补录已清仓产品」后，都会归档展示在这里并自动计入收益率。
            </div>
          )}
        </div>
      )}

      <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">外部出入金记录（用于保持收益曲线连续）</h3>
            <p className="text-[11px] text-slate-500">
              账户内换股、止盈买别的基金、跨平台倒腾无需记录；仅当发工资转入新资金或提现消费时登记一笔，收益曲线即按基金净值法自动消除资金进出干扰。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCfOpen(true)}
            className="text-xs font-medium text-sky-600 hover:text-sky-700 cursor-pointer"
          >
            + 登记外部出入金
          </button>
        </div>

        {cashFlows.length > 0 ? (
          <div className="divide-y divide-slate-100 text-xs">
            {cashFlows.slice(0, 10).map((cf) => {
              const isDeposit = cf.flow_type === 'deposit';
              const pMeta = PLATFORM_META[cf.platform] || PLATFORM_META.other;
              return (
                <div key={cf.id} className="py-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    {isDeposit ? (
                      <ArrowDownCircle className="w-4 h-4 text-sky-600 shrink-0" />
                    ) : (
                      <ArrowUpCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span className="font-mono text-slate-500">{cf.flow_date}</span>
                    <span className={`px-1.5 py-0.5 rounded font-medium ${isDeposit ? 'bg-sky-50 text-sky-700' : 'bg-amber-50 text-amber-700'}`}>
                      {isDeposit ? '外部转入' : '提现出金'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                      {ownerLabel(cf.owner)}
                    </span>
                    <span className="text-slate-500">{pMeta.short}</span>
                    {cf.note && <span className="text-slate-400 truncate max-w-[200px]">· {cf.note}</span>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold text-slate-900">
                      {isDeposit ? '+' : '-'}
                      {formatMoney(cf.amount_cny, 'CNY', { hide })}
                      {cf.currency !== 'CNY' && !hide && (
                        <span className="ml-1 text-[11px] font-normal text-slate-400">
                          ({formatMoney(cf.amount, cf.currency)})
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      title="删除出入金记录"
                      onClick={() => {
                        if (window.confirm('确定删除这条出入金记录吗？')) {
                          void onDeleteCashFlow(cf.id);
                        }
                      }}
                      className="p-1 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-xs text-slate-400 py-2">
            暂无外部出入金记录。日常内部调仓直接改持仓或点每行右侧「记一笔买卖」即可，收益会自动连贯累计。
          </div>
        )}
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
                    const nextCur = MARKET_META[m].defaultCurrency;
                    setForm({
                      ...form,
                      market: m,
                      currency: nextCur,
                      underlying_class: MARKET_META[m].defaultUnderlying,
                      symbol: m === 'CASH' && !form.symbol ? `CASH_${nextCur}` : form.symbol,
                      name: m === 'CASH' && !form.name ? `现金 (${nextCur})` : form.name,
                      avg_cost: m === 'CASH' && !form.avg_cost ? '1' : form.avg_cost,
                      manual_price: m === 'CASH' && !form.manual_price ? '1' : form.manual_price,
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
                  onChange={(e) => {
                    const nextSymbol = e.target.value;
                    const prevSymUpper = form.symbol.trim().toUpperCase();
                    const prevQsymUpper = form.quote_symbol.trim().toUpperCase();
                    const shouldFollow = !prevQsymUpper || prevQsymUpper === prevSymUpper;
                    setForm({
                      ...form,
                      symbol: nextSymbol,
                      quote_symbol: shouldFollow ? '' : form.quote_symbol,
                    });
                  }}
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
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-slate-600 font-medium">
                    行情同步代码（选填，留空则跟随代码）
                  </label>
                  {form.quote_symbol.trim() &&
                    form.quote_symbol.trim().toUpperCase() !== form.symbol.trim().toUpperCase() && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, quote_symbol: '' })}
                        className="text-[11px] text-amber-700 hover:underline cursor-pointer"
                      >
                        清空并跟随代码 ({form.symbol.trim().toUpperCase() || '-'})
                      </button>
                    )}
                </div>
                <input
                  value={form.quote_symbol}
                  onChange={(e) => setForm({ ...form, quote_symbol: e.target.value })}
                  placeholder={`留空则自动使用 ${form.symbol.trim().toUpperCase() || '上方代码'} 同步行情`}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                />
                {form.quote_symbol.trim() &&
                  form.quote_symbol.trim().toUpperCase() !== form.symbol.trim().toUpperCase() && (
                    <div className="mt-1 text-[11px] text-amber-700">
                      注意：当前行情同步代码（{form.quote_symbol.trim().toUpperCase()}）与持仓代码不同；如果刚改过代码，请点右上角「清空并跟随代码」，避免继续拉取旧代码净值。
                    </div>
                  )}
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

              {(() => {
                const candidate = {
                  symbol: form.symbol,
                  tags: form.tags.split(/[,，\s]+/).filter(Boolean),
                  market: form.market,
                  underlying_class: form.underlying_class,
                  owner: form.owner,
                  platform: form.platform,
                };
                if (!isInvestmentHolding(candidate)) return null;
                const nextCostNative = (Number(form.shares) || 0) * (Number(form.avg_cost) || 0);
                const deductNative = form.id ? Math.max(0, nextCostNative - editInitialCostNative) : nextCostNative;
                if (form.id && deductNative <= 0) return null;
                const poolOwner = resolveInvestmentCashPoolOwner(candidate);
                const poolName = ownerLabel(poolOwner);
                const poolAvailCny = getCashPoolBalanceCny(poolOwner);
                const deductCny = deductNative * getFxToCny(form.currency, fxMap);
                const isUs = isUsInvestmentHolding(candidate);
                return (
                  <div className="sm:col-span-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-2.5 space-y-1">
                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={formDeductCash}
                        onChange={(e) => setFormDeductCash(e.target.checked)}
                      />
                      <span className="text-[11px] text-slate-700 leading-relaxed">
                        <span className="font-semibold text-slate-900">
                          {form.id ? '同时从现金池扣除本次新增投入差额' : '同时从现金池扣除本次投资金额'}
                        </span>
                        （目标：
                        <span className="font-semibold text-emerald-700">{poolName}现金池</span>
                        {isUs ? ' · 美股自动扣共同账户' : ' · 非美股自动扣个人现金'}）
                      </span>
                    </label>
                    <div className="pl-5 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        预计扣除：{formatMoney(deductNative, form.currency, { hide })}
                        {form.currency !== 'CNY' && deductCny > 0 ? ` (≈ ${formatMoney(deductCny, 'CNY', { hide })})` : ''}
                      </span>
                      <span className={deductCny > poolAvailCny ? 'text-amber-700 font-medium' : 'text-slate-500'}>
                        {poolName}当前现金：{formatMoney(poolAvailCny, 'CNY', { hide })}
                        {deductCny > poolAvailCny ? '（余额不足将扣至 ¥0）' : ''}
                      </span>
                    </div>
                  </div>
                );
              })()}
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
                    onChange={(e) => {
                      const nextType = e.target.value as 'buy' | 'sell' | 'dividend' | 'adjust';
                      setTxForm({ ...txForm, tx_type: nextType });
                      setTxSyncCashPool(nextType === 'buy' || nextType === 'sell');
                    }}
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
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-600">数量/份额</label>
                    {txForm.tx_type === 'sell' && txHolding.shares > 0 && (
                      <button
                        type="button"
                        onClick={() => setTxForm({ ...txForm, shares: String(txHolding.shares) })}
                        className="text-[10px] text-violet-600 hover:underline font-medium cursor-pointer"
                      >
                        全部清仓
                      </button>
                    )}
                  </div>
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
              {(txForm.tx_type === 'sell' || txForm.tx_type === 'dividend') && Number(txForm.shares) > 0 && Number(txForm.price) > 0 && (
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600">
                  {txForm.tx_type === 'sell' ? (
                    <>
                      预计永久计入「已落袋收益」：
                      <span className="font-semibold text-slate-900 ml-1">
                        {formatMoney(
                          ((Number(txForm.price) - txHolding.avg_cost) *
                            Math.min(txHolding.shares, Number(txForm.shares)) -
                            (Number(txForm.fee) || 0)) *
                            txHolding.fxRateToCny,
                          'CNY',
                          { signed: true, hide }
                        )}
                      </span>
                      （即使全部清仓，累计收益与曲线也不会归零）
                    </>
                  ) : (
                    <>
                      预计永久计入「已落袋分红」：
                      <span className="font-semibold text-slate-900 ml-1">
                        {formatMoney(
                          (Number(txForm.shares) * Number(txForm.price) - (Number(txForm.fee) || 0)) *
                            txHolding.fxRateToCny,
                          'CNY',
                          { signed: true, hide }
                        )}
                      </span>
                    </>
                  )}
                </div>
              )}
              {isInvestmentHolding(txHolding) && (txForm.tx_type === 'buy' || txForm.tx_type === 'sell') && (() => {
                const poolOwner = resolveInvestmentCashPoolOwner(txHolding);
                const poolName = ownerLabel(poolOwner);
                const poolAvailCny = getCashPoolBalanceCny(poolOwner);
                const isUs = isUsInvestmentHolding(txHolding);
                const sh = Number(txForm.shares) || 0;
                const px = Number(txForm.price) || 0;
                const fee = Number(txForm.fee) || 0;
                const rawNative = txForm.tx_type === 'buy' ? sh * px + fee : Math.max(0, sh * px - fee);
                const rawCny = rawNative * txHolding.fxRateToCny;
                return (
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5 space-y-1">
                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={txSyncCashPool}
                        onChange={(e) => setTxSyncCashPool(e.target.checked)}
                      />
                      <span className="text-[11px] text-slate-700 leading-relaxed">
                        {txForm.tx_type === 'buy' ? (
                          <>
                            <span className="font-semibold text-slate-900">同步从现金池扣除本次买入金额</span>
                            （<span className="font-semibold text-emerald-700">{poolName}现金池</span>
                            {isUs ? ' · 美股扣共同账户' : ' · 扣个人现金'}）
                          </>
                        ) : (
                          <>
                            <span className="font-semibold text-slate-900">同时将本次卖出回款入账现金池</span>
                            （<span className="font-semibold text-emerald-700">{poolName}现金池</span>）
                          </>
                        )}
                      </span>
                    </label>
                    <div className="pl-5 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {txForm.tx_type === 'buy' ? '预计扣除：' : '预计回款：'}
                        {formatMoney(rawNative, txHolding.currency, { hide })}
                        {txHolding.currency !== 'CNY' && rawCny > 0 ? ` (≈ ${formatMoney(rawCny, 'CNY', { hide })})` : ''}
                      </span>
                      <span className={txForm.tx_type === 'buy' && rawCny > poolAvailCny ? 'text-amber-700 font-medium' : 'text-slate-500'}>
                        {poolName}当前现金：{formatMoney(poolAvailCny, 'CNY', { hide })}
                        {txForm.tx_type === 'buy' && rawCny > poolAvailCny ? '（不足将扣至 ¥0）' : ''}
                      </span>
                    </div>
                  </div>
                );
              })()}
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

      {cfOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form onSubmit={handleSubmitCashFlow} className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">登记外部出入金</h3>
                <p className="text-[11px] text-slate-500">基金净值法自动按当日净值增减份额，收益曲线不跳变</p>
              </div>
              <button type="button" onClick={() => setCfOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="rounded-xl bg-sky-50 border border-sky-100 px-3 py-2 text-[11px] text-sky-800 leading-relaxed">
                提示：卖掉 A 股去买美股、或支付宝赎回转去京东买黄金属于<b>内部调仓</b>，不需要记这里；只有银行卡新转入投资资金或提现消费时才记一笔。
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">资金方向</label>
                  <select
                    value={cfForm.flow_type}
                    onChange={(e) => setCfForm({ ...cfForm, flow_type: e.target.value as 'deposit' | 'withdraw' })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="deposit">外部转入新资金 (+)</option>
                    <option value="withdraw">提现转出消费 (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">发生日期</label>
                  <input
                    type="date"
                    required
                    value={cfForm.flow_date}
                    onChange={(e) => setCfForm({ ...cfForm, flow_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">归属人</label>
                  <select
                    value={cfForm.owner}
                    onChange={(e) => setCfForm({ ...cfForm, owner: e.target.value as OwnerKey })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="me">{settings.me_label}</option>
                    <option value="partner">{settings.partner_label}</option>
                    <option value="joint">{settings.joint_label}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">对应平台</label>
                  <select
                    value={cfForm.platform}
                    onChange={(e) => {
                      const p = e.target.value as PlatformKey;
                      setCfForm({ ...cfForm, platform: p, currency: PLATFORM_META[p].defaultCurrency });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    {PLATFORM_ORDER.map((k) => (
                      <option key={k} value={k}>
                        {PLATFORM_META[k].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">金额</label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    placeholder="如 10000"
                    value={cfForm.amount}
                    onChange={(e) => setCfForm({ ...cfForm, amount: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">币种</label>
                  <select
                    value={cfForm.currency}
                    onChange={(e) => setCfForm({ ...cfForm, currency: e.target.value as CurrencyCode })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="CNY">CNY (人民币)</option>
                    <option value="USD">USD (美元)</option>
                    <option value="HKD">HKD (港币)</option>
                  </select>
                </div>
              </div>
              {Number(cfForm.amount) > 0 && cfForm.currency !== 'CNY' && (
                <div className="text-[11px] text-slate-500">
                  按当前汇率折算约：
                  <span className="font-semibold text-slate-800 ml-1">
                    {formatMoney(
                      Number(cfForm.amount) * (fxMap[`${cfForm.currency}_CNY`] || 1),
                      'CNY'
                    )}
                  </span>
                </div>
              )}
              <div>
                <label className="block text-slate-600 mb-1">备注</label>
                <input
                  value={cfForm.note}
                  onChange={(e) => setCfForm({ ...cfForm, note: e.target.value })}
                  placeholder="例如：本月工资定投转入 / 提现旅行"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button type="button" onClick={() => setCfOpen(false)} className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs cursor-pointer">
                取消
              </button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-medium cursor-pointer">
                {saving ? '保存中...' : '确认登记'}
              </button>
            </div>
          </form>
        </div>
      )}

      {cashModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form onSubmit={handleSaveCash} className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  设置现金余额 · {ownerLabel(cashForm.owner)}
                </h3>
                <p className="text-[11px] text-slate-500">支持人民币 / 美元 / 港币现金与券商可用资金，自动折算人民币计入总资产</p>
              </div>
              <button type="button" onClick={() => setCashModalOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">归属人</label>
                  <select
                    value={cashForm.owner}
                    onChange={(e) => setCashForm({ ...cashForm, owner: e.target.value as OwnerKey, id: '' })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="me">{settings.me_label}</option>
                    <option value="partner">{settings.partner_label}</option>
                    <option value="joint">{settings.joint_label}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">存放位置 / 平台</label>
                  <select
                    value={cashForm.platform}
                    onChange={(e) => {
                      const p = e.target.value as PlatformKey;
                      const nextCur = p === 'schwab' ? 'USD' : p === 'hsbc_hk' ? 'HKD' : cashForm.currency;
                      setCashForm({
                        ...cashForm,
                        id: '',
                        platform: p,
                        currency: nextCur,
                        name: p === 'other' ? `现金 (${nextCur})` : `${PLATFORM_META[p].short}现金 (${nextCur})`,
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="other">银行卡活期 / 现金</option>
                    <option value="alipay">支付宝 / 余额宝</option>
                    <option value="chuancai">川财证券可用资金</option>
                    <option value="gtht">国泰海通可用资金</option>
                    <option value="schwab">Schwab 美元现金</option>
                    <option value="hsbc_hk">汇丰香港现金</option>
                    <option value="invesco">景顺货币基金</option>
                    <option value="jd_gold">京东小金库</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">币种</label>
                  <select
                    value={cashForm.currency}
                    onChange={(e) => {
                      const c = e.target.value as CurrencyCode;
                      setCashForm({
                        ...cashForm,
                        id: '',
                        currency: c,
                        name: cashForm.platform === 'other' ? `现金 (${c})` : `${PLATFORM_META[cashForm.platform].short}现金 (${c})`,
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="CNY">CNY (人民币)</option>
                    <option value="USD">USD (美元)</option>
                    <option value="HKD">HKD (港币)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">当前现金余额</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    placeholder="如 20000（填 0 则清空）"
                    value={cashForm.amount}
                    onChange={(e) => setCashForm({ ...cashForm, amount: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>

              {Number(cashForm.amount) > 0 && cashForm.currency !== 'CNY' && (
                <div className="text-[11px] text-slate-500">
                  按当前汇率折算约：
                  <span className="font-semibold text-slate-800 ml-1">
                    {formatMoney(Number(cashForm.amount) * (fxMap[`${cashForm.currency}_CNY`] || 1), 'CNY')}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-slate-600 mb-1 font-medium">账户显示名称</label>
                <input
                  value={cashForm.name}
                  onChange={(e) => setCashForm({ ...cashForm, name: e.target.value })}
                  placeholder="例如：招商活期现金 / 余额宝"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">备注（选填）</label>
                <input
                  value={cashForm.note}
                  onChange={(e) => setCashForm({ ...cashForm, note: e.target.value })}
                  placeholder="例如：备用金 / 待加仓弹药"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button type="button" onClick={() => setCashModalOpen(false)} className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs cursor-pointer">
                取消
              </button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer">
                {saving ? '保存中...' : '保存现金余额'}
              </button>
            </div>
          </form>
        </div>
      )}

      {providentModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProvident}
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-cyan-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {providentForm.id ? '更新住房公积金余额' : '登记住房公积金'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setProvidentModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">归属人（分别登记）</label>
                  <select
                    value={providentForm.owner}
                    onChange={(e) => {
                      const nextOwner = e.target.value as 'me' | 'partner';
                      const matched = allEnrichedHoldings.find(
                        (h) => h.owner === nextOwner && isProvidentFundHolding(h)
                      );
                      setProvidentAddAmount('');
                      setProvidentForm({
                        id: matched?.id || '',
                        symbol: matched?.symbol || `HPF_${nextOwner.toUpperCase()}`,
                        owner: nextOwner,
                        name: matched?.name || `${ownerLabel(nextOwner)}的公积金`,
                        amount: matched ? String(matched.shares) : '',
                        note: matched?.notes || '',
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="me">{settings.me_label}</option>
                    <option value="partner">{settings.partner_label}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">账户名称</label>
                  <input
                    required
                    value={providentForm.name}
                    onChange={(e) => setProvidentForm({ ...providentForm, name: e.target.value })}
                    placeholder="如：北京公积金 / 个人公积金"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">当前公积金余额 (CNY)</label>
                <input
                  required
                  type="number"
                  step="any"
                  min="0"
                  value={providentForm.amount}
                  onChange={(e) => setProvidentForm({ ...providentForm, amount: e.target.value })}
                  placeholder="例如：85000（填 0 将归零隐藏）"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
                />
              </div>

              {providentForm.id && (
                <div className="rounded-xl bg-cyan-50/70 border border-cyan-200/70 p-3 space-y-2">
                  <div className="text-[11px] font-medium text-cyan-800">
                    快捷累加本月缴存（自动加到上方余额）
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={providentAddAmount}
                      onChange={(e) => setProvidentAddAmount(e.target.value)}
                      placeholder="输入本月双边缴存金额"
                      className="flex-1 rounded-lg border border-cyan-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const add = Number(providentAddAmount);
                        const cur = Number(providentForm.amount) || 0;
                        if (!Number.isFinite(add) || add <= 0) return;
                        const next = Number((cur + add).toFixed(2));
                        setProvidentForm({ ...providentForm, amount: String(next) });
                        setProvidentAddAmount('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-[11px] font-medium cursor-pointer shrink-0"
                    >
                      + 累加到余额
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-slate-600 mb-1 font-medium">备注（可选，如月缴存额 / 缴存城市）</label>
                <input
                  value={providentForm.note}
                  onChange={(e) => setProvidentForm({ ...providentForm, note: e.target.value })}
                  placeholder="例如：北京公积金，每月双边缴存 5000 元"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setProvidentModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? '保存中...' : '保存公积金'}
              </button>
            </div>
          </form>
        </div>
      )}

      {receivableModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveReceivable(e)}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HandCoins className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {receivableForm.id ? '更新对外债权 / 记录还款' : '记录一笔对外债权（借出款）'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReceivableModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">债权归属人</label>
                  <select
                    value={receivableForm.owner}
                    onChange={(e) => setReceivableForm({ ...receivableForm, owner: e.target.value as OwnerKey })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="me">{settings.me_label}</option>
                    <option value="partner">{settings.partner_label}</option>
                    <option value="joint">{settings.joint_label}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-medium">币种</label>
                  <select
                    value={receivableForm.currency}
                    onChange={(e) => setReceivableForm({ ...receivableForm, currency: e.target.value as CurrencyCode })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                  >
                    <option value="CNY">CNY (人民币)</option>
                    <option value="USD">USD (美元)</option>
                    <option value="HKD">HKD (港币)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">借款人 / 债权名称</label>
                <input
                  required
                  value={receivableForm.name}
                  onChange={(e) => setReceivableForm({ ...receivableForm, name: e.target.value })}
                  placeholder="例如：借给小明（买房周转）/ 借给表哥"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-medium">当前未还本金金额</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  placeholder="如 20000（填 0 表示已还清归档）"
                  value={receivableForm.amount}
                  onChange={(e) => setReceivableForm({ ...receivableForm, amount: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
                {Number(receivableForm.amount) > 0 && receivableForm.currency !== 'CNY' && (
                  <div className="mt-1 text-[11px] text-slate-500">
                    按当前汇率折算约：
                    <span className="font-semibold text-slate-800 ml-1">
                      {formatMoney(
                        Number(receivableForm.amount) * (fxMap[`${receivableForm.currency}_CNY`] || 1),
                        'CNY'
                      )}
                    </span>
                  </div>
                )}
              </div>

              {receivableForm.id && (
                <div className="rounded-xl bg-amber-50 border border-amber-200/70 p-3 space-y-2">
                  <div className="text-[11px] font-medium text-amber-900">快捷记录对方还款</div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={repayAmount}
                      onChange={(e) => setRepayAmount(e.target.value)}
                      placeholder="输入本次对方已还金额"
                      className="flex-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cur = Number(receivableForm.amount) || 0;
                        const rep = Number(repayAmount);
                        if (!Number.isFinite(rep) || rep <= 0) return;
                        const next = Math.max(0, Number((cur - rep).toFixed(2)));
                        setReceivableForm({ ...receivableForm, amount: String(next) });
                        setRepayAmount('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-800 text-[11px] font-medium cursor-pointer shrink-0"
                    >
                      扣减未还本金
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-slate-600 mb-1 font-medium">备注（借款日期 / 约定还款时间 / 利息等）</label>
                <input
                  value={receivableForm.note}
                  onChange={(e) => setReceivableForm({ ...receivableForm, note: e.target.value })}
                  placeholder="例如：2026-12 借出｜约定明年6月归还｜无息"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
              {receivableForm.id ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={(e) => {
                    if (window.confirm(`确认「${receivableForm.name}」已全部还清并结清归零吗？`)) {
                      void handleSaveReceivable(e, 0);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-medium cursor-pointer"
                >
                  已全部还清
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReceivableModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer"
                >
                  {saving ? '保存中...' : '保存债权记录'}
                </button>
              </div>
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

      {closedModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form onSubmit={handleSubmitClosedHolding} className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">补录已清仓历史产品</h3>
                <p className="text-[11px] text-slate-500">计入累计总收益率、平台盈亏与「投资复盘」，不会虚增当前持仓市值</p>
              </div>
              <button type="button" onClick={() => setClosedModalOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">平台 / 券商</label>
                <select
                  value={closedForm.platform}
                  onChange={(e) => {
                    const plat = e.target.value as PlatformKey;
                    const meta = PLATFORM_META[plat];
                    const mMeta = MARKET_META[meta.defaultMarket];
                    setClosedForm({
                      ...closedForm,
                      platform: plat,
                      market: meta.defaultMarket,
                      currency: meta.defaultCurrency,
                      underlying_class: mMeta.defaultUnderlying,
                    });
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  {PLATFORM_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {PLATFORM_META[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">归属人</label>
                <select
                  value={closedForm.owner}
                  onChange={(e) => setClosedForm({ ...closedForm, owner: e.target.value as OwnerKey })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="me">{settings.me_label}</option>
                  <option value="partner">{settings.partner_label}</option>
                  <option value="joint">{settings.joint_label}</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">代码</label>
                <input
                  required
                  value={closedForm.symbol}
                  onChange={(e) => setClosedForm({ ...closedForm, symbol: e.target.value })}
                  placeholder="例如 NVDS / 510300"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">产品名称</label>
                <input
                  required
                  value={closedForm.name}
                  onChange={(e) => setClosedForm({ ...closedForm, name: e.target.value })}
                  placeholder="例如 做空英伟达ETF"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">币种</label>
                <select
                  value={closedForm.currency}
                  onChange={(e) => setClosedForm({ ...closedForm, currency: e.target.value as CurrencyCode })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white"
                >
                  <option value="CNY">CNY (人民币)</option>
                  <option value="USD">USD (美元)</option>
                  <option value="HKD">HKD (港币)</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">清仓日期</label>
                <input
                  type="date"
                  required
                  value={closedForm.close_date}
                  onChange={(e) => setClosedForm({ ...closedForm, close_date: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">卖出总份额</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={closedForm.shares}
                  onChange={(e) => setClosedForm({ ...closedForm, shares: e.target.value })}
                  placeholder="例如 50"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">买入成本均价 ({closedForm.currency})</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={closedForm.avg_cost}
                  onChange={(e) => setClosedForm({ ...closedForm, avg_cost: e.target.value })}
                  placeholder="例如 27.13"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">卖出成交均价 ({closedForm.currency})</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={closedForm.sell_price}
                  onChange={(e) => setClosedForm({ ...closedForm, sell_price: e.target.value })}
                  placeholder="例如 29.53"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">手动指定已落袋盈亏 CNY (可选)</label>
                <input
                  type="number"
                  step="any"
                  value={closedForm.realized_pnl_override}
                  onChange={(e) => setClosedForm({ ...closedForm, realized_pnl_override: e.target.value })}
                  placeholder="留空则按买卖差价自动换算"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-slate-600 mb-1">清仓复盘 / 操作逻辑</label>
                <input
                  value={closedForm.thesis}
                  onChange={(e) => setClosedForm({ ...closedForm, thesis: e.target.value })}
                  placeholder="例如：达到目标止盈位落袋"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 flex justify-end gap-2 bg-slate-50/70">
              <button
                type="button"
                onClick={() => setClosedModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs text-slate-600 hover:bg-white cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {saving ? '保存中...' : '保存并计入复盘'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
