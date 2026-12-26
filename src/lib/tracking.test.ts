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
