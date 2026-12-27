import { beijingDay, dayView } from '../lib/dailyReview'
import type { Holding, Transaction } from '../types'
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Newspaper, Search, RefreshCw } from 'lucide-react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { channels, filterReports, parseBrief, type Report } from '../lib/tracking'
import { supabase } from '../lib/supabase'

function Body({content}:{content:string}) {
  const html = useMemo(() => {
    const safe = DOMPurify.sanitize(marked.parse(content, {async:false, breaks:true}), {
      ALLOWED_TAGS: ['p','a','h1','h2','h3','h4','strong','em','ul','li','ol','blockquote','br','table','thead','tbody','tr','th','td','code','hr'],
      ALLOWED_ATTR: ['href'], ALLOWED_URI_REGEXP: /^https?:\/\//i, ALLOW_DATA_ATTR:false, RETURN_DOM_FRAGMENT:true
    })
    if (!safe) return ''
    safe.querySelectorAll('a').forEach(a => { a.target='_blank'; a.rel='noopener noreferrer' })
    const box=document.createElement('div')
    box.append(safe)
    return box.innerHTML
  },[content])
  return <div className="markdown-body border-t border-slate-100 pt-3 text-sm overflow-x-auto [overflow-wrap:anywhere] [&_a]:text-sky-700 [&_a]:underline" dangerouslySetInnerHTML={{__html:html}}/>
}

