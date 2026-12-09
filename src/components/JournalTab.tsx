import { useEffect, useMemo, useState, type FormEvent } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  Archive,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Edit3,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Send,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  buildProductReviewSummary,
  formatMoney,
  formatPct,
  pnlColorClass,
  type ProductReviewItem,
} from '../lib/calculations';
import type {
  AppSettings,
  FxRate,
  Holding,
  LocalPreferences,
  MarketQuote,
  JournalNote,
  NoteCategory,
  NoteComment,
  OwnerKey,
  ScopeKey,
  Transaction,
} from '../types';
import { NOTE_CATEGORY_META, PLATFORM_META } from '../types';

interface JournalTabProps {
  notes: JournalNote[];
  comments: NoteComment[];
  holdings: Holding[];
  quotes?: MarketQuote[];
  fxRates?: FxRate[];
  transactions?: Transaction[];
  scope?: ScopeKey;
  prefs?: Pick<LocalPreferences, 'colorScheme' | 'hideAmounts'>;
  settings: AppSettings;
  currentUserRole: 'me' | 'partner';
  currentUserEmail?: string;
  symbolFilter: string | null;
  onClearSymbolFilter: () => void;
  onSaveNote: (note: Omit<JournalNote, 'id' | 'created_at' | 'updated_at'> & { id?: string }) => Promise<JournalNote>;
  onDeleteNote: (id: string) => Promise<void>;
  onAddComment: (payload: { note_id: string; author: 'me' | 'partner'; author_email?: string; content: string }) => Promise<void>;
}

const TEMPLATES: Record<string, { title: string; category: NoteCategory; content: string }> = {
  checklist: {
    title: '买入前检查清单',
    category: 'decision',
    content: [
      '### 1. 为什么是现在买？',
      '- 核心赚钱逻辑是什么？市场现在最担心什么？',
      '',
      '### 2. 最坏情况评估',
      '- 如果跌 20%，我的仓位能不能睡得着觉？',
      '- 是否与已有持仓（比如支付宝 QDII + Schwab 美股）高度重合？',
      '',
      '### 3. 退出与复盘条件',
      '- 逻辑证伪信号：',
      '- 计划复盘日期：',
    ].join('\n'),
  },
  monthly: {
    title: `${new Date().toISOString().slice(0, 7)} 月度投资复盘`,
    category: 'review',
    content: [
      '## 本月收益与仓位变化',
      '- 本月操作次数：',
      '- 贡献最大的标的：',
      '- 拖累最大的标的：',
      '',
      '## 做对了什么 / 犯了什么错',
      '- 做对的纪律：',
      '- 需要改进的情绪或失误：',
      '',
      '## 下月定投 & 学习计划',
      '- 仓位再平衡方向：',
      '- 下月要读的书 / 研究的公司：',
    ].join('\n'),
  },
};

