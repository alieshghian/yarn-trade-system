import {calculateLoading,placeVirtualSections} from './engine.ts'
import {blockContainer,blockRegistry,blockRegistryVersion,defaultPalletSingleHeightMm,palletSingleHeightsMm,visualCapacityCbm,visualLengthMm} from './blockRegistry.ts'
import type {BlockCategory,BlockEquipment,BlockPlan,BlockPlanInput,CommercialRow,VirtualSection} from './blockTypes.ts'

type Choice={lengths:number[];penalty:number;retained:number}
const emptyChoice:Choice={lengths:[],penalty:0,retained:0}
/** Bounded integer-mm DP: one canonical combination per reachable total. */
function choices(category:BlockCategory, variants:readonly number[], limit:number):Map<number,Choice>{
  const spec=blockRegistry[category],dp=new Map<number,Choice>([[0,emptyChoice]])
  for(let total=10;total<=limit;total+=10){
    let best:Choice|undefined
    for(const length of variants){const prior=dp.get(total-length);if(!prior)continue
      const candidate={lengths:[...prior.lengths,length].sort((a,b)=>a-b),penalty:prior.penalty+(length-spec.nominalLengthMm)**2,retained:0}
      if(!best||candidate.penalty<best.penalty||candidate.penalty===best.penalty&&(candidate.lengths.length<best.lengths.length||candidate.lengths.length===best.lengths.length&&candidate.lengths.join(',')<best.lengths.join(',')))best=candidate
    }
    if(best)dp.set(total,best)
  }
  return dp
}
const catalogs=new Map<string,Map<number,Choice>>()
function rowChoices(row:CommercialRow, previous:BlockPlanInput['previousPlacements'], limit:number, span:number, equipment?:BlockEquipment){
  if(row.fixedLengthsMm){const lengths=[...row.fixedLengthsMm];return [[lengths.reduce((sum,length)=>sum+length,0),{lengths,penalty:0,retained:0}]] as const}
  if(row.commercialCBM===0)return [[0,emptyChoice]] as const
  const spec=blockRegistry[row.category]
  const lengths=equipment?.geometry[row.category].lengthsMm??spec.lengthsMm
  const key=JSON.stringify([row.category,span,lengths])
  const catalog=catalogs.get(key)??choices(row.category,lengths,span)
  catalogs.set(key,catalog)
  const variants=new Map(catalog)
  const prefix:number[]=[]
  let prefixLength=0,prefixPenalty=0
  for(const block of previous??[]){
    if(block.rowId!==row.id||block.category!==row.category)continue
    if(!lengths.includes(block.length)||prefixLength+block.length>limit)break
    prefix.push(block.length)
    prefixLength+=block.length
    prefixPenalty+=(block.length-spec.nominalLengthMm)**2
    for(const [tailLength,tail] of catalog){
      const length=prefixLength+tailLength
      if(length>limit)break
      variants.set(length,{lengths:[...prefix,...tail.lengths],penalty:prefixPenalty+tail.penalty,retained:prefix.length})
    }
  }
  return [...variants].filter(([length])=>length<=limit).sort(([a],[b])=>a-b)
}

type State={choice:Choice;prior?:State;covered:number;retained:number;localError:number;penalty:number}

