import { expect } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { installHerdr, uninstallHerdr } from '../src/herdr.ts'
import { script, temporaryFolder } from './program.ts'

const PANE = join(import.meta.dir, '..', '..', 'herdr', 'anyhost')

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

test("the Herdr app's sidebar shows the inbox over the projects and its button hides it unless the person picks the rail, as Herdr's layouts need two choices, split by a divider the person drags, its panes wear anyhost's header, anyhost draws its notifications at the top right and its terminals' right-click menu, the right panel holds cmod's views beside Files and Changes, and the rest of its layout is as the app ships it", async () => {
  const herdr = join(temporaryFolder(), 'herdr-app')
  mkdirSync(join(herdr, 'layouts'), { recursive: true })
  const lists = { id: 'sidebar-lists', type: 'column', children: [{ id: 'spaces', type: 'block', content: { mod: 'spaces' } }, { id: 'agents', type: 'block', content: { mod: 'agents' } }] }
  const tab = { id: 'main', type: 'block', min: 200, content: { tab: 'active', pane: { gap: 8, header: { content: { mod: 'pane' }, height: 30, position: 'top', reveal: 'always' } } } }
  const files = { id: 'files', type: 'block', content: { mod: 'files' } }
  const changes = { id: 'changes', type: 'block', content: { mod: 'changes' } }
  const panel = { id: 'panel', type: 'column', hidden: true, children: [{ id: 'panel-body', type: 'stack', active: 'files', children: [files, changes] }] }
  const options = { sidebar_button: { kind: 'choice', label: 'Sidebar button', default: 'rail', choices: [{ value: 'rail', label: 'Fold to rail' }, { value: 'hide', label: 'Hide' }] } }
  const main = { id: 'root', type: 'row', options, children: [{ id: 'sidebar', type: 'column', children: [{ id: 'brand', type: 'block' }, lists] }, { id: 'work', type: 'column', children: [{ id: 'tabs', type: 'block', size: { px: 30 }, content: { mod: 'tabs' } }, tab] }, panel] }
  writeFileSync(join(herdr, 'layouts', 'main.json'), JSON.stringify(main))

  await installHerdr(join(herdr, 'herdr.json'), herdr)

  const written = JSON.parse(readFileSync(join(herdr, 'layouts', 'anyhost.json'), 'utf8')) as { toast: string; terminal_menu: string; options: unknown; children: Record<string, unknown>[] & { children?: unknown[] }[] }
  expect([written.toast, written.terminal_menu]).toEqual(['anyhost', 'anyhost'])
  expect(written.options).toEqual({ sidebar_button: { kind: 'choice', label: 'Sidebar button', default: 'hide', choices: [{ value: 'rail', label: 'Fold to rail' }, { value: 'hide', label: 'Hide' }] } })
  expect(written.children[0]?.children?.[1]).toEqual({
    id: 'sidebar-lists',
    type: 'column',
    children: [
      { id: 'spaces', type: 'block', size: { weight: 1 }, min: 136, content: { mod: 'anyhost', props: { view: 'projects' } } },
      { id: 'agents', type: 'block', size: { weight: 2 }, min: 120, content: { mod: 'anyhost' } },
    ],
  })
  expect(written.children[1]).toEqual({
    id: 'work',
    type: 'column',
    children: [
      { id: 'tabs', type: 'block', size: { px: 30 }, content: { mod: 'anyhost', props: { view: 'tabs' } } },
      {
        id: 'views',
        type: 'stack',
        active: 'main',
        min: 200,
        floating: [{ id: 'toasts', content: { mod: 'anyhost', props: { view: 'toasts' } }, edge: 'top', align: 'end' }],
        children: [
          { id: 'main', type: 'block', content: { tab: 'active', pane: { gap: 8, header: { content: { mod: 'anyhost', props: { view: 'pane' } }, height: 30, position: 'top', reveal: 'always' } } } },
          { id: 'tiles', type: 'row', children: [] },
          { id: 'board', type: 'block', content: { mod: 'anyhost', props: { view: 'board' } } },
        ],
      },
    ],
  })
  expect(written.children[2]).toEqual({
    id: 'panel',
    type: 'column',
    hidden: true,
    children: [{ id: 'panel-body', type: 'stack', active: 'files', children: [files, changes, { id: 'cmod', type: 'block', content: { mod: 'cmod', props: { show: 'views', block: 'cmod' } } }] }],
  })
})

