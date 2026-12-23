import { expect } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { installHerdr, uninstallHerdr } from '../src/herdr.ts'
import { script, temporaryFolder } from './program.ts'

const herdrHomeIn = (home = temporaryFolder()): { readonly herdr: string; readonly record: string; readonly cmod: string } => {
  const herdr = join(home, '.config', 'herdr-app')
  mkdirSync(herdr, { recursive: true })
  mkdirSync(join(home, 'cmod-data'), { recursive: true })
  const data = process.env['XDG_DATA_HOME']
  process.env['XDG_DATA_HOME'] = join(home, 'data')
  whenTestEnds(() => {
    if (data === undefined) delete process.env['XDG_DATA_HOME']
    else process.env['XDG_DATA_HOME'] = data
  })
  return { herdr, record: join(home, 'cmod-data', 'herdr.json'), cmod: script(join(home, 'data', 'cmod', 'programs', 'cmod'), '#!/bin/sh\n') }
}
const jsonOf = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

test("the Herdr app's Claude Code starts through cmod, which releases it once idle and opens it again in its tab, and an uninstall gives back the person's own command", async () => {
  const { herdr, record, cmod } = herdrHomeIn()
  writeFileSync(join(herdr, 'programs.json'), JSON.stringify({ programs: { claude: { name: 'Claude', run: ['claude', '--model', 'opus'] } } }))

  await installHerdr(record, herdr)
  await installHerdr(record, herdr)
  const installed = jsonOf(join(herdr, 'programs.json'))
  await uninstallHerdr(record, herdr)

  expect(installed).toEqual({ programs: { claude: { name: 'Claude', run: [cmod, 'sessions', 'start', '--attach'] } } })
  expect(jsonOf(join(herdr, 'programs.json'))).toEqual({ programs: { claude: { name: 'Claude', run: ['claude', '--model', 'opus'] } } })
})

test("an install keeps what the person added after cmod's start command, and an uninstall still gives back the command from before anyhost", async () => {
  const { herdr, record, cmod } = herdrHomeIn()
  const file = join(herdr, 'programs.json')
  writeFileSync(file, JSON.stringify({ programs: { claude: { name: 'Claude', run: ['claude', '--model', 'opus'] } } }))
  await installHerdr(record, herdr)
  writeFileSync(file, JSON.stringify({ programs: { claude: { name: 'Claude', run: ['/old/cmod', 'sessions', 'start', '--attach', '--agent-type', 'cto'] } } }))

  await installHerdr(record, herdr)
  const installed = jsonOf(file)
  await uninstallHerdr(record, herdr)

  expect(installed).toEqual({ programs: { claude: { name: 'Claude', run: [cmod, 'sessions', 'start', '--attach', '--agent-type', 'cto'] } } })
  expect(jsonOf(file)).toEqual({ programs: { claude: { name: 'Claude', run: ['claude', '--model', 'opus'] } } })
})

test("an update takes out the pane, the anyhost layout with its sizes and clicks, and the keys an earlier anyhost placed in the Herdr app, and keeps a key the person changed since", async () => {
  const { herdr, record } = herdrHomeIn()
  const pane = 'export default class Pane {}\n'
  mkdirSync(join(herdr, 'mods', 'anyhost'), { recursive: true })
  mkdirSync(join(herdr, 'layouts', '.state'), { recursive: true })
  writeFileSync(join(herdr, 'mods', 'anyhost', 'main.js'), pane)
  writeFileSync(join(herdr, 'layouts', 'main.json'), JSON.stringify({ id: 'root', type: 'row', children: [] }))
  writeFileSync(join(herdr, 'layouts', 'anyhost.json'), JSON.stringify({ id: 'root', type: 'row', children: [], toast: 'anyhost' }))
  writeFileSync(join(herdr, 'layouts', '.state', 'anyhost.json'), '{"sizes":{"spaces":180}}\n')
  writeFileSync(join(herdr, 'keys.json'), JSON.stringify({ global: { 'cmd-w': 'tab.close' }, 'layout:anyhost': { 'cmd-w': 'anyhost.close', 'cmd-t': 'files.open' } }))
  writeFileSync(join(herdr, 'programs.json'), JSON.stringify({ programs: { claude: { name: 'Claude' } } }))
  const fingerprint = createHash('sha256').update(pane).digest('hex')
  writeFileSync(record, JSON.stringify({ mod: { 'main.js': fingerprint }, keys: { 'cmd-w': 'anyhost.close', 'cmd-t': 'anyhost.new' }, claude: { run: null }, switched: true }))

  await installHerdr(record, herdr)

  expect(readdirSync(join(herdr, 'mods'))).toEqual([])
  expect(readdirSync(join(herdr, 'layouts')).sort()).toEqual(['.state', 'main.json'])
  expect(readdirSync(join(herdr, 'layouts', '.state'))).toEqual([])
  expect(jsonOf(join(herdr, 'keys.json'))).toEqual({ global: { 'cmd-w': 'tab.close' }, 'layout:anyhost': { 'cmd-t': 'files.open' } })
})

test('an install places no pane, layout or keys in a Herdr app that has none', async () => {
  const { herdr, record } = herdrHomeIn()
  mkdirSync(join(herdr, 'layouts'), { recursive: true })
  writeFileSync(join(herdr, 'layouts', 'main.json'), JSON.stringify({ id: 'root', type: 'row', children: [] }))
  writeFileSync(join(herdr, 'keys.json'), JSON.stringify({ global: { 'cmd-w': 'tab.close', 'cmd-p': 'mod.open:picker' } }))

  await installHerdr(record, herdr)

  expect(readdirSync(herdr).sort()).toEqual(['keys.json', 'layouts'])
  expect(readdirSync(join(herdr, 'layouts'))).toEqual(['main.json'])
  expect(jsonOf(join(herdr, 'keys.json'))).toEqual({ global: { 'cmd-w': 'tab.close', 'cmd-p': 'mod.open:picker' } })
})
