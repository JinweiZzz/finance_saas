// @vitest-environment jsdom
import {it,vi,expect} from 'vitest'
import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {NightDesk} from './NightDesk'
const rpc=vi.hoisted(()=>vi.fn(async()=>({data:'id',error:null})))
vi.mock('../lib/supabase',()=>({supabase:{rpc,from:()=>({select(){return this},eq(){return this},single:async()=>({data:{live_trading_enabled:false}}),order(){return this},limit:async()=>({data:[]})})}}))
it('requires review before arming and stays paper',async()=>{
 const view=render(<NightDesk hidden={false} demo={false}/>)
 const submit=await screen.findByText('核对计划')
 for(const [label,value] of [['代码','nvda'],['总买入预算（USD）','200'],['触发价','100'],['委托限价','99']]){
   fireEvent.change(screen.getByLabelText(label),{target:{value}})
 }
 fireEvent.click(submit)
 expect(rpc).not.toHaveBeenCalled()
 fireEvent.click(await screen.findByText('授权当晚自动模拟'))
 await waitFor(()=>expect(rpc).toHaveBeenCalledWith('night_arm',expect.objectContaining({requested_mode:'PAPER',usd:200})))
 view.unmount()
})
