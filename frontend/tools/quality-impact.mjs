import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, posix, resolve } from 'node:path'
import { parseSync } from 'vite'

const webFile = /^frontend\/(?:src|tests)\/.+\.(?:[cm]?[jt]sx?|css|json|html)$/
const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.css', '/index.ts', '/index.tsx']
const byFilename = name => basename(name).replace(/\.[^.]+$/, '')

export function affectedSuites(checkout, base, registry) {
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', windowsHide: true })
  const paths = args => git(...args).split('\0').filter(Boolean)
  const resolvedBase = git('rev-parse', '--verify', base + '^{commit}').trim()
  const pending = new Set(paths(['ls-files', '-z', '--others', '--exclude-standard']))
  const changed = new Set([...paths(['diff', '--name-only', '--no-renames', '-z', resolvedBase, '--']), ...pending])
  const tracked = [...new Set([...paths(['ls-files', '-z', '--cached']), ...pending])]
  return selectAffectedSuites(checkout, registry, tracked, changed)
}

export function selectAffectedSuites(checkout, registry, tracked, changed) {
  const all = [...registry.suites, ...(registry.developmentChecks ?? [])]
  const relevant = [...changed].filter(name => !/^(?:docs\/.*\.md|README\.md|artifacts\/|review-artifacts\/|frontend\/\.vite-[^/]+\/)/.test(name))
  if (!relevant.length) return []
  if (relevant.some(name => !webFile.test(name))) return all
  const files = tracked.filter(name => webFile.test(name) && existsSync(resolve(checkout, name)))
  const names = new Set(files)
  const graph = new Map()
  for (const name of files) {
    const source = readFileSync(resolve(checkout, name), 'utf8')
    const references = []
    if (/\.[cm]?[jt]sx?$/.test(name)) {
      const parsed = parseSync(name, source)
      if (parsed.errors.length) return all
      for (const item of parsed.module.staticImports) references.push(item.moduleRequest.value)
      for (const item of parsed.module.staticExports) for (const entry of item.entries) {
        if (entry.moduleRequest) references.push(entry.moduleRequest.value)
      }
      for (const item of parsed.module.dynamicImports) {
        const { start, end } = item.moduleRequest
        const literal = /^(['"])(.*)\1$/.exec(source.slice(start, end).trim())
        if (!literal && relevant.includes(name)) return all
        if (literal) references.push(literal[2])
      }
    }
    for (const match of source.matchAll(/(?:@import\s+|new URL\(\s*|\b(?:src|href)=\s*)['"](\.[^'"]+)['"]/g)) references.push(match[1])
    graph.set(name, references.filter(ref => ref.startsWith('.')).flatMap(ref => {
      const stem = posix.normalize(posix.join(dirname(name).replaceAll('\\', '/'), ref))
      const target = extensions.map(ext => stem + ext).find(path => names.has(path))
      return target ? [target] : []
    }))
  }
  if (relevant.some(name => !names.has(name))) return all

  const targets = new Map()
  function register(file, ids) {
    targets.set(file, new Set([...(targets.get(file) ?? []), ...ids]))
  }
  for (const file of files) {
    if (/\/Shipment[^/]+\.tsx$|\/shipmentJourney\.css$/.test(file))
      register(file, all.filter(check=>check.id.startsWith('shipping.')).map(check=>check.id))
  }
  for (const form of registry.forms) {
    const ids = form.capabilities.flatMap(capability => capability.checks)
    const roots = form.dependencies.flatMap(dependency => [dependency, 'frontend/' + dependency, ...files.filter(
      file => basename(file) === dependency || byFilename(file) === dependency,
    )])
    for (const file of roots) register(file, ids)
  }
  for (const suite of all) if (suite.file) register('frontend/' + suite.file, [suite.id])

  const callers = new Map()
  for (const [file, dependencies] of graph) for (const dependency of dependencies) {
    if (!callers.has(dependency)) callers.set(dependency, [])
    callers.get(dependency).push(file)
  }
  // Runtime entry points and live HTTP tests have no static import edge.
  const mustRun = new Set(relevant.some(path => path.startsWith('frontend/src/'))
    ? (registry.developmentChecks ?? []).map(check => check.id) : [])
  for (const start of relevant) {
    const seen = new Set([start])
    const attributed = new Set()
    for (const file of seen) {
      for (const id of targets.get(file) ?? []) attributed.add(id)
      for (const caller of callers.get(file) ?? []) seen.add(caller)
    }
    // A changed file with unknown callers must never be treated as irrelevant.
    if (!attributed.size) return all
    for (const check of attributed) mustRun.add(check)
  }
  return all.filter(suite => mustRun.has(suite.id))
}