export function JournalTab({
  notes,
  comments,
  holdings,
  quotes = [],
  fxRates = [],
  transactions = [],
  scope = 'all',
  prefs = { colorScheme: 'cn', hideAmounts: false },
  settings,
  currentUserRole,
  currentUserEmail,
  symbolFilter,
  onClearSymbolFilter,
  onSaveNote,
  onDeleteNote,
  onAddComment,
}: JournalTabProps) {
  const [viewMode, setViewMode] = useState<'review' | 'notes'>(symbolFilter ? 'notes' : 'review');
  const [reviewStatusFilter, setReviewStatusFilter] = useState<'all' | 'closed' | 'active' | 'win' | 'loss'>('all');
  const [reviewSearch, setReviewSearch] = useState('');
  const [reviewSort, setReviewSort] = useState<'pnl_desc' | 'pnl_asc' | 'ret_desc' | 'recent'>('pnl_desc');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<'all' | NoteCategory>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(notes[0]?.id || null);
  const [editing, setEditing] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [commentText, setCommentText] = useState('');

  const [draft, setDraft] = useState({
    id: '',
    title: '',
    category: 'decision' as NoteCategory,
    author: currentUserRole as OwnerKey,
    related_symbol: '',
    related_name: '',
    action_type: '' as '' | 'buy' | 'sell' | 'hold' | 'watch',
    thesis: '',
    catalyst: '',
    exit_rule: '',
    review_outcome: '',
    content: '',
    tags: '',
    is_pinned: false,
  });

  const hide = prefs.hideAmounts;
  const scheme = prefs.colorScheme;

  useEffect(() => {
    if (symbolFilter) {
      setViewMode('notes');
    }
  }, [symbolFilter]);

  const ownerLabel = (key: OwnerKey) =>
    key === 'me' ? settings.me_label : key === 'partner' ? settings.partner_label : settings.joint_label;

  const reviewSummary = useMemo(
    () =>
      buildProductReviewSummary({
        holdings,
        quotes,
        fxRates,
        transactions,
        scope,
      }),
    [holdings, quotes, fxRates, transactions, scope]
  );

  const filteredReviewItems = useMemo(() => {
    const q = reviewSearch.trim().toLowerCase();
    const list = reviewSummary.items.filter((item) => {
      if (reviewStatusFilter === 'closed' && item.status !== 'closed') return false;
      if (reviewStatusFilter === 'active' && item.status !== 'active') return false;
      if (reviewStatusFilter === 'win' && item.totalPnlCny <= 0) return false;
      if (reviewStatusFilter === 'loss' && item.totalPnlCny >= 0) return false;
      if (q) {
        const hay = `${item.name} ${item.symbol} ${PLATFORM_META[item.platform]?.label || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (reviewSort === 'pnl_desc') return b.totalPnlCny - a.totalPnlCny;
      if (reviewSort === 'pnl_asc') return a.totalPnlCny - b.totalPnlCny;
      if (reviewSort === 'ret_desc') return b.returnPct - a.returnPct;
      return (b.lastTxDate || '').localeCompare(a.lastTxDate || '');
    });
  }, [reviewSummary.items, reviewStatusFilter, reviewSearch, reviewSort]);

  function startReviewNoteForProduct(item: ProductReviewItem) {
    const statusText = item.status === 'closed' ? '已清仓' : '在持中';
    const pnlText = formatMoney(item.totalPnlCny, 'CNY', { signed: true });
    const retText = formatPct(item.returnPct);
    const txLines = item.transactions
      .slice(0, 8)
      .map(
        (tx) =>
          `- ${tx.tx_date} | ${tx.tx_type === 'buy' ? '买入' : tx.tx_type === 'sell' ? '卖出' : tx.tx_type === 'dividend' ? '分红' : '校对'} | 数量 ${tx.shares} @ ${tx.price}${tx.thesis ? `（${tx.thesis}）` : ''}`
      )
      .join('\n');

    setDraft({
      id: '',
      title: `${item.name} (${item.symbol}) ${statusText}复盘`,
      category: 'review',
      author: currentUserRole,
      related_symbol: item.symbol,
      related_name: item.name,
      action_type: item.status === 'closed' ? 'sell' : 'hold',
      thesis: '',
      catalyst: '',
      exit_rule: '',
      review_outcome: `${statusText} · 总盈亏 ${pnlText}（收益率 ${retText}）`,
      content: [
        `## ${item.name} (${item.symbol}) 投资复盘`,
        `- 当前状态：${statusText}${item.lastTxDate ? `（最近操作 ${item.lastTxDate}）` : ''}`,
        `- 累计投入本金：${formatMoney(item.investedCostCny, 'CNY')}`,
        `- 已落袋盈亏：${formatMoney(item.realizedPnlCny, 'CNY', { signed: true })} · 当前浮盈：${formatMoney(item.unrealizedPnlCny, 'CNY', { signed: true })}`,
        `- 总盈亏与收益率：${pnlText}（${retText}）`,
        '',
        '## 操作流水回顾',
        txLines || '- 暂无逐笔流水',
        '',
        '## 复盘结论（做对了什么 / 下次如何改进）',
        '- ',
      ].join('\n'),
      tags: item.status === 'closed' ? '已清仓, 复盘' : '复盘',
      is_pinned: false,
    });
    setPreviewMode(false);
    setEditing(true);
    setViewMode('notes');
  }

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (categoryFilter !== 'all' && n.category !== categoryFilter) return false;
      if (symbolFilter && (n.related_symbol || '').toUpperCase() !== symbolFilter.toUpperCase()) return false;
      if (q) {
        const hay = `${n.title} ${n.content} ${n.related_symbol || ''} ${n.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notes, categoryFilter, symbolFilter, search]);

  useEffect(() => {
    if (!editing && filteredNotes.length > 0 && !filteredNotes.some((n) => n.id === selectedId)) {
      setSelectedId(filteredNotes[0].id);
    }
  }, [filteredNotes, selectedId, editing]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === selectedId) || null,
    [notes, selectedId]
  );

  const activeComments = useMemo(
    () => comments.filter((c) => c.note_id === activeNote?.id),
    [comments, activeNote]
  );

  const renderedHtml = useMemo(() => {
    const md = editing ? draft.content : activeNote?.content || '';
    const rawHtml = marked.parse(md, { async: false }) as string;
    return DOMPurify.sanitize(rawHtml);
  }, [editing, draft.content, activeNote?.content]);

  function startNewNote(presetSymbol?: string) {
    const matchedHolding = presetSymbol
      ? holdings.find((h) => h.symbol.toUpperCase() === presetSymbol.toUpperCase())
      : undefined;
    setDraft({
      id: '',
      title: matchedHolding ? `${matchedHolding.name} (${matchedHolding.symbol}) 投资思考` : '',
      category: matchedHolding ? 'decision' : 'learning',
      author: currentUserRole,
      related_symbol: matchedHolding?.symbol || presetSymbol || '',
      related_name: matchedHolding?.name || '',
      action_type: matchedHolding ? 'hold' : '',
      thesis: '',
      catalyst: '',
      exit_rule: '',
      review_outcome: '',
      content: '',
      tags: '',
      is_pinned: false,
    });
    setPreviewMode(false);
    setEditing(true);
  }

  function startEditNote(note: JournalNote) {
    setDraft({
      id: note.id,
      title: note.title,
      category: note.category,
      author: note.author,
      related_symbol: note.related_symbol || '',
      related_name: note.related_name || '',
      action_type: note.action_type || '',
      thesis: note.thesis || '',
      catalyst: note.catalyst || '',
      exit_rule: note.exit_rule || '',
      review_outcome: note.review_outcome || '',
      content: note.content,
      tags: (note.tags || []).join(', '),
      is_pinned: note.is_pinned,
    });
    setPreviewMode(false);
    setEditing(true);
  }

  function applyTemplate(key: 'checklist' | 'monthly') {
    const tpl = TEMPLATES[key];
    setDraft((prev) => ({
      ...prev,
      title: prev.title || tpl.title,
      category: tpl.category,
      content: prev.content ? `${prev.content}\n\n${tpl.content}` : tpl.content,
    }));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!draft.title.trim()) return;
    setSaving(true);
    try {
      const saved = await onSaveNote({
        id: draft.id || undefined,
        title: draft.title.trim(),
        category: draft.category,
        author: draft.author,
        related_symbol: draft.related_symbol.trim().toUpperCase(),
        related_name: draft.related_name.trim(),
        action_type: draft.action_type,
        thesis: draft.thesis.trim(),
        catalyst: draft.catalyst.trim(),
        exit_rule: draft.exit_rule.trim(),
        review_outcome: draft.review_outcome.trim(),
        content: draft.content,
        tags: draft.tags
          .split(/[,，\s#]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        is_pinned: draft.is_pinned,
      });
      setSelectedId(saved.id);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleSendComment(e: FormEvent) {
    e.preventDefault();
    if (!activeNote || !commentText.trim()) return;
    await onAddComment({
      note_id: activeNote.id,
      author: currentUserRole,
      author_email: currentUserEmail,
      content: commentText.trim(),
    });
    setCommentText('');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-white border border-slate-200/80 p-1 shadow-xs text-xs">
          <button
            type="button"
            onClick={() => setViewMode('review')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              viewMode === 'review' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>历史投资复盘 (含已清仓 {reviewSummary.stats.closedCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('notes')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              viewMode === 'notes' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>心得与学习笔记 ({notes.length})</span>
          </button>
        </div>
        <div className="text-[11px] text-slate-500">
          全周期覆盖所有在持与已清仓标的（剔除纯现金与对外债权），真实反映选品胜率与盈亏贡献
        </div>
      </div>

      {viewMode === 'review' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs">
              <div className="text-xs text-slate-500">全周期总盈亏 (在持 + 已清仓)</div>
              <div className={`mt-1.5 text-xl font-bold ${pnlColorClass(reviewSummary.stats.totalPnlCny, scheme)}`}>
                {formatMoney(reviewSummary.stats.totalPnlCny, 'CNY', { signed: true, hide })}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                综合收益率 <span className={`font-semibold ${pnlColorClass(reviewSummary.stats.overallReturnPct, scheme)}`}>{formatPct(reviewSummary.stats.overallReturnPct)}</span>
                {' · '}投入 {formatMoney(reviewSummary.stats.totalInvestedCostCny, 'CNY', { hide, compact: true })}
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs">
              <div className="text-xs text-slate-500 flex items-center justify-between">
                <span>已清仓产品落袋收益</span>
                <span className="px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 text-[10px] font-medium">
                  {reviewSummary.stats.closedCount} 只已清仓
                </span>
              </div>
              <div className={`mt-1.5 text-xl font-bold ${pnlColorClass(reviewSummary.stats.closedRealizedPnlCny, scheme)}`}>
                {formatMoney(reviewSummary.stats.closedRealizedPnlCny, 'CNY', { signed: true, hide })}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                含在持分红/部分减仓总落袋 {formatMoney(reviewSummary.stats.totalRealizedPnlCny, 'CNY', { signed: true, hide, compact: true })}
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs">
              <div className="text-xs text-slate-500">投资标的胜率 (含已清仓)</div>
              <div className="mt-1.5 text-xl font-bold text-slate-900">
                {reviewSummary.stats.winRatePct.toFixed(1)}%
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                盈 {reviewSummary.stats.winCount} / 亏 {reviewSummary.stats.lossCount}
                {reviewSummary.stats.closedCount > 0 && (
                  <> · 已清仓胜率 {reviewSummary.stats.closedWinRatePct.toFixed(0)}% ({reviewSummary.stats.closedWinCount}/{reviewSummary.stats.closedCount})</>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs">
              <div className="text-xs text-slate-500">复盘标的分布</div>
              <div className="mt-1.5 text-xl font-bold text-slate-900">
                {reviewSummary.stats.totalProducts} 只
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                在持中 {reviewSummary.stats.activeCount} 只 · 已清仓归档 {reviewSummary.stats.closedCount} 只
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { key: 'all', label: `全部 (${reviewSummary.items.length})` },
                    { key: 'closed', label: `已清仓 (${reviewSummary.closedItems.length})` },
                    { key: 'active', label: `在持中 (${reviewSummary.activeItems.length})` },
                    { key: 'win', label: `盈利 (${reviewSummary.stats.winCount})` },
                    { key: 'loss', label: `亏损 (${reviewSummary.stats.lossCount})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setReviewStatusFilter(item.key)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                      reviewStatusFilter === item.key
                        ? item.key === 'closed'
                          ? 'bg-violet-600 text-white'
                          : 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={reviewSearch}
                    onChange={(e) => setReviewSearch(e.target.value)}
                    placeholder="搜索标的/代码/平台..."
                    className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs w-48 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  />
                </div>
                <select
                  value={reviewSort}
                  onChange={(e) => setReviewSort(e.target.value as 'pnl_desc' | 'pnl_asc' | 'ret_desc' | 'recent')}
                  className="rounded-xl border border-slate-200 px-2.5 py-1.5 bg-white text-xs text-slate-700"
                >
                  <option value="pnl_desc">按总盈亏从高到低</option>
                  <option value="pnl_asc">按亏损最大优先</option>
                  <option value="ret_desc">按单品收益率从高到低</option>
                  <option value="recent">按最近交易日期</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-y border-slate-200/80">
                  <tr>
                    <th colSpan={7} className="p-0 font-medium">
                      <div className="grid grid-cols-12 items-center px-3 py-2.5">
                        <div className="col-span-4 text-left">标的 / 状态</div>
                        <div className="col-span-1 text-right">累计投入</div>
                        <div className="col-span-1 text-right">当前市值</div>
                        <div className="col-span-2 text-right">已落袋盈亏</div>
                        <div className="col-span-1 text-right">当前浮盈</div>
                        <div className="col-span-2 text-right pr-2">总盈亏 / 收益率</div>
                        <div className="col-span-1 text-right">操作</div>
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReviewItems.map((item) => {
                    const pMeta = PLATFORM_META[item.platform] || PLATFORM_META.other;
                    const isExpanded = expandedKey === item.key;
                    const relatedNotesCount = notes.filter(
                      (n) => (n.related_symbol || '').toUpperCase() === item.symbol.toUpperCase()
                    ).length;
                    return (
                      <tr key={item.key} className="group">
                        <td colSpan={7} className="p-0">
                          <div className="grid grid-cols-12 items-center hover:bg-slate-50/70 transition px-3 py-2.5">
                            <div className="col-span-4 pr-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-slate-900">{item.name}</span>
                                <span className="font-mono text-[11px] text-slate-400">{item.symbol}</span>
                                {item.status === 'closed' ? (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 text-[10px] font-medium">
                                    <Archive className="w-2.5 h-2.5" />
                                    已清仓
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 text-[10px] font-medium">
                                    在持中
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                                <span className="px-1.5 py-0.5 rounded text-white text-[10px]" style={{ backgroundColor: pMeta.color }}>
                                  {pMeta.short}
                                </span>
                                <span>{ownerLabel(item.owner)}</span>
                                {item.lastTxDate && <span>· 最近操作 {item.lastTxDate}</span>}
                                {relatedNotesCount > 0 && <span className="text-sky-600">· {relatedNotesCount} 篇笔记</span>}
                              </div>
                            </div>

                            <div className="col-span-1 text-right text-slate-700">
                              {formatMoney(item.investedCostCny, 'CNY', { hide, compact: true })}
                            </div>
                            <div className="col-span-1 text-right text-slate-600">
                              {item.status === 'closed' ? '¥0 (已清)' : formatMoney(item.currentValueCny, 'CNY', { hide, compact: true })}
                            </div>
                            <div className={`col-span-2 text-right font-medium ${Math.abs(item.realizedPnlCny) > 0.01 ? pnlColorClass(item.realizedPnlCny, scheme) : 'text-slate-400'}`}>
                              {Math.abs(item.realizedPnlCny) > 0.01
                                ? formatMoney(item.realizedPnlCny, 'CNY', { signed: true, hide })
                                : '—'}
                            </div>
                            <div className={`col-span-1 text-right ${item.status === 'active' ? pnlColorClass(item.unrealizedPnlCny, scheme) : 'text-slate-400'}`}>
                              {item.status === 'active'
                                ? formatMoney(item.unrealizedPnlCny, 'CNY', { signed: true, hide, compact: true })
                                : '—'}
                            </div>
                            <div className="col-span-2 text-right pr-2">
                              <div className={`font-semibold ${pnlColorClass(item.totalPnlCny, scheme)}`}>
                                {formatMoney(item.totalPnlCny, 'CNY', { signed: true, hide })}
                              </div>
                              <div className={`text-[11px] ${pnlColorClass(item.returnPct, scheme)}`}>
                                {formatPct(item.returnPct)}
                              </div>
                            </div>
                            <div className="col-span-1 flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => startReviewNoteForProduct(item)}
                                title="带真实数据写复盘笔记"
                                className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-medium cursor-pointer"
                              >
                                写复盘
                              </button>
                              {item.txCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedKey(isExpanded ? null : item.key)}
                                  title="展开交易流水"
                                  className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                                >
                                  {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </div>

                          {isExpanded && item.transactions.length > 0 && (
                            <div className="bg-slate-50/80 border-t border-slate-100 px-4 py-2.5 space-y-1.5">
                              <div className="text-[11px] font-medium text-slate-600">
                                交易流水明细 ({item.transactions.length} 笔)
                              </div>
                              {item.transactions.map((tx) => (
                                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 py-1 border-b border-slate-100 last:border-b-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-slate-500">{tx.tx_date}</span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded font-medium ${
                                        tx.tx_type === 'sell'
                                          ? 'bg-violet-50 text-violet-700'
                                          : tx.tx_type === 'buy'
                                          ? 'bg-sky-50 text-sky-700'
                                          : 'bg-emerald-50 text-emerald-700'
                                      }`}
                                    >
                                      {tx.tx_type === 'sell' ? '卖出' : tx.tx_type === 'buy' ? '买入' : tx.tx_type === 'dividend' ? '分红' : '校对'}
                                    </span>
                                    <span>
                                      数量 {tx.shares} @ {tx.price} {tx.currency}
                                    </span>
                                    {tx.thesis && <span className="text-slate-400">· {tx.thesis}</span>}
                                  </div>
                                  {Math.abs(Number(tx.realized_pnl_cny) || 0) > 0.01 && (
                                    <span className={`font-medium ${pnlColorClass(Number(tx.realized_pnl_cny), scheme)}`}>
                                      落袋 {formatMoney(Number(tx.realized_pnl_cny), 'CNY', { signed: true, hide })}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredReviewItems.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        当前筛选条件下暂无复盘标的
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Note List */}
      <div className="lg:col-span-4 rounded-2xl bg-white border border-slate-200/80 flex flex-col overflow-hidden shadow-xs max-h-[calc(100vh-11rem)]">
        <div className="p-3.5 border-b border-slate-100 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-sky-600" />
              心得与学习库
            </h2>
            <button
              type="button"
              onClick={() => startNewNote(symbolFilter || undefined)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              写一篇
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索标题、标的、标签..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {(['all', 'decision', 'learning', 'review', 'watchlist'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                  categoryFilter === cat ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat === 'all' ? '全部' : NOTE_CATEGORY_META[cat].label}
              </button>
            ))}
          </div>

          {symbolFilter && (
            <div className="flex items-center justify-between rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1.5 text-xs text-sky-800">
              <span>已按标的筛选：<strong>{symbolFilter}</strong></span>
              <button type="button" onClick={onClearSymbolFilter} className="underline cursor-pointer">
                清除
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filteredNotes.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                setEditing(false);
                setSelectedId(n.id);
              }}
              className={`w-full text-left p-3.5 transition cursor-pointer ${
                selectedId === n.id && !editing ? 'bg-slate-50 border-l-2 border-l-slate-900' : 'hover:bg-slate-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${NOTE_CATEGORY_META[n.category].badgeClass}`}>
                  {NOTE_CATEGORY_META[n.category].label}
                </span>
                <span className="text-[11px] text-slate-400">
                  {new Date(n.updated_at).toLocaleDateString('zh-CN')}
                </span>
              </div>
              <div className="font-semibold text-sm text-slate-900 line-clamp-1 flex items-center gap-1">
                {n.is_pinned && <Pin className="w-3 h-3 text-amber-500 shrink-0" />}
                <span>{n.title}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span>{ownerLabel(n.author)}</span>
                {n.related_symbol && (
                  <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">
                    ${n.related_symbol}
                  </span>
                )}
                {n.tags.slice(0, 2).map((t) => (
                  <span key={t} className="text-slate-400">#{t}</span>
                ))}
              </div>
            </button>
          ))}
          {filteredNotes.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-400 space-y-2">
              <p>这里还没有笔记</p>
              <button
                type="button"
                onClick={() => startNewNote(symbolFilter || undefined)}
                className="text-sky-600 font-medium hover:underline cursor-pointer"
              >
                + 立即创建一篇{symbolFilter ? `关于 ${symbolFilter} 的` : ''}记录
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right Detail or Editor */}
      <div className="lg:col-span-8 rounded-2xl bg-white border border-slate-200/80 shadow-xs overflow-hidden flex flex-col min-h-[540px]">
        {editing ? (
          <form onSubmit={handleSave} className="flex-1 flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {draft.id ? '编辑记录' : '新建投资心得 / 决策日志'}
                </span>
                <button
                  type="button"
                  onClick={() => applyTemplate('checklist')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] text-slate-700 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 text-sky-600" />
                  插入交易检查表
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate('monthly')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] text-slate-700 cursor-pointer"
                >
                  月度复盘模板
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewMode(!previewMode)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                >
                  {previewMode ? '返回编辑' : '预览 Markdown'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-medium cursor-pointer"
                >
                  {saving ? '保存中...' : '保存'}
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5 text-xs flex-1">
              <input
                required
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="输入标题..."
                className="w-full text-base font-semibold border-b border-slate-200 pb-2 focus:outline-none focus:border-slate-500"
              />

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <select
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value as NoteCategory })}
                  className="rounded-xl border border-slate-200 px-2.5 py-2 bg-white"
                >
                  {Object.entries(NOTE_CATEGORY_META).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>

                <select
                  value={draft.author}
                  onChange={(e) => setDraft({ ...draft, author: e.target.value as OwnerKey })}
                  className="rounded-xl border border-slate-200 px-2.5 py-2 bg-white"
                >
                  <option value="me">作者：{settings.me_label}</option>
                  <option value="partner">作者：{settings.partner_label}</option>
                  <option value="joint">作者：两人共创</option>
                </select>

                <input
                  value={draft.related_symbol}
                  onChange={(e) => setDraft({ ...draft, related_symbol: e.target.value })}
                  placeholder="关联代码 (选填如 QQQ)"
                  list="holding-symbols"
                  className="rounded-xl border border-slate-200 px-2.5 py-2 font-mono"
                />
                <datalist id="holding-symbols">
                  {holdings.map((h) => (
                    <option key={h.id} value={h.symbol}>
                      {h.name}{h.is_active ? '' : ' [已清仓]'}
                    </option>
                  ))}
                </datalist>

                <input
                  value={draft.tags}
                  onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
                  placeholder="标签 (逗号分隔)"
                  className="rounded-xl border border-slate-200 px-2.5 py-2"
                />
              </div>

              {(draft.category === 'decision' || draft.category === 'watchlist') && (
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 font-medium mb-1">核心买入 / 持有逻辑</label>
                    <textarea
                      rows={2}
                      value={draft.thesis}
                      onChange={(e) => setDraft({ ...draft, thesis: e.target.value })}
                      placeholder="为什么看好？估值与赔率如何？"
                      className="w-full rounded-lg border border-slate-200 bg-white p-2"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-medium mb-1">预期催化 / 关键跟踪指标</label>
                    <textarea
                      rows={2}
                      value={draft.catalyst}
                      onChange={(e) => setDraft({ ...draft, catalyst: e.target.value })}
                      placeholder="财报增速、降息节奏、市占率等"
                      className="w-full rounded-lg border border-slate-200 bg-white p-2"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-medium mb-1">止盈 / 止损 / 仓位纪律</label>
                    <textarea
                      rows={2}
                      value={draft.exit_rule}
                      onChange={(e) => setDraft({ ...draft, exit_rule: e.target.value })}
                      placeholder="什么信号出现必须减仓或认错离场？"
                      className="w-full rounded-lg border border-slate-200 bg-white p-2"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-medium mb-1">事后复盘结论</label>
                    <textarea
                      rows={2}
                      value={draft.review_outcome}
                      onChange={(e) => setDraft({ ...draft, review_outcome: e.target.value })}
                      placeholder="几个月后回来对照当初逻辑打分"
                      className="w-full rounded-lg border border-slate-200 bg-white p-2"
                    />
                  </div>
                </div>
              )}

              {previewMode ? (
                <div
                  className="markdown-body border border-slate-200 rounded-xl p-4 min-h-[240px]"
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              ) : (
                <textarea
                  rows={12}
                  value={draft.content}
                  onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                  placeholder="支持 Markdown 语法记录详细思考、读书笔记、财报数据拆解..."
                  className="w-full rounded-xl border border-slate-200 p-3.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                />
              )}

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.is_pinned}
                  onChange={(e) => setDraft({ ...draft, is_pinned: e.target.checked })}
                />
                置顶这篇笔记
              </label>
            </div>
          </form>
        ) : activeNote ? (
          <div className="flex-1 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <span className={`text-[11px] px-2 py-0.5 rounded border font-medium ${NOTE_CATEGORY_META[activeNote.category].badgeClass}`}>
                    {NOTE_CATEGORY_META[activeNote.category].label}
                  </span>
                  {activeNote.related_symbol && (
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-900 text-white">
                      ${activeNote.related_symbol}
                    </span>
                  )}
                  <span className="text-xs text-slate-400">
                    {ownerLabel(activeNote.author)} · 更新于 {new Date(activeNote.updated_at).toLocaleString('zh-CN')}
                  </span>
                </div>
                <h1 className="text-lg font-bold text-slate-900">{activeNote.title}</h1>
                {activeNote.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {activeNote.tags.map((t) => (
                      <span key={t} className="inline-flex items-center gap-1 text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">
                        <Tag className="w-2.5 h-2.5" />
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => startEditNote(activeNote)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('确定删除这篇笔记吗？')) {
                      void onDeleteNote(activeNote.id);
                    }
                  }}
                  className="p-1.5 rounded-xl hover:bg-rose-50 text-rose-500 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              {(activeNote.thesis || activeNote.catalyst || activeNote.exit_rule || activeNote.review_outcome) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {activeNote.thesis && (
                    <div className="rounded-xl bg-blue-50/60 border border-blue-100 p-3.5">
                      <div className="font-semibold text-blue-900 mb-1">核心投资逻辑</div>
                      <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{activeNote.thesis}</p>
                    </div>
                  )}
                  {activeNote.catalyst && (
                    <div className="rounded-xl bg-emerald-50/60 border border-emerald-100 p-3.5">
                      <div className="font-semibold text-emerald-900 mb-1">预期催化 / 观察指标</div>
                      <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{activeNote.catalyst}</p>
                    </div>
                  )}
                  {activeNote.exit_rule && (
                    <div className="rounded-xl bg-rose-50/60 border border-rose-100 p-3.5">
                      <div className="font-semibold text-rose-900 mb-1">止盈 / 止损 / 仓位纪律</div>
                      <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{activeNote.exit_rule}</p>
                    </div>
                  )}
                  {activeNote.review_outcome && (
                    <div className="rounded-xl bg-amber-50/60 border border-amber-100 p-3.5">
                      <div className="font-semibold text-amber-900 mb-1">事后复盘结论</div>
                      <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{activeNote.review_outcome}</p>
                    </div>
                  )}
                </div>
              )}

              <div
                className="markdown-body text-sm"
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />

              {/* Two-person discussion section */}
              <div className="pt-5 border-t border-slate-100 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                  <span>双人讨论区 ({activeComments.length})</span>
                </div>

                <div className="space-y-2">
                  {activeComments.map((c) => (
                    <div key={c.id} className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-slate-800">{ownerLabel(c.author)}</span>
                        <span className="text-[11px] text-slate-400">
                          {new Date(c.created_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{c.content}</p>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleSendComment} className="flex gap-2">
                  <input
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder={`以「${ownerLabel(currentUserRole)}」身份留一条想法或补充...`}
                    className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    发送
                  </button>
                </form>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center text-slate-400 space-y-3">
            <BookOpen className="w-10 h-10 text-slate-300" />
            <p className="text-sm">选择左侧一篇笔记阅读，或点击「写一篇」记录新的交易思考与学习笔记</p>
          </div>
        )}
      </div>
    </div>
      )}
    </div>
  );
}
