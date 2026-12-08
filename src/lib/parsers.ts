import type { CurrencyCode, MarketType, OwnerKey, PlatformKey, UnderlyingClass } from '../types';

export interface ParsedHoldingCandidate {
  symbol: string;
  name: string;
  shares: number;
  avg_cost: number;
  manual_price?: number | null;
  market: MarketType;
  underlying_class: UnderlyingClass;
  currency: CurrencyCode;
  platform: PlatformKey;
  owner: OwnerKey;
  selected: boolean;
}

function cleanNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[$¥€£,\s%]/g, '').replace(/[()]/g, (m) => (m === '(' ? '-' : ''));
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === '\t') && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function inferAssetMeta(
  symbol: string,
  name: string,
  platform: PlatformKey
): { market: MarketType; underlying_class: UnderlyingClass; currency: CurrencyCode } {
  const sym = symbol.trim().toUpperCase();
  const nm = (name || '').toUpperCase();

  if (platform === 'chengqi' || nm.includes('诚奇') || nm.includes('私募')) {
    return { market: 'PRIVATE_FUND', underlying_class: 'CN_EQUITY', currency: 'CNY' };
  }

  if (platform === 'jd_gold' || nm.includes('黄金') || nm.includes('积存金') || nm.includes('GOLD') || sym === 'GLD' || sym === 'IAU' || sym === '518880') {
    return {
      market: platform === 'schwab' ? 'US_ETF' : 'GOLD',
      underlying_class: 'GOLD_COMMODITY',
      currency: platform === 'schwab' ? 'USD' : 'CNY',
    };
  }

  if (nm.includes('余额宝') || nm.includes('小金库') || nm.includes('现金') || nm.includes('存款') || nm.includes('货币') || sym.includes('CASH')) {
    return {
      market: 'CASH',
      underlying_class: 'CASH',
      currency: platform === 'schwab' ? 'USD' : platform === 'hsbc_hk' ? 'HKD' : 'CNY',
    };
  }

  if (platform === 'schwab' || /^[A-Z]{1,6}(\.[A-Z])?$/.test(sym)) {
    const isEtf = ['QQQ', 'VOO', 'SPY', 'VTI', 'SCHD', 'SGOV', 'TLT', 'SMH', 'VXUS', 'BND'].includes(sym);
    const underlying: UnderlyingClass = ['SGOV', 'TLT', 'BND', 'SHV', 'BIL'].includes(sym)
      ? 'BOND_FIXED'
      : 'US_EQUITY';
    return {
      market: isEtf ? 'US_ETF' : 'US_STOCK',
      underlying_class: underlying,
      currency: 'USD',
    };
  }

  if (platform === 'hsbc_hk' || sym.endsWith('.HK') || (/^\d{4,5}$/.test(sym) && platform !== 'alipay' && platform !== 'invesco')) {
    return { market: 'HK_STOCK', underlying_class: 'HK_EQUITY', currency: 'HKD' };
  }

  if (platform === 'alipay' || platform === 'invesco') {
    const underlying: UnderlyingClass =
      nm.includes('纳斯达克') || nm.includes('标普') || nm.includes('美股') || nm.includes('纳指')
        ? 'US_EQUITY'
        : nm.includes('恒生') || nm.includes('港股')
          ? 'HK_EQUITY'
          : nm.includes('债') || nm.includes('固收') || nm.includes('理财')
            ? 'BOND_FIXED'
            : 'CN_EQUITY';
    const isSixDigitFund = /^\d{6}$/.test(sym);
    return {
      market: nm.includes('理财') && !isSixDigitFund ? 'FIXED' : 'CN_FUND',
      underlying_class: underlying,
      currency: 'CNY',
    };
  }

  if (/^(51|56|58|15|16)\d{4}$/.test(sym)) {
    const underlying: UnderlyingClass =
      nm.includes('纳指') || nm.includes('标普') || nm.includes('纳斯达克')
        ? 'US_EQUITY'
        : nm.includes('恒生') || nm.includes('港')
          ? 'HK_EQUITY'
          : nm.includes('债')
            ? 'BOND_FIXED'
            : 'CN_EQUITY';
    return { market: 'CN_ETF', underlying_class: underlying, currency: 'CNY' };
  }

  if (
    /^\d{6}$/.test(sym) &&
    (nm.includes('债') || nm.includes('基金') || nm.includes('混合') || nm.includes('联接') || nm.includes('QDII'))
  ) {
    const underlying: UnderlyingClass = nm.includes('债')
      ? 'BOND_FIXED'
      : nm.includes('纳斯达克') || nm.includes('标普') || nm.includes('美股') || nm.includes('纳指')
        ? 'US_EQUITY'
        : nm.includes('恒生') || nm.includes('港')
          ? 'HK_EQUITY'
          : 'CN_EQUITY';
    return { market: 'CN_FUND', underlying_class: underlying, currency: 'CNY' };
  }

  return { market: 'CN_STOCK', underlying_class: 'CN_EQUITY', currency: 'CNY' };
}

