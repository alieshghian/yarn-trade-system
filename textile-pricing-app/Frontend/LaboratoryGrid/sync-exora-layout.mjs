import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adaptExoraLayout } from './adapt-exora-layout.mjs'

// Use the checked-in adapter for ordinary builds. Import upstream changes explicitly.
const worktree = process.env.EXORA_LAYOUT_WORKTREE
const source = worktree && resolve(worktree, 'Client', 'src', 'shared')
const fallback = fileURLToPath(new URL('./exora/', import.meta.url))
function layoutSources() {
  const files = new Map()
  function collect(path) {
    if (files.has(path)) return
    const key = relative(source, path)
    if (key === '..' || key.startsWith('..' + sep)) throw new Error('Layout source is outside the shared Exora directory: ' + path)
    const content = readFileSync(path)
    files.set(path, [key, content])
    if (!/\.[jt]sx?$/.test(path)) return
    for (const match of content.toString('utf8').matchAll(/\b(?:from\s*|import\s*)['"]([.][^'"]+)['"]/g)) {
      if (match[1] === '../api') continue
      const dependency = resolve(dirname(path), match[1])
      const file = ['', '.ts', '.tsx', '.js', '.jsx'].map(ext => dependency + ext).find(existsSync)
      if (!file) throw new Error('Missing shared Exora dependency: ' + dependency)
      collect(file)
    }
  }
  for (const file of ['FormLayout.tsx', 'FormAppearance.tsx', 'SystemDateInput.tsx', 'NumberControl.tsx', 'global-trade-controls.css']) collect(resolve(source, file))
  return files.values()
}

if (!source || !existsSync(source)) {
  if (process.env.EXORA_LAYOUT_WORKTREE) throw new Error('Exora layout worktree was not found.')
  console.log('Using the checked-in Exora layout sources.')
} else {
  const definitions = readFileSync(resolve(source, 'definition-controls.css'), 'utf8')
  const dateStart = definitions.indexOf('.document-number,.document-date')
  if (dateStart === -1) throw new Error('Shared Exora document-date styles were not found.')
  const styles = definitions.slice(dateStart)
  const files = [...layoutSources(), ['document-date.css', Buffer.from(styles)]]
  let adapted
  try {
    adapted = files.map(([file, upstream]) => [file, adaptExoraLayout(file, upstream)])
  } catch (error) {
    const incompatible = error instanceof Error && error.message.startsWith('Review the nested layout adapter for Exora ')
    if (!incompatible || process.env.EXORA_LAYOUT_WORKTREE) throw error
    console.warn(error.message + '. Using the checked-in Exora layout sources.')
    process.exit(0)
  }
  for (const [file, content] of adapted) {
    const destination = resolve(fallback, file)
    const previous = existsSync(destination) ? readFileSync(destination) : null
    if (!previous?.equals(content)) {
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(destination, content)
    }
  }
  console.log('Shared Exora layout sources synchronized.')
}
