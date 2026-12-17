import type { CashFlow, Holding } from '../types';

export type UndoOperationKind =
  | 'tx'
  | 'holding_save'
  | 'holding_delete'
  | 'closed_holding'
  | 'cash_flow'
  | 'batch_prices';

export interface HoldingUndoSnapshot {
  id: string;
  existed: boolean;
  before?: Holding;
}

export interface OperationUndoEntry {
  id: string;
  createdAt: string;
  label: string;
  detail?: string;
  kind: UndoOperationKind;
  holdings: HoldingUndoSnapshot[];
  createdTransactionIds: string[];
  createdCashFlowIds: string[];
  deletedCashFlows: CashFlow[];
}

const UNDO_STORAGE_KEY = 'fwb_undo_history_v1';
const MAX_UNDO_ENTRIES = 20;

export function toRawHolding(h: Holding): Holding {
  return {
    id: h.id,
    account_id: h.account_id ?? null,
    owner: h.owner,
    platform: h.platform,
    symbol: h.symbol,
    name: h.name,
    market: h.market,
    underlying_class: h.underlying_class,
    currency: h.currency,
    shares: Number(h.shares) || 0,
    avg_cost: Number(h.avg_cost) || 0,
    manual_price: h.manual_price ?? null,
    quote_symbol: h.quote_symbol,
    external_source: h.external_source,
    tags: Array.isArray(h.tags) ? [...h.tags] : [],
    notes: h.notes,
    is_active: Boolean(h.is_active),
    created_at: h.created_at,
    updated_at: h.updated_at,
  };
}

export function loadUndoHistory(): OperationUndoEntry[] {
  try {
    const raw = localStorage.getItem(UNDO_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OperationUndoEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveUndoHistory(entries: OperationUndoEntry[]): void {
  try {
    localStorage.setItem(UNDO_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_UNDO_ENTRIES)));
  } catch {
    // ignore storage quota errors
  }
}

export function pushUndoEntry(
  input: Omit<OperationUndoEntry, 'id' | 'createdAt'>
): { entry: OperationUndoEntry; history: OperationUndoEntry[] } {
  const entry: OperationUndoEntry = {
    ...input,
    id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...loadUndoHistory()].slice(0, MAX_UNDO_ENTRIES);
  saveUndoHistory(next);
  return { entry, history: next };
}

export function removeUndoEntry(id: string): OperationUndoEntry[] {
  const next = loadUndoHistory().filter((item) => item.id !== id);
  saveUndoHistory(next);
  return next;
}

export function clearUndoHistory(): OperationUndoEntry[] {
  try {
    localStorage.removeItem(UNDO_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return [];
}
