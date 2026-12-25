import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Role } from './capture.ts'
import type { CmodInterfaces } from 'claude-code'
import plugin from '../../.claude-plugin/plugin.json'
import type * as Protocol from '../../relay/protocol.ts'
import type { Login, Relay } from './relay.ts'
import type { Roots } from './relocate.ts'

export type Device = { readonly id: string; readonly name: string; readonly os: string; readonly arch: string }
export type MachineRoots = Omit<Roots, 'checkout'>

export const stateFolder = (): string => join(process.env['XDG_STATE_HOME'] || join(homedir(), '.local', 'state'), 'anyhost')
const dataHome = (): string => process.env['XDG_DATA_HOME'] || join(homedir(), '.local', 'share')
export const resticProgram = (): string => join(dataHome(), 'anyhost', 'restic')
const cmodStore = (): string => join(dataHome(), 'cmod')
const cmodProgram = (): string => join(cmodStore(), 'programs', 'cmod')
export const dataRoot = (): string => join(cmodStore(), 'data')
export const boardFolder = (): string => join(cmodStore(), 'board')
export const sessionFolders = (): string => join(cmodStore(), 'sessions')
export const boardData = (): DataFolder => ({ mod: 'cmod-board', folder: boardFolder() })

export const rootsHere = (home = homedir()): MachineRoots => ({
  home,
  claudeHome: resolve(process.env['CLAUDE_CONFIG_DIR'] || join(home, '.claude')),
  claudeTmp: join(realpathSync(process.env['CLAUDE_CODE_TMPDIR'] || '/tmp'), `claude-${process.getuid?.() ?? 0}`),
  codexHome: process.env['CODEX_HOME'] || join(home, '.codex'),
})

export function deviceFromEnvironment(): Device {
  const { ANYHOST_DEVICE_ID: id, ANYHOST_DEVICE_NAME: name, ANYHOST_DEVICE_OS: os, ANYHOST_DEVICE_ARCH: arch } = process.env
  if (!id || !name || !os || !arch) throw new Error('anyhost serve runs from the anyhost mod, which passes this machine as ANYHOST_DEVICE_ID, ANYHOST_DEVICE_NAME, ANYHOST_DEVICE_OS and ANYHOST_DEVICE_ARCH.')
  return { id, name, os, arch }
}

export async function cmodPath(): Promise<string> {
  const program = (await Bun.file(cmodProgram()).exists()) ? cmodProgram() : Bun.which('cmod')
  if (program === null) throw new Error(`anyhost runs cmod, and neither ${cmodProgram()} nor a cmod on PATH exists. Install cmod with npm install -g @cmodjs/cli.`)
  return program
}

const CMOD_DEADLINE_MS = Number(process.env['ANYHOST_CMOD_DEADLINE_MS'] ?? 30_000)
export const NOT_HELD_CODE = -32098

export const ANYHOST_ACCOUNT = 'app+anyhost'

type CmodRun = { readonly stdin?: string; readonly env?: Readonly<Record<string, string | undefined>>; readonly deadlineMs?: number }