export function parseHoldingsCsv(
  rawText: string,
  defaultPlatform: PlatformKey,
  defaultOwner: OwnerKey
): ParsedHoldingCandidate[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  let headerIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 6); i += 1) {
    const cols = parseCsvLine(lines[i]).map((c) => c.toLowerCase());
    if (
      cols.some((c) => c.includes('symbol') || c.includes('代码') || c.includes('标的')) &&
      cols.some((c) => c.includes('qty') || c.includes('quantity') || c.includes('数量') || c.includes('份额') || c.includes('持仓'))
    ) {
      headerIdx = i;
      break;
    }
  }

  const results: ParsedHoldingCandidate[] = [];

  if (headerIdx >= 0) {
    const headers = parseCsvLine(lines[headerIdx]).map((c) => c.toLowerCase());
    const idxSymbol = headers.findIndex((h) => h.includes('symbol') || h.includes('代码') || h.includes('标的'));
    const idxName = headers.findIndex((h) => h.includes('description') || h.includes('name') || h.includes('名称'));
    const idxQty = headers.findIndex((h) => h.includes('qty') || h.includes('quantity') || h.includes('数量') || h.includes('份额') || h.includes('持仓'));
    const idxAvgCost = headers.findIndex((h) => h.includes('avg') || h.includes('average') || h.includes('成本价') || h.includes('均价') || h.includes('cost/share'));
    const idxCostBasis = headers.findIndex((h) => h.includes('cost basis') || h.includes('总成本') || h === 'cost');
    const idxPrice = headers.findIndex((h) => h === 'price' || h.includes('现价') || h.includes('净值'));

    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const cols = parseCsvLine(lines[i]);
      const rawSym = (cols[idxSymbol] || '').trim();
      if (!rawSym || rawSym.toLowerCase().includes('account total') || rawSym.toLowerCase().includes('positions total')) {
        continue;
      }

      if (rawSym.toLowerCase().includes('cash & cash investments')) {
        const cashVal = idxPrice >= 0 ? cleanNumber(cols[idxPrice]) : cleanNumber(cols[cols.length - 1]);
        if (cashVal > 0) {
          results.push({
            symbol: 'SCHWAB_USD_CASH',
            name: 'Schwab 美元现金',
            shares: cashVal,
            avg_cost: 1,
            manual_price: 1,
            market: 'CASH',
            underlying_class: 'CASH',
            currency: 'USD',
            platform: defaultPlatform,
            owner: defaultOwner,
            selected: true,
          });
        }
        continue;
      }

      const shares = cleanNumber(cols[idxQty]);
      if (shares <= 0) continue;

      const name = (idxName >= 0 ? cols[idxName] : '') || rawSym;
      let avgCost = idxAvgCost >= 0 ? cleanNumber(cols[idxAvgCost]) : 0;
      if (avgCost <= 0 && idxCostBasis >= 0) {
        const totalCost = cleanNumber(cols[idxCostBasis]);
        if (totalCost > 0) avgCost = totalCost / shares;
      }
      const price = idxPrice >= 0 ? cleanNumber(cols[idxPrice]) : 0;
      if (avgCost <= 0 && price > 0) avgCost = price;

      const meta = inferAssetMeta(rawSym, name, defaultPlatform);
      results.push({
        symbol: rawSym.toUpperCase(),
        name,
        shares: Number(shares.toFixed(6)),
        avg_cost: Number(avgCost.toFixed(6)),
        manual_price: price > 0 ? price : null,
        market: meta.market,
        underlying_class: meta.underlying_class,
        currency: meta.currency,
        platform: defaultPlatform,
        owner: defaultOwner,
        selected: true,
      });
    }
    return results;
  }

  for (const line of lines) {
    const cols = parseCsvLine(line);
    if (cols.length < 3) continue;
    const rawSym = cols[0].trim();
    const name = cols[1].trim() || rawSym;
    const shares = cleanNumber(cols[2]);
    const avgCost = cleanNumber(cols[3]);
    if (!rawSym || shares <= 0) continue;
    const meta = inferAssetMeta(rawSym, name, defaultPlatform);
    results.push({
      symbol: rawSym.toUpperCase(),
      name,
      shares,
      avg_cost: avgCost,
      market: meta.market,
      underlying_class: meta.underlying_class,
      currency: meta.currency,
      platform: defaultPlatform,
      owner: defaultOwner,
      selected: true,
    });
  }
  return results;
}

