export const channels = {
  'us-open': '美股开盘', 'us-close': '美股收盘', schwab: 'Schwab 晚报',
  'cn-noon': 'A股午报', 'hk-open': 'MiniMax 开盘', 'hk-watch': 'MiniMax 跟踪',
  'hk-tencent': '腾讯跟踪', chuancai: '川财复盘', weekend: '美股周末'
}
export type Brief = {id:string, title:string, content:string}
export type Instrument = {symbol:string, name:string}
const known: [string,string,RegExp][] = [
  ['00700','腾讯控股', /腾讯控股|\bTencent\b|(?<!\d)00700(?!\d)|\b0?700\.HK\b/i],
  ['00100.HK','MiniMax', /MiniMax|稀宇|(?<!\d)00100(?!\d)|\b100\.HK\b/i],
  ['159516','半导体设备 ETF', /(?<!\d)159516(?!\d)/],
  ['002236','大华股份', /(?<!\d)002236(?!\d)|大华股份/],
  ['515170','食品饮料 ETF', /(?<!\d)515170(?!\d)/],
  ['NVDA','英伟达', /\b(?:NVDA|Nvidia)\b|英伟达/i],
  ['GOOGL','谷歌 A', /\bGOOGL\b/i], ['GOOG','谷歌 C', /\bGOOG\b/i],
  ['META','Meta', /\bMETA\b/i], ['AVGO','博通', /\b(?:AVGO|Broadcom)\b|博通/i],
  ['AMD','超微半导体', /\bAMD\b|超微半导体/i], ['MU','美光', /\b(?:MU|Micron)\b|美光/i],
  ['TSLA','特斯拉', /\b(?:TSLA|Tesla)\b|特斯拉/i],
  ['AAPL','苹果', /\bAAPL\b|苹果公司/i], ['MSFT','微软', /\bMSFT\b|微软/i],
  ['QQQ','纳指 ETF', /\bQQQ\b/i], ['SPY','标普 ETF', /\bSPY\b/i],
  ['SOXX','半导体 ETF', /\bSOXX\b/i], ['SOXS','反向半导体 ETF', /\bSOXS\b/i]
]
function instruments(text:string, holdings:Instrument[]) {
  const body=text.replace(/https?:\/\/[^\s)]+/gi,' ')
  const labels=new Map<string,string>()
  for(const [symbol,name,re] of known) if(re.test(body)) labels.set(symbol,symbol+' · '+name)
  if(!labels.has('GOOG') && !labels.has('GOOGL') && /谷歌|\bGoogle\b|\bAlphabet\b/i.test(body))
    labels.set('Google','Google · 谷歌')
  for(const h of holdings) {
    const code=h.symbol?.trim().toUpperCase().replace(/\.(SH|SZ|SS|US)$/,'')
    if(!code || !/^[A-Z0-9][A-Z0-9.-]*$/.test(code) || labels.has(code)) continue
    const name=h.name?.trim() || ''
    const escaped=code.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')
    if(new RegExp('(?<![A-Z0-9])'+escaped+'(?![A-Z0-9])','i').test(body) ||
      (name.length>=2 && body.includes(name))) labels.set(code, name && name!==code ? code+' · '+name : code)
  }
  for(const code of body.match(/(?<![\d.])(?:[01356]\d{5}|[01]\d{4}\.HK)(?!\d)/gi)??[])
    if(code.toUpperCase()!=='00700.HK' && !labels.has(code.toUpperCase())) labels.set(code.toUpperCase(),code.toUpperCase())
  for(const m of body.matchAll(/(?:^标的[：:] *|[$])([A-Z]{1,5})\b/gm))
    if(!labels.has(m[1])) labels.set(m[1],m[1])
  return labels.size ? [...labels.values()] : ['大盘与行业']
}
export function parseBrief(row: Brief, holdings:Instrument[]=[]) {
  const match = /^PDTRACK\/(\d{4}-\d{2}-\d{2})\/([01]\d|2[0-3])([0-5]\d)\/([a-z-]+)\/(.+)$/.exec(row.title)
  if (!match || !Object.hasOwn(channels, match[4])) return null
  return {...row, symbols:instruments(match[5]+'\n'+row.content,holdings), date: match[1], time: match[2]+':'+match[3], channel: match[4] as keyof typeof channels, title: match[5]}
}
export type Report = NonNullable<ReturnType<typeof parseBrief>>
export function filterReports(rows:Report[], channel:string, date:string, query:string, symbol='') {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return rows.filter(r => {
    if ((symbol && !r.symbols.includes(symbol)) || (channel && channel !== r.channel) || (date && date !== r.date)) return false
    const haystack = [...r.symbols, channels[r.channel], r.title, r.content].join(' ').toLowerCase()
    return terms.every(word => haystack.includes(word))
  })
}
