import {lazy, useMemo} from 'react'
import type {ComponentProps} from 'react'
import {apiRequest} from '../api'
import {SystemLookup} from '../components/base-form/SystemLookup'
import type {LookupPage,SystemLookupSource} from '../components/base-form/systemLookupSources'
import {treasuryAccount,treasuryPath,type TreasuryKind} from './TreasuryAccountModel'

const BankEditor=lazy(async()=>({default:(await import('./TreasuryAccountsPage')).CreateBankAccount}))
const CashboxEditor=lazy(async()=>({default:(await import('./TreasuryAccountsPage')).CreateCashbox}))
type Props=Pick<ComponentProps<typeof SystemLookup>,'field'|'label'|'value'|'onChange'|'onSelected'|'language'|'disabled'|'required'|'displayItem'> & {
  centerId?:string; kind:TreasuryKind; currency?:string; allowCreate?:boolean
}
export function TreasuryAccountLookup({centerId,kind,currency='IRR',allowCreate=false,...props}:Props) {
  const source=useMemo<SystemLookupSource>(()=>{
    const Editor=kind==='Bank'?BankEditor:CashboxEditor
    return ({
    id:'treasury-'+kind+'-'+currency+(centerId??''),
    title:kind==='Bank'?{fa:'حساب بانکی',en:'Bank account',zh:'银行账户'}:{fa:'صندوق',en:'Cashbox',zh:'现金箱'},
    viewPermission:'finance.view',createPermission:'treasury.edit',
    Create:allowCreate?props=><Editor {...props} initialCurrency={currency}/>:undefined,
    search:(q,page,_fields,signal)=>apiRequest<LookupPage>(treasuryPath+'/lookup?'+new URLSearchParams({kind,currency,q,page:String(page),...(centerId?{centerId}:{})}),{signal}),
    byId:async(id,signal)=>{const row=await treasuryAccount(id,signal);return {id:row.id,code:row.code,name:row.name}}
    })
  },[kind,currency,allowCreate,centerId])
  return <div className="form-lookup-field">
    <SystemLookup {...props} sourceOverride={source} fitResults listSettings={{addPlacement:'popup'}}/>
  </div>
}
