import type { FormSchemaDraft } from './formSchema'
import { operationalSource, operationalFormCatalog } from './operationalFormCatalog.ts'

const unavailableSource = {kind:'blocked',reason:'Original operational form identity is invalid or unavailable'} as const

/** Labels never establish replacement identity. New forms cannot inherit a template's route. */
export function formIntegrationTarget(schema:FormSchemaDraft){
 const origin=schema.settings?.specific?.values?.integrationOrigin as {kind?:string;route?:string;sourceSchemaId?:string;navigationAddress?:string}|undefined
 const source=operationalSource(schema)
 if(origin?.kind==='new'||!origin&&!source)return {kind:'new' as const,destination:schema.menuPlacement?.menuId??null}
 if(!source)return {kind:'blocked' as const,reason:'Redesign source is missing'}
 const contract=operationalFormCatalog.find(item=>item.route===source.route)
 if(!contract||!source.baseline?.id||!Array.isArray(source.sourceFiles)||!Array.isArray(source.api)||origin&&origin.kind!=='replacement'||origin?.route&&origin.route!==source.route||origin?.sourceSchemaId&&origin.sourceSchemaId!==source.baseline.id)return unavailableSource
 // This read-only report is launched from its parent report with a selected stock scope.
 // It has an operational form and existing APIs even though it has no independent menu entry.
 if(contract.availability!=='operational'||source.availability!=='operational'){
  const matches=(a:string[],b:readonly string[])=>a.length===b.length&&a.every((value,index)=>value===b[index])
  if(source.route!=='stockMovement'||origin?.kind!=='replacement'||origin.route!==source.route||
    origin.sourceSchemaId!=='operational.stockMovement'||origin.navigationAddress!=='navigation.route:stockMovement'||
    source.baseline.id!==origin.sourceSchemaId||!matches(source.sourceFiles,contract.sourceFiles)||!matches(source.api,contract.api))return unavailableSource
 }
 return {kind:'replacement' as const,originalRoute:source.route,sourceSchemaId:source.baseline.id,navigationAddress:origin?.navigationAddress??'navigation.route:'+source.route,sourceFiles:[...source.sourceFiles],api:[...source.api],keepOriginalUntilDeployment:true,rollbackRequired:true,preserveDataAndMenuIdentity:true}
}

/** Older exports misclassified the stock dialog as unavailable. Resolve only its exact known route.
 * The caller must pass the digest-verified server document; its JSON remains immutable. */
export function matchesHandoffIntegrationTarget(schema:FormSchemaDraft, recorded:unknown){
 const target=formIntegrationTarget(schema)
 if(JSON.stringify(recorded)===JSON.stringify(target))return true
 if(target.kind!=='replacement'||target.originalRoute!=='stockMovement'||!recorded||typeof recorded!=='object')return false
 return Object.keys(recorded).length===2 && 'kind' in recorded && recorded.kind===unavailableSource.kind &&
   'reason' in recorded && recorded.reason===unavailableSource.reason
}
