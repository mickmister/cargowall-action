import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { spawnSync } from 'child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import * as path from 'path'
import { parse } from 'yaml'

const root = path.resolve(__dirname, '..')
const directories: string[] = []
let initialize: string
let publish: string

beforeAll(async () => {
  // Exercise the real entry points and toolkit command files in separate Node
  // processes. Only installation/process startup is replaced; no host changes.
  const initialized = await build({
    entryPoints: [path.join(__dirname, 'main.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false,
    plugins: [{
      name: 'startup-fixture',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/(setup|start)$/ }, args => ({ path: args.path, namespace: 'fixture' }))
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
          contents: args.path === './setup' ? `
            export async function setup() {
              if (process.env.TEST_STARTUP === 'setup-failure') throw new Error('setup failed');
              return process.env.TEST_STARTUP !== 'unsupported-setup';
            }
          ` : `
            import * as core from '@actions/core';
            import { appendFileSync } from 'fs';
            export async function start() {
              appendFileSync(process.env.TEST_START_CALLS, 'start\\n');
              core.saveState('cargowall-spawned-at', '10000');
              if (process.env.TEST_STARTUP === 'unsupported-start') {
                core.setOutput('supported', 'false');
                return { supported: false, pid: null };
              }
              core.saveState('cargowall-pid', '123');
              if (process.env.TEST_STARTUP === 'partial-failure') throw new Error('config verification failed');
              core.setOutput('supported', 'true');
              core.setOutput('pid', 123);
              return { supported: true, pid: 123 };
            }
          `,
          resolveDir: root,
        }))
      },
    }],
  })
  initialize = initialized.outputFiles[0].text
  publish = (await build({
    entryPoints: [path.join(__dirname, 'pre-variant-main-phase.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false,
  })).outputFiles[0].text
})

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

// Read the toolkit's delimiter-form command records. The harness passes these
// into a fresh process as STATE_*; it does not emulate runner scheduling.
function commands(file: string): Record<string, string> {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  const values: Record<string, string> = {}
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i].indexOf('<<')
    if (marker === -1) continue
    const name = lines[i].slice(0, marker)
    const delimiter = lines[i].slice(marker + 2)
    const value: string[] = []
    while (++i < lines.length && lines[i] !== delimiter) value.push(lines[i])
    values[name] = value.join('\n')
  }
  return values
}

function fixture(scenario = 'ready') {
  const directory = mkdtempSync(path.join(tmpdir(), 'cargowall-pre-test-'))
  directories.push(directory)
  const stateFile = path.join(directory, 'state')
  const outputFile = path.join(directory, 'output')
  const callsFile = path.join(directory, 'calls')
  const scriptFile = path.join(directory, 'entry.cjs')
  for (const file of [stateFile, outputFile, callsFile]) writeFileSync(file, '')
  // Inherit no saved action state from the surrounding test environment.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('STATE_')))
  function run(script: string, state: Record<string, string> = {}) {
    writeFileSync(stateFile, '')
    writeFileSync(outputFile, '')
    writeFileSync(scriptFile, script)
    const child = spawnSync(process.execPath, [scriptFile], {
      cwd: root,
      env: {
        ...env,
        TEST_STARTUP: scenario,
        TEST_START_CALLS: callsFile,
        GITHUB_STATE: stateFile,
        GITHUB_OUTPUT: outputFile,
        ...Object.fromEntries(Object.entries(state).map(([key, value]) => [`STATE_${key}`, value])),
      },
      encoding: 'utf8',
    })
    if (child.error) throw child.error
    return { code: child.status, log: child.stdout + child.stderr, state: commands(stateFile), outputs: commands(outputFile) }
  }
  return { run, calls: () => readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean) }
}

describe('pre-start action', () => {
  it('keeps initialization in main for the root action and shares that script with variant pre', () => {
    const main = parse(readFileSync(path.join(root, 'action.yml'), 'utf8'))
    const pre = parse(readFileSync(path.join(root, 'pre/action.yml'), 'utf8'))
    expect(main.runs).not.toHaveProperty('pre')
    expect(main.inputs).not.toHaveProperty('start-phase')
    expect(pre.inputs).toEqual(main.inputs)
    expect(pre.outputs).toEqual(main.outputs)
    expect(pre.runs).toEqual({
      using: main.runs.using,
      pre: `../${main.runs.main}`,
      main: '../dist/pre-variant-main-phase/index.js',
      post: `../${main.runs.post}`,
      'post-if': main.runs['post-if'],
    })
  })

  it('initializes in pre exactly once and publishes its outputs from a fresh main process', () => {
    const f = fixture()
    const pre = f.run(initialize)
    expect(pre.code, pre.log).toBe(0)
    const main = f.run(publish, pre.state)
    expect(main.code, main.log).toBe(0)
    expect(main.outputs).toEqual({ supported: 'true', pid: '123' })
    expect(pre.state).toMatchObject({ 'cargowall-pid': '123', 'cargowall-spawned-at': '10000' })
    expect(f.calls()).toEqual(['start'])
  })

  it.each(['unsupported-setup', 'unsupported-start'])('forwards %s without retrying', scenario => {
    const f = fixture(scenario)
    const pre = f.run(initialize)
    expect(pre.code, pre.log).toBe(0)
    const main = f.run(publish, pre.state)
    expect(main.code, main.log).toBe(0)
    expect(main.outputs).toEqual({ supported: 'false' })
    expect(f.calls()).toHaveLength(scenario === 'unsupported-setup' ? 0 : 1)
    if (scenario === 'unsupported-setup') expect(pre.state['cargowall-skipped']).toBe('true')
  })

  it.each(['setup-failure', 'partial-failure'])('never retries %s, preserving any post state', scenario => {
    const f = fixture(scenario)
    const pre = f.run(initialize)
    expect(pre.code).toBe(1)
    expect(pre.log).toContain(scenario === 'setup-failure' ? 'setup failed' : 'config verification failed')
    const main = f.run(publish, pre.state)
    expect(main.code).toBe(1)
    expect(main.log).toContain('pre initialization did not complete')
    expect(main.outputs).toEqual({})
    expect(f.calls()).toHaveLength(scenario === 'setup-failure' ? 0 : 1)
    if (scenario === 'partial-failure') {
      expect(pre.state).toMatchObject({ 'cargowall-pid': '123', 'cargowall-spawned-at': '10000' })
    }
  })

  it('fails clearly when the pre hook did not run, rather than starting late', () => {
    const f = fixture()
    const main = f.run(publish)
    expect(main.code).toBe(1)
    expect(main.log).toContain('local actions do not support pre hooks')
    expect(main.outputs).toEqual({})
    expect(f.calls()).toEqual([])
  })

  it('rejects an unknown saved outcome rather than treating it as successful startup', () => {
    const f = fixture()
    const main = f.run(publish, { 'cargowall-startup-result': 'unexpected' })
    expect(main.code).toBe(1)
    expect(main.log).toContain('Invalid saved CargoWall startup result')
    expect(main.outputs).toEqual({})
    expect(f.calls()).toEqual([])
  })

  it.each(['', '0', '-1', '123junk', '9007199254740992'])('rejects a ready outcome with invalid pid %j', pid => {
    const f = fixture()
    const main = f.run(publish, { 'cargowall-startup-result': 'ready', 'cargowall-pid': pid })
    expect(main.code).toBe(1)
    expect(main.log).toContain('without a valid saved pid')
    expect(main.outputs).toEqual({})
    expect(f.calls()).toEqual([])
  })
})
