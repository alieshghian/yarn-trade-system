import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { selectAffectedSuites } from './quality-impact.mjs'

test('shared dependencies trace to both forms and unknown inputs keep the full gate mandatory', async () => {
  const checkout = await mkdtemp(join(tmpdir(), 'global-trade-impact-'))
  const files = {
    'frontend/src/date.ts': 'export const date = true',
    'frontend/src/purchase.ts': "export { date } from './date'",
    'frontend/src/dispatch.ts': "export const dispatch = () => import('./date')",
    'frontend/src/unowned.ts': 'export const unowned = true',
  }
  try {
    for (const [file, source] of Object.entries(files)) {
      const path = join(checkout, file)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, source)
    }
    const suites = [{id:'purchase'}, {id:'dispatch'}, {id:'persons'}]
    const forms = [['purchase','purchase'], ['dispatch','dispatch']].map(([file,id]) => ({
      dependencies: ['src/' + file + '.ts'], capabilities: [{ checks: [id] }],
    }))
    const select = (...changed) => selectAffectedSuites(checkout, { suites, forms }, Object.keys(files), changed).map(s => s.id)
    assert.deepEqual(select('frontend/src/date.ts'), ['purchase','dispatch'])
    assert.deepEqual(select('frontend/src/purchase.ts'), ['purchase'])
    assert.deepEqual(select('frontend/src/purchase.ts','frontend/src/unowned.ts'), ['purchase','dispatch','persons'])
    assert.deepEqual(select('frontend/package-lock.json'), ['purchase','dispatch','persons'])
    assert.deepEqual(select('docs/note.md'), [])
  } finally { await rm(checkout, { recursive:true, force:true }) }
})
