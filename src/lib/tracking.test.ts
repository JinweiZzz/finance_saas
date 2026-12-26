import { expect, test } from 'vitest'
import { parseBrief, filterReports } from './tracking'

const raw={id:'x',title:'PDTRACK/2026-12-25/0730/us-close/12月24日美股收盘｜板块分化',content:'NVDA 观察区间'}
test('keeps the trading day in the title and groups by Beijing time',()=>{
  expect(parseBrief(raw)).toMatchObject({date:'2026-12-25',time:'07:30',channel:'us-close',title:'12月24日美股收盘｜板块分化'})
})
test('excludes unrelated notes, invalid times and unknown tasks',()=>{
  for(const title of ['笔记',raw.title.replace('0730','2561'),raw.title.replace('us-close','test')])
    expect(parseBrief({...raw,title})).toBeNull()
})
test('combines filters across headline, body and task',()=>{
  const data=[parseBrief(raw)!]
  expect(filterReports(data,'us-close','2026-12-25','nvda 板块')).toHaveLength(1)
  expect(filterReports(data,'us-open','','')).toHaveLength(0)
  expect(filterReports(data,'','2026-12-24','')).toHaveLength(0)
})

test('one report is searchable by multiple instruments and date without duplicates',()=>{
  const rows=[parseBrief({...raw,content:'英伟达 NVDA 及 QQQ [来源](https://test.invalid/AMD)'})!,
    parseBrief({...raw,id:'y',title:raw.title.replace('12-25','12-26'),content:'NVDA'})!]
  expect(filterReports(rows,'','','','NVDA · 英伟达')).toHaveLength(2)
  expect(filterReports(rows,'','2026-12-25','','NVDA · 英伟达')).toHaveLength(1)
  expect(filterReports(rows,'','2026-12-26','','QQQ · 纳指 ETF')).toHaveLength(0)
  expect(rows[0].symbols).toEqual(['NVDA · 英伟达','QQQ · 纳指 ETF'])
})
test('uses holding names, codes and HK aliases',()=>{
  const report=parseBrief({...raw,content:'MiniMax 00100.HK，样例公司及 510300'},[{name:'样例公司',symbol:'000001.SZ'}])!
  expect(report.symbols).toEqual(['00100.HK · MiniMax','000001 · 样例公司','510300'])
})

test('ignores empty portfolio placeholders and Markdown separators',()=>{
  const row=parseBrief({...raw,content:'新闻 - 观点'},[{name:'示例',symbol:'-'}])!
  expect(row.symbols).toEqual(['大盘与行业'])
})
