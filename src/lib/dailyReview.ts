import type { Report } from './tracking'

type Trade = { tx_date:string, tx_type:string, name:string, symbol:string, shares:number }
type Position = { symbol:string, shares:number, is_active:boolean }

export function beijingDay(now = new Date()) {
  return new Date(now.getTime()+8*3600000).toISOString().slice(0,10)
}
function code(value:string) {
  return (value || '').trim().toUpperCase().replace(/\.(HK|US|SH|SZ|SS)$/,'')
    .replace(/^HK(\d{1,5})$/,(_,digits:string)=>digits.padStart(5,'0'))
}

export function dayView(day:string,today:string,rows:Report[],trades:Trade[],positions:Position[]) {
  const reports=rows.filter(r=>r.date===day)
  const activity=trades.filter(t=>t.tx_date===day && (t.tx_type==='buy'||t.tx_type==='sell'))
  const held=new Set(positions.filter(h=>h.is_active && Number(h.shares)!==0).map(h=>code(h.symbol)))
  const covered=new Set(reports.flatMap(r=>r.symbols.map(s=>code(s.split(' · ')[0]))))
  const overlap=day===today ? [...covered].filter(s=>s && held.has(s)) : []
  const tradesText=activity.map(t=>(t.tx_type==='buy'?'买入':'卖出')+' '+(t.name||t.symbol)+' × '+Math.abs(Number(t.shares)).toLocaleString('zh-CN',{maximumFractionDigits:8})).join('，')
  return {reports,activity,overlap,tradesText}
}
