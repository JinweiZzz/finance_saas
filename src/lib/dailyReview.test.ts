import {test,expect} from 'vitest'
import {dayView,beijingDay} from './dailyReview'
import {parseBrief} from './tracking'
const d='2026-12-27'
const row=parseBrief({id:'a',title:'PDTRACK/'+d+'/1000/hk-open/观察',content:'可能卖出 MiniMax，关注 159516'})!
const positions=['HK0100','588710'].map(symbol=>({symbol,is_active:true,shares:12}))
const trades=['buy','sell','adjust','dividend'].map(tx_type=>({tx_date:d,tx_type,name:'甲',symbol:'A',shares:1}))
test('uses Beijing midnight',()=>expect(beijingDay(new Date('2026-12-26T16:00Z'))).toBe(d))
test('does not turn news into trades or mix related ETFs',()=>{
 const a=dayView(d,d,[row],[],positions)
 expect(a.activity).toHaveLength(0)
 expect(a.overlap).toEqual(['00100'])
})
test('keeps opposite trades and excludes cash events and other days',()=>{
 const a=dayView(d,d,[row],[...trades,{...trades[0],tx_date:'2026-12-26'}],positions)
 expect(a.activity).toHaveLength(2)
 expect(a.tradesText).toBe('买入 甲 × 1，卖出 甲 × 1')
})
test('historical review never uses current holdings',()=>{
 expect(dayView(d,'2026-12-28',[row],trades,positions).overlap).toEqual([])
})
