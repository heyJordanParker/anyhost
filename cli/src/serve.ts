import type { Subprocess } from 'bun'
import type { CmodInterfaces } from 'claude-code'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { provide, providers, type BoardTasks, type BoardThread, type BoardThreads, type Usage } from '@cmodjs/core/mod.js'
import { connect, NotHeld } from '@cmodjs/core/rpc.js'
import { DeviceId } from '@cmodjs/core/ids.js'
import type { Pane, Split, Workspace, WorkspaceChange } from '@cmodjs/core/workspace.js'
import { NOTHING_SHOWN, shownFrom, shownOf, shownTogether, type Shown } from './activity.ts'
import { changedFiles, countedRelay, dropUnheld, RESYNC_MS, forgetUnstarted, indexForkStarts, recordName, isHeavyUpload, isListedHere, isUpkeepDue, journalOf, openCapture, recordFolder, recordInstance, recordParent, recordRoles, recordPlace, unkeyedSessions, unnamedForks, recordSource, type Repository, followSummary, relistSessions, openDatabase, RECENT_MS, rewriteNext, readsKeptIn, keptAnswer, sealQuiet, sessionsOf, startCode, startLineOffsets, uploadSessions, writeIndex, type Capture, type Summarized, type Changed, type Problems } from './capture.ts'
import { pausedSessions, resumeStops, RUNNING_MS } from './move.ts'
import { connectForStep, join as joinRelay, LoginNeeded, needsUpload, updateRelay, type Cloudflare, type ConnectRun, type Connecting, type RelayNames } from './connect.ts'
import { ANYHOST_ACCOUNT, boardData, boardFolder, cmod, cmodPath, dataFolders, dataRoot, devicesOf, forgetRelayLogin, inviteMachine, personOptions, relayLogin, relayToken, relayUrl, removeMachine, rootsHere, runningReader, NOT_HELD_CODE, type SessionChange, sessionFolders, endSession, listedInCmod, stateFolder, type Running, type SessionRead, type DataFolder, type Device } from './device.ts'
import { closeTerminal, followTerminals, hcPath, isAttach, isKeptShell, isTab, shownAt, label, machinesReached, sendTo, SESSION_LABEL, shellsOf, SHOWN_LABEL, SHOWN_MS, SPACE_LABEL, type Terminal, type TerminalChange } from './hc.ts'
import { PLACES, type Place } from './herdr.ts'
import { addMachine, candidatesOf, keepHerdrReaching, reachedAt } from './machines.ts'
import { forkAgent, keepHere, sessionOf, move, noteWaiting, placeSession, receiveFork, receiveList, receiveReleased, receiveTell, openHere, showAgent, startNew, statusesElsewhere, tell, type MoveHere, type Moving, type Task } from './move.ts'
import { connectRelay, poolLimitOf, waitAfter, type Login, type Read, type Relay, type RelayState, type Written } from './relay.ts'
import { placeBoard, readSession } from './resume.ts'
import { HOOK_EVENTS, MAX_KEYS, type Account, type Device as Machine, type DeviceRef, type Mail, type Mailed, type Routed } from '../../relay/protocol.ts'
import { agentsOf, changesSince, indexesIn, indexKeyOf, isCopy, isSameListing, rowsOf, type Agent, type Agents, type Listing, type ListRead, type Terminals } from './sessions.ts'
import { serveShell } from './shell.ts'
import { backupOpener } from './backup.ts'
import { keepDatabaseLogs } from './databases.ts'
import { keepSnapshots } from './snapshots.ts'
import { copyCode } from './letgo.ts'
import { startSync, type Sync } from './sync.ts'
import { followMarks, MARKS_DATABASE } from './marks.ts'
import { startNetwork, type Network } from './network.ts'
import { memoryNow, profiled, PROFILE_MOST_SECONDS } from './profile.ts'
import { hasCopyHere, purgeHere, purgeSession, purgesDue, type Purge } from './purges.ts'
import { anyhostEntryOf, archive, askPurge, markDeleted, tagsOf, taggedMetadata, nameProject, organize, pin, settle as settleSession, SETTLE_MOST_DAYS, PURGE_AFTER_DAYS, SHARED_KEY, snooze, tidyWindows, visit, windowsIn, windowsKeyOf, type AgentState, type Organize, type Shared } from './shared.ts'
import { copyT3Marks } from './t3.ts'
import { filesUnder, ownerOf, projectEntriesOnce, transcriptOf, watchedFolders, type Tool } from './transcript.ts'

const BACKUP_MS = Number(process.env['ANYHOST_BACKUP_MS'] ?? 60_000)
const COPY_CODE_MS = Number(process.env['ANYHOST_COPY_CODE_MS'] ?? 10 * 60_000)
const SWEEP_ALL_MS = 60 * 60_000
const START_ANSWER_MS = Number(process.env['ANYHOST_START_ANSWER_MS'] ?? 25_000)
const ROLES_SETTLE_MS = 2000
const LIST_EVERY_MS = Number(process.env['ANYHOST_LIST_EVERY_MS'] ?? 1000)
const READ_MS = 1000
const readFailed = (what: string) => (error: unknown) => console.error(`${new Date().toISOString()} anyhost could not read ${what}: ${error instanceof Error ? error.message : String(error)}`)
const REPOSITORY = 'repositories/'
const osOf = (os: string): 'darwin' | 'linux' => (os === 'linux' ? 'linux' : 'darwin')
const archOf = (arch: string): 'arm64' | 'x64' => (arch === 'x64' ? 'x64' : 'arm64')
type OffBoard = { readonly machine: string; readonly sessions: readonly string[]; readonly store: string; readonly files: number }
type BoardCaller = Account | string | null
const AGENT = 'person+'
function callerEnv(as: BoardCaller): { readonly CLAUDE_CODE_SESSION_ID: string } {
  const account = typeof as === 'string' ? `${AGENT}${as}` : as?.account
  return { CLAUDE_CODE_SESSION_ID: account?.startsWith(AGENT) === true ? account.slice(AGENT.length) : '' }
}
function senderOf({ as, from }: Mail): Account {
  if (as === 'person') return { account: as, by: 'type' }
  return typeof as === 'object' ? as : { account: from === undefined ? ANYHOST_ACCOUNT : `${AGENT}${from.session}` }
}
export const WATCHER = `
const { join, sep } = require('node:path')
const { watch, writeFileSync } = require('node:fs')
const { probe, folders } = JSON.parse(process.argv.at(-1))
if (process.env.ANYHOST_WATCHER_HANGS === '1') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
const isDropping = process.env.ANYHOST_WATCHER_DROPS === '1'
const end = () => process.kill(process.pid, 'SIGKILL')
const endAtClosedOutput = (error) => {
  if (error.code !== 'EPIPE') throw error
  end()
}
const say = (line) => {
  try {
    process.stdout.write(line + '\\n')
  } catch (error) {
    endAtClosedOutput(error)
  }
}
process.stdout.on('error', endAtClosedOutput)
for (const { folder, depth } of folders) {
  const failed = (error) => {
    console.error(new Date().toISOString() + ' anyhost hears no change in a folder under ' + folder + ': ' + error.message)
    say('lost ' + JSON.stringify(folder))
  }
  const heard = (_event, name) => {
    if (isDropping) return
    if (typeof name !== 'string') return say('unnamed ' + JSON.stringify(folder))
    if (depth === null || name.split(sep).length <= depth) say(JSON.stringify(join(folder, name)))
  }
  try {
    watch(folder, { recursive: depth !== 1 }, heard).on('error', failed)
  } catch (error) {
    failed(error)
  }
}
const write = () => writeFileSync(probe, String(process.pid))
write()
let probing = setInterval(write, 100)
watch(probe, () => {
  if (probing === undefined) return
  clearInterval(probing)
  probing = undefined
  say('ready')
})
process.stdin.on('end', end).resume()
`
const WATCHER_MS = 10_000
const ANSWERING_MS = 2000
const LIST_WAIT_MS = 25_000
const LISTINGS_KEPT = 32
const GONE: ReadonlySet<AgentState> = new Set(['deleted', 'purged'])
const ATTACH_IN_PLACE_MS = 60_000
const CMOD_ENDS: ReadonlySet<string> = new Set(['idle', 'release', 'end'])
const CMOD_END_MS = 60_000
const RESTING: ReadonlySet<AgentState> = new Set(['snoozed', 'settled', 'archived'])
const ENDED: ReadonlySet<AgentState> = new Set(['archived', ...GONE])
const CMOD_SESSION_LABEL = 'cmod.session'
const UPDATE_FIRST_MS = 60_000
const UPDATE_MOST_MS = 60 * 60_000
const panesOf = (layout: Split | Pane): readonly Pane[] => ('children' in layout ? layout.children.flatMap(panesOf) : [layout])
const SHOWN_EVERY_MS = 30_000
const CMOD_SHOWN_EVERY_MS = 5000
const ROUTES = 'anyhost serves GET /status, /machines, /agents, /agents/<session>, /shell, /claims/<session>, /debug/profile?seconds=<n> and /debug/memory, POST /connect, /connect/account, /connect/r2, /join, /machines/add, /machines/invite, /machines/remove, /move, /move/keep, /new, /agents/tell, /agents/open, /agents/archive, /agents/settle, /agents/snooze, /agents/visit, /agents/pin, /agents/delete, /agents/fork, /agents/show, /organize, /projects/name, /settings, /sessions/changed and /shown'

export const serveSocket = (): string => join(stateFolder(), 'serve.sock')

export const PROGRAM_RESTART_MS = 45_000
const PROGRAM_AGAIN_MS = 250
const NO_PROGRAM = new Set(['ENOENT', 'ECONNREFUSED'])

