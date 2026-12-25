import { describe, expect, it } from 'vitest';
import { fetchAllPaginatedRows } from './dataService';
import {
  computeReservedCashUsd,
  createDefaultPaperSandbox,
  expirePaperDayOrders,
  previewPaperOrder,
  stepPaperQuoteReplay,
  submitPaperOrder,
} from './tradingEngine';

describe('T19 pagination helper & Track B frontend isolated PAPER trading engine', () => {
  it('T19: paginates cleanly past 1,000 rows so large imported transaction histories never truncate', async () => {
    const fakeRows = Array.from({ length: 2350 }, (_, idx) => ({ id: `tx-${idx + 1}` }));
    const res = await fetchAllPaginatedRows(
      async (from, to) => ({
        data: fakeRows.slice(from, to + 1),
        error: null,
      }),
      1000
    );
    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(2350);
    expect(res.data[0].id).toBe('tx-1');
    expect(res.data[2349].id).toBe('tx-2350');
  });

  it('T23 & T24: rule triggers once on cross-below, partial fills 2/5, and DAY expiry releases remaining reservation', () => {
    let state = createDefaultPaperSandbox();
    state = {
      ...state,
      cashUsd: 10000,
      rules: [
        {
          id: 'rule-1',
          symbol: 'DEMO',
          side: 'BUY',
          triggerDirection: 'CROSS_BELOW',
          triggerPrice: 100,
          limitPrice: 99,
          quantity: 5,
          mode: 'PAPER',
          enabled: true,
          ruleVersion: 1,
          baselinePrice: null,
        },
      ],
    };

    // Baseline quote (102) does not trigger
    const s1 = stepPaperQuoteReplay(state, {
      symbol: 'DEMO', bid: 101.9, ask: 102, last: 102, askSize: 10, bidSize: 10, timestampIso: '2026-12-22T15:30:00Z',
    });
    expect(s1.nextState.orders).toHaveLength(0);

    // Cross below 100 with ask 100 -> rule triggers & places BUY 5 @ 99 (unfilled since ask 100 > 99)
    const s2 = stepPaperQuoteReplay(s1.nextState, {
      symbol: 'DEMO', bid: 99.9, ask: 100, last: 99.95, askSize: 10, bidSize: 10, timestampIso: '2026-12-22T15:30:15Z',
    });
    expect(s2.nextState.orders).toHaveLength(1);
    expect(s2.nextState.orders[0].status).toBe('WORKING');
    expect(s2.nextState.rules[0].enabled).toBe(false);
    expect(computeReservedCashUsd(s2.nextState.orders)).toBe(495);

    // Ask drops to 98.50 with askSize=2 -> partial fill 2/5, remaining 3 reserved ($297)
    const s3 = stepPaperQuoteReplay(s2.nextState, {
      symbol: 'DEMO', bid: 98.4, ask: 98.5, last: 98.5, askSize: 2, bidSize: 10, timestampIso: '2026-12-22T15:30:30Z',
    });
    expect(s3.nextState.orders[0].status).toBe('PARTIALLY_FILLED');
    expect(s3.nextState.orders[0].filledQuantity).toBe(2);
    expect(s3.nextState.orders[0].remainingQuantity).toBe(3);
    expect(computeReservedCashUsd(s3.nextState.orders)).toBe(297);
    expect(s3.nextState.cashUsd).toBe(9803);

    // DAY expire releases remaining $297 reservation
    const s4 = expirePaperDayOrders(s3.nextState);
    expect(s4.expiredCount).toBe(1);
    expect(s4.nextState.orders[0].status).toBe('EXPIRED');
    expect(computeReservedCashUsd(s4.nextState.orders)).toBe(0);
    expect(s4.nextState.positions.find((p) => p.symbol === 'DEMO')?.shares).toBe(2);
  });

  it('T25 & T29: rejects forged LIVE_AUTO/LIVE_CONFIRM mode and deduplicates repeated clicks via idempotencyKey', () => {
    const state = createDefaultPaperSandbox();
    const forgedPreview = previewPaperOrder(state, {
      mode: 'LIVE_AUTO',
      symbol: 'QQQ',
      side: 'BUY',
      quantity: 1,
      limitPrice: 500,
    });
    expect(forgedPreview.riskPassed).toBe(false);
    expect(forgedPreview.riskReasons.join(' ')).toContain('PAPER');

    const r1 = submitPaperOrder(state, {
      idempotencyKey: 'click-same-001',
      mode: 'PAPER',
      symbol: 'QQQ',
      side: 'BUY',
      quantity: 2,
      limitPrice: 500,
    });
    const r2 = submitPaperOrder(r1.nextState, {
      idempotencyKey: 'click-same-001',
      mode: 'PAPER',
      symbol: 'QQQ',
      side: 'BUY',
      quantity: 2,
      limitPrice: 500,
    });
    expect(r2.nextState.orders).toHaveLength(1);
    expect(r2.order.brokerOrderId).toBe(r1.order.brokerOrderId);
  });
});
