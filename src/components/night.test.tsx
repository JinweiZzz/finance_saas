import {it,vi,expect} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import {NightDesk} from './NightDesk'

vi.mock('../lib/supabase',()=>({supabase:null}))
it('keeps cloud submission unavailable without a household session',()=>{
  const html=renderToStaticMarkup(<NightDesk demo hidden={false}/>)
  expect(html).toContain('登录家庭账户')
  expect(html).toContain('实盘关闭')
  expect(html).not.toContain('核对计划')
  expect(html).not.toContain('授权当晚实盘交易')
})