/** Keep the best path for every reachable total; no per-row or beam pruning. */
function balanceRows(rows:readonly CommercialRow[],limit:number,previous:BlockPlanInput['previousPlacements'],span:number,capacity:number,equipment?:BlockEquipment){
  let states=new Map<number,State>([[0,{choice:emptyChoice,covered:0,retained:0,localError:0,penalty:0}]])
  for(const row of rows){
    const target=row.commercialCBM*span/capacity
    const variants=rowChoices(row,previous,limit,span,equipment)
    const next=new Map<number,State>()
    for(const [total,state] of states){
      for(const [length,choice] of variants){
        const combined=total+length
        if(combined>limit)break
        const retained=state.retained+choice.retained
        const covered=state.covered+Number(length>0)
        const localError=state.localError+(length-target)**2
        const penalty=state.penalty+choice.penalty
        const current=next.get(combined)
        const errorDelta=current?localError-current.localError:0
        if(!current||covered>current.covered||covered===current.covered&&(
          errorDelta< -1e-8||Math.abs(errorDelta)<=1e-8&&(retained>current.retained||
            retained===current.retained&&penalty<current.penalty))){
          next.set(combined,{choice,prior:state,covered,retained,localError,penalty})
        }
      }
    }
    states=next
  }
  const path:Choice[]=[]
  let best:State|undefined, bestLength=-1
  for(const [length,state] of states)if(!best||state.covered>best.covered||state.covered===best.covered&&length>bestLength){best=state;bestLength=length}
  for(let state=best;state?.prior;state=state.prior)path.push(state.choice)
  return path.reverse()
}
export function planCargoBlocks(input:BlockPlanInput):BlockPlan{
  const equipment=input?.equipment
  const span=equipment?.interior.length??visualLengthMm
  const capacity=equipment?.capacityCBM??visualCapacityCbm
  const interior=equipment?.interior??{...blockContainer,length:span}
  const result:BlockPlan={registryVersion:blockRegistryVersion,status:'advisory',rows:[],placements:[],unplaced:[],remainingLengthMm:span,requestedOperationalRatio:0,visualBoundingCBM:null,physical:null,errors:[],warnings:[]}
  if(!input||!Array.isArray(input.rows)){result.status='invalid-input';result.errors.push('EXPECTED_INVOICE_ROWS');return result}
  const rows:readonly CommercialRow[]=input.rows
  const ids=new Set<string>()
  for(const row of rows){
    if(!row||typeof row.id!=='string'||!row.id.trim()||ids.has(row.id)||typeof row.invoiceRowId!=='string'||!row.invoiceRowId.trim()||!Object.hasOwn(blockRegistry,row.category)||!Number.isFinite(row.commercialCBM)||row.commercialCBM<0||row.commercialCBM>1000000||[row.loadingOrder,row.unloadingOrder].some(v=>v!==undefined&&(!Number.isSafeInteger(v)||v<0)))result.errors.push('INVALID_COMMERCIAL_ROW')
    if(row?.fixedLengthsMm&&(!Object.hasOwn(blockRegistry,row.category)||!Array.isArray(row.fixedLengthsMm)||row.fixedLengthsMm.some((length:number)=>!(equipment?.geometry[row.category].lengthsMm??blockRegistry[row.category].lengthsMm).includes(length))))result.errors.push('INVALID_FIXED_LENGTHS')
    if(row)ids.add(row.id)
  }
  const width=input.verifiedCargoWidthMm
  const palletSingleHeight=input.palletSingleHeightMm??defaultPalletSingleHeightMm
  if(!palletSingleHeightsMm.includes(palletSingleHeight))result.errors.push('INVALID_PALLET_SINGLE_HEIGHT')
  if(width!==null&&(!Number.isSafeInteger(width)||width<=0||width>interior.width))result.errors.push('INVALID_VERIFIED_CARGO_WIDTH')
  if(equipment&&rows.some(row=>row&&Object.hasOwn(blockRegistry,row.category)&&row.commercialCBM>0&&
    (equipment.geometry[row.category].widthMm>interior.width||equipment.geometry[row.category].heightMm>interior.height)))result.errors.push('SECTION_BOUNDS')
  if(result.errors.length){result.status='invalid-input';return result}
  if(!equipment&&width===null&&rows.some(row=>row.category!=='PALLET'&&row.commercialCBM>0))result.warnings.push('MISSING_VERIFIED_CARGO_WIDTH: length-only provisional view; width containment and top view cannot be certified.')
  if(input.physical){
    if(equipment||!input.physical.container||input.physical.container.id!=='40HC'||input.physical.container.internal?.length!==blockContainer.length||input.physical.container.internal?.width!==blockContainer.width||input.physical.container.internal?.height!==blockContainer.height||!Array.isArray(input.physical.cargo)||input.physical.cargo.some(c=>!c||!input.rows.some(row=>row.invoiceRowId===c.invoiceRowId)))result.errors.push('PHYSICAL_INPUT_ID_OR_CONTAINER_MISMATCH')
    else result.physical=calculateLoading(input.physical.container,input.physical.cargo)
  }
  if(!result.physical)result.warnings.push('PHYSICAL_DATA_MISSING: package dimensions, gross weights, payload and assembly feasibility are not verified.')
  else result.warnings.push('Physical package plan is separate evidence; it does not certify assembly into virtual sections.')
  const requested=rows.reduce((sum,row)=>sum+row.commercialCBM,0)
  result.requestedOperationalRatio=requested/capacity
  // Search only totals whose CBM fits the request and the visual envelope.
  // The tolerance covers binary representation of exact decimal boundaries.
  const requestedLimit=Math.min(requested,capacity)
  const limit=Math.floor((requestedLimit*span/capacity+1e-9)/10)*10
  const fixedLength=rows.reduce((sum,row)=>sum+(row.fixedLengthsMm?.reduce((length,block)=>length+block,0)??0),0)
  if(fixedLength>limit){result.status='invalid-input';result.errors.push('FIXED_LENGTH_EXCEEDS_LIMIT');return result}
  const standardFull=limit===span&&rows.filter(row=>row.commercialCBM>0).length===1&&!fixedLength
  const allocations=balanceRows(rows,limit,standardFull?undefined:input.previousPlacements,span,capacity,equipment)
  const sections:VirtualSection[]=rows.flatMap((row,index)=>{
    const spec=blockRegistry[row.category]
    const geometry=equipment?.geometry[row.category]
    return allocations[index].lengths.map((length,i)=>({
      id:JSON.stringify([row.id,i+1]),rowId:row.id,registryId:spec.id,
      category:row.category,length,width:geometry?.widthMm??spec.widthMm??width,height:geometry?.heightMm??(row.category==='PALLET'?2*palletSingleHeight:spec.heightMm),
      ...(equipment&&{loadingOrder:row.loadingOrder,unloadingOrder:row.unloadingOrder}),
    }))
  })
  const palletHeight=2*palletSingleHeight
  const placed=placeVirtualSections(interior,sections,{preserveInputOrder:true,advisoryPalletHeightMm:equipment?undefined:palletHeight})
  if(placed.placements.some(block=>block.category==='PALLET'&&block.height>interior.height))result.warnings.push('PALLET_HEIGHT_EXCEEDS_INTERIOR')
  result.placements=placed.placements;result.unplaced=placed.unplaced;result.errors.push(...placed.errors)
  let residual=0
  result.rows=rows.map(row=>{
    const lengthsMm=result.placements.filter(s=>s.rowId===row.id).map(s=>s.length),allocatedLengthMm=lengthsMm.reduce((a,b)=>a+b,0)
    const targetLengthMm=row.commercialCBM*span/capacity
    const allocatedPlanningCBM=capacity*allocatedLengthMm/span
    residual+=allocatedLengthMm-targetLengthMm
    const physicalItems=input.physical?.cargo.filter(c=>c.invoiceRowId===row.invoiceRowId)
    const physicalBoundingCBM=equipment
      ?result.placements.filter(s=>s.rowId===row.id).reduce((sum,s)=>sum+s.length*s.width!*s.height/1e9,0)
      :physicalItems?.length&&result.physical?.status==='calculated'?physicalItems.reduce((sum,c)=>sum+c.quantity*c.packaging.dimensions.length*c.packaging.dimensions.width*c.packaging.dimensions.height/1e9,0):null
    return {...row,targetLengthMm,lengthsMm,allocatedLengthMm,allocatedPlanningCBM,deviationCBM:allocatedPlanningCBM-row.commercialCBM,cumulativeResidualMm:residual,unallocatedCommercialCBM:Math.max(0,row.commercialCBM-allocatedPlanningCBM),physicalBoundingCBM}
  })
  result.remainingLengthMm=span-result.placements.reduce((sum,s)=>sum+s.length,0)
  const widthUnknown=!equipment&&width===null&&rows.some(row=>row.category!=='PALLET'&&row.commercialCBM>0)
  result.visualBoundingCBM=widthUnknown?null:result.placements.reduce((sum,s)=>sum+s.length*(s.width??0)*s.height/1e9,0)
  if(result.rows.some(row=>row.commercialCBM>0&&!row.allocatedLengthMm))result.warnings.push('SOME_ROWS_HAVE_NO_FEASIBLE_BLOCK')
  if(result.unplaced.length)result.warnings.push('Some virtual sections could not respect bounds or mandatory orders.')
  if(result.errors.length)result.status='invalid-input'
  return result
}
