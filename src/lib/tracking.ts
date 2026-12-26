export const channels = {
  'us-open': '美股开盘', 'us-close': '美股收盘', schwab: 'Schwab 晚报',
  'cn-noon': 'A股午报', 'hk-open': 'MiniMax 开盘', 'hk-watch': 'MiniMax 跟踪',
  chuancai: '川财复盘', weekend: '美股周末'
}
export type Brief = {id:string, title:string, content:string}
export function parseBrief(row: Brief) {
  const match = /^PDTRACK\/(\d{4}-\d{2}-\d{2})\/([01]\d|2[0-3])([0-5]\d)\/([a-z-]+)\/(.+)$/.exec(row.title)
  if (!match || !Object.hasOwn(channels, match[4])) return null
  return {...row, date: match[1], time: match[2]+':'+match[3], channel: match[4] as keyof typeof channels, title: match[5]}
}
export type Report = NonNullable<ReturnType<typeof parseBrief>>
export function filterReports(rows:Report[], channel:string, date:string, query:string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return rows.filter(r => {
    if ((channel && channel !== r.channel) || (date && date !== r.date)) return false
    const haystack = [channels[r.channel], r.title, r.content].join(' ').toLowerCase()
    return terms.every(word => haystack.includes(word))
  })
}
