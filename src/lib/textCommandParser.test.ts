import { describe, expect, it } from 'vitest';
import { parseTextCommandsLocally } from './textCommandParser';
import { buildFxMap, enrichHoldings } from './calculations';
import { DEMO_FX_RATES, DEMO_HOLDINGS, DEMO_QUOTES, DEMO_SETTINGS } from './demoData';

describe('parseTextCommandsLocally', () => {
  const holdings = enrichHoldings(DEMO_HOLDINGS, DEMO_QUOTES, DEMO_FX_RATES, 'all');
  const fxMap = buildFxMap(DEMO_FX_RATES);
  const todayDate = '2026-12-07';

  it('parses amount-based buy like "我的沪深300ETF多买入了1000元"', () => {
    const actions = parseTextCommandsLocally({
      text: '我的沪深300ETF多买入了1000元',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('tx_buy');
    expect(actions[0].holdingId).toBe('demo-2');
    expect(actions[0].price).toBeCloseTo(4.06, 2);
    expect(actions[0].shares).toBeCloseTo(1000 / 4.06, 2);
  });

  it('converts CNY amount to USD shares when buying US stock in CNY', () => {
    const actions = parseTextCommandsLocally({
      text: '我的QQQ多买入了7240元',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('tx_buy');
    expect(actions[0].holdingId).toBe('demo-1');
    // 7240 CNY / 7.24 = 1000 USD; 1000 / 528.4 ≈ 1.8925 shares
    expect(actions[0].shares).toBeCloseTo(1000 / 528.4, 3);
  });

  it('parses explicit share sell and full liquidation', () => {
    const partial = parseTextCommandsLocally({
      text: '国泰海通贵州茅台卖出10股，单价1550',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(partial).toHaveLength(1);
    expect(partial[0].kind).toBe('tx_sell');
    expect(partial[0].holdingId).toBe('demo-3');
    expect(partial[0].shares).toBe(10);
    expect(partial[0].price).toBe(1550);

    const clearAll = parseTextCommandsLocally({
      text: '把腾讯清仓',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(clearAll).toHaveLength(1);
    expect(clearAll[0].kind).toBe('tx_sell');
    expect(clearAll[0].holdingId).toBe('demo-8');
    expect(clearAll[0].shares).toBe(100);
  });

  it('parses private fund NAV updates and cost updates', () => {
    const navActions = parseTextCommandsLocally({
      text: '诚奇中证500最新净值更新为1.198',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(navActions).toHaveLength(1);
    expect(navActions[0].kind).toBe('update_holding');
    expect(navActions[0].holdingId).toBe('demo-4');
    expect(navActions[0].updates?.manual_price).toBeCloseTo(1.198, 4);

    const costActions = parseTextCommandsLocally({
      text: '把景顺新兴成长成本价改成1.82',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(costActions).toHaveLength(1);
    expect(costActions[0].kind).toBe('update_holding');
    expect(costActions[0].holdingId).toBe('demo-6');
    expect(costActions[0].updates?.avg_cost).toBeCloseTo(1.82, 4);
  });

  it('parses gold gram purchase, dividends, and external cash flows', () => {
    const goldBuy = parseTextCommandsLocally({
      text: '京东黄金多买了3克',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(goldBuy).toHaveLength(1);
    expect(goldBuy[0].kind).toBe('tx_buy');
    expect(goldBuy[0].holdingId).toBe('demo-7');
    expect(goldBuy[0].shares).toBe(3);

    const div = parseTextCommandsLocally({
      text: '沪深300ETF分红350元',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(div).toHaveLength(1);
    expect(div[0].kind).toBe('tx_dividend');
    expect(div[0].price).toBe(350);

    const cf = parseTextCommandsLocally({
      text: '今天外部转入2万元到川财证券',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(cf).toHaveLength(1);
    expect(cf[0].kind).toBe('cash_flow');
    expect(cf[0].cashFlow?.flow_type).toBe('deposit');
    expect(cf[0].cashFlow?.amount).toBe(20000);
    expect(cf[0].cashFlow?.platform).toBe('chuancai');
  });

  it('parses multi-clause rebalance commands in one sentence', () => {
    const actions = parseTextCommandsLocally({
      text: '卖出贵州茅台5股，再给支付宝纳指多买入5000元，顺便把诚奇500净值更新为1.205',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(actions).toHaveLength(3);
    expect(actions[0].kind).toBe('tx_sell');
    expect(actions[0].holdingId).toBe('demo-3');
    expect(actions[1].kind).toBe('tx_buy');
    expect(actions[1].holdingId).toBe('demo-5');
    expect(actions[2].kind).toBe('update_holding');
    expect(actions[2].holdingId).toBe('demo-4');
    expect(actions[2].updates?.manual_price).toBeCloseTo(1.205, 4);
  });

  it('parses cash balance updates and additions for both owners', () => {
    const setPartnerCash = parseTextCommandsLocally({
      text: '男朋友的现金改成3万元',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(setPartnerCash).toHaveLength(1);
    expect(setPartnerCash[0].kind).toBe('update_holding');
    expect(setPartnerCash[0].holdingId).toBe('demo-10');
    expect(setPartnerCash[0].updates?.shares).toBe(30000);

    const addMyCash = parseTextCommandsLocally({
      text: '我的现金增加了5000元',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(addMyCash).toHaveLength(1);
    expect(addMyCash[0].kind).toBe('tx_buy');
    expect(addMyCash[0].holdingId).toBe('demo-9');
    expect(addMyCash[0].shares).toBe(5000);
    expect(addMyCash[0].price).toBe(1);

    const createUsdCash = parseTextCommandsLocally({
      text: '我的现金增加了1200美元',
      holdings,
      settings: DEMO_SETTINGS,
      fxMap,
      todayDate,
    });
    expect(createUsdCash).toHaveLength(1);
    expect(createUsdCash[0].kind).toBe('create_holding');
    expect(createUsdCash[0].updates?.market).toBe('CASH');
    expect(createUsdCash[0].updates?.currency).toBe('USD');
    expect(createUsdCash[0].updates?.shares).toBe(1200);
  });
});
