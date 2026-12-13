import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,readdirSync,copyFileSync,mkdirSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {qualityIdentity} from './quality-identity.mjs'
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
export function assertCacheOutput(build) {
  if (existsSync(join(build,'App_Data')) || existsSync(join(build,'source-identity.txt')))
    throw Error('API compilation is restricted to the build cache, outside the installed runtime')
}
const evidenceRoot=join(root,'frontend/test-results/approved-gate')
const storeForBuilds=()=>evidenceStore(join(evidenceRoot,'api'))
const stampFor=({commit,checkout,source})=>[commit,checkout,source].join('.')
export function ensureApi(build){
  assertCacheOutput(build)
  const store=storeForBuilds()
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
  return manifest
}

function assertInstalled(config) {
  const runtime=resolve(config.RuntimeRoot)
  const proof=storeForBuilds().load('installed-'+digest(runtime))
  const stamp=join(runtime,'source-identity.txt')
  if (!proof || proof.source!==config.SourceIdentity ||
      proof.receipt!==digest(readFileSync(config.DevelopmentReceipt)) ||
      proof.hash!==digest(JSON.stringify(outputs(runtime))) ||
      !existsSync(stamp) || readFileSync(stamp,'utf8').trim()!==proof.source)
    throw Error('Installed API, authenticated manifest, receipt and source stamp do not agree')
}

function readVerifiedConfig(path) {
  const config=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
  if(config.SourceIdentity!==stampFor(qualityIdentity(root))) throw Error('Configuration differs from the canonical source')
  execFileSync(process.execPath,[join(root,'frontend/tools/approved-form-gate.mjs'),'verify-development',config.DevelopmentReceipt],
    {cwd:join(root,'frontend'),stdio:'inherit'})
  return config
}

async function offline() {
  for(const [host,port] of [['127.0.0.1',5224],['127.0.0.1',5173],['127.1.0.1',5173]]) {
    await new Promise((ok,fail)=>{
      const probe=createServer()
      probe.once('error',()=>fail(Error('Stop the verified services before API installation')))
      probe.listen({host,port,exclusive:true},()=>probe.close(error=>error?fail(error):ok()))
    })
  }
}

async function installApi(build,config) {
  const runtime=resolve(config.RuntimeRoot)
  if(!existsSync(join(runtime,'App_Data'))) throw Error('The existing canonical API runtime is required')
  const prior=JSON.parse(readFileSync(config.RollbackVerification,'utf8'))
  const authenticated=storeForBuilds().load(prior.authenticatedBuildKey)
  const before=outputs(runtime)
  if (!authenticated || authenticated.hash!==digest(JSON.stringify(before)) ||
      !prior.archives?.length || !prior.archives.every(([name,sha])=>
        /^[\w.-]+$/.test(name) && digest(readFileSync(join(dirname(config.RollbackVerification),name)))===sha))
    throw Error('The existing API is not covered by the verified rollback archive')
  const archives=dirname(config.RollbackVerification)
  const archived=(archive,name)=>execFileSync('tar',['-xOf',join(archives,archive),name],{maxBuffer:32_000_000})
  const receiptBytes=archived('receipt.tar','receipt.json')
  const receipt=JSON.parse(receiptBytes)
  const signing=evidenceStore(join(evidenceRoot,'attestations'))
  if(receipt.status!=='DEVELOPMENT PASS' || stampFor(receipt.identity)!==prior.identity ||
      !/^run-[a-zA-Z0-9]+$/.test(receipt.run) ||
      signing.load(digest(receiptBytes))!==receipt.run ||
      digest(readFileSync(join(evidenceRoot,receipt.run,'commands.log')))!==receipt.log)
    throw Error('Rollback receipt and local attestation do not agree')
  if(!prior.archives.some(([name])=>name==='source.tar'))
    throw Error('Rollback requires the exact prior checkout source archive')
  const inventory=archived('source.tar','source.files.json')
  const sources=JSON.parse(inventory)
  if(!Array.isArray(sources) || !sources.length ||
      digest(sources.map(entry=>JSON.stringify(entry)).join(''))!==receipt.identity.source)
    throw Error('Rollback source inventory differs from the authenticated receipt')
  if(receipt.sourceArchive){
    const archivedSource=prior.archives.find(([name])=>name==='source.tar')
    if(archivedSource[1]!==receipt.sourceArchive.archive || digest(inventory)!==receipt.sourceArchive.inventory)
      throw Error('Rollback source archive differs from the signed receipt')
  }
  for(const [name,sha] of sources)
    if(name.includes('\\') || name.split('/').some(part=>!part || part==='.' || part==='..') ||
        (!receipt.sourceArchive && sha!==null && digest(archived('source.tar',name))!==sha))
      throw Error('Rollback source archive differs from its authenticated inventory')
  for(const [name,sha] of before)
    if(digest(archived('api.tar',name))!==sha) throw Error('Rollback archive differs from installed API bytes')
  await offline()
  const manifest=ensureApi(build)
  const accepted=new Set(manifest.map(([name])=>name))
  if (before.some(([name])=>!accepted.has(name))) throw Error('Unexpected installed files; explicit reconciliation is required')
  await offline()
  if(config.SourceIdentity!==stampFor(qualityIdentity(root))) throw Error('Source changed before API installation')
  const stamp=join(runtime,'source-identity.txt')
  const previousStamp=existsSync(stamp) ? readFileSync(stamp) : null
  const previous=new Map(before)
  const touched=[]
  const hash=digest(JSON.stringify(manifest))
  let stampChanged=false
  try {
    for(const [name,sha] of manifest){
      const target=join(runtime,name)
      if(existsSync(target)&&digest(readFileSync(target))===sha) continue
      touched.push(name)
      mkdirSync(dirname(target),{recursive:true})
      copyFileSync(join(build,name),target)
    }
    if(digest(JSON.stringify(outputs(runtime)))!==hash) throw Error('API installation failed byte verification')
    if(config.SourceIdentity!==stampFor(qualityIdentity(root))) throw Error('Source changed during API installation')
    writeFileSync(stamp+'.new',config.SourceIdentity+'\n',{flag:'wx'})
    renameSync(stamp+'.new',stamp)
    stampChanged=true
    storeForBuilds().save('installed-'+digest(runtime),{
      source:config.SourceIdentity,receipt:digest(readFileSync(config.DevelopmentReceipt)),hash
    })
  } catch(error) {
    for(const name of touched){
      const target=join(runtime,name)
      if(previous.has(name)) writeFileSync(target,archived('api.tar',name))
      else rmSync(target,{force:true})
    }
    if(stampChanged){
      if(previousStamp) writeFileSync(stamp,previousStamp)
      else rmSync(stamp,{force:true})
    }
    if(digest(JSON.stringify(outputs(runtime)))!==authenticated.hash)
      throw Error('Automatic recovery failed byte verification; use the verified rollback archive', {cause:error})
    throw error
  }
  assertInstalled(config)
}

if(process.argv[1] && resolve(process.argv[1])===import.meta.filename){
  const [command,path,build,...extra]=process.argv.slice(2)
  if(extra.length || !path || !['verify-installed','install','build'].includes(command) ||
      (command==='install' ? !build : Boolean(build)))
    throw Error('Use build <cache>, verify-installed <config>, or install <config> <cache>. Direct deployment is disabled.')
  if(command==='build') ensureApi(resolve(path))
  else {
    const config=readVerifiedConfig(path)
    if(command==='install') await installApi(resolve(build),config)
    else assertInstalled(config)
  }
}
