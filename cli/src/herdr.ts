import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { run } from './claude.ts'
import { cmodPath } from './device.ts'
import { terminalAt } from './hc.ts'

type Programs = { programs?: Record<string, { run?: string[] } & Record<string, unknown>> } & Record<string, unknown>

export const herdrHome = (): string => process.env['HERDR_APP_HOME'] || join(process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config'), 'herdr-app')

type Fingerprints = Readonly<Record<string, string>>
type Installed = {
  readonly mod?: Fingerprints | undefined
  readonly keys?: Readonly<Record<string, string>> | undefined
  readonly claude?: { readonly run: readonly string[] | null } | undefined
}

const MOD = 'anyhost'
const HERDR_HELPERS = ['gpui-kit.d.ts', 'jsconfig.json']

const fingerprint = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const textOf = async (path: string): Promise<string | undefined> => (existsSync(path) ? await readFile(path, 'utf8') : undefined)

const isAsInstalled = async (folder: string, files: Fingerprints): Promise<boolean> => {
  if (!existsSync(folder)) return false
  const found = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .filter((path) => !path.split('/').some((part) => part.startsWith('.')))
    .filter((path) => !HERDR_HELPERS.includes(path) || files[path] !== undefined)
  if (found.length !== Object.keys(files).length || found.some((path) => files[path] === undefined)) return false
  for (const path of found) if (fingerprint(await readFile(join(folder, path), 'utf8')) !== files[path]) return false
  return true
}

async function removeMod(home: string, was: Installed): Promise<void> {
  const folder = join(home, 'mods', MOD)
  if (was.mod !== undefined && (await isAsInstalled(folder, was.mod))) await rm(folder, { recursive: true, force: true })
}

const LAYOUT = 'anyhost'

async function removeLayout(home: string): Promise<void> {
  await rm(join(home, 'layouts', `${LAYOUT}.json`), { force: true })
  await rm(join(home, 'layouts', '.state', `${LAYOUT}.json`), { force: true })
}

type Keys = Record<string, Record<string, unknown>>

const SECTION = `layout:${LAYOUT}`

async function unbindKeys(home: string, was: Installed): Promise<void> {
  const file = join(home, 'keys.json')
  const read = await textOf(file)
  if (read === undefined) return
  const keys = JSON.parse(read) as Keys
  const section: Record<string, unknown> = { ...keys[SECTION] }
  for (const [key, action] of Object.entries(was.keys ?? {})) if (section[key] === action) delete section[key]
  const next = Object.keys(section).length === 0 ? Object.fromEntries(Object.entries(keys).filter(([name]) => name !== SECTION)) : { ...keys, [SECTION]: section }
  if (JSON.stringify(next) !== JSON.stringify(keys)) await writeFile(file, `${JSON.stringify(next, null, 2)}\n`)
}

async function removePane(home: string, was: Installed): Promise<void> {
  await removeMod(home, was)
  await removeLayout(home)
  await unbindKeys(home, was)
}

const herdrApp = (): string | undefined => Bun.which('herdr-app', { PATH: `${process.env['PATH'] ?? ''}:${join(homedir(), '.local', 'bin')}` }) ?? undefined

const recordOf = async (record: string): Promise<Installed> => JSON.parse((await textOf(record)) ?? '{}') as Installed

export async function installHerdr(record: string, home = herdrHome()): Promise<void> {
  if (!existsSync(home)) return
  const was = await recordOf(record)
  await removePane(home, was)
  const installed: Installed = { claude: await startClaudeThroughCmod(home, was) }
  await mkdir(dirname(record), { recursive: true })
  await writeFile(record, `${JSON.stringify(installed, null, 2)}\n`)
}

export async function uninstallHerdr(record: string, home = herdrHome()): Promise<void> {
  if (!existsSync(home)) return
  const was = await recordOf(record)
  await removePane(home, was)
  await restoreClaude(home, was)
}

const writeClaudeRun = async (file: string, programs: Programs, run: readonly string[] | null): Promise<void> => {
  const claude = Object.fromEntries(Object.entries(programs.programs?.['claude'] ?? {}).filter(([name]) => name !== 'run'))
  const written: Programs = { ...programs, programs: { ...programs.programs, claude: run === null ? claude : { ...claude, run: [...run] } } }
  if (JSON.stringify(written) !== JSON.stringify(programs)) await writeFile(file, `${JSON.stringify(written, null, 2)}\n`)
}

const START = ['sessions', 'start', '--attach']

async function startClaudeThroughCmod(home: string, was: Installed): Promise<Installed['claude']> {
  const file = join(home, 'programs.json')
  const read = await textOf(file)
  if (read === undefined) return was.claude
  const programs = JSON.parse(read) as Programs
  const run = programs.programs?.['claude']?.run
  const added = START.every((word, index) => run?.[index + 1] === word) ? (run ?? []).slice(START.length + 1) : []
  await writeClaudeRun(file, programs, [await cmodPath(), ...START, ...added])
  return was.claude ?? { run: run ?? null }
}

async function restoreClaude(home: string, was: Installed): Promise<void> {
  const file = join(home, 'programs.json')
  const read = await textOf(file)
  if (read === undefined || was.claude === undefined) return
  await writeClaudeRun(file, JSON.parse(read) as Programs, was.claude.run)
}

export const PLACES = ['focus', 'peek', 'tab', 'right', 'down', 'hide'] as const
export type Place = (typeof PLACES)[number]
type Shown = { readonly spaces: readonly { readonly id: string; readonly tabs: readonly { readonly id: string; readonly terminals: readonly { readonly terminal: string; readonly pane: string | null }[] }[] }[] }

const VIEW = 'export PATH="$HOME/.local/bin:$PATH"; hc label "$HC_TERMINAL_ID" "anyhost.view=$1"; exec hc attach "$2"'
const UNKNOWN = 'no running terminal'
const KNOWN_MS = Number(process.env['ANYHOST_KNOWN_MS'] ?? 10_000)
const KNOWN_EVERY_MS = 100

async function showOnce(app: string, session: string, terminal: string, place: Place, isPlaced: boolean): Promise<boolean> {
  const say = async (command: string, args: Record<string, unknown>): Promise<void> => void (await run([app, 'do', command, JSON.stringify(args)]))
  const shown = JSON.parse(await run([app, 'ls'])) as Shown
  const listed = shown.spaces.flatMap(({ tabs }) => tabs).flatMap(({ terminals }) => terminals).find((each) => each.terminal === terminal)
  if (listed === undefined && isPlaced) return false
  const pane = listed?.pane ?? null
  if (place === 'peek') await say('terminal.peek', { terminal })
  else if (place === 'hide') {
    if (pane !== null) await say('terminal.park', { terminal })
  } else if (pane === null) await say('terminal.keep', { terminal, place: place === 'focus' ? 'tab' : place })
  else if (place === 'focus' || place === 'tab') await say('agent.focus', { terminal })
  else await say('pane.split', { direction: place, argv: ['sh', '-c', VIEW, 'view', session, terminal] })
  return true
}

export async function showTerminal(session: string, terminal: string, place: Place): Promise<void> {
  const app = herdrApp()
  if (app === undefined) throw new Error('The Herdr app is not installed on this machine, so no screen here shows the session.')
  const isPlaced = (await terminalAt(terminal))?.labels['herdr.space'] !== undefined
  for (const started = Date.now(); ; await Bun.sleep(KNOWN_EVERY_MS)) {
    const isLate = Date.now() - started > KNOWN_MS
    const isShown = await showOnce(app, session, terminal, place, isPlaced).catch((error: unknown) => {
      if (isLate || !String(error).includes(UNKNOWN)) throw error
      return false
    })
    if (isShown) return
    if (isLate) throw new Error(`The Herdr app did not list ${terminal} within ${KNOWN_MS / 1000} s of its start, so anyhost showed it nowhere.`)
  }
}