export async function askProgram<T>(path: string, body?: object, waitMs = 0): Promise<T | undefined> {
  const unix = serveSocket()
  const started = Date.now()
  for (;;) {
    let lost: Error | undefined
    const answer = await fetch(`http://localhost${path}`, { unix, timeout: false, ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }).catch((error: unknown) => {
      if (!NO_PROGRAM.has((error as NodeJS.ErrnoException).code ?? '')) lost = new Error(`The anyhost program at ${unix} gave no answer to ${path}: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    })
    if (answer !== undefined) {
      const read = (await answer.json()) as T & { readonly message?: string }
      if (!answer.ok) throw new Error(read.message ?? `The anyhost program at ${unix} answered ${path} with ${answer.status}.`)
      return read
    }
    if (Date.now() - started >= waitMs) {
      if (lost !== undefined) throw lost
      return undefined
    }
    await Bun.sleep(PROGRAM_AGAIN_MS)
  }
}

export const uploadEveryOf = (chosen: number | undefined): number => chosen ?? 60
const MOD_EVERY_MS = 60_000

export type Status = {
  readonly device: Device
  readonly relay: { readonly url: string; readonly state: RelayState['is']; readonly message: string; readonly bucket: string }
  readonly pending: number
  readonly uploadEvery: number
  readonly capturedAt: string
  readonly problems: readonly string[]
  readonly journalGaps: readonly string[]
  readonly updateProblem?: string
  readonly needsLogin?: true
  readonly connecting?: Connecting
  readonly joining?: { readonly is: 'running' } | { readonly is: 'failed'; readonly error: string }
  readonly purges: readonly Purge[]
}
export type JoinedRelay = { readonly url: string }
type Upload = (sessions: readonly Changed[]) => readonly (readonly [Changed, Promise<Set<string>>])[]
type Uploaded = { readonly left: ReadonlySet<string> } | { readonly error: unknown }

export class UploadQueue {
  private readonly queued = new Map<string, { tool: Tool; paths: Set<string> }>()
  private readonly uploading = new Set<string>()
  private readonly asked = new Set<string>()
  private readonly failures = new Map<string, number>()
  private readonly ended = new Map<string, ((end: Uploaded) => void)[]>()
  private readonly relayWaits = new Set<() => void>()
  private readonly drainedAt = new Map<string, number>()
  private passAt = -Infinity
  private timer: ReturnType<typeof setTimeout> | undefined
  private every: number
  private readonly upload: Upload
  private readonly onFailure: (session: string, error: unknown) => void
  private readonly isReady: () => boolean

  constructor(every: number, upload: Upload, onFailure: (session: string, error: unknown) => void, isReady: () => boolean = () => true) {
    this.every = every
    this.upload = upload
    this.onFailure = onFailure
    this.isReady = isReady
    this.schedule()
  }

  get pending(): number {
    return [...this.queued.values()].reduce((total, { paths }) => total + paths.size, 0)
  }

  get uploadingNow(): number {
    return this.uploading.size
  }

  get uploadEvery(): number {
    return this.every
  }

  set uploadEvery(seconds: number) {
    if (seconds === this.every) return
    this.every = seconds
    this.schedule()
  }

  add(session: string, tool: Tool, path: string): void {
    const queued = this.queued.get(session) ?? { tool, paths: new Set() }
    this.queued.set(session, queued)
    queued.paths.add(path)
    if (this.every === 0) this.drainSessions([session])
  }

  drain(now = Date.now()): void {
    for (const wake of this.relayWaits) wake()
    this.drainSessions([...this.queued].filter(([session, { tool }]) => tool !== 'mod' || now - (this.drainedAt.get(session) ?? -Infinity) >= MOD_EVERY_MS).map(([session]) => session), now)
    this.schedule(now)
  }

  reconnected(): void {
    for (const wake of this.relayWaits) wake()
    this.drainSessions([...this.queued.keys()], Date.now(), 'a reconnect')
  }

  turnEnded(session: string, now = Date.now()): void {
    if (now - this.passAt < this.every * 1000) return
    if (this.uploading.has(session)) this.asked.add(session)
    this.drain(now)
  }

  async flush(session: string, signal: AbortSignal, onRelay: (isConnected: boolean) => void): Promise<void> {
    let isOwed = this.queued.has(session)
    let isInFlight = this.uploading.has(session)
    while (isOwed || isInFlight) {
      signal.throwIfAborted()
      if (!this.isReady()) {
        onRelay(false)
        while (!this.isReady()) await this.nextDrain(signal)
        onRelay(true)
      }
      if (!this.uploading.has(session)) this.drainSessions([session], Date.now(), "a move's flush")
      if (!this.uploading.has(session)) return
      const end = await this.uploadEnd(session, signal)
      if ('error' in end) throw end.error
      isOwed = (isOwed && isInFlight) || end.left.size > 0
      isInFlight = false
    }
  }

  private nextDrain(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const woken = (): void => {
        this.relayWaits.delete(woken)
        signal.removeEventListener('abort', aborted)
        resolve()
      }
      const aborted = (): void => {
        this.relayWaits.delete(woken)
        reject(signal.reason)
      }
      signal.addEventListener('abort', aborted, { once: true })
      this.relayWaits.add(woken)
    })
  }

  private uploadEnd(session: string, signal: AbortSignal): Promise<Uploaded> {
    return new Promise((resolve, reject) => {
      const ended = (end: Uploaded): void => {
        signal.removeEventListener('abort', aborted)
        resolve(end)
      }
      const aborted = (): void => {
        const others = (this.ended.get(session) ?? []).filter((each) => each !== ended)
        if (others.length > 0) this.ended.set(session, others)
        else this.ended.delete(session)
        reject(signal.reason)
      }
      signal.addEventListener('abort', aborted, { once: true })
      this.ended.set(session, [...(this.ended.get(session) ?? []), ended])
    })
  }

  private uploaded(session: string, end: Uploaded): void {
    const waiting = this.ended.get(session) ?? []
    this.ended.delete(session)
    for (const resolve of waiting) resolve(end)
  }

  private schedule(now = Date.now()): void {
    clearTimeout(this.timer)
    const due = this.passAt + this.every * 1000 - now
    this.timer = this.every > 0 ? setTimeout(() => this.drain(), due > 0 ? due : this.every * 1000) : undefined
  }

  private drainSessions(sessions: readonly string[], now = Date.now(), outside?: string): void {
    if (!this.isReady()) return
    const drained: Changed[] = []
    for (const session of sessions) {
      const queued = this.queued.get(session)
      if (queued === undefined || this.uploading.has(session)) continue
      this.queued.delete(session)
      this.uploading.add(session)
      this.drainedAt.set(session, now)
      drained.push({ session, ...queued })
    }
    if (drained.length === 0) return
    this.passAt = now
    this.schedule(now)
    if (outside !== undefined && this.every > 0) console.error(`${new Date(now).toISOString()} anyhost put a batch outside its ${this.every} s pass, for ${outside}: ${drained.map(({ session }) => session.slice(0, 8)).join(', ')}`)
    for (const [queued, upload] of this.upload(drained)) {
      const { session } = queued
      upload.then(
        (left) => {
          this.uploading.delete(session)
          this.failures.delete(session)
          const now = this.queued.get(session) ?? { tool: queued.tool, paths: new Set<string>() }
          for (const path of left) now.paths.add(path)
          if (now.paths.size > 0) this.queued.set(session, now)
          if (this.asked.delete(session) || this.every === 0) this.drainSessions([session], Date.now(), 'a turn that ended while it uploaded')
          this.uploaded(session, { left })
        },
        (error: unknown) => {
          this.uploading.delete(session)
          const now = this.queued.get(session) ?? { tool: queued.tool, paths: new Set() }
          this.queued.set(session, { tool: now.tool, paths: new Set([...queued.paths, ...now.paths]) })
          this.onFailure(session, error)
          const failures = (this.failures.get(session) ?? 0) + 1
          this.failures.set(session, failures)
          if (this.asked.delete(session) || this.every === 0) setTimeout(() => this.drainSessions([session], Date.now(), 'a failed upload'), waitAfter(failures))
          this.uploaded(session, { error })
        },
      )
    }
  }
}

type Turn = { readonly session: string; readonly start: () => Promise<void> }
type TurnLine = { readonly waiting: Turn[]; isBusy: boolean }

class JobLines {
  private readonly background: TurnLine = { waiting: [], isBusy: false }
  private readonly moves: TurnLine = { waiting: [], isBusy: false }
  private readonly moving = new Set<string>()

  inTurn<T>(session: string, run: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => this.join(this.moving.has(session) ? this.moves : this.background, [{ session, start: () => run().then(resolve, reject) }]))
  }

  async forMove(session: string, work: () => Promise<void>): Promise<void> {
    this.moving.add(session)
    const at = this.background.waiting.findIndex((turn) => turn.session === session)
    if (at >= 0) this.join(this.moves, this.background.waiting.splice(at, 1))
    try {
      await work()
    } finally {
      this.moving.delete(session)
    }
  }

  private join(line: TurnLine, turns: readonly Turn[]): void {
    line.waiting.push(...turns)
    this.next(line)
  }

  private next(line: TurnLine): void {
    const turn = line.isBusy ? undefined : line.waiting.shift()
    if (turn === undefined) return
    line.isBusy = true
    void turn.start().then(() => {
      line.isBusy = false
      this.next(line)
    })
  }
}

type Upkeep = {
  readonly sealWaits: readonly (readonly [string, { readonly failures: number; readonly passes: number }])[]
}
type Work = { readonly upload: { readonly session: string; readonly tool: Tool; readonly paths: readonly string[] } } | { readonly upkeep: Upkeep & { readonly codeBusy: readonly string[] } } | { readonly copiesCode: true }
type Job = { readonly login: Login; readonly dataFolders: readonly DataFolder[]; readonly isEveryWrite: boolean } & Work
type JobLine = {
  readonly problem?: string
  readonly message?: string
  readonly clear?: string
  readonly released?: readonly [string, string]
  readonly left?: readonly string[]
  readonly again?: readonly (readonly [string, readonly string[]])[]
  readonly upkeep?: Upkeep
  readonly rewrote?: boolean
  readonly isCopied?: boolean
  readonly written?: Written
  readonly error?: string
}

const upkeepOf = (capture: Capture): Upkeep => ({
  sealWaits: [...capture.sealWaits],
})

function keepUpkeep(capture: Capture, upkeep: Upkeep): void {
  capture.sealWaits.clear()
  for (const [session, wait] of upkeep.sealWaits) capture.sealWaits.set(session, { ...wait })
}

const ownCommand = (): string[] => (import.meta.dir.startsWith('/$bunfs/') ? [process.execPath] : [process.execPath, join(import.meta.dir, 'main.ts')])

export async function work(device: Device): Promise<void> {
  let relay: Relay | undefined
  const end = (): never => {
    relay?.close()
    process.exit(1)
  }
  const program = createInterface({ input: process.stdin }).once('close', end)
  const [line] = (await once(program, 'line')) as [string]
  const job = JSON.parse(line) as Job
  const endAtClosedOutput = (error: NodeJS.ErrnoException): void => {
    if (error.code !== 'EPIPE') throw error
    end()
  }
  process.stdout.on('error', endAtClosedOutput)
  const say = (line: JobLine): void => {
    try {
      process.stdout.write(`${JSON.stringify(line)}\n`)
    } catch (error) {
      endAtClosedOutput(error as NodeJS.ErrnoException)
    }
  }
  const roots = rootsHere()
  relay = connectRelay({ url: () => job.login.url, token: async () => job.login.token, forget: async () => undefined, device, roots, isPatient: true })
  relay.on('written', (written) => say({ written }))
  const capture = openCapture(relay, device, roots, { readsCode: false, onReleased: (session, holder) => say({ released: [session, holder] }) })
  capture.dataFolders = job.dataFolders
  const problems: Problems = { set: (key, error) => say({ problem: key, message: error instanceof Error ? error.message : String(error) }), clear: (key) => say({ clear: key }) }
  try {
    if ('upload' in job) {
      const { session, tool, paths } = job.upload
      const left = await uploadSessions(capture, [{ session, tool, paths: new Set(paths) }], problems, job.isEveryWrite)[0]?.[1]
      say({ left: [...(left ?? [])] })
      return
    }
    if ('copiesCode' in job) {
      const { isDone } = await copyCode(capture, problems)
      say({ isCopied: isDone })
      return
    }
    keepUpkeep(capture, job.upkeep)
    for (const session of job.upkeep.codeBusy) capture.codeRuns.set(session, new Promise(() => undefined))
    const again = await sealQuiet(capture, problems)
    const rewrote = (await rewriteNext(capture, problems)) !== undefined
    say({ again: [...again].map(([session, files]) => [session, [...files]] as const), upkeep: upkeepOf(capture), rewrote })
  } catch (error) {
    say({ error: error instanceof Error ? error.message : String(error) })
  } finally {
    program.off('close', end).close()
    relay.close()
  }
}

export async function serve(device: Device, names?: RelayNames, cloudflare?: Cloudflare): Promise<void> {
  const socket = serveSocket()
  const running = await fetch('http://localhost/status', { unix: socket, signal: AbortSignal.timeout(ANSWERING_MS) }).then(
    async (answer) => (await answer.json()) as Status,
    () => undefined,
  )
  if (running !== undefined) throw new Error(`The anyhost program of ${running.device.name} already answers at ${socket}, so this one does not start. Two programs on one state folder would both write its database.`)
  rmSync(join(stateFolder(), 'compact'), { recursive: true, force: true })
  const roots = rootsHere()
  const db = openDatabase()
  const relay = connectRelay({
    url: relayUrl,
    token: relayToken,
    forget: forgetRelayLogin,
    device,
    roots,
    isPatient: true,
    isMachineLink: true,
    readsKept: readsKeptIn(db),
  })
  let release =(_session: string, _holder: string): void => undefined
  let place = (_session: string): void => undefined
  let lookup: Capture['repositoryOf'] = async () => undefined
  let keyValueChanged: (store: string, keys: readonly string[]) => void = () => undefined
  const databaseLogs = keepDatabaseLogs(join(stateFolder(), 'backup', 'databases'))
  const marks = followMarks({
    relay,
    db,
    changed: () => {
      sessionsChanged()
      archivesChanged()
      closeEndedNow()
      reconcileNow()
    },
    keyValueChanged: (store, keys) => keyValueChanged(store, keys),
    failed: readFailed('the marks'),
    restore: (devices) => snapshots.restoreDatabases(devices, MARKS_DATABASE),
  })
  const sharedNow = async (): Promise<Shared> => {
    await marks.opened
    return marks.shared()
  }
  const openedBackup = backupOpener(relay, device)
  const capture = openCapture(relay, device, roots, {
    db,
    marks,
    backup: openedBackup,
    repositoryOf: (place) => lookup(place),
    onCode: (session, tool, folder) => queue.add(session, tool, `${folder}/`),
    onReleased: (session, holder) => release(session, holder),
    onPlaced: (changes) => {
      sessionsChanged()
      closeEndedNow()
      for (const { session } of changes) place(session)
      void releaseHeld(new Set(changes.map(({ session }) => session))).catch(readFailed('the sessions another machine took'))
    },
    onOtherRelay: (url, bucket) => {
      console.error(`${new Date().toISOString()} This machine connects to the relay at ${url}, whose bucket is ${bucket}, not to the one its database counts, so anyhost exits, and its service starts it again on that relay.`)
      process.exit(0)
    },
  })
  const heartbeat = join(stateFolder(), 'heartbeat')
  const current = new Map<string, string>()
  let joining: Status['joining'] = { is: 'running' }
  let capturedAt = ''
  let sweptAllAt = 0
  let dropsUnheld = true
  let checkouts = ''

  const problems: Problems = {
    set(key, error) {
      const reason = error instanceof AggregateError ? error.errors.map(String).join(', ') : String(error)
      const limit = poolLimitOf(reason)
      const said = limit === undefined ? `${key}: ${reason}` : `relay: ${limit}`
      const name = limit === undefined ? key : 'relay'
      if (current.get(name)?.endsWith(` ${said}`) === true) return
      const message = `${new Date().toISOString()} ${said}`
      current.set(name, message)
      console.error(message)
    },
    clear: (key) => void current.delete(key),
  }
  const settle = async (key: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work()
      problems.clear(key)
    } catch (error) {
      problems.set(key, error)
    }
  }
  const run = crypto.randomUUID().slice(0, 8)
  let sessionsChanges = 0
  const sessionsVersion = (): string => `${run}.${sessionsChanges}`
  const versionWaits = new Set<() => void>()
  let publishedAt = 0
  let publishing: Timer | undefined
  const publishChanges = (): void => {
    publishing = undefined
    publishedAt = Date.now()
    sessionsChanges += 1
    for (const wake of versionWaits) wake()
  }
  const sessionsChanged = (): void => {
    publishing ??= setTimeout(publishChanges, Math.max(0, publishedAt + LIST_EVERY_MS - Date.now()))
  }
  const summarized = (change: Summarized): void => {
    if (change === 'indexed') void settle('index', () => writeIndex(capture))
    if (change !== 'same') sessionsChanged()
  }
  let nextChange: { readonly at: number; readonly timer: Timer } | undefined
  const changeAt = (at: string): void => {
    const ms = Date.parse(at)
    if (!Number.isFinite(ms) || (nextChange !== undefined && nextChange.at <= ms && nextChange.at > Date.now())) return
    if (nextChange !== undefined) clearTimeout(nextChange.timer)
    nextChange = { at: ms, timer: setTimeout(() => {
      nextChange = undefined
      sessionsChanged()
    }, Math.max(0, ms - Date.now()) + 1) }
  }
  let activityChanged = (): void => undefined
  let announceWrite: (written: Written) => void = () => undefined
  const changedAfter = (version: string, waitMs: number): Promise<void> =>
    version !== sessionsVersion()
      ? Promise.resolve()
      : new Promise((resolve) => {
          const wake = (): void => {
            versionWaits.delete(wake)
            clearTimeout(timer)
            resolve()
          }
          const timer = setTimeout(wake, waitMs)
          versionWaits.add(wake)
        })
  const runJob = async (work: Work, what: string): Promise<JobLine> => {
    const login = await relayLogin()
    if (login === undefined) throw new Error('This machine is not joined to your relay, so anyhost uploads nothing.')
    const job: Job = { login, dataFolders: capture.dataFolders, isEveryWrite: queue.uploadEvery === 0, ...work }
    const child = Bun.spawn([...ownCommand(), 'work'], { env: process.env, stdin: new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(job)}\n`)) }), stdout: 'pipe', stderr: 'inherit' })
    let answer: JobLine | undefined
    let failure = ''
    const heard = (line: string): void => {
      const said = JSON.parse(line) as JobLine
      if (said.problem !== undefined) problems.set(said.problem, said.message)
      if (said.clear !== undefined) problems.clear(said.clear)
      if (said.released !== undefined) capture.onReleased(...said.released)
      if (said.written !== undefined) announceWrite(said.written)
      if (said.left !== undefined || said.upkeep !== undefined || said.isCopied !== undefined) answer = said
      if (said.error !== undefined) failure = said.error
    }
    const decoder = new TextDecoder()
    let rest = ''
    for await (const chunk of child.stdout) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) if (line.startsWith('{')) heard(line)
    }
    await child.exited
    if (answer === undefined) throw new Error(failure || `anyhost work for ${what} exited with ${child.exitCode} and answered nothing.`)
    return answer
  }
  const jobs = new JobLines()
  const uploadInJob = (changed: Changed): Promise<Set<string>> =>
    jobs.inTurn(changed.session, async () => {
      const { left = [] } = await runJob({ upload: { session: changed.session, tool: changed.tool, paths: [...changed.paths] } }, changed.session)
      startCode(capture, changed.session, changed.tool, problems)
      return new Set(left)
    })
  let isRewriting = true
  const upkeepInJob = (): Promise<void> =>
    jobs.inTurn('', async () => {
      if (!isRewriting && !isUpkeepDue(capture)) return
      const codeBusy = [...new Set([...capture.codeRuns.keys(), ...capture.codeWaiting.keys()])]
      const { again = [], upkeep, rewrote = false } = await runJob({ upkeep: { ...upkeepOf(capture), codeBusy } }, 'the seals and rewrites')
      if (upkeep !== undefined) keepUpkeep(capture, upkeep)
      isRewriting = rewrote
      queueFiles(new Map(again.map(([session, files]) => [session, new Set(files)])))
    })
  let copiedAt = 0
  let isCopying = false
  const copyCodeInJob = async (): Promise<void> => {
    if (isCopying || Date.now() - copiedAt < COPY_CODE_MS) return
    isCopying = true
    try {
      const { isCopied = true } = await runJob({ copiesCode: true }, 'the code the backup keeps')
      if (isCopied) copiedAt = Date.now()
    } finally {
      isCopying = false
    }
  }
  const sourcesWaiting = new Map<string, string>()
  const placeSource = (session: string): void => {
    const source = sourcesWaiting.get(session)
    if (source === undefined || capture.db.query('select 1 from sessions where id = ?').get(session) === null) return
    sourcesWaiting.delete(session)
    if (recordSource(capture.db, session, source)) sessionsChanged()
  }
  const uploaded = (changed: Changed, upload: Promise<Set<string>>): readonly [Changed, Promise<Set<string>>] => [
    changed,
    upload.then((left) => {
      problems.clear(`upload ${changed.session}`)
      problems.clear('relay')
      capturedAt = new Date().toISOString()
      placeSource(changed.session)
      if (changed.tool !== 'mod') sessionsChanged()
      return left
    }),
  ]
  const queue = new UploadQueue(
    uploadEveryOf(undefined),
    (sessions) => {
      const projectEntries = projectEntriesOnce(roots)
      const heavy = Promise.all(sessions.map((changed) => isHeavyUpload(capture, changed, projectEntries)))
      const light = heavy.then((isHeavy) => {
        const each = sessions.filter((_, at) => isHeavy[at] !== true)
        return new Map(each.length === 0 ? [] : uploadSessions(capture, each, problems, queue.uploadEvery === 0, projectEntries))
      })
      return sessions.map((changed, at) => uploaded(changed, heavy.then(async (isHeavy) => (isHeavy[at] === true ? await uploadInJob(changed) : await ((await light).get(changed) ?? Promise.resolve(new Set<string>()))))))
    },
    (session, error) => problems.set(`upload ${session}`, error),
    () => relay.state.is === 'connected',
  )
  const snapshots = keepSnapshots({ backup: openedBackup, databases: databaseLogs, relay, device, db, problems, holders: () => capture.holders.known(), dataFolders: () => capture.dataFolders })
  const fileChanged = (session: string, tool: Tool, path: string): void => {
    queue.add(session, tool, path)
    snapshots.changed(session, path)
  }
  let isTidied = false
  relay.on('welcome', () => {
    joining = undefined
    queue.reconnected()
    if (isTidied) return
    isTidied = true
    void settle('tidy', async () => {
      const relisted = await relistSessions(capture)
      if (relisted > 0) console.error(`${new Date().toISOString()} anyhost listed ${relisted} sessions again from their transcripts here and their journals in R2.`)
      await writeIndex(capture)
    })
  })
  let sessionRead: SessionRead | undefined
  const readRunning = runningReader(device.id, () => sessionRead)
  let runningNow: readonly Running[] = []
  let shownHere: Shown = NOTHING_SHOWN
  const shownNow = (): Shown => (shownHere = shownOf(runningNow, shownHere))
  const runningHeard = new Set<() => void>()
  let changeRead: Promise<void> = Promise.resolve()
  let isRunningRead = false
  const runningFound = (found: readonly Running[]): readonly Running[] => {
    const isSame = isRunningRead && Bun.deepEquals(found, runningNow)
    const isEnded = runningNow.some(({ id }) => !found.some((each) => each.id === id))
    runningNow = found
    if ([...found.map(({ id, parent }) => recordParent(capture.db, id, parent ?? '')), ...found.map(({ id, roles }) => recordRoles(capture.db, id, roles))].some(Boolean)) sessionsChanged()
    if (isEnded) archiveQuitsNow()
    for (const [session, stopped] of mover.stopping) if (found.some(({ id, process }) => id === session && process.id !== stopped)) mover.stopping.delete(session)
    isRunningRead = true
    if (isSame) runningRead()
    else runningChanged()
    return found
  }
  const readRunningNow = (): Promise<readonly Running[]> => readRunning.all().then(runningFound)
  const shownRead = async (): Promise<Shown> => {
    await changeRead
    return shownNow()
  }
  const onRunningChange = (heard: () => void): (() => void) => {
    runningHeard.add(heard)
    followRunning()
    return () => {
      runningHeard.delete(heard)
      followRunning()
    }
  }
  let isHearingCmod = false
  let pollingRunning: ReturnType<typeof setInterval> | undefined
  const followRunning = (): void => {
    if (runningHeard.size > 0 || !isHearingCmod) {
      pollingRunning ??= setInterval(() => void readRunningNow().catch(readFailed('the sessions cmod runs here')), READ_MS)
    } else {
      clearInterval(pollingRunning)
      pollingRunning = undefined
    }
  }
  const refreshRunning = (): void => {
    changeRead = readRunningNow().then(() => undefined, readFailed('the sessions cmod runs here'))
  }
  const refreshSession = (session: string): void => {
    changeRead = readRunning
      .one(session)
      .then(runningFound)
      .then(() => undefined, readFailed('the sessions cmod runs here'))
  }
  followRunning()
  const othersStatuses = new Map<string, { readonly shown: Shown; readonly at: number }>()
  const moves = new Map<string, Moving>()
  const runnerWaits = new Set<() => void>()
  const openingTabs = new Map<string, Promise<string>>()
  const openedTabs = new Map<string, string>()
  const mover: MoveHere = {
    moves,
    placing: new Map(),
    placed: new Set(),
    problems,
    get checkouts() {
      return checkouts
    },
    queue: fileChanged,
    flush: (session, signal, onRelay) => jobs.forMove(session, () => queue.flush(session, signal, onRelay)),
    running: readRunningNow,
    shown: shownNow,
    onRunningChange,
    opening: new Map(),
    stopping: new Map(),
    onStatusElsewhere: (machine, session, status) => {
      const kept = othersStatuses.get(machine)?.shown ?? NOTHING_SHOWN
      const { statuses, since, background, activity } = kept
      if (statuses[session] === status || (status === 'working' && background.includes(session))) return
      othersStatuses.set(machine, { shown: { ...kept, statuses: { ...statuses, [session]: status }, since: Object.fromEntries(Object.entries(since).filter(([id]) => id !== session)), background: background.filter((id) => id !== session), activity: Object.fromEntries(Object.entries(activity).filter(([id]) => id !== session)) }, at: Date.now() })
      sessionsChanged()
    },
    runnerNow: async (session, waitMs = 0) => {
      await Promise.all([following.read, readRunningNow()])
      const asked = Date.now()
      for (;;) {
        const runner = (await runnerTerminals()).get(session)
        if (runner !== undefined) return runner
        const untold = untoldTerminalOf(session)
        const until = asked + (untold === undefined ? waitMs : RUNNING_MS)
        if (Date.now() >= until) {
          if (untold === undefined) return undefined
          throw new Error(`cmod runs ${session.slice(0, 8)} in the terminal ${untold}, and herdr-core did not tell anyhost of that terminal within ${RUNNING_MS / 1000} s, so anyhost leaves ${session.slice(0, 8)} running there.`)
        }
        await new Promise<void>((resolve) => {
          const woken = (): void => {
            clearTimeout(late)
            runnerWaits.delete(woken)
            resolve()
          }
          const late = setTimeout(woken, until - Date.now())
          runnerWaits.add(woken)
        })
      }
    },
    mail: (session, text, mail) => mailToCmod(session, text, mail),
    tabOf: async (session, open) => {
      await following.read
      const tab = sessionTerminals().get(session)
      const opened = openedTabs.get(session)
      if (tab !== undefined) return tab
      if (opened !== undefined) return opened
      const opening = openingTabs.get(session) ?? open().then((address) => { if (!terminals.has(address)) openedTabs.set(session, address); return address }).finally(() => openingTabs.delete(session))
      openingTabs.set(session, opening)
      return await opening
    },
  }
  const noteChildren = noteWaiting(capture, mover, () => {
    activityChanged()
    sessionsChanged()
  })
  let isReconciling = false
  const reconcileNow = (): void => {
    if (isReconciling) return
    isReconciling = true
    void settle('running sessions', () => reconcileRunning()).finally(() => (isReconciling = false))
  }
  let isEveryListed = false
  const archiveQuits = async (): Promise<void> => {
    const { archived } = await sharedNow()
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
    const listed = await listedInCmod(device.id, isEveryListed ? '1h' : undefined)
    isEveryListed = true
    if (listed.map(({ id, roles, parent }) => [recordRoles(capture.db, id, roles), parent !== undefined && recordParent(capture.db, id, parent)].some(Boolean)).some(Boolean)) sessionsChanged()
    for (const { id, end } of listed) {
      if (end?.reason !== 'quit' || end.at < hourAgo || (archived[id]?.at ?? '') >= end.at) continue
      await unlabelShellsOf(id)
      await archiveSession(id, true)
      if (transcriptOf(capture.roots.claudeHome, id) === undefined) forgetUnstarted(capture.db, id)
      sessionsChanged()
    }
  }
  let archivingQuits: Promise<void> | undefined
  const archiveQuitsNow = (): void => {
    archivingQuits ??= settle('quit sessions', () => archiveQuits()).finally(() => (archivingQuits = undefined))
  }
  let rolesSettling: Timer | undefined
  const rolesChanged = (): void => {
    clearTimeout(rolesSettling)
    rolesSettling = setTimeout(async () => {
      await archivingQuits
      isEveryListed = false
      archiveQuitsNow()
    }, ROLES_SETTLE_MS)
  }
  let archivesChanged = (): void => undefined
  const archivedNow = async (): Promise<ReadonlySet<string>> => new Set((await listedAgents()).filter(({ state }) => state === 'archived').map(({ id }) => id))
  const runningChanged = (): void => {
    archivesChanged()
    activityChanged()
    noteChildren(runningNow)
    labelNow()
    reconcileNow()
    sessionsChanged()
    runningRead()
  }
  const runningRead = (): void => {
    for (const read of runningHeard) read()
    for (const wake of [...runnerWaits]) wake()
  }
  const sessionNamed = (asked: string): Promise<string> => sessionOf(capture, asked, listedAgents)
  const archiveSession = async (asked: string, archived: boolean): Promise<void> => void (await archive(marks, await sessionNamed(asked), archived))
  let closePanes: (session: string) => Promise<void> = async () => undefined
  const deleteSession = async (asked: string): Promise<string> => {
    const session = await sessionNamed(asked)
    const parent = (await listedAgents()).find(({ id }) => id === session)?.parent ?? ''
    await (parent !== '' ? askPurge(marks, session) : markDeleted(marks, session, true))
    if (runningNow.some(({ id }) => id === session)) await endSession(session)
    sessionsChanged()
    await closePanes(session)
    return session
  }
  const dropSessionsNobodyHolds = async (only?: string): Promise<number> => {
    const { purged, purgeAsked } = await sharedNow()
    return await dropUnheld(capture, (id) => runningNow.some((each) => each.id === id) || purged[id] !== undefined || purgeAsked[id] !== undefined, only)
  }
  const restoreDeleted = async (asked: string): Promise<void> => {
    const session = await sessionNamed(asked)
    const shared = await sharedNow()
    if (shared.purged[session] !== undefined || shared.purgeAsked[session] !== undefined) throw new Error(`${session.slice(0, 8)} is purged: its history is gone, and only its row stays.`)
    if (shared.deleted[session]?.deleted === true) await markDeleted(marks, session, false)
  }
  const restoreOpened = async (session: string): Promise<void> => {
    try {
      if ((await sharedNow()).archived[session]?.archived !== true) return
      if ((await agentsEverywhere()).agents.find(({ id }) => id === session)?.state !== 'archived') return
      await archive(marks, session, false)
      sessionsChanged()
    } catch (error: unknown) {
      console.error(`${new Date().toISOString()} anyhost could not restore ${session.slice(0, 8)}, which an open brought back: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  let terminals: ReadonlyMap<string, Terminal> = new Map()
  const isHere = (address: string): boolean => !address.includes('/')
  const ownLabels = new Map<string, string>()
  const sessionIn = (address: string): string => terminals.get(address)?.labels[SESSION_LABEL] ?? ownLabels.get(address) ?? ''
  const sessionTerminals = (): Map<string, string> => {
    const found = new Map<string, string>()
    for (const [address, terminal] of terminals) if (isHere(address) && terminal.state === 'live' && sessionIn(address) !== '') found.set(sessionIn(address), address)
    return found
  }
  const terminalsHere = (): Terminals => ({ tabs: sessionTerminals(), runners: new Map(runningNow.flatMap(({ id, process }) => (process.runner.kind === 'terminal' ? [[id, process.runner.terminal] as const] : []))) })
  const runsOf = async (): Promise<[address: string, session: string, terminal: Terminal][]> => {
    const sessionOfTerminal = new Map(runningNow.flatMap(({ id, process }) => (process.runner.kind === 'terminal' ? [[process.runner.terminal, id] as const] : [])))
    return [...terminals].flatMap(([address, terminal]): [string, string, Terminal][] => {
      const session = sessionOfTerminal.get(address)
      return isHere(address) && terminal.state === 'live' && session !== undefined ? [[address, session, terminal]] : []
    })
  }
  const untoldTerminalOf = (session: string): string | undefined =>
    runningNow.flatMap(({ id, process: { runner } }) => (id === session && runner.kind === 'terminal' && isHere(runner.terminal) && !terminals.has(runner.terminal) ? [runner.terminal] : []))[0]
  const runnerTerminals = async (): Promise<Map<string, string>> => {
    return new Map((await runsOf()).map(([address, session]) => [session, address]))
  }
  const asleepSessions = async (): Promise<string[]> => {
    const runs = new Set(runningNow.map(({ id }) => id))
    return [...sessionTerminals().keys()].filter((session) => !runs.has(session))
  }
  const shownSessionsAt = (): Map<string, number> => {
    const shown = new Map<string, number>()
    for (const [address, terminal] of terminals) if (sessionIn(address) !== '') shown.set(sessionIn(address), Math.max(shown.get(sessionIn(address)) ?? 0, shownAt(terminal.labels)))
    return shown
  }
  const labelledAs = new Map<string, string>()
  const labelOwnRuns = async (): Promise<void> => {
    const tabs: [string, string, number | undefined][] = (await runsOf()).filter(([, , terminal]) => terminal.labels[SPACE_LABEL] !== undefined).map(([address, session, terminal]) => [address, session, terminal.foreground?.pid ?? terminal.pid ?? undefined])
    for (const [address, terminal] of terminals) {
      const attached = terminal.labels[CMOD_SESSION_LABEL] ?? ''
      if (isHere(address) && terminal.state === 'live' && attached !== '' && terminal.labels[SPACE_LABEL] !== undefined) tabs.push([address, attached, terminal.pid ?? undefined])
    }
    for (const [address, session, pid] of tabs) {
      if (mover.stopping.has(session)) continue
      const run = `${session}\0${pid ?? ''}`
      if (sessionIn(address) === session || labelledAs.get(address) === run) continue
      await label(address, SESSION_LABEL, session)
      ownLabels.set(address, session)
      labelledAs.set(address, run)
    }
  }
  const unlabelShellsOf = async (session: string): Promise<void> => {
    for (const address of shellsOf(terminals, session)) await label(address, SESSION_LABEL, '')
  }
  let labelling = Promise.resolve()
  const labelNow = (): void => void (labelling = labelling.then(() => settle('labelled', labelOwnRuns)))
  const closedHere = new Set<string>()
  const closeTab = async (address: string): Promise<void> => {
    closedHere.add(address)
    await closeTerminal(address)
  }
  const attachedIn = new Map<string, number>()
  const attachInPlace = async (): Promise<void> => {
    const now = Date.now()
    for (const [address, terminal] of terminals) {
      const session = sessionIn(address)
      if (!isHere(address) || session === '' || terminal.state !== 'live' || !isKeptShell(terminal)) continue
      if (now - (attachedIn.get(address) ?? 0) < ATTACH_IN_PLACE_MS) continue
      attachedIn.set(address, now)
      const journal = journalOf(capture.db, session)
      if ((journal?.holder ?? '') !== '') {
        await closeTab(address)
        continue
      }
      await sendTo(address, `exec '${await cmodPath()}' sessions attach ${session}`)
    }
  }
  const attachNow = (): void => void settle('attached', attachInPlace)
  const closeEndedTabs = async (): Promise<void> => {
    const holders = capture.holders.known()
    const shared = await sharedNow()
    const tabs = [...terminals].filter(([address, terminal]) => isHere(address) && terminal.state === 'live' && isAttach(terminal) && !closedHere.has(address) && sessionIn(address) !== '' && !openingTabs.has(sessionIn(address)))
    const isMarked = (session: string): boolean => shared.archived[session]?.archived === true || shared.deleted[session]?.deleted === true || shared.purgeAsked[session] !== undefined || shared.purged[session] !== undefined
    const states = tabs.some(([address]) => isMarked(sessionIn(address))) ? new Map((await listedAgents()).map(({ id, state }) => [id, state])) : new Map<string, AgentState>()
    for (const [address] of tabs) {
      const session = sessionIn(address)
      const holder = holders.get(session) ?? device.id
      if (holder !== device.id || ENDED.has(states.get(session) ?? 'inbox')) await closeTab(address)
    }
  }
  const { promise: setUp, resolve: setUpDone } = Promise.withResolvers<void>()
  let closingEnded = setUp
  const closeEndedNow = (): void => void (closingEnded = closingEnded.then(() => settle('ended tabs', closeEndedTabs)))
  const isEndedByCmod = async (session: string, closedAt: number): Promise<boolean> =>
    (await listedInCmod(device.id, '1h')).some(({ id, end }) => id === session && end !== undefined && CMOD_ENDS.has(end.reason) && Date.parse(end.at) >= closedAt - CMOD_END_MS)
  const isClosedByPerson = (terminal: Terminal | undefined): boolean => terminal !== undefined && isTab(terminal) && (terminal.reason === 'killed' || (terminal.reason === 'exited' && terminal.exitCode === 0))
  const archiveClosed = (change: TerminalChange): void => {
    const session = sessionIn(change.address)
    if (change.type !== 'finished' && change.type !== 'lost') return
    if (closedHere.delete(change.address) || !isHere(change.address) || session === '' || mover.stopping.has(session) || !isClosedByPerson(terminals.get(change.address))) return
    const closedAt = Date.now()
    void settle('closed', async () => {
      if (await isEndedByCmod(session, closedAt)) return
      await archiveSession(session, true)
      sessionsChanged()
    })
  }

  const shownKey = `${SHOWN_LABEL}${device.id}`
  const windows = new Map<string, { readonly terminals: readonly string[]; readonly at: number }>()
  const labelledShown = new Map<string, number>()
  const unvisited = new Set<string>()
  let shownSessions = new Set<string>()
  const sessionTerminalsOf = (addresses: ReadonlySet<string>): Map<string, string> => {
    const shown = new Map<string, string>()
    for (const address of addresses) if (terminals.get(address)?.state === 'live' && sessionIn(address) !== '') shown.set(address, sessionIn(address))
    return shown
  }
  const visitedAt = (session: string): string => {
    const lastActivity = capture.db.query<{ last_activity: string }, [string]>('select last_activity from sessions where id = ?').get(session)?.last_activity ?? ''
    return new Date(Math.max(Date.now(), Date.parse(lastActivity) || 0)).toISOString()
  }
  const showTerminals = async (): Promise<void> => {
    const now = Date.now()
    for (const [id, window] of windows) if (now - window.at > SHOWN_MS) windows.delete(id)
    const shown = sessionTerminalsOf(new Set([...windows.values()].flatMap((window) => window.terminals)))
    for (const address of shown.keys()) {
      if (now - (labelledShown.get(address) ?? 0) < SHOWN_EVERY_MS) continue
      await label(address, shownKey, String(now))
      labelledShown.set(address, now)
    }
    for (const address of labelledShown.keys()) if (!shown.has(address)) labelledShown.delete(address)
    const sessions = new Set(shown.values())
    for (const session of sessions) if (!shownSessions.has(session)) unvisited.add(session)
    shownSessions = sessions
    for (const session of unvisited) {
      await visit(marks, session, visitedAt(session))
      unvisited.delete(session)
      sessionsChanged()
    }
  }
  let isShowing = false
  let isShowStale = false
  const showNow = async (): Promise<void> => {
    if (isShowing) return void (isShowStale = true)
    isShowing = true
    try {
      do {
        isShowStale = false
        await settle('shown', showTerminals)
      } while (isShowStale)
    } finally {
      isShowing = false
    }
  }
  const SHOWN_CHANGES = new Set(['created', 'restarted', 'labels', 'finished', 'removed'])
  const showSession = async (session: string, place: Place): Promise<{ readonly session: string; readonly machine: string; readonly terminal: string }> => {
    const shown = await showAgent(capture, session, place, mover, async (id) => (await machinesListed()).machines.find((machine) => machine.id === id)?.herdr ?? null)
    if (place !== 'peek' && place !== 'hide') void restoreOpened(shown.session)
    return shown
  }
  const following = followTerminals((now, change) => {
    terminals = now
    if (change?.type === 'labels' || change?.type === 'removed') ownLabels.delete(change.address)
    for (const [session, address] of openedTabs) if (now.has(address)) openedTabs.delete(session)
    for (const wake of [...runnerWaits]) wake()
    if (change === undefined) refreshRunning()
    if (change === undefined || change.type === 'created' || change.type === 'removed') closeEndedNow()
    if (change === undefined || change.type === 'created' || change.type === 'restarted') labelNow()
    if (change === undefined || change.type === 'foreground' || change.type === 'lost') attachNow()
    if (change !== undefined) archiveClosed(change)
    if (change?.type === 'turn' && labelledShown.has(change.address) && sessionIn(change.address) !== '') unvisited.add(sessionIn(change.address))
    if (change === undefined || change.type === 'turn' || SHOWN_CHANGES.has(change.type)) void showNow()
  })
  setInterval(() => void showNow(), SHOWN_EVERY_MS)
  let showToCmod: (session: string) => Promise<unknown> = async () => undefined
  let mailToCmod: (session: string, text: string, mail: Mail) => Promise<Mailed> = async (session) => {
    throw new Error(`anyhost is not connected to cmod yet, so it hands ${session.slice(0, 8)} no mail.`)
  }
  const tellCmodShown = (): void => {
    const now = Date.now()
    const sessions = new Set(sessionTerminalsOf(new Set([...windows.values()].filter((window) => now - window.at <= SHOWN_MS).flatMap((window) => window.terminals))).values())
    for (const session of sessions) void showToCmod(session).catch(readFailed(`whether cmod heard that ${session.slice(0, 8)} shows`))
  }
  setInterval(tellCmodShown, CMOD_SHOWN_EVERY_MS)
  const watchable: readonly { readonly folder: string; readonly depth: number }[] = [...watchedFolders(roots), ...[dataRoot(), boardFolder(), sessionFolders()].map((folder) => ({ folder, depth: Infinity }))]
  const heard = (path: string): void => {
    if (watchable.some(({ folder }) => folder === path)) void watchFolders()
    const changed = path
    void sessionsOf(capture, path).then(
      (owners) => {
        for (const { session, tool } of owners) {
          fileChanged(session, tool, changed)
          void followSummary(capture, session, tool, changed).then(summarized, readFailed(`the summary of ${session.slice(0, 8)}`))
        }
      },
      (error: unknown) => problems.set(path, error),
    )
  }
  const watched = new Map<string, string>()
  const probe = join(stateFolder(), 'watcher')
  let ready: { readonly child: Subprocess; readonly folders: ReadonlyMap<string, string>; readonly at: number } | undefined
  let starting: Subprocess | undefined
  let watcherFailures = 0
  let nextWatcher: ReturnType<typeof setTimeout> | undefined
  const hears = (folder: string): boolean => watched.has(folder) && ready?.folders.get(folder) === watched.get(folder)
  const lastRanAt = await stat(heartbeat).then((found) => found.mtimeMs, () => Date.now())
  const unheard = new Map<string, number>()
  const unheardFrom = (since: number, folders: readonly string[] = watchable.map(({ folder }) => folder)): void => {
    for (const folder of folders) unheard.set(folder, Math.min(unheard.get(folder) ?? Infinity, since))
  }
  unheardFrom(lastRanAt)
  const endReady = (): void => {
    if (ready === undefined) return
    ready.child.kill('SIGKILL')
    unheardFrom(Date.now(), [...ready.folders.keys()])
    ready = undefined
  }
  const listedAt = new Map<string, number>()
  const unnamed = (folder: string, readyAt: number): void => {
    unheardFrom(Math.max(listedAt.get(folder) ?? 0, readyAt), [folder])
    void watchFolders()
    void listWritten()
  }
  const startWatcher = (): Promise<void> => {
    starting?.kill('SIGKILL')
    clearTimeout(nextWatcher)
    const settled = Promise.withResolvers<void>()
    const hearing = new Map(watched)
    const folders = watchable.flatMap(({ folder, depth }) => (hearing.has(folder) ? [{ folder, depth: Number.isFinite(depth) ? depth : null }] : []))
    const child = Bun.spawn([process.execPath, '-e', WATCHER, JSON.stringify({ probe, folders })], { env: { ...process.env, BUN_BE_BUN: '1' }, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
    starting = child
    const ended = (why: string): void => {
      clearTimeout(limit)
      settled.resolve()
      if (child === ready?.child) endReady()
      else if (child === starting) {
        child.kill('SIGKILL')
        starting = undefined
      } else return
      if (starting !== undefined) return
      watcherFailures++
      const wait = waitAfter(watcherFailures)
      problems.set('watcher', new Error(`anyhost's watcher ${why}, so each backup pass lists the watched folders for the files written since the one before, and another watcher starts in ${wait / 1000} s.`))
      nextWatcher = setTimeout(() => void startWatcher(), wait)
    }
    const limit = setTimeout(() => ended(`heard none of its watches ${WATCHER_MS / 1000} s after its start, as while macOS's fseventsd takes no new watcher`), WATCHER_MS)
    void child.exited.then(() => ended(`exited with ${child.signalCode ?? child.exitCode}`))
    let readyAt: number | undefined
    const gotReady = (): void => {
      clearTimeout(limit)
      starting = undefined
      const before = ready
      readyAt = Date.now()
      ready = { child, folders: hearing, at: readyAt }
      before?.child.kill('SIGKILL')
      unheardFrom(readyAt, folders.map(({ folder }) => folder).filter((folder) => !hearing.has(folder)))
      watcherFailures = 0
      problems.clear('watcher')
      void listWritten()
      settled.resolve()
    }
    const lose = (folder: string): void => {
      hearing.delete(folder)
      if (child !== ready?.child || readyAt === undefined) return
      unnamed(folder, readyAt)
    }
    void (async () => {
      const decoder = new TextDecoder()
      let left = ''
      for await (const chunk of child.stdout) {
        const lines = (left + decoder.decode(chunk, { stream: true })).split('\n')
        left = lines.pop() ?? ''
        for (const line of lines) {
          if (line.startsWith('lost ')) lose(JSON.parse(line.slice('lost '.length)) as string)
          else if (readyAt === undefined) {
            if (line === 'ready' && child === starting) gotReady()
          } else if (line.startsWith('unnamed ')) unnamed(JSON.parse(line.slice('unnamed '.length)) as string, readyAt)
          else heard(JSON.parse(line) as string)
        }
      }
    })()
    return settled.promise
  }
  const holdsFileUnder = (folder: string): boolean => capture.db.query<{ found: number }, [string]>("select 1 as found from files where path >= ?1 and path < ?1 || char(0x10FFFF) limit 1").get(`${folder}/`) !== null
  const watchFolders = async (isStart = false): Promise<void> => {
    let isNew = false
    for (const { folder } of watchable) {
      const found = await stat(folder).then((info) => (info.isDirectory() ? `${info.ino} ${info.birthtimeMs}` : undefined), () => undefined)
      if (found === watched.get(folder)) continue
      if (found === undefined) {
        watched.delete(folder)
        continue
      }
      watched.set(folder, found)
      if (!isStart || !holdsFileUnder(folder)) unheardFrom(0, [folder])
      isNew = true
    }
    if (isNew) await startWatcher()
  }
  const isUncaptured = (path: string): boolean => ownerOf(path, roots, capture.dataFolders) !== undefined && capture.db.query<{ found: number }, [string]>('select 1 as found from files where path = ? limit 1').get(path) === null
  const listOnce = async (): Promise<void> => {
    const [started, listing] = [Date.now(), new Map(unheard)]
    unheard.clear()
    for (const { folder, depth } of watchable) {
      const since = listing.get(folder)
      if (since === undefined || !watched.has(folder)) continue
      listedAt.set(folder, started)
      for (const { path, mtimeMs } of await filesUnder(folder, depth)) if (mtimeMs >= since || isUncaptured(path)) heard(path)
    }
    const isHeard = (folder: string): boolean => (ready?.at ?? Infinity) <= started && hears(folder)
    unheardFrom(started, watchable.map(({ folder }) => folder).filter((folder) => !isHeard(folder)))
  }
  let listing: Promise<void> | undefined
  let listingNext: Promise<void> | undefined
  const listWritten = (): Promise<void> => {
    if (listing !== undefined) {
      listingNext ??= listing.then(() => {
        listingNext = undefined
        return listWritten()
      })
      return listingNext
    }
    if (unheard.size === 0) return Promise.resolve()
    listing = listOnce().finally(() => (listing = undefined))
    return listing
  }
  let updateAt = 0
  let updateWait = UPDATE_FIRST_MS
  let isLoginNeeded = false
  const updateDone = (): void => {
    problems.clear('relay update')
    updateAt = 0
    updateWait = UPDATE_FIRST_MS
    isLoginNeeded = false
  }
  const joined = (): void => {
    joining = undefined
    updateDone()
    relay.reconnect()
  }
  let connecting: ConnectRun | undefined
  const keepRelayCurrent = async (): Promise<void> => {
    const { state } = relay
    if (Date.now() < updateAt || !(state.is === 'outdated' || (state.is === 'connected' && needsUpload(state.welcome)))) return
    updateAt = Infinity
    try {
      const isUploaded = await updateRelay(names, cloudflare)
      updateDone()
      if (!isUploaded) updateAt = Date.now() + updateWait
      relay.reconnect()
    } catch (error) {
      problems.set('relay update', error)
      isLoginNeeded = error instanceof LoginNeeded
      updateAt = Date.now() + updateWait
      updateWait = Math.min(updateWait * 2, UPDATE_MOST_MS)
    }
  }
  relay.on('welcome', (welcome) => {
    if (needsUpload(welcome)) void keepRelayCurrent()
    else updateDone()
  })
  const queueFiles = (files: ReadonlyMap<string, ReadonlySet<string>>): void => {
    for (const [session, paths] of files) {
      const tool = journalOf(capture.db, session)?.tool ?? 'claude'
      for (const path of paths) fileChanged(session, tool, path)
    }
  }
  const sweepsAgain = new Map<string, boolean>()
  const turnsEnded = new Set<string>()
  const sweepSoon = (session: string, isTurnEnd: boolean): void => {
    if (isTurnEnd) turnsEnded.add(session)
    if (sweepsAgain.has(session)) return void sweepsAgain.set(session, true)
    sweepsAgain.set(session, true)
    void settle('backup', async () => {
      try {
        while (sweepsAgain.get(session) === true) {
          sweepsAgain.set(session, false)
          queueFiles(await changedFiles(capture, Date.now() - RECENT_MS, session))
          if (turnsEnded.delete(session)) queue.turnEnded(session)
        }
      } finally {
        sweepsAgain.delete(session)
      }
    })
  }
  let dataFailure = ''
  const readDataFolders = async (): Promise<void> => {
    try {
      capture.dataFolders = await dataFolders()
      dataFailure = ''
    } catch (error) {
      capture.dataFolders = [boardData()]
      const reason = error instanceof Error ? error.message : String(error)
      if (reason !== dataFailure) console.error(`${new Date().toISOString()} anyhost keeps no mod's data folder, as cmod data --json, which names each folder, failed: ${reason}`)
      dataFailure = reason
    }
  }
  const readOptions = async (): Promise<void> => {
    const options = await personOptions().catch((error: unknown) => void problems.set('options', error))
    if (options !== undefined) {
      problems.clear('options')
      queue.uploadEvery = uploadEveryOf(options.uploadEvery)
      checkouts = options.checkouts ?? ''
    }
    const link = options?.join ?? ''
    if (link === '') {
      if (joining?.is === 'running') joining = undefined
      return
    }
    joining = { is: 'running' }
    try {
      try {
        await joinRelay(link, device, cloudflare)
      } finally {
        await cmod(['options', 'set', 'anyhost', 'join', ''], { deadlineMs: Infinity })
      }
      joined()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`${new Date().toISOString()} The link of the option join joined no relay: ${message}`)
      joining = relay.state.is === 'connected' ? undefined : { is: 'failed', error: message }
    }
  }
  let nextPurges: readonly Purge[] = []
  const toldMarks = new Map<string, string>()
  const reconcileRunning = async (): Promise<void> => {
    const runs = runningNow
    if (runs.length === 0) return
    const agents = new Map((await listedAgents()).map((agent) => [agent.id, agent]))
    for (const { id: sessionId, process } of runs) {
      const agent = agents.get(sessionId)
      if (GONE.has(agent?.state ?? 'inbox')) {
        await endSession(sessionId)
        continue
      }
      const pinned = (agent?.pinned ?? '') !== ''
      const resting = RESTING.has(agent?.state ?? 'inbox')
      const marks = `${process.pid} ${pinned} ${resting}`
      if (toldMarks.get(sessionId) === marks) continue
      await settle(`marks of ${sessionId.slice(0, 8)}`, async () => {
        await cmod(['sessions', 'update', sessionId, '--pinned', String(pinned), '--resting', String(resting)], { deadlineMs: Infinity })
        toldMarks.set(sessionId, marks)
      })
    }
  }
  const listedAgents = async (): Promise<readonly Agent[]> => (await agentsEverywhere()).agents
  const backup = async (): Promise<void> => {
    await watchFolders()
    await Bun.write(heartbeat, '')
    const started = Date.now()
    const isAll = started - sweptAllAt >= SWEEP_ALL_MS
    if (isAll) unheardFrom(sweptAllAt > 0 ? sweptAllAt : lastRanAt)
    await readDataFolders()
    await listWritten()
    await readOptions()
    await settle('backup', async () => {
      queueFiles(await changedFiles(capture, isAll ? 0 : started - RECENT_MS))
      if (!isAll) return
      sweptAllAt = started
      dropsUnheld = true
    })
    void keepRelayCurrent()
    void marks.read().catch(readFailed('the marks'))
    if (relay.state.is !== 'connected') return
    if (queue.uploadEvery === 0) queue.drain()
    if (dropsUnheld) {
      await settle('sessions nobody holds', async () => {
        await readRunningNow()
        const dropped = await dropSessionsNobodyHolds()
        dropsUnheld = false
        if (dropped === 0) return
        console.error(`${new Date().toISOString()} anyhost dropped ${dropped} sessions from the list, as neither this machine nor R2 holds their history.`)
        sessionsChanged()
      })
    }
    await settle('index', () => writeIndex(capture))
    reconcileNow()
    closeEndedNow()
    archiveQuitsNow()
    await settle('purges', () => purgesNext())
    await settle('t3', () => copyT3Marks(marks, capture.db))
    if (!isHearingCmod) refreshRunning()
    void settle('snapshots', () => snapshots.takeDue())
    void settle('kept code', copyCodeInJob)
    await settle('upkeep', upkeepInJob)
    await settle('herdr machines', () => keepHerdrReaching(relay, marks, device))
  }
  const shownMove = ({ to, step, line }: Moving): Pick<Moving, 'to' | 'step' | 'line'> => ({ to, step, line })
  const holderOf = async (session: string): Promise<{ machine?: string; problem?: string; move?: Pick<Moving, 'to' | 'step' | 'line'> }> => {
    const { state } = relay
    if (state.is === 'connected') await capture.holders.current()
    const moving = moves.get(session)
    const move = moving === undefined ? {} : { move: shownMove(moving) }
    if (state.is === 'refused' || state.is === 'outdated') return { problem: state.message, ...move }
    const holder = journalOf(capture.db, session)?.holder ?? ''
    return { ...(holder === '' ? {} : { machine: holder }), ...move }
  }
  const statusOf = (): Status => {
    const { state, url } = relay
    const updateProblem = current.get('relay update')
    return {
      device,
      relay: { url, state: state.is, message: 'message' in state ? state.message : '', bucket: state.is === 'connected' ? state.welcome.bucket : (countedRelay(capture.db)?.bucket ?? '') },
      pending: queue.pending,
      uploadEvery: queue.uploadEvery,
      capturedAt,
      problems: [...current].filter(([key]) => !key.startsWith('journal ') && key !== 'relay update').map(([, line]) => line),
      journalGaps: [...current].filter(([key]) => key.startsWith('journal ')).map(([, line]) => line),
      purges: nextPurges,
      ...(updateProblem === undefined ? {} : { updateProblem }),
      ...(isLoginNeeded ? { needsLogin: true } : {}),
      ...(connecting === undefined ? {} : { connecting: connecting.view }),
      ...(joining === undefined ? {} : { joining }),
    }
  }
  const adding = new Map<string, { readonly error?: string }>()
  let machinesChanged: (part: 'machines' | 'adding') => void = () => undefined
  const machinesListed = async () => {
    const [devices, shared, reached] = await Promise.all([devicesOf(relay), sharedNow(), hcPath() === undefined ? [] : machinesReached()])
    const machines = [...devices.values()].filter((device) => device.removedAt === undefined)
    return { devices: [...devices.values()], machines: machines.map((machine) => ({ ...machine, herdr: reachedAt(reached, shared.reach[machine.id])?.name ?? null })) }
  }
  const machinesNow = async () => {
    const [{ machines }, shared, candidates] = await Promise.all([machinesListed(), sharedNow(), candidatesOf()])
    const joined = new Set([...machines.map(({ name }) => name), ...Object.values(shared.reach)])
    for (const machine of machines) if (machine.connected && shared.reach[machine.id] !== undefined && adding.delete(shared.reach[machine.id] ?? '')) machinesChanged('adding')
    return {
      here: device.id,
      machines,
      candidates: candidates.filter(({ target }) => !joined.has(target) && !machines.some(({ name }) => name.toLowerCase() === target.toLowerCase())),
      adding: [...adding].map(([target, { error }]) => ({ target, ...(error === undefined ? {} : { error }) })),
    }
  }
  const addTarget = (target: string): void => {
    if (adding.has(target) && adding.get(target)?.error === undefined) return
    adding.set(target, {})
    machinesChanged('adding')
    void addMachine(relay, marks, target)
      .then(
        () => void adding.delete(target),
        (error: unknown) => void adding.set(target, { error: error instanceof Error ? error.message : String(error) }),
      )
      .finally(() => machinesChanged('adding'))
  }
  const removeOther = async (id: string): Promise<void> => {
    if (id === device.id) throw new Error(`${device.name} is this machine. Remove it from another machine.`)
    await removeMachine(relay, id)
    machinesChanged('machines')
  }
  const startOn = async (machine: string, folder: string, prompt: string, task?: Task, id?: string): Promise<{ readonly session: string; readonly machine: string }> => {
    const session = await startNew(capture, machine, folder, prompt, mover, task, id)
    await marks.change((shared) => ({ ...shared, lastMachine: machine || device.name }))
    return { session, machine: machine || device.name }
  }
  const answeredInTime = async <T,>(machine: string, folder: string, start: (session: string) => Promise<T>, session: string = crypto.randomUUID()): Promise<T> => {
    let project = basename(folder) || 'its folder'
    void capture.repositoryOf({ folder }).then((found) => void (project = found?.repository === undefined ? project : basename(found.repository)), () => undefined)
    const late = Promise.withResolvers<never>()
    const timer = setTimeout(
      () => late.reject(new Error(`${machine} is still getting ${project} ready. Session ${session.slice(0, 8)} starts there by itself once it is, so do not start it again. If it is not listed in 30 minutes, its start failed.`)),
      START_ANSWER_MS,
    )
    return await Promise.race([start(session), late.promise]).finally(() => clearTimeout(timer))
  }
  type Revalidated<T> = { readonly last?: T | undefined; readonly keep?: (value: T) => void; readonly unknown?: T }
  const resyncs: (() => void)[] = []
  const revalidating = <T,>(read: () => Promise<T>, what: string, signatureOf: (value: T) => string, { last, keep = () => undefined, unknown }: Revalidated<T> = {}): (() => Promise<T>) => {
    let kept: { readonly value: T; readonly at: number } | undefined = last === undefined ? undefined : { value: last, at: 0 }
    let reading: Promise<T> | undefined
    const again = (): Promise<T> =>
      (reading ??= read()
        .then((value) => {
          const isChanged = kept !== undefined && signatureOf(kept.value) !== signatureOf(value)
          if (kept === undefined || isChanged) keep(value)
          kept = { value, at: Date.now() }
          if (isChanged) sessionsChanged()
          return value
        })
        .finally(() => (reading = undefined)))
    resyncs.push(() => void (kept !== undefined && again().catch(readFailed(what))))
    return async () => {
      if (kept === undefined && unknown !== undefined) {
        again().catch(readFailed(what))
        return unknown
      }
      if (kept === undefined) return await again()
      if (Date.now() - kept.at > RESYNC_MS) again().catch(readFailed(what))
      return kept.value
    }
  }
  const machinesKept = keptAnswer<Awaited<ReturnType<typeof machinesListed>>>(db, 'machines')
  const machinesForList = revalidating(machinesListed, 'the machines', ({ devices, machines }) => JSON.stringify([devices, machines]), { last: machinesKept.last, keep: machinesKept.keep })
  const statusesOfOthers = revalidating(
    async () => {
      const started = Date.now()
      const answered = await statusesElsewhere(capture)
      for (const [id, kept] of othersStatuses) if (!answered.has(id) && kept.at < started) othersStatuses.delete(id)
      for (const [id, shown] of answered) if ((othersStatuses.get(id)?.at ?? 0) < started) othersStatuses.set(id, { shown, at: started })
      return answered
    },
    "the other machines' sessions",
    (answered) => JSON.stringify([...answered]),
    { unknown: new Map() },
  )
  const statusesElsewhereNow = async (): Promise<Shown> => {
    await statusesOfOthers()
    return shownTogether([...othersStatuses.values()].map((kept) => kept.shown))
  }
  let listKeys: readonly string[] = []
  let listReadAt = 0
  let listReading: Promise<void> | undefined
  let isListReadAgain = false
  const listedEtags = new Map<string, string>()
  const etagOf = (read: Read | undefined): string => (read !== undefined && 'etag' in read ? read.etag : '')
  const readList = (keys: readonly string[]): Promise<void> => {
    if (listReading !== undefined) {
      isListReadAgain = true
      return listReading
    }
    listReading = (async () => {
      do {
        isListReadAgain = false
        const reads = await relay.read(keys)
        listReadAt = Date.now()
        const changed = keys.filter((key, at) => {
          const was = listedEtags.get(key)
          listedEtags.set(key, etagOf(reads[at]))
          return was !== undefined && was !== etagOf(reads[at])
        })
        if (changed.length > 0) sessionsChanged()
      } while (isListReadAgain)
    })().finally(() => (listReading = undefined))
    return listReading
  }
  const listOf = async (devices: ListRead['devices']): Promise<ListRead> => {
    const others = [...devices.keys()].filter((id) => id !== device.id)
    const shared = await sharedNow()
    const keys = [windowsKeyOf(device.id), ...others.map(indexKeyOf), ...(marks.isImported() ? [] : [SHARED_KEY])]
    listKeys = keys
    if (relay.cached(keys).some((read) => read === undefined)) await readList(keys)
    else if (Date.now() - listReadAt > RESYNC_MS) readList(keys).catch(readFailed('the session lists'))
    const [windows, ...indexes] = relay.cached(keys)
    return { devices, indexes: indexesIn(others, indexes.slice(0, others.length)), shared: marks.isImported() ? shared : marks.shared(), windows: windowsIn(windows), holders: capture.holders.known() }
  }
  const resync = (): void => {
    for (const each of resyncs) each()
    if (listKeys.length > 0) readList(listKeys).catch(readFailed('the session lists'))
  }
  relay.on('welcome', resync)
  relay.on('presence', resync)
  let isWindowsTidied = false
  relay.on('welcome', () => {
    if (isWindowsTidied) return
    isWindowsTidied = true
    void marks.opened.then(() => tidyWindows(relay, marks, device.id)).catch(readFailed('the saved tab layouts'))
  })
  const heardFrom = new Set<string>()
  const tellOthers = (message: (to: string) => Routed): void =>
    void machinesForList()
      .then(({ machines }) => {
        for (const id of new Set([...machines.map((machine) => machine.id), ...heardFrom])) if (id !== device.id) relay.send(message(id))
      })
      .catch(readFailed('the machines'))
  for (const kind of ['list', 'stored', 'statuses'] as const) relay.on(kind, ({ from }) => void heardFrom.add(from.id))
  relay.on('presence', ({ device: { id }, connected }) => void (connected && heardFrom.add(id)))
  let toldStatuses = ''
  const tellStatuses = async (): Promise<void> => {
    const shown = shownNow()
    const told = JSON.stringify(shown)
    if (told === toldStatuses) return
    toldStatuses = told
    tellOthers((to) => ({ t: 'statuses', to, ...shown }))
  }
  activityChanged = () => void tellStatuses().catch(readFailed('the sessions here'))
  announceWrite = ({ key, etag }) => {
    if (key === indexKeyOf(device.id)) tellOthers((to) => ({ t: 'stored', to, key, etag }))
  }
  relay.on('written', (written) => announceWrite(written))
  relay.on('stored', ({ key, etag }) => {
    if (listedEtags.get(key) === etag || !listKeys.includes(key)) return
    readList(listKeys).catch(readFailed('the session lists'))
  })
  relay.on('statuses', (told) => {
    othersStatuses.set(told.from.id, { shown: shownFrom(told), at: Date.now() })
    sessionsChanged()
  })
  const failed = (status: number, error: unknown): Response => Response.json({ message: error instanceof Error ? error.message : String(error) }, { status })
  const agentsEverywhere = async (): Promise<Agents & { readonly asleep: readonly string[]; readonly machines: Awaited<ReturnType<typeof machinesForList>>['machines'] }> => {
    const [elsewhere, here, { devices, machines }] = await Promise.all([statusesElsewhereNow(), shownRead(), machinesForList()])
    const known = new Map(devices.map((machine) => [machine.id, machine]))
    return { ...(await agentsOf(capture, shownTogether([elsewhere, here]), terminalsHere(), shownSessionsAt(), await listOf(known))), asleep: await asleepSessions(), machines }
  }
  const listings = new Map<string, { readonly agents: Listing; readonly rest: number | bigint }>()
  const listNow = async (after?: string): Promise<object> => {
    for (;;) {
      const version = sessionsVersion()
      const agents = await agentsEverywhere()
      if (version !== sessionsVersion()) continue
      changeAt(agents.changesAt)
      const { listing, ...whole } = agents
      const answer = { ...whole, agents: whole.agents.filter((agent) => !isCopy(agent)) }
      const rest = Bun.hash(JSON.stringify({ ...answer, agents: [] }))
      const named = listings.get(version)
      if (named !== undefined && (!isSameListing(named.agents, listing) || named.rest !== rest)) sessionsChanged()
      listings.set(sessionsVersion(), { agents: listing, rest })
      for (const old of [...listings.keys()].slice(0, -LISTINGS_KEPT)) listings.delete(old)
      const listed = { ...answer, here: device.id, version: sessionsVersion() }
      const before = after === undefined ? undefined : listings.get(after)
      return before === undefined ? listed : { ...listed, since: after, ...changesSince(listed.agents, listing, before.agents) }
    }
  }
  const isSameAnswer = (before: string, now: string): boolean => {
    const [was, is] = [listings.get(before), listings.get(now)]
    return was !== undefined && is !== undefined && was.rest === is.rest && isSameListing(was.agents, is.agents)
  }
  const listChangedAfter = async (after: string): Promise<object> => {
    const deadline = Date.now() + LIST_WAIT_MS
    for (let version = after; ; ) {
      await changedAfter(version, deadline - Date.now())
      const listed = (await listNow(after)) as { readonly version: string }
      if (Date.now() >= deadline || !isSameAnswer(after, listed.version)) return listed
      version = listed.version
    }
  }
  const purgeRead = async (): Promise<{ readonly shared: Shared; readonly agents: readonly Agent[]; readonly onScreen: ReadonlySet<string> }> => {
    const [listed, shared] = await Promise.all([agentsEverywhere(), sharedNow()])
    return { shared, agents: listed.agents, onScreen: new Set(listed.asleep) }
  }
  let databaseSync: Sync | undefined
  const pullMarks = async (): Promise<boolean> => {
    if (databaseSync === undefined || !marks.isImported()) return false
    const others = (await machinesForList()).machines.map(({ id }) => id).filter((id) => id !== device.id)
    if (!(await databaseSync.pullFrom(others, MARKS_DATABASE))) return false
    await marks.read()
    return true
  }
  const purgesNext = async (): Promise<void> => {
    const dueNow = async (): Promise<Purge[]> => {
      const listed = await agentsEverywhere()
      return purgesDue(await sharedNow(), listed.agents, new Set(listed.asleep), Date.now())
    }
    const isMine = ({ machine }: Purge): boolean => machine === device.name
    let due = await dueNow()
    nextPurges = due
    const isFresh = !due.some((purge) => isMine(purge) && purge.reason === 'aged') || (await pullMarks())
    if (isFresh) due = await dueNow()
    for (const { id } of due.filter((purge) => isMine(purge) && (isFresh || purge.reason === 'deleted'))) await purgeSession(capture, id, purgeRead)
    for (const session of Object.keys((await sharedNow()).purged)) if (hasCopyHere(capture.db, session)) await purgeHere(capture, session)
    if (!isFresh) return
    nextPurges = due.filter(({ machine }) => machine !== device.name)
  }
  const throughRelay = async (work: () => Promise<unknown>): Promise<Response> => {
    const { state } = relay
    if (state.is === 'unjoined' || state.is === 'refused' || state.is === 'outdated') return failed(503, state.message)
    return await answered(work)
  }
  const answered = async (work: () => Promise<unknown>): Promise<Response> => Response.json((await work()) ?? {})
  const connectRun = (): ConnectRun => {
    if (connecting === undefined) throw new Error('No Connect Cloudflare runs on this machine.')
    return connecting
  }
  type Asked = {
    readonly id?: string
    readonly link?: string
    readonly session?: string
    readonly machine?: string
    readonly folder?: string
    readonly prompt?: string
    readonly parent?: string
    readonly model?: string
    readonly effort?: string
    readonly agentType?: string
    readonly text?: string
    readonly keys?: readonly string[]
    readonly lines?: number
    readonly messages?: number
    readonly skip?: number
    readonly sleep?: boolean
    readonly restart?: boolean
    readonly place?: string
    readonly sender?: string
    readonly apiToken?: string
    readonly target?: string
    readonly archived?: boolean
    readonly settled?: boolean
    readonly until?: string | null
    readonly pinned?: boolean
    readonly settleAfterDays?: number | null
    readonly purgeAfterDays?: number | null
    readonly project?: string
    readonly name?: string | null
    readonly at?: string
    readonly changes?: readonly Organize[]
    readonly window?: string
    readonly terminals?: readonly string[]
    readonly event?: string
    readonly source?: string
    readonly title?: string
  }
  const act = async (pathname: string, { id = '', link = '', session = '', machine = '', folder = '', prompt = '', parent = '', model = '', effort = '', agentType = '', text = '', keys = [], lines = 0, messages = 0, skip = 0, sleep = false, restart = false, place = 'focus', sender = '', apiToken, target = '', archived = true, settled = true, until, pinned = true, settleAfterDays, purgeAfterDays, project = '', name, at = '', changes = [], window = '', terminals: onScreen = [], event = '', source = '', title = '' }: Asked): Promise<Response> => {
    switch (pathname) {
      case '/connect': {
        if (connecting?.view.is === 'running') return Response.json(connecting.view)
        const started = connectForStep(device, names, cloudflare, apiToken)
        connecting = started
        void started.done.then(() => {
          if (started.view.is === 'joined') joined()
        })
        return Response.json(started.view)
      }
      case '/connect/account':
        connectRun().pickAccount(id)
        return Response.json(connectRun().view)
      case '/connect/r2':
        connectRun().turnedOnR2()
        return Response.json(connectRun().view)
      case '/join': {
        const url = await joinRelay(link, device, cloudflare)
        joined()
        return Response.json({ url } satisfies JoinedRelay)
      }
      case '/machines/invite':
        return await throughRelay(() => inviteMachine(relay))
      case '/machines/remove':
        return await throughRelay(() => removeOther(id)).catch((error: unknown) => failed(400, error))
      case '/machines/add':
        if (target === '') return failed(400, 'Name the machine to add as ssh reaches it, such as devbox or me@10.0.0.7.')
        addTarget(target)
        return Response.json({ target })
      case '/agents/archive':
        return await answered(() => archiveSession(session, archived))
      case '/shown':
        if (window === '' || !Array.isArray(onScreen) || onScreen.some((terminal) => typeof terminal !== 'string')) return failed(400, '/shown takes window, the id of the Herdr pane that reports, and terminals, the list of terminal addresses its window shows.')
        windows.set(window, { terminals: onScreen, at: Date.now() })
        void showNow()
        return Response.json({})
      case '/agents/show':
        if (!PLACES.some((each) => each === place)) return failed(400, `/agents/show takes place, one of ${PLACES.join(', ')}, not ${place}.`)
        return await throughRelay(() => showSession(session, place as Place)).catch((error: unknown) => failed(400, error))
      case '/sessions/changed': {
        if (!(HOOK_EVENTS as readonly string[]).includes(event)) return failed(400, `/sessions/changed takes event, one of ${HOOK_EVENTS.join(', ')}, not ${JSON.stringify(event)}.`)
        if (Number.isNaN(Date.parse(at))) return failed(400, `/sessions/changed takes at, the ISO time its hook fired, not ${JSON.stringify(at)}.`)
        if (!isHearingCmod) refreshSession(session)
        const transcript = transcriptOf(capture.roots.claudeHome, session)
        const isPlaced = await recordFolder(capture, session, folder, at)
        if (transcript !== undefined) {
          summarized(await followSummary(capture, session, 'claude', transcript))
          sessionsChanged()
          archivesChanged()
        }
        if (event === 'ended') archiveQuitsNow()
        const isMoved = (await recordFolder(capture, session, folder, at)) || isPlaced
        if ((event === 'renamed' && recordName(capture.db, session, title)) || isMoved) {
          void settle('index', () => writeIndex(capture))
          sessionsChanged()
        }
        if (source !== '') sourcesWaiting.set(session, source)
        placeSource(session)
        if (event === 'started') void releaseHeld(new Set([session])).catch(readFailed('the machine that holds a session started here'))
        if (transcript !== undefined) fileChanged(session, 'claude', transcript)
        sweepSoon(session, event === 'turnEnd' || event === 'ended')
        return Response.json({})
      }
      case '/roles/changed':
        rolesChanged()
        return Response.json({})
      case '/agents/pin':
        return await answered(async () => void (await pin(marks, await sessionNamed(session), pinned)))
      case '/organize':
        return await answered(async () => {
          const resolved = await Promise.all(changes.map(async (change) => ('session' in change ? { ...change, session: await sessionNamed(change.session) } : change)))
        const agents = await listedAgents()
        const metadata = new Map(agents.map(({ id, metadata: each }) => [id, each]))
        const dropped = resolved.flatMap((change) => (change.op === 'dropTag' ? [change.id] : []))
        const untagged = dropped.flatMap((tag) => agents.filter((agent) => tagsOf(agent.metadata).includes(tag)).map(({ id }): Organize => ({ op: 'tagSession', session: id, tags: { [tag]: false } })))
        const asked = [...resolved, ...untagged]
        const isCmodTag = (change: Organize): change is Extract<Organize, { op: 'tagSession' }> => change.op === 'tagSession'
        await organize(relay, marks, device.id, asked.filter((change) => !isCmodTag(change)))
        for (const { session: tagged, tags } of asked.filter(isCmodTag)) {
          const next = taggedMetadata(metadata.get(tagged) ?? {}, tags)
          metadata.set(tagged, next)
          await cmod(['sessions', 'update', tagged, '--metadata', `anyhost=${anyhostEntryOf(next)}`], { deadlineMs: Infinity })
        }
        }).catch((error: unknown) => failed(400, error))
      case '/agents/visit':
        if (Number.isNaN(Date.parse(at))) return failed(400, `/agents/visit takes at, an ISO time, not ${at}.`)
        return await answered(async () => void (await visit(marks, await sessionNamed(session), at)))
      case '/agents/delete':
        return await answered(async () => ({ session: await deleteSession(session) })).catch((error: unknown) => failed(400, error))
      case '/agents/fork':
        return await forkAgent(capture, session, at, mover).then(
          async (forked) => {
            if (prompt !== '') await tell(capture, forked.session, { text: prompt, keys: [], lines: 0, sender }, mover)
            return Response.json(forked)
          },
          (error: unknown) => failed(400, error),
        )
      case '/agents/settle':
        return await answered(async () => void (await settleSession(marks, await sessionNamed(session), settled)))
      case '/agents/snooze':
        if (until === undefined || (until !== null && Number.isNaN(Date.parse(until)))) return failed(400, `/agents/snooze takes until, the ISO time the session wakes, or null to wake it now, not ${String(until)}.`)
        return await answered(async () => void (await snooze(marks, await sessionNamed(session), until === null ? null : new Date(until).toISOString())))
      case '/projects/name':
        if (project === '' || name === undefined) return failed(400, '/projects/name takes project, the key of a project, and name, its new name, or null to drop the custom name.')
        return await answered(async () => void (await nameProject(marks, project, name))).catch((error: unknown) => failed(400, error))
      case '/settings':
        if (settleAfterDays === undefined && purgeAfterDays === undefined) return failed(400, '/settings takes settleAfterDays, purgeAfterDays or both.')
        if (settleAfterDays !== undefined && settleAfterDays !== null && !(Number.isInteger(settleAfterDays) && settleAfterDays >= 1 && settleAfterDays <= SETTLE_MOST_DAYS))
          return failed(400, `/settings takes settleAfterDays, a whole number of days from 1 to ${SETTLE_MOST_DAYS}, or null to settle nothing by itself, not ${String(settleAfterDays)}.`)
        if (purgeAfterDays !== undefined && purgeAfterDays !== null && !PURGE_AFTER_DAYS.includes(purgeAfterDays))
          return failed(400, `/settings takes purgeAfterDays, one of ${PURGE_AFTER_DAYS.join(', ')}, or null to purge nothing by itself, not ${String(purgeAfterDays)}.`)
        return await answered(async () => void (await marks.change((shared) => ({ ...shared, ...(settleAfterDays === undefined ? {} : { settleAfterDays }), ...(purgeAfterDays === undefined ? {} : { purgeAfterDays }) }))))
      case '/move':
        return await move(capture, session, machine, mover).then(
          (moving) => Response.json({ session: moving.session, ...shownMove(moving) }),
          (error: unknown) => failed(400, error),
        )
      case '/move/keep':
        if (!(await keepHere(capture, session, mover))) return failed(400, `No move of ${session} can keep it here now: none runs, or its machine runs it already.`)
        return Response.json({})
      case '/new':
        return await startOn(machine, folder, prompt, Object.fromEntries(Object.entries({ parent, title, model, effort, agentType }).filter(([, value]) => value !== ''))).then(
          (started) => Response.json(started),
          (error: unknown) => failed(400, error),
        )
      case '/agents/tell':
        return await tell(capture, session, { text, keys, lines, sender, messages, skip, sleep, restart }, mover).then(
          (told) => Response.json(told),
          (error: unknown) => failed(400, error),
        )
      case '/agents/open':
        return await restoreDeleted(session).then(() => openHere(capture, session, mover)).then(
          (opened) => (void restoreOpened(opened.session), Response.json({ ...opened, machine: device.name })),
          (error: unknown) => failed(400, error),
        )
      default:
        return failed(404, `${ROUTES}, not POST ${pathname}.`)
    }
  }

  const killChildren = (): void => {
    ready?.child.kill('SIGKILL')
    starting?.kill('SIGKILL')
    following.stop()
  }
  process.once('exit', killChildren)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.once(signal, () => {
      killChildren()
      process.kill(process.pid, signal)
    })
  }
  relay.on('tell', (message) => void receiveTell(capture, message, mover))
  relay.on('fork', (message) => void receiveFork(capture, message, mover))
  relay.on('list', (message) => void receiveList(capture, message, mover))
  const releasing = new Map<string, Promise<void>>()
  release = (session, holder) => {
    const next = (releasing.get(session) ?? Promise.resolve())
      .then(() => receiveReleased(capture, session, holder, mover))
      .catch((error: unknown) => console.error(`${new Date().toISOString()} ${holder} took ${session} over, and anyhost could not read which machine holds it now, so its copy here runs on: ${error instanceof Error ? error.message : String(error)}`))
    releasing.set(session, next)
    void next.finally(() => {
      if (releasing.get(session) === next) releasing.delete(session)
    })
  }
  const releaseHeld = async (among?: ReadonlySet<string>): Promise<void> => {
    const holders = await capture.holders.current()
    const taken = [...new Set([...(await readRunningNow()).map(({ id }) => id), ...sessionTerminals().keys()])].filter((session) => {
      const holder = holders.get(session)
      return holder !== undefined && holder !== device.id && (among === undefined || among.has(session))
    })
    if (taken.length === 0) return
    const devices = await devicesOf(relay)
    for (const session of taken) release(session, devices.get(holders.get(session) ?? '')?.name ?? holders.get(session) ?? '')
  }
  place = (session) => void placeSession(capture, session, mover)
  const placeAll = async (): Promise<void> => {
    await capture.holders.current()
    for (const session of new Set([...capture.holders.wanted().keys(), ...pausedSessions()])) place(session)
  }
  relay.on('welcome', () => void releaseHeld().then(placeAll).catch(readFailed('the sessions to place')))
  void releaseHeld().then(placeAll).catch(readFailed('the sessions to place'))
  resumeStops(capture, mover)
  void settle('fork starts', () => indexForkStarts(capture))
  const importRepositories = async (connection: Awaited<ReturnType<typeof connect>>, unkeyed: ReturnType<typeof unkeyedSessions>): Promise<void> => {
    const outcomes = { given: 0, kept: 0, unheld: 0, failed: 0 }
    for (const { id, repo } of unkeyed) {
      const outcome = await connection.call('cmod/Sessions', 'update', [id, { repositoryUrl: repo }, { as: { account: ANYHOST_ACCOUNT } }]).then(
        () => 'given' as const,
        (error: unknown) => ((error as { readonly code?: unknown }).code === NOT_HELD_CODE ? ('unheld' as const) : String(error).includes('already belongs to') ? ('kept' as const) : (readFailed(`the repository cmod keeps for ${id}`)(error), 'failed' as const)),
      )
      outcomes[outcome] += 1
      await recordPlace(capture, id)
      if (outcome !== 'given') continue
      const named = capture.db.query<{ repo: string }, [string]>('select repo from sessions where id = ?').get(id)?.repo ?? ''
      console.error(`${new Date().toISOString()} anyhost gave cmod ${repo} for session ${id}, and cmod names ${named === '' ? 'no repository' : named}.`)
    }
    if (Object.values(outcomes).some((count) => count > 0)) {
      console.error(`${new Date().toISOString()} anyhost gave cmod the repository of ${outcomes.given} sessions, cmod kept its own for ${outcomes.kept}, holds no ${outcomes.unheld}, and failed ${outcomes.failed}.`)
      await writeIndex(capture)
      sessionsChanged()
    }
  }
  void connect().then(
    (connection) => {
      let network: Network | undefined
      const devices = provide('cmod/Devices', {
        devices: async () => {
          const direct = network?.devices() ?? []
          const ids = new Set(direct.map(({ id }) => id))
          const relayed = relay.connectedMachines().filter(({ id }) => !ids.has(id))
          const joined = relayed.length === 0 ? new Map<string, Device>() : await devicesOf(relay)
          const known = relayed.flatMap(({ id }) => joined.get(id) ?? [])
          return [...direct, ...known].map(({ id, name, os, arch }) => ({ id, name, os: osOf(os), arch: archOf(arch), isReachable: true }))
        },
        send: (to: string, message: unknown) => {
          if (network?.send(to, message) === true) return
          if (!relay.send({ t: 'cmod', to, message })) throw new Error('message' in relay.state ? relay.state.message : `${device.name} is still connecting to its relay.`)
        },
      })
      void startNetwork({
        here: device,
        linked: (linked) => devices.tell('Change', { device: linked.id }),
        dropped: (dropped) => devices.tell('Change', { device: dropped.id }),
        heard: (from, message) => devices.tell('Message', { device: from.id, message }),
        failed: (what, error) => readFailed(what)(error),
      }).then((started) => {
        network = started
        if (started === undefined) console.error(`${new Date().toISOString()} anyhost links no machine directly, as Tailscale does not run on ${device.name}.`)
      }, readFailed('the tailnet'))
      relay.on('presence', (presence) => devices.tell('Change', { device: presence.device.id }))
      const joinedOnly = <T>(work: () => Promise<T>): Promise<T> => {
        const { state } = relay
        if (state.is === 'unjoined' || state.is === 'refused' || state.is === 'outdated') throw new Error(state.message)
        return work()
      }
      const machineNamed = async (named: string): Promise<Machine> => {
        const found = (await machinesListed()).machines.find(({ id, name }) => id === named || name === named)
        if (found === undefined) throw new Error(`No machine joined to your relay is named ${named}. anyhost/Machines machines() lists them.`)
        return found
      }
      const machinesProvided = provide('anyhost/Machines', {
        machines: () => joinedOnly(async () => (await machinesListed()).machines.map(({ id, name, os, arch, connected, seenAt }) => ({ id, name, os, arch, isReached: connected, seenAt, isHere: id === device.id }))),
        candidates: () => joinedOnly(async () => (await machinesNow()).candidates.map(({ target, os, online }) => ({ target, os, isOnline: online }))),
        adding: () => joinedOnly(async () => (await machinesNow()).adding),
        add: (target) =>
          joinedOnly(async () => {
            if (target.trim() === '') throw new Error('Name the machine to add as ssh reaches it, such as devbox or me@10.0.0.7.')
            addTarget(target.trim())
          }),
        invite: () => joinedOnly(() => inviteMachine(relay)),
        remove: (machine) => joinedOnly(async () => await removeOther((await machineNamed(machine)).id)),
        start: (machine, folder, prompt = '', { agentType, id } = {}) =>
          joinedOnly(async () => {
            const { name } = await machineNamed(machine)
            return await answeredInTime(name, folder, (session) => startOn(name, folder, prompt, agentType === undefined ? undefined : { agentType }, session), id)
          }),
        move: (session, machine) =>
          joinedOnly(async () => {
            const moving = await move(capture, session, (await machineNamed(machine)).name, mover)
            return { session: moving.session, ...shownMove(moving) }
          }),
      })
      machinesChanged = (part) => machinesProvided.tell('Change', { part })
      const keyValueProvided = provide('anyhost/KeyValue', marks.keyValue)
      keyValueChanged = (store, keys) => keyValueProvided.tell('Change', { store, keys })
      relay.on('presence', () => machinesChanged('machines'))
      relay.on('cmod', ({ from, message }) => devices.tell('Message', { device: from.id, message }))
      showToCmod = (session) => connection.call('cmod/UI', 'show', [session, 'anyhost', [], { isVisible: true }])
    closePanes = async (session) => {
      const { tabs } = (await connection.call('cmod/Workspace', 'get', [])) as Workspace
      const panes = tabs.flatMap(({ root }) => panesOf(root)).flatMap((pane) => ('session' in pane && pane.session === session ? [pane.id] : []))
      if (panes.length > 0) await connection.call('cmod/Workspace', 'change', [{ id: crypto.randomUUID(), app: 'anyhost', operations: [{ type: 'close', panes }] } satisfies WorkspaceChange])
    }
    mailToCmod = (session, text, mail) => connection.call('cmod/Sessions', 'send', [session, { text, ...mail, as: senderOf(mail) }]) as Promise<Mailed>
      const archives = provide('cmod/Archive', {
        archive: async (session) => {
          await archiveSession(session, true)
          return null
        },
        unarchive: async (session) => {
          await archiveSession(session, false)
          return null
        },
        archived: async () => [...(await archivedNow())],
      })
      let toldArchived: ReadonlySet<string> | undefined
      let telling: Promise<void> | undefined
      let isToldAgain = false
      const tellArchived = async (): Promise<void> => {
        do {
          isToldAgain = false
          const [was, now] = [toldArchived, await archivedNow()]
          toldArchived = now
          if (was === undefined) continue
          for (const session of now) if (!was.has(session)) archives.tell('Change', { session, isArchived: true })
          for (const session of was) if (!now.has(session)) archives.tell('Change', { session, isArchived: false })
        } while (isToldAgain)
      }
      archivesChanged = () => {
        isToldAgain = true
        telling ??= tellArchived().catch(readFailed('the archived sessions')).finally(() => (telling = undefined))
      }
      void marks.opened.then(() => archivesChanged())
      provide('cmod/Repository', {
        list: async (prefix) => (await relay.list(`${REPOSITORY}${prefix}`)).map(({ key, size, etag = '' }) => ({ name: key.slice(REPOSITORY.length), size, etag })),
        read: async (name, { path, range }) => {
          if (!(await relay.downloadFile(`${REPOSITORY}${name}`, path, range))) throw new Error(`The repository holds no file ${name}.`)
        },
        write: async (name, { path, ifAbsent = false }) => {
          if ((await relay.uploadFile(`${REPOSITORY}${name}`, path, { ifAbsent })).status === 412) throw new Error(`The repository holds ${name} already, and the write asked ifAbsent.`)
        },
        delete: async (names) => {
          for (let at = 0; at < names.length; at += MAX_KEYS) await relay.runOne({ op: 'delete', keys: names.slice(at, at + MAX_KEYS).map((name) => `${REPOSITORY}${name}`) })
        },
      })
      const isJoined = (): boolean => relay.state.is !== 'unjoined' && relay.state.is !== 'refused' && relay.state.is !== 'outdated'
      const heldSessions = async (): Promise<{ readonly agent: Agent; readonly machine: DeviceRef }[]> => {
        const { devices } = await machinesForList()
        const { agents } = await agentsOf(capture, undefined, undefined, undefined, await listOf(new Map(devices.map((each) => [each.id, each]))))
        const holders = capture.holders.known()
        const names = new Map(devices.map(({ id, name }) => [id, name]))
        return agents.flatMap((agent) => {
          const holder = holders.get(agent.id)
          return holder === undefined || agent.tool !== 'claude' || agent.deleted ? [] : [{ agent, machine: { id: holder, name: names.get(holder) ?? holder } }]
        })
      }
      const offSessions = async (): Promise<{ readonly agent: Agent; readonly machine: DeviceRef }[]> => {
        if (!isJoined()) return []
        const on = new Set([device.id, ...relay.connectedMachines().map(({ id }) => id)])
        return (await heldSessions()).filter(({ machine }) => !on.has(machine.id))
      }
      const offSession = async (session: string): Promise<{ readonly agent: Agent; readonly machine: DeviceRef }> => {
        const found = (await offSessions()).find(({ agent }) => agent.id === session)
        if (found === undefined) throw new NotHeld(session)
        return found
      }
      const ownedSession = async (session: string): Promise<{ readonly agent: Agent; readonly machine: DeviceRef }> => {
        const found = isJoined() ? (await heldSessions()).find(({ agent }) => agent.id === session) : undefined
        if (found === undefined) throw new NotHeld(session)
        return found
      }
      const startOff = async (named: string | undefined, notHeld: () => Error, cwd: string, prompt: string, task: Task | undefined, id?: string): Promise<string> => {
        const target = isJoined() ? (await machinesForList()).devices.find(({ id, name }) => id === named || name === named) : undefined
        if (target === undefined || target.id === device.id || relay.connectedMachines().some(({ id }) => id === target.id)) throw notHeld()
        return await answeredInTime(target.name, cwd, (session) => startNew(capture, target.name, cwd, prompt, mover, task, session), id)
      }
      const readOff = async (session: string, part: string, options: Readonly<Record<string, unknown>>): Promise<unknown> => await readSession(capture, (await offSession(session)).agent, part, options)
      const listedOf = ({ agent, machine }: { readonly agent: Agent; readonly machine: DeviceRef }) => ({
        id: agent.id,
        title: agent.title,
        project: agent.cwd,
        cwd: agent.cwd,
        harness: 'claude-code',
        ...(agent.parent === '' ? {} : { parent: agent.parent }),
        isHeadless: agent.isHeadless,
        metadata: { ...agent.metadata },
        model: '',
        startedAt: '',
        lastAt: agent.lastActivity,
        ...(agent.source === '' ? {} : { forkedFrom: agent.source }),
        isRunning: false,
        ...(agent.visitedAt === '' ? {} : { visitedAt: agent.visitedAt }),
        ...(agent.repoUrl === undefined ? {} : { repository: agent.repo, repositoryUrl: agent.repoUrl }),
        device: machine,
      })
      const sessions = provide('cmod/Sessions', {
        sessions: async ({ project, everyProject = false, running = false, since = '' } = {}) =>
          running ? [] : (await offSessions()).filter(({ agent }) => (everyProject || project === undefined || agent.cwd === project) && agent.lastActivity >= since).map(listedOf),
        session: async (session) => {
          if (relay.state.is === 'connecting' || relay.state.is === 'offline') throw new Error(`${device.name} cannot reach its relay, so anyhost cannot tell which machine holds ${session.slice(0, 8)} now.`)
          return listedOf(await ownedSession(session))
        },
        search: () => {
          throw new Error('anyhost keeps the sessions of machines that are off as journals in R2, with no index of their messages, so it searches none of them.')
        },
        read: async (session, part, options = {}) => await readOff(session, part, options),
        send: async (session, { text, ...mail }) => {
          await ownedSession(session)
          const { mailed } = await tell(capture, session, { text, keys: [], lines: 0, sender: mail.from?.session ?? '', mail }, mover)
          if (mailed === undefined) throw new Error(`The machine that holds ${session.slice(0, 8)} runs an anyhost older than 0.15.0, which hands cmod no mail.`)
          return mailed
        },
        abort: async (session) => {
          await offSession(session)
          await tell(capture, session, { text: '', keys: ['esc'], lines: 0, sender: '' }, mover)
        },
        end: async (session) => {
          await offSession(session)
          await tell(capture, session, { text: '', keys: [], lines: 0, sender: '', sleep: true }, mover)
        },
        startTask: async (session, { prompt, title, cwd = '', device: named }, { caller = '' } = {}) => {
          const started = await startOff(named, () => new NotHeld(session), cwd, prompt, caller === '' ? undefined : { parent: caller, title })
          return { id: started, title, openedBy: caller, openedAt: new Date().toISOString() }
        },
        start: async ({ id, prompt = '', title, cwd = '', device: named, parent, model }) => {
          const started = await startOff(named, () => new NotHeld(named ?? ''), cwd, prompt, { ...(parent === undefined ? {} : { parent }), ...(title === undefined ? {} : { title }), ...(model === undefined ? {} : { model }) }, id)
          return listedOf(await ownedSession(started))
        },
        open: async (session) => {
          const { machine } = await offSession(session)
          throw new Error(`${machine.name} is offline`)
        },
        release: async (session) => void (await offSession(session)),
        update: async (session) => {
          const { machine } = await ownedSession(session)
          throw new Error(`${session.slice(0, 8)} is a session of ${machine.name}, which is off, so it takes a change once ${machine.name} connects.`)
        },
        callTool: async (session) => {
          const { machine } = await offSession(session)
          throw new Error(`${session.slice(0, 8)} is a session of ${machine.name}, which is off, and anyhost calls no tool in a session.`)
        },
        usage: async (session, _input, { project, task } = {}) => (await readOff(session, 'usage', { project, task })) as Usage,
        surfaces: async (session) => {
          await offSession(session)
          return []
        },
        visit: async (session, at = new Date().toISOString()) => {
          await offSession(session)
          await visit(marks, session, at)
          sessions.tell('Change', { session, part: 'visit' })
        },
        delete: async (session) => {
          await offSession(session)
          await deleteSession(session)
          sessions.tell('Change', { session, part: 'deleted' })
        },
      })
      const placedBoards = new Map<string, { readonly sessions: string; readonly board: Promise<OffBoard> }>()
      const boardsFolder = join(dirname(capture.db.filename), 'boards')
      const forgettingBoards = new Map<string, Promise<void>>()
      const forgetBoard = (machine: string): Promise<void> => {
        placedBoards.delete(machine)
        const forgetting = forgettingBoards.get(machine) ?? rm(join(boardsFolder, machine), { recursive: true, force: true }).finally(() => forgettingBoards.delete(machine))
        forgettingBoards.set(machine, forgetting)
        return forgetting
      }
      const placedBoard = async (machine: string, sessions: readonly string[]): Promise<OffBoard> => {
        const folder = join(boardsFolder, machine)
        await rm(folder, { recursive: true, force: true })
        await mkdir(folder, { recursive: true })
        return { machine, sessions, ...(await placeBoard(capture, machine, sessions, folder)) }
      }
      const boardsOff = async (): Promise<OffBoard[]> => {
        if (relay.state.is !== 'connected') return []
        const on = new Set([device.id, ...relay.connectedMachines().map(({ id }) => id)])
        const off = (await machinesForList()).machines.filter(({ id }) => !on.has(id)).map(({ id }) => id)
        await Promise.all([...[...placedBoards.keys()].filter((machine) => !off.includes(machine)).map(forgetBoard), ...forgettingBoards.values()])
        if (off.length === 0) return []
        const held = await heldSessions()
        const boards = await Promise.all(
          off.map((machine) => {
            const sessions = held.filter(({ agent, machine: holder }) => holder.id === machine && agent.board === true).map(({ agent }) => agent.id).sort()
            const kept = placedBoards.get(machine)
            if (kept !== undefined && kept.sessions === sessions.join(' ')) return kept.board
            const board = placedBoard(machine, sessions)
            placedBoards.set(machine, { sessions: sessions.join(' '), board })
            board.catch(async () => (placedBoards.get(machine)?.board === board ? await forgetBoard(machine) : undefined))
            return board
          }),
        )
        return boards.filter(({ files }) => files > 0)
      }
      const boardRead = async <Page,>({ machine, store }: OffBoard, as: BoardCaller, args: readonly string[], query: object): Promise<Page> =>
        JSON.parse(await cmod(['board', ...args, '--cli-input-json', JSON.stringify(query), '--store', store, '--device', machine, '--json'], { env: { ...process.env, ...callerEnv(as) } })) as Page
      provide('cmod/Board', {
        thread: async (as: BoardCaller, id, range = {}) => {
          const holder = id.slice(0, id.lastIndexOf('-'))
          const board = (await boardsOff()).find(({ machine, sessions }) => machine === holder || sessions.includes(holder))
          if (board === undefined) throw new NotHeld(id, 'thread')
          return await boardRead<BoardThread>(board, as, ['read', id], range)
        },
        threads: async (as: BoardCaller, query = {}) => {
          const pages = await Promise.all((await boardsOff()).map((board) => boardRead<BoardThreads>(board, as, ['read'], query)))
          return { threads: pages.flatMap((page) => page.threads), cursor: '', older: pages.find((page) => page.older !== null)?.older ?? null }
        },
        tasksList: async (as: BoardCaller, query = {}) => {
          const pages = await Promise.all((await boardsOff()).map((board) => boardRead<BoardTasks>(board, as, ['tasks', 'list'], query)))
          return { tasks: pages.flatMap((page) => page.tasks), cursor: null }
        },
      })
      relay.on('presence', ({ device: changed, connected }) => {
        if (connected && placedBoards.has(changed.id)) void forgetBoard(changed.id).catch((error: unknown) => console.error(`${new Date().toISOString()} anyhost could not delete the Board copy of ${changed.name}: ${error instanceof Error ? error.message : String(error)}`))
      })
      const linked = new Map<string, { readonly device: DeviceRef; readonly connected: boolean }>()
      const flipped = (changed: DeviceRef, connected: boolean): void => {
        const was = linked.get(changed.id)?.connected
        linked.set(changed.id, { device: changed, connected })
        if (was === undefined || was === connected) return
        void heldSessions().then((held) => {
          // @ts-expect-error @cmodjs/core 29 types data with no null, which cmod 32 takes to drop a row
          for (const each of held) if (each.machine.id === changed.id) sessions.tell('Change', { session: each.agent.id, part: 'running', data: connected ? null : listedOf(each) })
        }, readFailed(`the sessions of ${changed.name}`))
      }
      let isSyncing = true
      const sync = (): void => {
        isSyncing = true
        void relay.runOne({ op: 'devices' }).then(({ devices }) => {
          for (const each of devices) if (each.id !== device.id) flipped({ id: each.id, name: each.name }, each.connected)
          isSyncing = false
        }, readFailed('which machines are connected'))
      }
      relay.on('welcome', sync)
      if (relay.state.is === 'connected') sync()
      relay.on('presence', ({ device: changed, connected }) => {
        if (!isSyncing && relay.state.is === 'connected') flipped(changed, connected)
      })
      const listenedTerminals = new Set<string>()
      const listenToTerminals = (): void =>
        void providers('cmod/Terminal').then((terminals) => {
          for (const terminal of terminals) {
            const program = terminal.program ?? terminal.mod
            if (terminal.mod !== 'cmod' || terminal.device.id !== device.id || listenedTerminals.has(program)) continue
            listenedTerminals.add(program)
            terminal.onShown(({ session, place }) => {
              if (place !== 'peek' && place !== 'hide') void restoreOpened(session)
            })
          }
        }, readFailed("cmod serve's providers of cmod/Terminal"))
      sessionRead = async (session) => {
        try {
          return (await connection.call('cmod/Sessions', 'session', [session])) as Awaited<ReturnType<SessionRead>>
        } catch (error) {
          if ((error as { readonly code?: unknown }).code === NOT_HELD_CODE) return undefined
          throw error
        }
      }
      const read = sessionRead
      const unkeyed = unkeyedSessions(capture.db)
      const keys = new Map<string, ReturnType<SessionRead>>()
      const keyOf = (session: string): ReturnType<SessionRead> =>
        keys.get(session) ??
        keys.set(session, read(session).catch((error: unknown) => {
          keys.delete(session)
          readFailed(`the repository cmod keeps for ${session}`)(error)
          return undefined
        })).get(session) ?? Promise.resolve(undefined)
      lookup = async ({ session, folder }) => {
        const held = session === undefined ? undefined : await keyOf(session)
        if (held !== undefined) return held
        return (await connection.call('cmod/Sessions', 'repository', [folder]).catch((error: unknown) => void readFailed(`the repository cmod names for ${folder}`)(error))) as Repository | null | undefined
      }
      void settle('repositories', () => importRepositories(connection, unkeyed))
      void settle('copies', async () => {
        let isFound = false
        for (const id of unnamedForks(capture.db)) isFound = recordInstance(capture.db, id, (await keyOf(id))?.instance ?? '') || isFound
        if (!isFound) return
        await writeIndex(capture)
        sessionsChanged()
      })
      connection.listen(
        'cmod/Sessions',
        'Change',
        (told) => {
          const { session } = told as SessionChange
          keys.delete(session)
          void settle('index', async () => {
            if (!(await recordPlace(capture, session))) return
            await writeIndex(capture)
            sessionsChanged()
          })
        },
        { matcher: { part: ['metadata'] } },
      )
      connection.listen(
        'cmod/Sessions',
        'Change',
        (told) => {
          const { session } = told as SessionChange
          void sharedNow().then(async (shared) => {
            if (shared.deleted[session]?.deleted === true || shared.purgeAsked[session] !== undefined || shared.purged[session] !== undefined) return
            if (!isListedHere(capture.db, session)) return
            const dropped = relay.state.is !== 'connected' ? 0 : await dropSessionsNobodyHolds(session).catch(readFailed(`the history of ${session.slice(0, 8)} in R2`))
            if (dropped !== 1) return void (await deleteSession(session))
            await settle('index', () => writeIndex(capture))
            sessionsChanged()
          }).catch(readFailed(`the delete of ${session.slice(0, 8)}`))
        },
        { matcher: { part: ['deleted'] } },
      )
      let initial: Set<string> | undefined = new Set()
      const hearRunning = (found: Promise<readonly Running[]>): void => {
        changeRead = found.then(runningFound).then(() => undefined, readFailed('the sessions cmod runs here'))
      }
      connection.listen(
        'cmod/Sessions',
        'Change',
        (told) => {
          const change = told as SessionChange
          const heard = readRunning.heard(change)
          if (initial === undefined) return hearRunning(heard)
          initial.add(change.session)
          heard.catch(readFailed('the sessions cmod runs here'))
        },
        {
          matcher: { part: ['status', 'running'] },
          initial: { running: true, everyProject: true },
          onMissed: () => {
            marks.readAgain()
            initial = new Set()
          },
          onSynced: () => {
            hearRunning(readRunning.synced(initial ?? new Set()))
            initial = undefined
          },
        },
      )
      isHearingCmod = true
      followRunning()
      const syncFailed = readFailed('the databases of other devices')
      const refreshSync = (): void => void databaseSync?.refresh().catch(syncFailed)
      connection.listen('cmod/Providers', 'Change', (told) => {
        const change = told as CmodInterfaces['cmod/Providers']['events']['Change']
        if (change.interface === 'cmod/Terminal' && change.device.id === device.id) listenToTerminals()
      })
      listenToTerminals()
      void providers('cmod/Database').then((databases) => {
        const here = databases.find((each) => each.device.id === device.id)
        if (here === undefined) marks.openNone()
        else {
          databaseLogs.open(here)
          void marks.open(here).catch(readFailed('the marks'))
        }
        if (here === undefined) return console.error(`${new Date().toISOString()} anyhost syncs no database, as cmod serve on ${device.name} provides no cmod/Database.`)
        const to = { id: DeviceId.parse(device.id), name: device.name, os: osOf(device.os), arch: archOf(device.arch) }
        databaseSync = startSync({
          here,
          to,
          listDatabases: () => providers('cmod/Database'),
          copied: (database, from, documents) => console.error(`${new Date().toISOString()} anyhost copied ${documents} documents of ${database} from ${from.name}.`),
          failed: (database, from, error) => console.error(`${new Date().toISOString()} anyhost could not copy ${database} from ${from.name}: ${error instanceof Error ? error.message : String(error)}`),
        })
        void providers('cmod/Providers').then(([watch]) => {
          watch?.onChange({ interface: 'cmod/Database' }, ({ device: changed }) => {
            if (changed.id !== device.id) refreshSync()
          })
          refreshSync()
        }, syncFailed)
      }, syncFailed)
    },
    (error: unknown) => {
      lookup = async () => null
      marks.openNone()
      console.error(`${new Date().toISOString()} anyhost provides nothing to cmod, as connect() failed: ${error instanceof Error ? error.message : String(error)}`)
    },
  )

  setUpDone()
  await startLineOffsets(capture)
  const shell = serveShell({
    list: async () => {
      const { agents, here, machines, settleAfterDays, purgeAfterDays, projectNames, projectOrder, pinOrder, lastMachine, tags, stages, worktreeOrder, preferences, windows } = (await listNow()) as Agents & { readonly here: string; readonly machines: readonly object[] }
      return { agents, rest: { here, machines, settleAfterDays, purgeAfterDays, projectNames, projectOrder, pinOrder, lastMachine, tags, stages, worktreeOrder, preferences, windows } }
    },
    version: sessionsVersion,
    changedAfter,
    failed: readFailed('the shell'),
  })
  rmSync(socket, { force: true })
  // @ts-expect-error bun-types 1.4.4 leaves idleTimeout off a unix socket's options, which Bun 1.4.4 honors
  Bun.serve({
    unix: socket,
    idleTimeout: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (request.method === 'GET' && pathname === '/status') return Response.json(statusOf())
      if (request.method === 'GET' && pathname === '/machines')
        return await throughRelay(machinesNow)
      if (request.method === 'GET' && pathname === '/shell') return Response.json({ url: shell.url, token: shell.token })
      if (request.method === 'GET' && pathname === '/debug/profile') {
        const seconds = Number(new URL(request.url).searchParams.get('seconds') ?? 30)
        if (!(Number.isInteger(seconds) && seconds >= 1 && seconds <= PROFILE_MOST_SECONDS)) return failed(400, `/debug/profile takes seconds, a whole number from 1 to ${PROFILE_MOST_SECONDS}, not ${String(seconds)}.`)
        return Response.json(await profiled(seconds))
      }
      if (request.method === 'GET' && pathname === '/debug/memory')
        return Response.json(
          memoryNow(() => ({
            sessionsUploading: queue.uploadingNow,
            filesQueued: queue.pending,
            codeCaptures: capture.codeRuns.size,
            codeWaiting: capture.codeWaiting.size,
            codeWaitingBytes: [...capture.codeWaiting.values()].reduce((total, { code }) => total + code.parts.reduce((bytes, part) => bytes + part.bytes.length, 0), 0),
          })),
        )
      if (request.method === 'GET' && pathname === '/agents') {
        const { searchParams } = new URL(request.url)
        const after = searchParams.get('after')
        const limit = searchParams.get('limit')
        if (limit === null) return await throughRelay(() => (after === null ? listNow() : listChangedAfter(after)))
        if (!(Number.isInteger(Number(limit)) && Number(limit) >= 1)) return failed(400, `/agents takes limit, a whole number from 1, not ${limit}.`)
        return await throughRelay(async () => {
          const agents = (await listedAgents()).filter((agent) => !isCopy(agent))
          const parent = searchParams.get('parent')
          return { agents: rowsOf(agents, { limit: Number(limit), archived: searchParams.get('archived') === 'true', parent: parent === null ? undefined : await sessionOf(capture, parent, async () => agents) }) }
        })
      }
      const asked = /^\/agents\/([\w-]+)$/.exec(pathname)?.[1]
      if (request.method === 'GET' && asked !== undefined)
        return await throughRelay(async () => {
          const { agents, projectNames } = await agentsEverywhere()
          const session = await sessionOf(capture, asked, async () => agents)
          const agent = agents.find(({ id }) => id === session)
          if (agent === undefined) throw new Error(`No session's id begins with ${asked}. anyhost list shows every session.`)
          return { agent, projectNames }
        })
      const claim = /^\/claims\/([\w-]+)$/.exec(pathname)?.[1]
      if (request.method === 'GET' && claim !== undefined) return Response.json(await holderOf(claim))
      if (request.method !== 'POST') return failed(404, `${ROUTES}, not ${request.method} ${pathname}.`)
      const body = await request.json().catch((error: unknown) => new Error(`anyhost takes a JSON object at POST ${pathname}, and this body is none: ${error instanceof Error ? error.message : String(error)}`))
      if (body instanceof Error) return failed(400, body)
      const answer = await act(pathname, body as Asked)
      if (pathname !== '/shown') sessionsChanged()
      return answer
    },
    error: (error) => failed(500, error),
  })
  console.log(`unix:${socket}`)
  const firstOptions = readOptions()
  await readDataFolders()
  await watchFolders(true)
  await firstOptions
  const loop = async (): Promise<void> => {
    const started = Date.now()
    await backup().catch((error: unknown) => problems.set('backup', error))
    setTimeout(() => void loop(), Math.max(0, started + BACKUP_MS - Date.now()))
  }
  await loop()
}