test("in the anyhost layout the new-tab key starts a session as the sidebar's New session does, with alt it opens an empty terminal, the tab and pane keys act on the shown window, ctrl-tab walks the windows by recency while the other next-tab keys stay positional, the pane keys' modifier with enter, m, =, -, comma and period promote, cycle the layout, size the master and scroll, and a key the person bound there stays theirs, as the picker key does here", async () => {
  const herdr = join(temporaryFolder(), 'herdr-app')
  mkdirSync(herdr, { recursive: true })
  const global = {
    'cmd-p': 'mod.open:picker',
    'cmd-t': 'tab.new',
    'ctrl-shift-t': 'tab.new',
    'cmd-w': 'tab.close',
    'cmd-shift-w': 'pane.close',
    'ctrl-tab': 'tab.next',
    'ctrl-shift-tab': 'tab.prev',
    'cmd-shift-]': 'tab.next',
    'cmd-shift-[': 'tab.prev',
    'cmd-shift-enter': 'pane.zoom',
    'cmd-alt-left': 'pane.go:left',
    'cmd-alt-right': 'pane.go:right',
    'cmd-alt-up': 'pane.go:up',
    'cmd-alt-down': 'pane.go:down',
    'cmd-alt-shift-left': 'pane.swap:left',
    'cmd-alt-shift-right': 'pane.swap:right',
    'cmd-d': 'pane.split:right',
  }
  writeFileSync(join(herdr, 'keys.json'), JSON.stringify({ global, terminal: { 'cmd-c': 'terminal.copy' }, 'layout:anyhost': { 'cmd-p': 'files.open' } }))
  const record = join(herdr, 'herdr.json')

  await installHerdr(record, herdr)
  await installHerdr(record, herdr)

  expect(jsonOf(join(herdr, 'keys.json'))).toEqual({
    global,
    terminal: { 'cmd-c': 'terminal.copy' },
    'layout:anyhost': {
      'cmd-p': 'files.open',
      'cmd-w': 'anyhost.close',
      'cmd-shift-w': 'anyhost.close-tab',
      'cmd-t': 'anyhost.new',
      'ctrl-shift-t': 'anyhost.new',
      'cmd-alt-t': 'tab.new',
      'cmd-shift-t': 'anyhost.reopen',
      'ctrl-shift-alt-t': 'anyhost.reopen',
      'ctrl-tab': 'anyhost.recent',
      'ctrl-shift-tab': 'anyhost.recent-back',
      'cmd-shift-]': 'anyhost.next',
      'cmd-shift-[': 'anyhost.prev',
      'cmd-shift-enter': 'anyhost.zoom',
      'cmd-alt-left': 'anyhost.go-left',
      'cmd-alt-right': 'anyhost.go-right',
      'cmd-alt-up': 'anyhost.go-up',
      'cmd-alt-down': 'anyhost.go-down',
      'cmd-alt-shift-left': 'anyhost.move-left',
      'cmd-alt-shift-right': 'anyhost.move-right',
      'cmd-alt-enter': 'anyhost.promote',
      'cmd-alt-m': 'anyhost.mode',
      'cmd-alt-=': 'anyhost.grow',
      'cmd-alt--': 'anyhost.shrink',
      'cmd-alt-,': 'anyhost.scroll-left',
      'cmd-alt-.': 'anyhost.scroll-right',
    },
  })
})

test('in the anyhost layout the new-space key starts a session in the project on screen, as the new-tab key does, so no space outside a project opens', async () => {
  const herdr = join(temporaryFolder(), 'herdr-app')
  mkdirSync(herdr, { recursive: true })
  writeFileSync(join(herdr, 'keys.json'), JSON.stringify({ global: { 'cmd-n': 'space.new' } }))

  await installHerdr(join(herdr, 'herdr.json'), herdr)

  expect(jsonOf(join(herdr, 'keys.json'))).toEqual({ global: { 'cmd-n': 'space.new' }, 'layout:anyhost': { 'cmd-n': 'anyhost.new' } })
})