export function TrackingTab({demo,hidden,holdings,trades,reload}:{demo:boolean,hidden:boolean,holdings:Holding[],trades:Transaction[],reload:()=>Promise<void>}) {
  const [today,setToday]=useState(beijingDay)
  const [summaries,setSummaries]=useState<Record<string,{time:string,content:string}>>({})
  const [rows,setRows]=useState<Report[]>([])
  const [symbol,setSymbol]=useState('')
  const [channel,setChannel]=useState('')
  const [date,setDate]=useState('')
  const [query,setQuery]=useState('')
  const [expanded,setExpanded]=useState('')
  const [limit,setLimit]=useState(25)
  const [refresh,setRefresh]=useState(0)
  const [status,setStatus]=useState<'loading'|'error'|'ok'>('loading')
  useEffect(()=>{
    if (demo || hidden || !supabase) return
    const db=supabase
    let canceled=false
    let busy=false
    async function load() {
      if (busy) return
      busy=true
      try {
        const next:Report[]=[]
        const daily:Record<string,{time:string,content:string}>={}
        for(let from=0; !canceled;) {
          const {data,error}=await db.from('supervision_signals').select('id,title,content')
            .like('title','PDTRACK/%').order('title',{ascending:false}).order('id').range(from,from+99)
          if (error || !data) throw new Error('tracking')
          for(const item of data) {
            const match=/^PDTRACK\/(\d{4}-\d{2}-\d{2})\/(\d{2})(\d{2})\/daily\//.exec(item.title)
            if(match) {
              daily[match[1]] ??= {time:match[2]+':'+match[3],content:item.content}
              continue
            }
            const row=parseBrief(item,holdings)
            if (row) next.push(row)
          }
          if(data.length<100) break
          from+=data.length
        }
        if(!canceled) {setToday(beijingDay());setSummaries(daily);setRows([...new Map(next.map(r=>[r.id,r])).values()]);setStatus('ok')}
      } catch { if(!canceled) setStatus('error') }
      finally { busy=false }
    }
    setStatus('loading')
    void load()
    const tick=window.setInterval(()=>{if(!document.hidden) void load()}, 300000)
    return ()=>{canceled=true; window.clearInterval(tick)}
  },[demo,hidden,refresh,holdings])
  const filtered=useMemo(()=>filterReports(rows,channel,date,query,symbol),[rows,channel,date,query,symbol])
  const symbols=useMemo(()=>[...new Set(rows.flatMap(r=>r.symbols))].sort(),[rows])
  const dates=useMemo(()=>[...new Set([today,...Object.keys(summaries),...rows.map(r=>r.date),
    ...trades.filter(t=>['buy','sell'].includes(t.tx_type)).map(t=>t.tx_date)])].sort().reverse(),[today,summaries,rows,trades])
  const day=date||today
  const review=summaries[day]
  const view=useMemo(()=>dayView(day,today,rows,trades,holdings),[day,today,rows,trades,holdings])
  useEffect(()=>{setLimit(25);setExpanded('')},[channel,date,query,symbol])
  const input='bg-white rounded-xl border border-slate-200 px-3 py-2 text-sm min-w-0 focus:outline-sky-600'
  if (hidden || demo) return <section className="bg-white border border-slate-200 rounded-2xl p-6"><h2 className="font-semibold">监督信号</h2><p className="text-sm text-slate-500 mt-2">{demo?'演示模式不读取家庭简报。':'简报可能包含持仓和金额，请点击顶部眼睛图标后查看。'}</p></section>
  return <section className="mx-auto max-w-4xl text-slate-900 space-y-4">
    <div className="flex items-center justify-between gap-2">
      <div><h2 className="font-bold text-2xl">监督信号</h2>
        <p className="text-xs text-slate-500 mt-1">按北京时间归档 · 共 {filtered.length} 篇 · 研究建议不代表实际成交</p></div>
      <button type="button" className="flex items-center gap-1 text-sm cursor-pointer" onClick={()=>{setRefresh(n=>n+1); void reload()}}><RefreshCw className={status==='loading'?'animate-spin':''} size={15}/>刷新</button>
    </div>
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-sm font-semibold min-w-0">按标的
          <select className={input+' w-full mt-1.5 font-normal'} value={symbol} onChange={e=>setSymbol(e.target.value)}>
            <option value="">全部标的</option>{symbols.map(s=><option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold min-w-0">按日期 · 北京时间
          <select className={input+' w-full mt-1.5 font-normal'} value={date} onChange={e=>setDate(e.target.value)}>
            <option value="">全部日期</option>{dates.map(d=><option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_auto_auto]">
      <label className="relative col-span-2 sm:col-span-1"><Search size={16} className="absolute left-3 top-3 text-slate-400"/>
        <input type="search" className={input+' w-full pl-9'} placeholder="搜索标的、新闻或操作建议" aria-label="搜索简报" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <select aria-label="跟踪任务" className={input} value={channel} onChange={e=>setChannel(e.target.value)}>
        <option value="">全部任务</option>{Object.entries(channels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </select>
      <button className="text-sm text-sky-700 px-2 cursor-pointer" onClick={()=>{setSymbol('');setDate('');setQuery('');setChannel('')}}>重置</button>
      </div>
    </div>
    {status!=='loading' && <article className="rounded-2xl border border-teal-200 bg-white overflow-hidden">
      <header className="bg-teal-950 text-white px-5 py-4 flex flex-wrap gap-2 justify-between items-center">
        <h3 className="text-lg font-semibold">家庭每日总览</h3>
        <span className="text-sm text-teal-100">{day} · {day===today?'今日动态':'历史回顾'}</span>
      </header>
      <div className="p-5 space-y-3 text-sm leading-6">
        <p className="text-xs text-slate-500">家庭合并 · 仅随日期切换 · 简报按北京时间，买卖按账本交易日</p>
        <p><b>已记录买卖 · {view.activity.length} 笔　</b>{view.tradesText||'账本暂未记录买卖，未同步的成交不在内。'}</p>
        <p><b>关注动态 · {view.reports.length} 篇　</b>{view.reports.length?view.reports.slice(0,3).map(r=>r.title).join('；'):'当日还没有归档简报。'}</p>
        {day===today && view.overlap.length>0 && <p><b>简报涉及的当前持仓　</b>{view.overlap.join('、')}</p>}
        {review ? <><div className="font-semibold text-teal-800">持仓复盘与后续观察 · 截至 {review.time}（北京时间）</div>
          <Body content={review.content}/>
          {view.reports.some(r=>r.time>review.time) && <p className="text-xs text-amber-800">有更新的简报，请结合下方原文查看。</p>}</> :
          <p className="text-slate-500">{day===today?'晚间复盘待生成。':'当日未留存持仓复盘，未用当前持仓倒推。'}</p>}
      </div>
    </article>}
    {status==='error' && <p role="alert" className="text-sm text-amber-800">暂时无法更新简报，请稍后刷新。已加载的内容可能过期。</p>}
    {!filtered.length && status!=='error' && <div className="bg-white border border-slate-200 rounded-2xl text-center text-sm text-slate-500 py-14"><Newspaper className="mx-auto mb-2"/>{status==='loading'?'正在读取简报…':rows.length?'没有符合筛选条件的简报':'暂无归档，首份简报同步后将在这里显示。'}</div>}
    {filtered.slice(0,limit).map((item,i)=><div key={item.id}>
      {filtered[i-1]?.date!==item.date && <h3 className="text-sm font-semibold text-slate-500 mb-2 mt-5">{item.date}</h3>}
      <article className="bg-white rounded-2xl border border-slate-200 px-4 sm:px-6">
        <button type="button" aria-expanded={expanded===item.id} onClick={()=>setExpanded(expanded===item.id?'':item.id)} className="flex w-full text-left gap-3 py-4 items-center cursor-pointer">
          <span className="flex-1 min-w-0"><span className="flex gap-3 items-center text-xs text-slate-500"><span className="font-semibold text-sky-800 bg-sky-50 rounded-md px-2 py-1">{channels[item.channel]}</span>{item.time}</span>
          <span className="block font-semibold mt-2 leading-relaxed break-words">{item.title}</span></span>
          <ChevronDown size={18} className={expanded===item.id?'rotate-180 text-sky-700':'text-slate-400'}/>
        </button>
        <div className="flex flex-wrap gap-1.5 pb-4">
          {item.symbols.map(s=><button key={s} type="button" aria-pressed={symbol===s}
            onClick={()=>setSymbol(symbol===s?'':s)}
            className={'text-xs px-2 py-1 rounded-lg cursor-pointer '+(symbol===s?'bg-sky-800 text-white':'bg-slate-100 text-slate-700 hover:bg-sky-100')}>{s}</button>)}
        </div>
        {expanded===item.id && <div className="pb-4"><Body content={item.content}/></div>}
      </article>
    </div>)}
    {filtered.length>limit && <button className="w-full py-3 text-sky-700 cursor-pointer" onClick={()=>setLimit(n=>n+25)}>查看更多</button>}
  </section>
}
