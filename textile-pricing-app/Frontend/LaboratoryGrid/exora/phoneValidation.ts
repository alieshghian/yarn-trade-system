import { AsYouType, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'
import metadata from 'libphonenumber-js/metadata.max.json'
import type { ChangeEvent } from 'react'

export type PhoneKind = 'fixed' | 'mobile' | 'international'

export function normalizePhoneDigits(value:string) {
  return value.replace(/[۰-۹٠-٩]/g,digit=>String(digit.charCodeAt(0)&15))
}

export function formatInternationalNumber(value:string) {
  const normalized=normalizePhoneDigits(value)
  if(!/^\+[\d ()-]+$/.test(normalized))return value
  const number=parsePhoneNumberFromString(normalized,{extract:false})
  if(!number?.isPossible())return value
  return number.formatInternational().replace(/[()]/g,'').replace(/[\s-]+/g,' ')
}

export function formatInternationalPhoneEntry(value:string) {
  const normalized=normalizePhoneDigits(value)
  if(!/^\+[\d ()-]*$/.test(normalized))return value
  return new AsYouType().input(normalized).replace(/[()]/g,'').replace(/[\s-]+/g,' ')
}

export function formatNationalPhoneDigits(code:string,national:string,country?:CountryCode) {
  const prefix=code+' '
  const formatted=new AsYouType(country).input(code+national)
  return formatted.startsWith(prefix)?formatted.slice(prefix.length).replace(/[()]/g,'').replace(/[\s-]+/g,' '):national
}

export function updateFormattedPhoneInput(
  event:ChangeEvent<HTMLInputElement>,
  format:(value:string)=>string,
  normalize:(value:string)=>string,
  onChange:(value:string)=>void
) {
  const input=event.currentTarget
  const before=normalizePhoneDigits(input.value.slice(0,input.selectionStart??input.value.length))
  const target=before.replace(/\D/g,'').length
  const value=normalize(normalizePhoneDigits(input.value))
  onChange(value)
  requestAnimationFrame(()=>{
    if(document.activeElement!==input)return
    const formatted=format(value)
    let position=0, digits=0
    while(position<formatted.length&&digits<target){
      if(/\d/.test(formatted[position]))digits++
      position++
    }
    while(formatted[position]===' ')position++
    input.setSelectionRange(position,position)
  })
}
type PhoneResult = {number:string} | {field:'code'|'text';message:string}
type PhoneState = {state:'valid';number:string} | {state:'incomplete'|'invalid';field:'code'|'text';message:string}
type NumberPattern = {full:string;prefix:string}
type Plan = [string,string,string,number[],unknown?,string?,unknown?,unknown?,unknown?,unknown?,unknown?,(0|[string,number[]?])[]?]

const plans=new Map<string,Plan[]>()
for(const plan of [...Object.values(metadata.countries),...Object.values(metadata.nonGeographic??{})] as Plan[]){
  const code='+'+plan[0]
  plans.set(code,[...(plans.get(code)??[]),plan])
}
const phoneCallingCodes=[...plans.keys()]

const codeError='پیش‌شمارهٔ کشور معتبر نیست.'
const incompleteError='شماره را کامل وارد کنید.'
const typeError:Record<PhoneKind,string>={
  fixed:'شماره با الگوی تلفن ثابت این کشور سازگار نیست.',
  mobile:'شماره با الگوی تلفن همراه این کشور سازگار نیست.',
  international:'شماره با طرح شماره‌گذاری این کشور سازگار نیست.'
}

// libphonenumber ships regular expressions for complete numbers. Build their
// prefix language so a partial entry is accepted only while it can be completed.
const prefixes=new Map<string,RegExp>()
function prefixPattern(pattern:string) {
  const cached=prefixes.get(pattern)
  if(cached)return cached
  const tokens=pattern.match(/\(\?:|\(|\)|\||\[[^\]]+\]|\\d|\{\d+(?:,\d+)?\}|\?|[0-9]/g)??[]
  if(tokens.join('')!==pattern)throw new Error('Unsupported libphonenumber metadata pattern')
  let index=0
  const choices=(values:string[])=>values.length===1?values[0]:'(?:'+values.join('|')+')'
  function group():NumberPattern {
    const branches:NumberPattern[]=[]
    do {
      if(tokens[index]==='|')index++
      const sequence:NumberPattern[]=[]
      while(index<tokens.length&&tokens[index]!==')'&&tokens[index]!=='|'){
        const token=tokens[index++]
        let atom:NumberPattern
        if(token==='('||token==='(?:'){
          const child=group()
          index++
          atom={full:'(?:'+child.full+')',prefix:child.prefix}
        }else atom={full:token,prefix:''}
        const modifier=tokens[index]
        if(modifier==='?'||modifier?.startsWith('{')){
          index++
          const max=modifier==='?'?1:Number(modifier.slice(1,-1).split(',').at(-1))
          atom={full:atom.full+modifier,prefix:atom.full+'{0,'+(max-1)+'}'+atom.prefix}
        }
        sequence.push(atom)
      }
      branches.push(sequence.reduceRight<NumberPattern>((suffix,atom)=>({
        full:atom.full+suffix.full,prefix:choices([atom.prefix,atom.full+suffix.prefix])
      }),{full:'',prefix:'(?!)'}))
    }while(tokens[index]==='|')
    return {full:choices(branches.map(branch=>branch.full)),prefix:choices(branches.map(branch=>branch.prefix))}
  }
  const compiled=new RegExp('^(?:'+group().prefix+')$')
  prefixes.set(pattern,compiled)
  return compiled
}

export function phoneInputState(code:string,national:string,kind:PhoneKind,iso?:CountryCode):PhoneState {
  const prefix=code.trim(), digits=national.replace(/\D/g,'')
  const selected=iso?metadata.countries[iso] as Plan:undefined
  const regions=selected&&'+'+selected[0]===prefix?[selected]:plans.get(prefix)
  if(!regions){
    const partial=phoneCallingCodes.some(candidate=>candidate.startsWith(prefix))
    return {state:partial?'incomplete':'invalid',field:'code',message:codeError}
  }
  if(!digits)return {state:'incomplete',field:'text',message:incompleteError}
  const parsed=parsePhoneNumberFromString(prefix+digits,{extract:false})
  const type=parsed?.getType()
  if(parsed?.isValid()&&(!selected||parsed.getPossibleCountries().includes(iso!))&&(kind==='international'||type==='FIXED_LINE_OR_MOBILE'||
    type===(kind==='fixed'?'FIXED_LINE':'MOBILE')))return {state:'valid',number:parsed.number}
  const partial=regions.some(plan=>{
    const types=plan[11]??[]
    const fixed=types[0],mobile=types[1]
    const descriptions=kind==='international'?types:kind==='fixed'?[fixed]:[mobile]
    const patterns=descriptions.flatMap(type=>type&&type[0]?[type]:[])
    // An empty mobile pattern explicitly marks countries with a shared fixed/mobile pattern.
    if(kind==='mobile'&&mobile&&mobile[0]===''&&fixed&&fixed[0])patterns.push(fixed)
    if(kind==='international'&&!patterns.length)patterns.push([plan[2],plan[3]])
    return patterns.some(([pattern,lengths])=>{
      const candidates=plan[5]&&digits.startsWith(plan[5])?[digits,digits.slice(plan[5].length)]:[digits]
      return candidates.some(candidate=>candidate.length<Math.max(...(lengths??plan[3]))&&prefixPattern(pattern).test(candidate))
    })
  })
  return partial?{state:'incomplete',field:'text',message:incompleteError}:{state:'invalid',field:'text',message:typeError[kind]}
}

export function internationalPhone(code:string,national:string,kind:PhoneKind='international',iso?:CountryCode):PhoneResult {
  const result=phoneInputState(code,national,kind,iso)
  return result.state==='valid'?{number:result.number}:{field:result.field,message:result.message}
}

export function splitInternationalPhone(value:string) {
  const parsed=parsePhoneNumberFromString(value)
  return parsed?{code:'+'+parsed.countryCallingCode,text:parsed.nationalNumber,iso:parsed.country}:{code:'',text:value,iso:undefined}
}
