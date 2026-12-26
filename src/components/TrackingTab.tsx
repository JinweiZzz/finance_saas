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

export function TrackingTab({demo,hidden}:{demo:boolean,hidden:boolean}) {
  const [rows,setRows]=useState<Report[]>([])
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
        for(let from=0; !canceled;) {
          const {data,error}=await db.from('journal_notes').select('id,title,content')
            .like('title','PDTRACK/%').order('title',{ascending:false}).order('id').range(from,from+99)
          if (error || !data) throw new Error('tracking')
          for(const item of data) {
            const row=parseBrief(item)
            if (row) next.push(row)
          }
          if(data.length<100) break
          from+=data.length
        }
        if(!canceled) {setRows([...new Map(next.map(r=>[r.id,r])).values()]);setStatus('ok')}
      } catch { if(!canceled) setStatus('error') }
      finally { busy=false }
    }
    setStatus('loading')
    void load()
    const tick=window.setInterval(()=>{if(!document.hidden) void load()}, 300000)
    return ()=>{canceled=true; window.clearInterval(tick)}
  },[demo,hidden,refresh])
  const filtered=useMemo(()=>filterReports(rows,channel,date,query),[rows,channel,date,query])
  useEffect(()=>{setLimit(25);setExpanded('')},[channel,date,query])
  const input='bg-white rounded-xl border border-slate-200 px-3 py-2 text-sm min-w-0 focus:outline-sky-600'
  if (hidden || demo) return <section className="bg-white border border-slate-200 rounded-2xl p-6"><h2 className="font-semibold">操作跟踪</h2><p className="text-sm text-slate-500 mt-2">{demo?'演示模式不读取家庭简报。':'简报可能包含持仓和金额，请点击顶部眼睛图标后查看。'}</p></section>
  return <section className="mx-auto max-w-4xl text-slate-900 space-y-4">
    <div className="flex items-center justify-between gap-2">
      <div><h2 className="font-bold text-xl">操作跟踪</h2>
        <p className="text-xs text-slate-500 mt-1">按北京时间归档 · 共 {filtered.length} 篇 · 研究建议不代表实际成交</p></div>
      <button type="button" className="flex items-center gap-1 text-sm cursor-pointer" onClick={()=>setRefresh(n=>n+1)}><RefreshCw className={status==='loading'?'animate-spin':''} size={15}/>刷新</button>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
      <label className="relative col-span-2 sm:col-span-1"><Search size={16} className="absolute left-3 top-3 text-slate-400"/>
        <input type="search" className={input+' w-full pl-9'} placeholder="搜索标的、新闻或操作建议" aria-label="搜索简报" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <select aria-label="跟踪任务" className={input} value={channel} onChange={e=>setChannel(e.target.value)}>
        <option value="">全部任务</option>{Object.entries(channels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </select>
      <input aria-label="归档日期" type="date" className={input} value={date} onChange={e=>setDate(e.target.value)}/>
      <button className="text-sm text-sky-700 px-2 cursor-pointer" onClick={()=>{setDate('');setQuery('');setChannel('')}}>重置</button>
    </div>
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
        {expanded===item.id && <div className="pb-4"><Body content={item.content}/></div>}
      </article>
    </div>)}
    {filtered.length>limit && <button className="w-full py-3 text-sky-700 cursor-pointer" onClick={()=>setLimit(n=>n+25)}>查看更多</button>}
  </section>
}
