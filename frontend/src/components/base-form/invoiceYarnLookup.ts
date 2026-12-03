import type {apiRequest as requestApi} from '../../api'
import type {LookupItem,SystemLookupSource} from './systemLookupSources'

export function invoiceYarnLookupId(yarnId:string,colorCode?:string) {
  return colorCode ? yarnId+':'+colorCode : yarnId
}

export function invoiceYarnVariantSource(base:SystemLookupSource,apiRequest:typeof requestApi,yarnId?:string):SystemLookupSource {
  const endpoint='/api/system-lookups/yarnVariants'
  const option=(value:LookupItem):LookupItem=>({...value,recordId:value.id,id:invoiceYarnLookupId(value.id,value.colorCode)})
  return {...base,id:'yarnVariants',...(yarnId?{
    Create:undefined,preloadCreate:undefined,
    byCode:async (color,signal)=>option(await apiRequest<LookupItem>(
      endpoint+'/'+encodeURIComponent(yarnId)+'/by-color?'+new URLSearchParams({color}),{signal})),
  }:{}),
    search:async(query,page,_fields,signal)=>{
      const response=await apiRequest<{items:LookupItem[];total:number}>(endpoint+'?'+new URLSearchParams({q:query,page:String(page),...(yarnId?{yarnId}:{})}),{signal})
      return {...response,items:response.items.map(option)}
    },
    byId:async(key,signal)=>{
      const split=key.indexOf(':')
      const yarnId=split<0?key:key.slice(0,split), color=split<0?'':key.slice(split+1)
      try {
        return option(await apiRequest<LookupItem>(endpoint+'/'+encodeURIComponent(yarnId)+(color?'?color='+encodeURIComponent(color):''),{signal}))
      } catch(error) {
        // Historical invoice color text can remain after catalog changes.
        if (!color || signal.aborted || !(error instanceof Error) || !('status' in error) || error.status!==404) throw error
        const yarn=await base.byId(yarnId,signal)
        return {...yarn,id:key,recordId:yarnId,colorCode:color}
      }
    },
  }
}

export function invoiceYarnCodeSource(master: SystemLookupSource, variants: SystemLookupSource, apiRequest:typeof requestApi): SystemLookupSource {
  return {...variants, byCode:(code,signal)=>apiRequest<LookupItem>('/api/system-lookups/yarns/by-code?'+new URLSearchParams({code}),{signal}),
    search:async (query,page,fields,signal)=>{
    const code = query.trim()
    if (code && !/\s/.test(code) && page === 1) {
      const result = await master.search(code,1,['code'],signal)
      const exact = result.items.find(item => item.code.toUpperCase() === code.toUpperCase())
      if (exact) return {items:[exact],total:1}
    }
    return variants.search(query,page,fields,signal)
  }}
}
