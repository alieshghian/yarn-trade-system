import {apiRequest} from '../api'
import type {Language} from '../i18n'
import type {SystemLookupSource} from '../components/base-form/systemLookupSources'

export const treasuryPath='/api/finance/treasury'
export const currencies=['IRR','USD','CNY','EUR'] as const
export type TreasuryKind='Cashbox'|'Bank'
export type TreasuryCodePrefixes={bank:string|null;rialCashbox:string|null;foreignCashbox:string|null}
export type TreasuryCompany={name:string;identifier:string}
export type TreasuryDefaults={cash:string|null;cheque:string|null;bank:string|null}
export type TreasuryAccount={
  salesCenterId?:string|null;
  id:string;code:string;name:string;kind:TreasuryKind;currencyCode:string
  cashboxCurrencies?:string|null
  bankName:string;branchName:string;branchCode?:string;branchAddress?:string;accountNumber:string;bankAccountType:string
  ownerType:string;ownerName:string;ownerIdentifier:string;rowVersion?:string
}
export const treasuryAccount=(id:string,signal?:AbortSignal)=>apiRequest<TreasuryAccount>(treasuryPath+'/accounts/'+encodeURIComponent(id),{signal})
export const treasuryDefaults=(currency:string,signal?:AbortSignal)=>apiRequest<TreasuryDefaults>(treasuryPath+'/defaults/'+currency,{signal})

export const treasuryBankNames:SystemLookupSource={
  id:'treasury-iranian-banks',title:{fa:'نام بانک',en:'Bank',zh:'银行'},viewPermission:'finance.view',
  search:async (query,page,_fields,signal)=>{
    if(page>1)return {items:[],total:0}
    const names=await apiRequest<string[]>(treasuryPath+'/banks?'+new URLSearchParams({q:query}),{signal})
    return {items:names.map(name=>({id:name,code:'',name})),total:names.length}
  },
  byId:async name=>({id:name,code:'',name}),
}
export type TreasuryLookupOption={id:string;name:string}
export function fixedTreasuryOptions(id:string,title:string,options:TreasuryLookupOption[]):SystemLookupSource {
  const items=options.map(item=>({...item,code:''}))
  return {id,title:{fa:title,en:title,zh:title},viewPermission:'finance.view',
    search:async query=>{const matched=items.filter(item=>item.name.toLowerCase().includes(query.trim().toLowerCase()));return {items:matched,total:matched.length}},
    byId:async key=>items.find(item=>item.id===key)??{id:key,name:key,code:''}}
}
export const faEn=(language:Language,fa:string,en:string)=>language==='fa'?fa:en