export async function recognizeHoldingsFromScreenshot(params: {
  imageDataUrl: string;
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
  platform: PlatformKey;
  owner: OwnerKey;
}): Promise<ParsedHoldingCandidate[]> {
  const endpoint = `${params.aiBaseUrl.replace(/\/$/, '')}/chat/completions`;
  const prompt = [
    '你是一个精准的中文投资持仓截图识别助手。',
    '请从这张券商/支付宝/景顺基金/京东黄金/汇丰香港/Charles Schwab持仓截图中提取所有持仓条目，只返回一个纯 JSON 数组，不要包含 Markdown 代码块或任何解释文字。',
    '每个元素格式：',
    '{"symbol":"代码(股票/ETF/6位基金代码;京东黄金填AU9999;私募或现金填简短代号)","name":"标的中文或英文名称","shares":持有份额或股数或黄金克数(数字),"avg_cost":成本单价(数字;若只有总金额和持仓收益可推算成本单价;现金填1),"current_price":当前单价或净值(数字,可选)}',
  ].join('\n');

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.aiApiKey}`,
    },
    body: JSON.stringify({
      model: params.aiModel,
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: params.imageDataUrl } },
          ],
        },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`AI 识别请求失败 (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const data = await resp.json();
  const content: string = data?.choices?.[0]?.message?.content || '';
  const jsonMatch = content.match(/\[[\s\S]*\]/);
  if (!jsonMatch) {
    throw new Error('AI 返回内容未包含合法的 JSON 数组，请确认所用模型支持图片识别。');
  }

  const rawList = JSON.parse(jsonMatch[0]) as Array<{
    symbol?: string;
    name?: string;
    shares?: number | string;
    avg_cost?: number | string;
    current_price?: number | string;
  }>;

  return rawList
    .filter((item) => item && (item.symbol || item.name) && Number(item.shares) > 0)
    .map((item) => {
      const symbol = String(item.symbol || item.name || '').trim().toUpperCase();
      const name = String(item.name || symbol).trim();
      const shares = Number(item.shares) || 0;
      const avgCost = Number(item.avg_cost) || 0;
      const curPrice = item.current_price != null ? Number(item.current_price) : null;
      const meta = inferAssetMeta(symbol, name, params.platform);
      return {
        symbol,
        name,
        shares,
        avg_cost: avgCost,
        manual_price: curPrice && curPrice > 0 ? curPrice : null,
        market: meta.market,
        underlying_class: meta.underlying_class,
        currency: meta.currency,
        platform: params.platform,
        owner: params.owner,
        selected: true,
      };
    });
}
