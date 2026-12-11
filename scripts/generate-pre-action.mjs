import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { parseDocument } from 'yaml'

const root = new URL('../', import.meta.url)
const baseYamlContent = await readFile(new URL('action.yml', root), 'utf8')
const document = parseDocument(baseYamlContent)
if (document.errors.length > 0) throw document.errors[0]

const runs = document.get('runs').toJSON()
document.commentBefore = ' Generated from ../action.yml by npm run build. Do not edit directly.'
document.set('name', 'CargoWall eBPF Firewall — early startup')
document.set('description', 'Start CargoWall before regular steps and subsequent action pre hooks')
document.set('runs', {
  ...runs,
  pre: posix.join('..', runs.main),
  main: posix.join('..', 'dist/pre-variant-main-phase/index.js'),
  post: posix.join('..', runs.post),
})

const generated = document.toString()
const destination = new URL('pre/action.yml', root)
if (process.argv.includes('--check')) {
  const current = await readFile(destination, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (current !== generated) {
    throw new Error('pre/action.yml is out of date. Run npm run build and commit the result.')
  }
} else {
  await mkdir(new URL('pre/', root), { recursive: true })
  await writeFile(destination, generated)
}
