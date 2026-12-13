import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {lstatSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {isAbsolute, join, relative, sep} from 'node:path'
import {digest} from './quality-evidence.mjs'
import {qualityIdentity} from './quality-identity.mjs'

const archiveName = 'source.tar'
const inventoryName = 'source.files.json'

export function archiveDevelopmentSource(root, directory, source) {
  const entries = []
  assert.deepEqual(qualityIdentity(root, (name, sha, length) => entries.push({name, sha, length})),
    source, 'Source changed before capturing the development archive')
  const result = archiveSourceFiles(root, directory, entries)
  assert.deepEqual(qualityIdentity(root), source, 'Source changed while capturing the development archive')
  return result
}

export function archiveSourceFiles(root, directory, entries) {
  const checkout = realpathSync(root)
  const archive = join(directory, archiveName)
  const inventory = Buffer.from(JSON.stringify(entries.map(({name, sha}) => [name, sha]), null, 2))
  const listing = join(directory, 'source.paths')
  const present = entries.filter(({sha}) => sha !== null)
  for (const {name} of entries) {
    assert.ok(!isAbsolute(name) && !/[\r\n\0\\]/.test(name) &&
      name.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('-')),
    'Unsafe source archive path')
  }
  for (const {name} of present) {
    const file = join(checkout, name)
    const relativePath = relative(checkout, realpathSync(file))
    assert.ok(!isAbsolute(relativePath) && !relativePath.startsWith('..'+sep) && lstatSync(file).isFile(),
      'Source archive entries must be regular files inside the checkout')
  }
  writeFileSync(join(directory, inventoryName), inventory, {flag:'wx'})
  writeFileSync(listing, present.map(({name}) => name).join('\n')+'\n', {flag:'wx'})
  try {
    execFileSync('tar', ['-cf', archive, '-T', listing], {cwd:checkout})
    execFileSync('tar', ['-rf', archive, inventoryName], {cwd:directory})
    const expectedSize = present.reduce((sum, {length}) => sum + length, inventory.length)
    const written = execFileSync('tar', ['-xOf', archive], {maxBuffer:expectedSize+65536})
    assert.equal(written.length, expectedSize, 'Incorrect source archive payload size')
    let offset = 0
    for (const {name, sha, length} of [...present, {name:inventoryName, sha:digest(inventory), length:inventory.length}]) {
      assert.equal(digest(written.subarray(offset, offset+length)), sha, 'Source archive bytes changed: '+name)
      offset += length
    }
    return { archive:digest(readFileSync(archive)), inventory:digest(inventory) }
  } finally {
    rmSync(listing)
  }
}

export function verifySourceArchiveReference(directory, reference) {
  assert.equal(digest(readFileSync(join(directory, archiveName))), reference.archive, 'Development source archive changed')
  assert.equal(digest(readFileSync(join(directory, inventoryName))), reference.inventory, 'Development source inventory changed')
}