test("an update replaces the pane anyhost installed and keeps one the person edited beside it as Herdr keeps an edited mod, and writes the anyhost layout whole, as Herdr writes its own layouts, keeping the layout's sizes and clicks", async () => {
  const { herdr, record } = herdrHomeIn()
  mkdirSync(join(herdr, 'layouts', '.state'), { recursive: true })
  writeFileSync(join(herdr, 'layouts', 'main.json'), JSON.stringify({ id: 'root', type: 'row', children: [] }))
  await installHerdr(record, herdr)
  writeFileSync(join(herdr, 'mods', 'anyhost', 'main.js'), 'export default class Edited {}\n')
  writeFileSync(join(herdr, 'layouts', 'anyhost.json'), '{"id":"root","type":"row","children":[{"id":"subagents","type":"block"}]}\n')
  writeFileSync(join(herdr, 'layouts', '.state', 'anyhost.json'), '{"sizes":{"spaces":180}}\n')
  const installed = jsonOf(record) as Record<string, unknown>
  writeFileSync(record, JSON.stringify({ ...installed, mod: { 'main.js': 'an older pane' } }))

  await installHerdr(record, herdr)

  expect(readFileSync(join(herdr, 'mods', 'anyhost-edited', 'main.js'), 'utf8')).toBe('export default class Edited {}\n')
  expect(readFileSync(join(herdr, 'mods', 'anyhost', 'main.js'), 'utf8')).toBe(readFileSync(join(PANE, 'main.js'), 'utf8'))
  expect(readdirSync(join(herdr, 'layouts')).sort()).toEqual(['.state', 'anyhost.json', 'main.json'])
  expect(readdirSync(join(herdr, 'layouts', '.state'))).toEqual(['anyhost.json'])
  expect(jsonOf(join(herdr, 'layouts', 'anyhost.json'))).toEqual({ id: 'root', type: 'row', children: [], toast: 'anyhost', terminal_menu: 'anyhost' })
  expect(readFileSync(join(herdr, 'layouts', '.state', 'anyhost.json'), 'utf8')).toBe('{"sizes":{"spaces":180}}\n')
})

test("an uninstall takes out the pane, the anyhost layout with the nodes the pane added and its sizes and clicks, the keys and the Claude Code command anyhost set, and keeps every key the person changed since", async () => {
  const home = temporaryFolder()
  const { herdr, record } = herdrHomeIn(home)
  mkdirSync(join(herdr, 'layouts', '.state'), { recursive: true })
  writeFileSync(join(herdr, 'layouts', 'main.json'), JSON.stringify({ id: 'root', type: 'row', children: [] }))
  writeFileSync(join(herdr, 'layouts', '.state', 'main.json'), '{"sizes":{}}\n')
  writeFileSync(join(herdr, 'keys.json'), JSON.stringify({ global: { 'cmd-p': 'mod.open:picker', 'cmd-w': 'tab.close' } }))
  writeFileSync(join(herdr, 'programs.json'), JSON.stringify({ programs: { claude: { name: 'Claude' } } }))
  await installHerdr(record, herdr)
  writeFileSync(join(herdr, 'layouts', 'anyhost.json'), '{"id":"root","type":"row","children":[{"id":"subagents","type":"block"}]}\n')
  writeFileSync(join(herdr, 'layouts', '.state', 'anyhost.json'), '{"sizes":{"spaces":180}}\n')
  const keys = jsonOf(join(herdr, 'keys.json')) as { global: Record<string, string>; 'layout:anyhost': Record<string, string> }
  writeFileSync(join(herdr, 'keys.json'), JSON.stringify({ ...keys, 'layout:anyhost': { ...keys['layout:anyhost'], 'cmd-w': 'files.open' } }))

  await uninstallHerdr(record, herdr)

  expect(readdirSync(join(herdr, 'mods'))).toEqual([])
  expect(readdirSync(join(herdr, 'layouts')).sort()).toEqual(['.state', 'main.json'])
  expect(readdirSync(join(herdr, 'layouts', '.state'))).toEqual(['main.json'])
  expect(jsonOf(join(herdr, 'keys.json'))).toEqual({ global: keys.global, 'layout:anyhost': { 'cmd-w': 'files.open' } })
  expect(jsonOf(join(herdr, 'programs.json'))).toEqual({ programs: { claude: { name: 'Claude' } } })
})

test('the install gives the pane every icon its code names and every icon in its folder', async () => {
  const { herdr, record } = herdrHomeIn()
  const named = [...readFileSync(join(PANE, 'main.js'), 'utf8').matchAll(/\$\{OWN\}\/([a-z0-9-]+)/g)].map(([, name]) => `${name}.svg`)

  await installHerdr(record, herdr)

  const installed = readdirSync(join(herdr, 'mods', 'anyhost', 'icons')).sort()
  expect({ missing: [...new Set(named)].filter((name) => !installed.includes(name)), installed }).toEqual({ missing: [], installed: readdirSync(join(PANE, 'icons')).sort() })
})
