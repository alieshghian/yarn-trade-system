import { getCountries, getCountryCallingCode, type CountryCode } from 'libphonenumber-js/max'

const normalize=(value:string)=>value.normalize('NFKD').replace(/\p{M}|[\s\p{P}\u200c\u200d]/gu,'')
  .replace(/[يى]/g,'ی').replace(/ك/g,'ک').toLowerCase()

const countries=getCountries()
const names=new Map<string,CountryCode>()
const persianNames=new Intl.DisplayNames('fa',{type:'region',fallback:'none'})
const englishNames=new Intl.DisplayNames('en',{type:'region',fallback:'none'})

export const telephoneCountries=countries.map(iso=>({
  iso,code:'+'+getCountryCallingCode(iso),fa:persianNames.of(iso)??iso,en:englishNames.of(iso)??iso,
  flag:String.fromCodePoint(...[...iso].map(letter=>0x1f1e6+letter.charCodeAt(0)-65))
})).sort((a,b)=>new Intl.Collator('fa').compare(a.fa,b.fa))

export type TelephoneCountry = typeof telephoneCountries[number]
export function matchesTelephoneCountry(country:TelephoneCountry,query:string) {
  const normalized=normalize(query.replace(/[۰-۹٠-٩]/g,x=>String(x.charCodeAt(0)&15))).replace(/^\+/,'')
  return names.get(normalized)===country.iso||[country.fa,country.en,country.iso,country.code.slice(1)]
    .some(value=>normalize(value).includes(normalized))
}

for(const locale of ['fa','en','tr','zh','ar']){
  const localized=new Intl.DisplayNames(locale,{type:'region',fallback:'none'})
  for(const iso of countries){
    const name=localized.of(iso)
    if(name)names.set(normalize(name),iso)
  }
}
for(const iso of countries)names.set(normalize(iso),iso)
for(const [iso,aliases] of [
  ['TR',['Turkey','Türkiye','ترکیه']],['GB',['UK','Britain','انگلیس','بریتانیا']],
  ['US',['USA','America','آمریکا']],['AE',['UAE','امارات']],['CN',['چین']]
] as const) for(const alias of aliases)names.set(normalize(alias),iso)

export const countrySuggestions=countries.map(iso=>persianNames.of(iso)??iso).sort(new Intl.Collator('fa').compare)
const turkishCities=new Set(['استانبول','Istanbul','İstanbul','آنکارا','Ankara','ازمیر','İzmir','بورسا','Bursa'].map(normalize))

export function defaultDialingCode(country:string,city:string) {
  return '+'+getCountryCallingCode(defaultTelephoneCountry(country,city))
}
export function defaultTelephoneCountry(country:string,city:string):CountryCode {
  return names.get(normalize(country))??(!country.trim()&&turkishCities.has(normalize(city))?'TR':'IR')
}
