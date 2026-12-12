import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,readdirSync,copyFileSync,mkdirSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {digest,evidenceStore} from './quality-evidence.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const project='src/YarnTrade.Api'
const options=['-c','Release','--no-restore','-p:UseAppHost=false']
function files(directory,skip=[]) {
  if(!existsSync(directory)) return []
  return readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
    if(skip.includes(entry.name)) return []
    if(entry.isSymbolicLink()) throw Error('Unexpected build link: '+entry.name)
    return entry.isDirectory()?files(join(directory,entry.name)).map(name=>entry.name+'/'+name):[entry.name]
  })
}
const hashes=(base,names)=>names.map(name=>[name,existsSync(join(base,name))?digest(readFileSync(join(base,name))):null])
export function apiKey(base=root,sdk=execFileSync('dotnet',['--version'],{cwd:base,encoding:'utf8'}).trim()){
  const inputs=files(join(base,project),['bin','obj','App_Data']).map(name=>project+'/'+name)
  const xml=readFileSync(join(base,project,'YarnTrade.Api.csproj'),'utf8')
  for(const [,name] of xml.matchAll(/Include="(\.\.[^"]+)"/g)) {
    if(/[*?$]/.test(name)) throw Error('Unresolved external build input: '+name)
    inputs.push(project+'/'+name.replaceAll('\\','/'))
  }
  for(const dir of ['','src/',project+'/']) for(const name of ['global.json','Directory.Build.props','Directory.Build.targets','Directory.Packages.props','NuGet.Config']) inputs.push(dir+name)
  for(const name of ['project.assets.json','YarnTrade.Api.csproj.nuget.g.props','YarnTrade.Api.csproj.nuget.g.targets']) inputs.push(project+'/obj/'+name)
  const env=Object.entries(process.env).filter(([k])=>/^(DOTNET_|MSBUILD|NUGET_|Configuration$|Platform$)/i.test(k)).sort()
  return digest(JSON.stringify([base,sdk,process.platform,process.arch,options,env,hashes(base,inputs),digest(readFileSync(import.meta.filename))]))
}

function outputs(dir) {
  return hashes(dir,files(dir,['App_Data']).filter(name=>/\.(?:dll|pdb|json|gz|so|dylib|exe)$/i.test(name)))
}
export function ensureApi(build,destination=build){
  const store=evidenceStore(join(root,'frontend/test-results/approved-gate/api'))
  const key=apiKey()
  const hit=store.load(key)
  let manifest=outputs(build)
  if(!hit || hit.build!==build || hit.hash!==digest(JSON.stringify(manifest)) || !existsSync(join(build,'YarnTrade.Api.dll'))){
    execFileSync('dotnet',['build',project,...options,'-o',build],{cwd:root,stdio:'inherit'})
    if(key!==apiKey()) throw Error('API inputs changed during compilation')
    manifest=outputs(build)
    if(!manifest.some(([name])=>name==='YarnTrade.Api.dll')) throw Error('Missing API binary')
    store.save(key,{build,hash:digest(JSON.stringify(manifest))})
    console.log('API built',key)
  } else console.log('Verified API build reused',key)
  if(destination!==build) for(const [name,hash] of manifest){
    const target=join(destination,name)
    if(existsSync(target)&&digest(readFileSync(target))===hash) continue
    mkdirSync(dirname(target),{recursive:true})
    copyFileSync(join(build,name),target)
    if(digest(readFileSync(target))!==hash) throw Error('API deployment mismatch '+name)
  }
}
if(process.argv[1] && resolve(process.argv[1])===import.meta.filename){
  if(!process.argv[2]) throw Error('Expected existing gate build path')
  ensureApi(resolve(process.argv[2]),process.argv[3]?resolve(process.argv[3]):undefined)
}