export async function cmod(args: readonly string[], { stdin, env = process.env, deadlineMs = CMOD_DEADLINE_MS }: CmodRun = {}): Promise<string> {
  const child = Bun.spawn([await cmodPath(), ...args], { env: { CMOD_AS: ANYHOST_ACCOUNT, ...env }, stdin: stdin === undefined ? 'ignore' : new Blob([stdin]), stdout: 'pipe', stderr: 'pipe' })
  let isLate = false
  const deadline = Number.isFinite(deadlineMs)
    ? setTimeout(() => {
        isLate = true
        child.kill('SIGKILL')
      }, deadlineMs)
    : undefined
  try {
    const [output, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (isLate) throw new Error(`cmod ${args.slice(0, 2).join(' ')} gave no answer in ${Math.round(deadlineMs / 1000)} s, so anyhost stopped it.`)
    if (code !== 0) throw new Error(error.trim().split('\n')[0] || `cmod ${args.slice(0, 2).join(' ')} exited with ${code}.`)
    return output
  } finally {
    clearTimeout(deadline)
  }
}

type Listed = ReturnType<CmodInterfaces['cmod/Sessions']['methods']['sessions']>[number]
type SessionProcess = Awaited<ReturnType<CmodInterfaces['cmod/Sessions']['methods']['open']>>
type WithRoles = { readonly roles?: readonly Role[] }
type Listing = Pick<Listed, 'id' | 'release' | 'device' | 'parent' | 'repository' | 'repositoryUrl' | 'root' | 'activity'> & WithRoles & { readonly instance?: string; readonly process?: SessionProcess }
export type Running = Pick<Listing, 'id' | 'release' | 'parent' | 'activity' | 'roles'> & { readonly process: SessionProcess }
type WaitCondition = SessionProcess['status'] | 'ended'

export type SessionRead = (session: string) => Promise<Listing | undefined>
type CmodChange = CmodInterfaces['cmod/Sessions']['events']['Change']
export type SessionChange = Omit<CmodChange, 'status' | 'data'> & { readonly data?: CmodChange['data'] | null; readonly status?: NonNullable<CmodChange['status']> & Pick<Listed, 'activity'> }
export type RunningReader = {
  readonly all: () => Promise<readonly Running[]>
  readonly one: (session: string) => Promise<readonly Running[]>
  readonly heard: (change: SessionChange) => Promise<readonly Running[]>
  readonly synced: (sessions: ReadonlySet<string>) => Promise<readonly Running[]>
}

const runsOn =
  (device: string) =>
  ({ device: on, process, ...listed }: Listing | NonNullable<SessionChange['data']>): Running[] =>
    on?.id === device && process !== undefined ? [{ ...listed, process } as Running] : []
const byId = (a: Running, b: Running): number => a.id.localeCompare(b.id)

export const runningHere = async (device: string): Promise<Running[]> => (JSON.parse(await cmod(['sessions', 'list', '--running', '--device', device, '--json'])) as Listing[]).flatMap(runsOn(device)).sort(byId)

export function runningReader(device: string, sessionRead: () => SessionRead | undefined): RunningReader {
  let known: readonly Running[] = []
  let reading: Promise<unknown> = Promise.resolve()
  let queuedAll: Promise<readonly Running[]> | undefined
  const queuedOne = new Map<string, Promise<readonly Running[]>>()
  const inTurn = (read: () => Promise<readonly Running[]>): Promise<readonly Running[]> => {
    const turn = reading.catch(() => undefined).then(read)
    reading = turn
    return turn
  }
  const listed = async (): Promise<readonly Running[]> => (known = await runningHere(device))
  const all = (): Promise<readonly Running[]> =>
    (queuedAll ??= inTurn(() => {
      queuedAll = undefined
      return listed()
    }))
  const one = (session: string): Promise<readonly Running[]> => {
    const read = sessionRead()
    if (read === undefined) return all()
    const queued = queuedAll ?? queuedOne.get(session)
    if (queued !== undefined) return queued
    const turn = inTurn(async () => {
      queuedOne.delete(session)
      const found = await read(session).catch(() => null)
      if (found === null) return await listed()
      return (known = [...known.filter(({ id }) => id !== session), ...(found === undefined ? [] : runsOn(device)(found))].sort(byId))
    })
    queuedOne.set(session, turn)
    return turn
  }
  const heard = (change: SessionChange): Promise<readonly Running[]> => {
    const { session, part, data, status } = change
    const process = status?.process
    if (data === null) return inTurn(async () => known)
    if (part === 'running' && data !== undefined) return inTurn(async () => (known = [...known.filter(({ id }) => id !== session), ...runsOn(device)(data)].sort(byId)))
    if (part === 'status' && process !== undefined && known.some(({ id }) => id === session)) return inTurn(async () => (known = known.map((each) => (each.id === session ? ({ ...each, process, activity: status?.activity } as Running) : each))))
    return one(session)
  }
  const synced = (sessions: ReadonlySet<string>): Promise<readonly Running[]> => inTurn(async () => (known = known.filter(({ id }) => sessions.has(id))))
  return { all, one, heard, synced }
}

const seconds = (ms: number): string => `${Math.max(1, Math.ceil(ms / 1000))}s`

export async function waitFor(session: string, condition: readonly WaitCondition[], { heldMs = 0, timeoutMs = Infinity, signal }: { readonly heldMs?: number; readonly timeoutMs?: number; readonly signal?: AbortSignal } = {}): Promise<Listing> {
  signal?.throwIfAborted()
  const args = ['sessions', 'wait', session, '--condition', condition.join(','), ...(heldMs > 0 ? ['--held', seconds(heldMs)] : []), ...(Number.isFinite(timeoutMs) ? ['--timeout', seconds(timeoutMs)] : []), '--json']
  const child = Bun.spawn([await cmodPath(), ...args], { env: process.env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const stop = (): void => child.kill()
  signal?.addEventListener('abort', stop, { once: true })
  try {
    const [reached, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    signal?.throwIfAborted()
    if (code !== 0) throw new Error(error.trim().split('\n')[0] || `cmod sessions wait exited with ${code}.`)
    return JSON.parse(reached) as Listing
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}

export const callerSession = async (): Promise<string> =>
  await cmod(['sessions', 'current', '--json']).then(
    (output) => (JSON.parse(output) as { readonly id: string }).id,
    () => '',
  )

export const endSession = async (session: string, message = ''): Promise<void> => void (await cmod(['sessions', 'end', session, ...(message === '' ? [] : ['--message', message])], { deadlineMs: Infinity }))

type ListedInCmod = Pick<Listed, 'id' | 'end' | 'parent'> & WithRoles

export const listedInCmod = async (device: string, since?: string): Promise<readonly ListedInCmod[]> =>
  JSON.parse(await cmod(['sessions', 'list', '--every-project', '--device', device, ...(since === undefined ? [] : ['--since', since]), '--json'])) as ListedInCmod[]

export const cmodDevice = async (): Promise<Device> => JSON.parse(await cmod(['device', '--json'])) as Device

const lastWriteOf = async (path: string): Promise<string> => await stat(path).then(({ mtimeMs, size }) => `${path} ${mtimeMs} ${size}`, () => path)

type PersonOptions = { readonly uploadEvery?: number; readonly checkouts?: string; readonly join?: string }
let optionsRead: { readonly write: string; readonly options: PersonOptions } | undefined
export async function personOptions(): Promise<PersonOptions> {
  const write = await lastWriteOf(join(rootsHere().claudeHome, 'settings.json'))
  if (optionsRead?.write === write) return optionsRead.options
  const options = (JSON.parse(await cmod(['options', 'get', 'anyhost', '--json'])) as { person: PersonOptions }).person
  optionsRead = { write, options }
  return options
}

export type DataFolder = { readonly mod: string; readonly folder: string }

const isDataFolder = (entry: unknown): entry is DataFolder => {
  const { mod, folder } = (entry ?? {}) as Partial<Record<keyof DataFolder, unknown>>
  return typeof mod === 'string' && /^[\w.-]+$/.test(mod) && typeof folder === 'string' && folder.startsWith('/') && !folder.endsWith('/')
}

let dataRead: { readonly write: string; readonly folders: Promise<readonly DataFolder[]> } | undefined
export async function dataFolders(): Promise<readonly DataFolder[]> {
  const write = await lastWriteOf(join(rootsHere().claudeHome, 'settings.json'))
  if (dataRead?.write !== write) {
    const folders = cmod(['data', '--json']).then((text) => {
      const answer = JSON.parse(text) as unknown
      if (!Array.isArray(answer) || !answer.every(isDataFolder)) throw new Error(`cmod data --json answered ${text.trim().slice(0, 200)}, not a list of { mod, folder }.`)
      return [...answer, boardData()]
    })
    dataRead = { write, folders }
    folders.catch(() => {
      if (dataRead?.folders === folders) dataRead = undefined
    })
  }
  return await dataRead.folders
}

const relayFile = (): string => join(stateFolder(), 'relay.json')

export function relayUrl(): string | undefined {
  if (!existsSync(relayFile())) return undefined
  const { url } = JSON.parse(readFileSync(relayFile(), 'utf8')) as { url?: unknown }
  if (typeof url !== 'string' || url === '') throw new Error(`${relayFile()} names no relay address in url.`)
  return url.replace(/\/+$/, '')
}

let tokenRead: { readonly write: string; readonly token: string | undefined } | undefined
export async function relayToken(): Promise<string | undefined> {
  const write = await lastWriteOf(relayFile())
  if (tokenRead?.write === write) return tokenRead.token
  const token = (await cmod(['secrets', 'get', 'anyhost', 'token'])) || undefined
  tokenRead = { write, token }
  return token
}

export async function relayLogin(): Promise<Login | undefined> {
  const url = relayUrl()
  const token = url === undefined ? undefined : await relayToken()
  return url === undefined || token === undefined ? undefined : { url, token }
}

let loginWrites: Promise<void> = Promise.resolve()
const inTurn = (write: () => Promise<void>): Promise<void> => {
  const turn = loginWrites.then(write)
  loginWrites = turn.catch(() => undefined)
  return turn
}

export async function saveRelayLogin({ url, token }: Login): Promise<void> {
  await inTurn(async () => {
    await cmod(['secrets', 'store', 'anyhost', 'token'], { stdin: token, deadlineMs: Infinity })
    mkdirSync(stateFolder(), { recursive: true })
    await Bun.write(relayFile(), `${JSON.stringify({ url })}\n`)
  })
}

export async function forgetRelayLogin(refused: Login): Promise<void> {
  await inTurn(async () => {
    if (tokenRead?.token !== refused.token || tokenRead.write !== (await lastWriteOf(relayFile()))) return
    await rm(relayFile(), { force: true })
    await cmod(['secrets', 'delete', 'anyhost', 'token'], { deadlineMs: Infinity })
  })
}

export async function devicesOf(relay: Relay): Promise<Map<string, Protocol.Device>> {
  const { devices } = await relay.runOne({ op: 'devices' })
  return new Map(devices.map((device) => [device.id, device]))
}

export const machinesOf = async (relay: Relay): Promise<Protocol.Device[]> => [...(await devicesOf(relay)).values()].filter((device) => device.removedAt === undefined)

export async function otherMachine(relay: Relay, here: Device, name: string, instead: string): Promise<Protocol.Device> {
  const machine = (await machinesOf(relay)).find((each) => each.name === name)
  if (machine === undefined) throw new Error(`No machine joined to your relay is named ${name}. anyhost machines lists them.`)
  if (machine.id === here.id) throw new Error(`${name} is this machine. ${instead}`)
  return machine
}

const MOD = new URL(plugin.repository).pathname.slice(1)

export async function inviteMachine(relay: Relay): Promise<{ readonly command: string; readonly link: string; readonly expiresAt: string }> {
  const { link, expiresAt } = await relay.runOne({ op: 'invite' })
  return { command: `cmod install ${MOD} --option 'join=${link}'`, link, expiresAt }
}

export async function removeMachine(relay: Relay, id: string): Promise<void> {
  await relay.runOne({ op: 'remove', device: id })
}
