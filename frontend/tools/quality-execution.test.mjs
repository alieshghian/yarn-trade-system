import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {apiKey,assertCacheOutput} from './quality-api-build.mjs'
import {archiveSourceFiles,verifySourceArchiveReference} from './quality-source-archive.mjs'
import {digest,unitKey,evidenceStore} from './quality-evidence.mjs'
import {selectAffectedSuites} from './quality-impact.mjs'
import {readRegistry} from './approved-contract-integrity.mjs'
import {shipmentFromSnapshot} from '../src/components/base-form/invoiceShipments.ts'

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'gt-inputs-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const put=(name,v='')=>{const path=join(root,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,v)}
  return {root,put}
}
test('API excludes UI and tests but includes embedded frontend assets, SDK and backend',t=>{
  const {root,put}=fixture(t)
  put('src/YarnTrade.Api/YarnTrade.Api.csproj','<EmbeddedResource Include="../../frontend/src/container.json"/>')
  const key=()=>apiKey(root,'8')
  const before=key()
  put('frontend/src/a.ts','changed')
  put('tests/a.cs','changed')
  assert.equal(key(),before)
  assert.notEqual(apiKey(root,'9'),before)
  put('frontend/src/container.json','{}')
  assert.notEqual(key(),before)
  const after=key()
  put('src/YarnTrade.Api/a.cs','changed')
  assert.notEqual(key(),after)
})
test('API compilation refuses the managed runtime even with a stale or absent stamp',t=>{
  const {root,put}=fixture(t)
  assert.doesNotThrow(()=>assertCacheOutput(root))
  put('source-identity.txt','stale')
  assert.throws(()=>assertCacheOutput(root),/outside the installed runtime/)
  rmSync(join(root,'source-identity.txt'))
  mkdirSync(join(root,'App_Data'))
  assert.throws(()=>assertCacheOutput(root),/outside the installed runtime/)
})
test('shipping dependencies and ambiguity include live development checks',async t=>{
  const {root,put}=fixture(t)
  const registry=await readRegistry()
  const files=['frontend/src/forms/ShipmentLoadingEntry.tsx','frontend/src/units.ts']
  put(files[0],"import '../units'")
  put(files[1])
  const select=name=>selectAffectedSuites(root,registry,files,new Set([name])).map(s=>s.id)
  assert.ok(select(files[1]).includes('shipping.receipt-live'))
  assert.ok(select(files[0]).includes('shipping.container-report'))
  assert.equal(select('unknown.props').length,registry.suites.length+registry.developmentChecks.length)
  assert.deepEqual(select('docs/note.md'),[])
})
test('cache checks authentication, dependency edits and refuses live lanes',t=>{
  const {root,put}=fixture(t)
  for(const name of ['src/dateEntry.test.mjs','src/dateCalendar.ts','src/persianDate.ts','package.json',
    'package-lock.json','tools/quality-evidence.mjs','tools/approved-form-gate.mjs','tools/approved-contract-integrity.mjs',
    'tests/approved-form-contracts.json']) put(name)
  const checks=[{file:'src/dateEntry.test.mjs',lane:'unit'}]
  const key=unitKey(checks,root)
  assert.ok(key)
  const cache=evidenceStore(root)
  cache.save(key,{tap:'passed'})
  assert.equal(cache.load(key).tap,'passed')
  const file=key+'.json'
  put(file,readFileSync(join(root,file),'utf8').replace('passed','forged'))
  assert.equal(cache.load(key),undefined)
  put('src/persianDate.ts','changed')
  assert.notEqual(unitKey(checks,root),key)
  assert.equal(cache.load(unitKey(checks,root)),undefined)
  put('src/persianDate.ts')
  put('package-lock.json','changed')
  assert.notEqual(unitKey(checks,root),key)
  assert.equal(unitKey([{...checks[0],lane:'integration'}],root),undefined)
})
test('Laboratory snapshot preserves shipment precedence and skips malformed rows',()=>{
  assert.deepEqual(shipmentFromSnapshot('1',{},'{'),[])
  const rows=[{containerNumber:'A'},{billOfLading:'B'}]
  assert.deepEqual(shipmentFromSnapshot('1',{internalNumber:'X'},JSON.stringify({rows:[...rows,{}],supplier:'S'})),
    [{id:'1',number:'X',supplier:'S',rows,shipment:undefined}])
})

test('Development source archive preserves raw line endings and rejects tampering',t=>{
  const {root,put}=fixture(t)
  const output=join(root,'backup')
  mkdirSync(output)
  const crlf='first\r\nsecond\r\n'
  const lf='untouched\n'
  put('file with space.ts',crlf)
  put('untracked.ts',lf)
  const sources=[
    {name:'file with space.ts',sha:digest(crlf),length:Buffer.byteLength(crlf)},
    {name:'missing.ts',sha:null,length:0},
    {name:'untracked.ts',sha:digest(lf),length:Buffer.byteLength(lf)}
  ]
  const reference=archiveSourceFiles(root,output,sources)
  verifySourceArchiveReference(output,reference)
  assert.deepEqual(JSON.parse(readFileSync(join(output,'source.files.json')))[1],['missing.ts',null])
  put('backup/source.files.json','[]')
  assert.throws(()=>verifySourceArchiveReference(output,reference),/inventory changed/)
})