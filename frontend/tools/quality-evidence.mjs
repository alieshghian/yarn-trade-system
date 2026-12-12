import {createHash,createHmac,randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {release} from 'node:os'
import {fileURLToPath} from 'node:url'

export const digest = value => createHash('sha256').update(value).digest('hex')
const frontend = fileURLToPath(new URL('../',import.meta.url))
// Only these deterministic, Node-builtins-only suites can replay. The dependency
// lists include data-URL imports produced by the tests themselves.
const base = 'src/components/base-form/'
const dates = ['src/dateCalendar.ts','src/persianDate.ts']
const pure = new Map([
  ['src/dateEntry.test.mjs',dates],
  [base+'excelGrid.test.mjs',[base+'excelGrid.ts',base+'laboratoryOperationalBehavior.json']],
  ['src/forms/CustomerReceiptModel.test.mjs',[...dates,'src/forms/CustomerReceiptModel.ts',
    'src/laboratoryPreview.ts',base+'groupedNumber.ts']],
])
// Require a new dependency audit if a pure suite or its imports change.
const audited=new Set([
  "e7b3ad74602902c4efc49a81d43ec03339e7f1b94c515717df65118708eda60f",
  "4ebf4932952a024e493072d4440bd9ebd0b3050dfa1c2a5f8b12367f4b433600",
  "015cb4eb6494466b964366d9a7d4a9d6cc809c0193cb49f422a97d8ca75a5c40"
])
export function unitKey(checks, root=frontend) {
  const file=checks[0].file
  if (!pure.has(file) || checks.some(c=>c.lane!=='unit'||c.file!==file) ||
      process.env.NODE_OPTIONS || process.env.NODE_V8_COVERAGE || process.env.NODE_PATH) return
  const files=[file,...pure.get(file),'package.json','package-lock.json','tools/quality-evidence.mjs',
    'tools/approved-form-gate.mjs','tools/approved-contract-integrity.mjs','tests/approved-form-contracts.json']
  const inputs=files.map(name=>[name,digest(readFileSync(join(root,name)))])
  if (root===frontend && !audited.has(digest(JSON.stringify(inputs.slice(0,1+pure.get(file).length))))) return
  return digest(JSON.stringify([root,checks,inputs,process.execPath,digest(readFileSync(process.execPath)),
    process.versions,process.platform,release(),process.arch,Intl.DateTimeFormat().resolvedOptions(),
    process.env.TZ,process.env.LANG,process.env.LC_ALL,process.env.NODE_ENV,process.env.CI]))
}

// Keep the verifier secret outside exported run logs and evidence bundles.
export function evidenceStore(directory) {
  mkdirSync(directory,{recursive:true})
  const path=join(directory,'.local-key')
  if(!existsSync(path)) writeFileSync(path,randomBytes(32),{flag:'wx',mode:0o600})
  const secret=readFileSync(path)
  if(secret.length!==32) throw Error('Invalid local evidence key')
  const sign = payload=>createHmac('sha256',secret).update(JSON.stringify(payload)).digest('hex')
  return {
    save(key,data) {
      const payload={key,data}
      const target=join(directory,key+'.json')
      const staging=target+'.'+process.pid
      writeFileSync(staging,JSON.stringify({payload,mac:sign(payload)}))
      renameSync(staging,target)
    },
    load(key) {
      try {
        const {payload,mac}=JSON.parse(readFileSync(join(directory,key+'.json'),'utf8'))
        if(payload.key===key && sign(payload)===mac) return payload.data
      } catch(error) {
        if(error.code!=='ENOENT' && !(error instanceof SyntaxError)) throw error
      }
    }
  }
}
