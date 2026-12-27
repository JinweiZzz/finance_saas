import {useCallback,useEffect,useState, type FormEvent} from 'react'
import {Moon,Plus,Square,Trash2} from 'lucide-react'
import {supabase} from '../lib/supabase'

type Rule={symbol:string,side:string,direction:string,trigger:string,limit:string,qty:string,hold:string}
type Plan={id:string,mode:string,session_day:string,budget:number,max_orders:number,rules:Rule[],
  status:string,checked_at:string|null,report:string|null,state:{samples?:number,error?:string,
  prices?:Record<string,string>,latest?:Record<string,string>,log?:string[][],
  orders?:{symbol:string,side:string,qty:number,status:string,price:string,filled?:string}[]}}
const empty=():Rule=>({symbol:'',side:'BUY',direction:'LE',trigger:'',limit:'',qty:'1',hold:'60'})
const input='w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900'
function nextSession(){
  const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).format(new Date())
  const d=new Date(ny.slice(0,10)+'T00:00:00Z')
  if(Number(ny.slice(-2))>=16)d.setUTCDate(d.getUTCDate()+1)
  while([0,6].includes(d.getUTCDay()))d.setUTCDate(d.getUTCDate()+1)
  return d.toISOString().slice(0,10)
}
const describe=(r:Rule)=>r.symbol+' · '+(r.side==='BUY'?'买入':'卖出')+r.qty+' 股 · '+(r.side==='BUY'?'卖一':'买一')+(r.direction==='LE'?' ≤ ':' ≥ ')+r.trigger+' · '+(Number(r.hold)?Number(r.hold)/60+' 分钟':'即时')+' · 限价 $'+r.limit
export function NightDesk({demo,hidden}:{demo:boolean,hidden:boolean}){
  const [plans,setPlans]=useState<Plan[]>([])
  const [day,setDay]=useState(nextSession)
  const [budget,setBudget]=useState('')
  const [cap,setCap]=useState('1')
  const [rules,setRules]=useState([empty()])
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [ready,setReady]=useState(false)
  const [canLive,setCanLive]=useState(false)
  const [live,setLive]=useState(false)
  const [review,setReview]=useState(false)
  const load=useCallback(async()=>{
    if(!supabase||demo)return
    const {data,error}=await supabase.from('night_plans').select('*').order('session_day',{ascending:false}).limit(12)
    if(error){setReady(false);return}
    setPlans(data as Plan[]);setReady(true)
    const {data:s}=await supabase.from('trading_settings').select('*').eq('id',1).single()
    setCanLive(Boolean(s?.live_trading_enabled&&!s.global_emergency_pause&&s.allowed_modes?.includes('LIVE_AUTO')))
  },[demo])
  useEffect(()=>{void load();const t=setInterval(load,20000);return()=>clearInterval(t)},[load])
  const mode=live?'LIVE_AUTO':'PAPER'
  const change=(i:number,patch:Partial<Rule>)=>setRules(old=>old.map((r,j)=>i===j?{...r,...patch}:r))
  async function arm(e:FormEvent){
    e.preventDefault()
    if(!supabase||busy||!ready||hidden||demo||(live&&!canLive))return
    if(new Set(rules.map(r=>r.symbol)).size!==rules.length)return setMessage('每个标的仅能设置一条指令。')
    if(rules.some(r=>r.side==='BUY'&&Math.round(+r.limit*100)*Number(r.qty)>Math.round(+budget*100)))return setMessage('单条买入限价金额超过整晚预算。')
    if(!review){setReview(true);setMessage('');return}
    if(live&&window.prompt('真实资金委托。输入 LIVE '+day+' 确认')!=='LIVE '+day)return
    setBusy(true)
    const {error}=await supabase.rpc('night_arm',{day_et:day,usd:+budget,order_cap:+cap,instructions:rules,requested_mode:mode})
    setMessage(error?'未确认授权，请刷新并检查日期、预算和重复计划。':'已保存。首次检查前请留意执行状态。')
    setReview(false);setLive(false);setBusy(false);await load()
  }
  async function stop(p:Plan){
    if(!supabase||busy)return
    setBusy(true)
    const {data,error}=await supabase.rpc('night_stop',{plan_id:p.id})
    setMessage(error||!data?'停止未确认，请重新检查。':'已停止新委托。如有实盘挂单，请在 Schwab 核对和撤单。')
    setBusy(false);await load()
  }
  const locked=plans.some(p=>p.session_day===day)
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-sm space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold text-lg"><Moon size={19}/>夜间托管</h2>
      <span className="text-xs font-semibold text-teal-800 bg-teal-50 rounded-full px-3 py-1">{canLive?'实盘入口已开放':'仅云端模拟 · 实盘关闭'}</span></header>
    <p className="text-xs leading-5 text-slate-500">美东常规交易时段，收盘前 1 分钟停止新委托。每个标的最多一次，按列表顺序检查。仅在采样时判断，调度可能延迟。模拟按对手报价估算，不改变持仓。</p>
    {demo||!supabase?<p>登录家庭账户后可使用托管。</p>:!ready?<p role="status">尚未连接云端，无法确认计划状态。</p>:null}
    {message&&<p role="status" className="text-sm text-indigo-800">{message}</p>}
    {plans.filter(p=>p.status==='armed').map(p=><article key={p.id} className="rounded-xl bg-slate-900 p-4 text-slate-100 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2 flex-wrap"><strong>{p.session_day} · {p.mode}</strong>
        <button type="button" disabled={busy} onClick={()=>stop(p)} className="flex items-center gap-2 bg-rose-700 rounded-lg px-3 py-2 text-white"><Square size={14}/>停止本晚新委托</button></div>
      <div className="text-xs text-slate-300">{p.checked_at?'最近检查 '+new Date(p.checked_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' 北京时间':'等待首次检查'} · {p.state.samples||0} 次有效采样</div>
      {p.checked_at&&Date.now()-Date.parse(p.checked_at)>90000&&<p className="text-amber-300">超过 90 秒未更新，可能休市或执行中断。</p>}
      {p.state.error&&<p className="text-amber-300">{p.state.error}</p>}
      {!hidden&&<><div>预算 ${p.budget} · 最多 {p.max_orders} 笔</div>
        {p.rules.map(r=><div key={r.symbol}>{describe(r)}<div className="text-teal-200">报价 {p.state.prices?.[r.symbol]??'—'} · {p.state.latest?.[r.symbol]??'待检查'}</div></div>)}
        <h3>订单记录</h3>{!p.state.orders?.length?'暂无委托':p.state.orders.map(o=><p key={o.symbol}>{o.symbol} {o.side} × {o.qty} · {o.status} · 触发报价 {o.price} {o.filled&&'已成交 '+o.filled+' 股'}</p>)}
        <details><summary>决策日志 · 美东时间</summary>{p.state.log?.slice().reverse().map((l,i)=><div key={i}>{l.join(' · ')}</div>)}</details></>}
    </article>)}
    {ready&&!hidden&&!demo&&<form onSubmit={arm} className="space-y-3 text-xs">
      <fieldset className="space-y-3" disabled={review||busy}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label>美东交易日<input required type="date" className={input} value={day} onChange={e=>setDay(e.target.value)}/></label>
          <label>总买入预算（USD）<input required type="number" min="0" max="100000" step=".01" className={input} value={budget} onChange={e=>setBudget(e.target.value)}/></label>
          <label>最多委托笔数<input required type="number" min="1" max="8" className={input} value={cap} onChange={e=>setCap(e.target.value)}/></label>
        </div>
        {canLive&&<label><input type="checkbox" checked={live} onChange={e=>setLive(e.target.checked)}/> 使用真实资金 · LIVE_AUTO</label>}
        {!locked&&rules.map((r,i)=><div key={i} className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2 rounded-xl bg-slate-50 p-3">
          <label>代码<input className={input} required pattern="[A-Z]{1,5}" placeholder="NVDA" value={r.symbol} onChange={e=>change(i,{symbol:e.target.value.toUpperCase().trim()})}/></label>
          <label>方向<select className={input} value={r.side} onChange={e=>change(i,{side:e.target.value})}><option value="BUY">买入</option><option value="SELL">卖出</option></select></label>
          <label>股数<input className={input} required type="number" min="1" max="999" value={r.qty} onChange={e=>change(i,{qty:e.target.value})}/></label>
          <label>条件<select className={input} value={r.direction} onChange={e=>change(i,{direction:e.target.value})}><option value="LE">≤ 触发价</option><option value="GE">≥ 触发价</option></select></label>
          {(['trigger','limit'] as const).map(k=><label key={k}>{k==='limit'?'委托限价':'触发价'}<input className={input} required type="number" min=".01" max="999999.99" step=".01" value={r[k]} onChange={e=>change(i,{[k]:e.target.value})}/></label>)}
          <label>持续满足<select className={input} value={r.hold} onChange={e=>change(i,{hold:e.target.value})}>{[0,60,300,900].map(n=><option key={n} value={n}>{n?n/60+' 分钟':'即时'}</option>)}</select></label>
          <button type="button" className="self-center justify-self-center" aria-label="删除规则" disabled={rules.length===1} onClick={()=>setRules(rules.filter((_,j)=>i!==j))}><Trash2 size={16}/></button>
        </div>)}
      </fieldset>
      {locked?<p>该交易日已有计划，停止后不可重新授权。</p>:<>
        {review&&<div className="rounded-xl p-3 bg-amber-50 space-y-2"><strong>{day} · {mode} · 仅此交易日，确认后不可修改</strong>{rules.map(r=><p key={r.symbol}>{describe(r)}</p>)}<p>停止仅阻止后续新委托，已提交的挂单需在券商核对。持续条件按连续采样判断。</p></div>}
        <div className="flex flex-wrap justify-between gap-2">
          {review?<button type="button" onClick={()=>setReview(false)}>返回修改</button>:<button type="button" className="flex items-center gap-1" disabled={rules.length>=8} onClick={()=>setRules([...rules,empty()])}><Plus size={16}/>增加标的</button>}
          <button disabled={busy||live&&!canLive} className={'rounded-lg text-white px-4 py-2 '+(live?'bg-rose-700':'bg-teal-700')}>{review?(live?'授权当晚实盘交易':'授权当晚自动模拟'):'核对计划'}</button>
        </div></>}
    </form>}
    {!hidden&&<details className="text-sm"><summary>晨间复盘与已停止计划</summary>{plans.filter(p=>p.status!=='armed').map(p=><p key={p.id} className="my-3 whitespace-pre-wrap">{p.report||p.session_day+' 已停止，等待生成复盘'}</p>)}</details>}
  </section>
}
