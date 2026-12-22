import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentStatus, Delivered, DeviceRef, Mail, Mailed, Message, Offline, Routed } from '../../relay/protocol.ts'
import { shownFrom, statusOf, WAIT_HOLD_MS, type Shown } from './activity.ts'
import { captureAgainFrom, chainOf, changedFiles, checkoutOfEntry, holdHere, journalIn, journalOf, parentHere, placeOf, recordSummaryFrom, sealJournal, startCode, stopJournal, uploadedSizeOf, workingFolderOf, writeIndex, type Capture, type Problems } from './capture.ts'
import { claimsOf, HeldElsewhere, takeClaim, type Placement } from './claims.ts'
import { run } from './claude.ts'
import { cmod, cmodPath, devicesOf, endSession, otherMachine, stateFolder, waitFor, type Running } from './device.ts'
import { label, openTerminal, placeTerminal, pressKeys, readTerminal, SESSION_LABEL, sendTo, spaceOf, terminalAt } from './hc.ts'
import { showTerminal, type Place } from './herdr.ts'
import type { Relay } from './relay.ts'
import { cloneMissing, keepConflictedCopy, localFolder, restore, titleOf, writeFork } from './resume.ts'
import { agentsOf, listSessions } from './sessions.ts'
import { lastFolderOf, lastMessageIn, messagesOf, transcriptOf, transcriptTailOf, type Tool } from './transcript.ts'

const RUNNING_MS = 60_000
const RUNS = ['starting', 'ready', 'running', 'waiting'] as const
const CONNECTED_MS = 10_000
const TELL_MS = Number(process.env['ANYHOST_TELL_MS'] ?? 25_000)
const TOLD_LANDS_MS = Number(process.env['ANYHOST_TOLD_LANDS_MS'] ?? 10_000)
const PROMPT_LINE = /^[\s│]*[❯›>](\s|$)/
const PASTED = /\[Pasted (text #\d+|Content \d+ chars)/
const LIST_MS = 5000

type Ended = { readonly promise: Promise<void>; readonly resolve: () => void }
type MoveStep = 'waiting' | 'uploading' | 'moving' | 'moved' | 'failed'
export type Moving = { readonly session: string; readonly to: string; readonly wanted: string; step: MoveStep; line: string; readonly keeping: AbortController; readonly ended: Ended; readonly isHeldHere: boolean; handedAt: number }
export type MoveHere = {
  readonly moves: Map<string, Moving>
  readonly placing: Map<string, Promise<void>>
  readonly placed: Set<(session: string) => void>
  readonly problems: Problems
  readonly checkouts: string
  readonly queue: (session: string, tool: Tool, path: string) => void
  readonly flush: (session: string, signal: AbortSignal, onRelay: (isConnected: boolean) => void) => Promise<void>
  readonly running: () => Promise<readonly Running[]>
  readonly shown: () => Shown
  readonly onRunningChange: (heard: () => void) => () => void
  readonly opening: Map<string, Promise<string>>
  readonly onStatusElsewhere: (machine: string, session: string, status: AgentStatus) => void
  readonly runnerNow: (session: string, waitMs?: number) => Promise<string | undefined>
  readonly tabOf: (session: string, open: () => Promise<string>) => Promise<string>
  readonly mail: (session: string, text: string, mail: Mail) => Promise<Mailed>
  readonly stopping: Map<string, string>
}

type Reply = Extract<Routed, { readonly t: 'told' | 'listed' | 'forked' }>
const ANSWER = { tell: 'told', list: 'listed', fork: 'forked' } as const
type Asked = Extract<Routed, { readonly t: keyof typeof ANSWER }>
type AnswerTo<A extends Asked> = Extract<Delivered, { readonly t: (typeof ANSWER)[A['t']] }> | Offline

type MoveSpec = { readonly kind: 'move' }
type StartSpec = { readonly kind: 'start'; readonly from: DeviceRef; readonly repo: string; readonly repoUrl?: string; readonly branch: string; readonly folder: string; readonly prompt: string; readonly task?: Task }
export type Task = { readonly parent?: string; readonly title?: string; readonly model?: string; readonly effort?: string; readonly agentType?: string }
type Spec = MoveSpec | StartSpec
const specOf = ({ spec }: Placement): Spec | undefined => spec as Spec | undefined

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const reasonOf = (error: unknown): string => messageOf(error).replace(/\.+$/, '')
const stamp = (): string => new Date().toISOString()
const isFinal = (moving: Moving | undefined): boolean => moving === undefined || moving.step === 'moved' || moving.step === 'failed'

async function ask<A extends Asked>(relay: Relay, message: A, signal: AbortSignal): Promise<AnswerTo<A>> {
  signal.throwIfAborted()
  const stops: (() => void)[] = []
  try {
    return await new Promise<AnswerTo<A>>((resolve, reject) => {
      stops.push(
        relay.on(ANSWER[message.t], (answer) => (answer.id === message.id ? resolve(answer as AnswerTo<A>) : undefined)),
        relay.on('offline', (answer) => (answer.id === message.id ? resolve(answer) : undefined)),
      )
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      if (!relay.send(message)) reject(new Error(`This machine is not connected to the relay at ${relay.url}, so anyhost sent nothing.`))
    })
  } finally {
    for (const stop of stops) stop()
  }
}

const replyTo = (relay: Relay, asked: { readonly from: { readonly name: string } }, reply: Reply): void => {
  if (!relay.send(reply)) console.error(`${stamp()} anyhost sent ${asked.from.name} no answer, as this machine is not connected to the relay.`)
}

async function want(relay: Relay, session: string, device: string, { spec, error, if: wanted }: { readonly spec?: Spec; readonly error?: string; readonly if?: string } = {}): Promise<void> {
  await relay.runOne({ op: 'want', session, device, ...(spec === undefined ? {} : { spec }), ...(error === undefined ? {} : { error }), ...(wanted === undefined ? {} : { if: { wanted } }) })
}

async function upload(capture: Capture, session: string, tool: Tool, here: MoveHere, signal: AbortSignal, onRelay: (isConnected: boolean) => void): Promise<void> {
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  aborted.catch(() => undefined)
  const drained = async (paths: Iterable<string> = []): Promise<void> => {
    for (const path of paths) here.queue(session, tool, path)
    await here.flush(session, signal, onRelay)
    const stopped = journalOf(capture.db, session)?.stopped ?? ''
    if (stopped !== '') throw new Error(`${capture.device.name} uploads no more of ${session.slice(0, 8)}: ${stopped}`)
  }
  const send = async (paths: Iterable<string>): Promise<void> => {
    await drained(paths)
    await Promise.race([capture.codeRuns.get(session), aborted])
    await drained()
    if (!capture.codeRuns.has(session) && !capture.codeWaiting.has(session)) startCode(capture, session, tool, here.problems, true)
    const failure = await Promise.race([capture.codeRuns.get(session), aborted])
    if (failure !== undefined) throw new Error(`anyhost could not read the code of ${session.slice(0, 8)}: ${failure.message}`)
    await drained()
  }
  await send((await changedFiles(capture, 0, session)).get(session) ?? [])
  const again = await sealJournal(capture, session, tool, here.problems)
  if (again.size > 0) {
    await send(again)
    const lost = await sealJournal(capture, session, tool, here.problems)
    if (lost.size > 0) {
      for (const path of lost) here.queue(session, tool, path)
      throw new Error(`the journal of ${session} in R2 still ends short of what ${capture.device.name} counted after it uploaded the session's files whole again`)
    }
  }
  await writeIndex(capture)
}

async function continueHere(capture: Capture, session: string, tool: Tool, here: MoveHere): Promise<void> {
  const { relay, db } = capture
  const end = journalOf(db, session)?.end ?? 0
  const { frames } = await journalIn(relay, session)
  let at = end
  for await (const { end: reached } of chainOf(relay, frames.filter((frame) => frame.start >= end), end)) at = reached
  if (at === end) return holdHere(db, session)
  for (const path of captureAgainFrom(capture, session, tool, at, end, here.problems)) here.queue(session, tool, path)
}

const runningOf = async (here: MoveHere, session: string): Promise<Running | undefined> => (await here.running()).find(({ id }) => id === session)

const IDLE = ['ready', 'stopped', 'error'] as const

const untilIdle = async (session: string, signal?: AbortSignal): Promise<void> => void (await waitFor(session, [...IDLE, 'ended'], signal === undefined ? {} : { signal }))

const pausedFolder = (): string => join(stateFolder(), 'paused')
const pausedFile = (session: string): string => join(pausedFolder(), `${session}.json`)
const unpause = (session: string): void => rmSync(pausedFile(session), { force: true })

export const pausedSessions = (): string[] => {
  try {
    return readdirSync(pausedFolder())
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
  } catch {
    return []
  }
}

async function stopRun(here: MoveHere, running: Running, stop: () => Promise<unknown>): Promise<void> {
  here.stopping.set(running.id, running.process.id)
  if (running.process.runner.kind === 'terminal') await label(running.process.runner.terminal, SESSION_LABEL, '')
  await stop()
}

const releaseRun = (here: MoveHere, running: Running): Promise<void> =>
  stopRun(here, running, () =>
    cmod(['sessions', running.process.isOwned ? 'release' : 'end', running.id], { deadlineMs: Infinity }).catch(async (error: unknown) => {
      if ((await runningOf(here, running.id))?.process.id === running.process.id) throw error
    }),
  )

async function stopHere(here: MoveHere, session: string, message = ''): Promise<void> {
  unpause(session)
  const running = await runningOf(here, session)
  if (running !== undefined) await stopRun(here, running, () => endSession(session, message))
}

async function endOnceIdle(here: MoveHere, session: string, stopped: string): Promise<void> {
  for (;;) {
    const running = await runningOf(here, session)
    if (running === undefined || running.process.id !== stopped) return
    if (!IDLE.some((status) => status === running.process.status)) {
      await untilIdle(session)
      continue
    }
    await releaseRun(here, running)
    if ((await waitFor(session, ['ended', 'running', 'waiting'])).process === undefined) return
  }
}

type Stop = { readonly restart: boolean; readonly process: string }

const stoppingFolder = (): string => join(stateFolder(), 'stopping')
const stoppingFile = (session: string): string => join(stoppingFolder(), `${session}.json`)

function stopHereOnceIdle(capture: Capture, session: string, here: MoveHere, { restart, process }: Stop): void {
  void endOnceIdle(here, session, process)
    .then(async () => void (restart && (await openHere(capture, session, here))))
    .catch((error: unknown) => console.error(`${stamp()} anyhost could not ${restart ? 'restart' : 'put to sleep'} ${session.slice(0, 8)}: ${reasonOf(error)}`))
    .finally(() => rmSync(stoppingFile(session), { force: true }))
}

export function resumeStops(capture: Capture, here: MoveHere): void {
  let names: string[] = []
  try {
    names = readdirSync(stoppingFolder()).filter((name) => name.endsWith('.json'))
  } catch {
    return
  }
  for (const name of names) stopHereOnceIdle(capture, name.slice(0, -'.json'.length), here, JSON.parse(readFileSync(join(stoppingFolder(), name), 'utf8')) as Stop)
}

async function pauseHere(here: MoveHere, session: string): Promise<boolean> {
  const running = await runningOf(here, session)
  if (running === undefined) return true
  await mkdir(pausedFolder(), { recursive: true })
  await writeFile(pausedFile(session), '')
  await releaseRun(here, running)
  if ((await waitFor(session, ['ended', 'running', 'waiting'])).process === undefined) return true
  unpause(session)
  return false
}

export async function move(capture: Capture, asked: string, machine: string, here: MoveHere): Promise<Moving> {
  const { relay, db, device } = capture
  if (relay.state.is !== 'connected') throw new Error('message' in relay.state ? relay.state.message : `anyhost connects to the relay at ${relay.url}.`)
  const held = db.query<{ session: string }, [string]>('select session from journals where session like ?').all(`${asked}%`).map(({ session }) => session)
  const isWhole = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(asked)
  const [session, ...more] = held.length === 0 && isWhole ? [asked] : held
  if (session === undefined) throw new Error(`${device.name} holds no session ${asked}. anyhost list shows every session.`)
  if (more.length > 0) throw new Error(`${held.length} sessions' ids begin with ${asked}. Give more of it.`)
  const { tool = 'claude' } = journalOf(db, session) ?? {}
  if (tool !== 'claude') throw new Error(`anyhost moves Claude Code sessions, and ${session.slice(0, 8)} is a mod history.`)
  const running = here.moves.get(session)
  if (running !== undefined && !isFinal(running)) throw new Error(`This session is moving to ${running.to} already.`)
  const holder = (await claimsOf(relay, session)).get(session)
  if (holder !== undefined && holder.id !== device.id) return await moveElsewhere(capture, session, holder, machine, here)
  const target = await otherMachine(relay, device, machine, 'The session runs here already.')
  if (!target.connected) throw new Error(`${machine} is offline, so the session keeps running here.`)
  await want(relay, session, target.id, { spec: { kind: 'move' } })
  return await drainTo(capture, session, target, here)
}

async function moveElsewhere(capture: Capture, session: string, holder: DeviceRef, machine: string, here: MoveHere): Promise<Moving> {
  const { relay } = capture
  const id = session.slice(0, 8)
  const devices = await devicesOf(relay)
  const target = [...devices.values()].find(({ name, removedAt }) => name === machine && removedAt === undefined)
  if (target === undefined) throw new Error(`No machine joined to your relay is named ${machine}. anyhost machines lists them.`)
  if (target.id === holder.id) throw new Error(`The session runs on ${holder.name} already.`)
  if (!target.connected && target.id !== capture.device.id) throw new Error(`${machine} is offline, so the session stays on ${holder.name}.`)
  const moving = newMoving(session, target, false)
  here.moves.set(session, moving)
  if (devices.get(holder.id)?.connected === true) sayOn(moving, 'waiting', `${holder.name} hands ${id} to ${target.name} once its turn ends.`)
  else sayOn(moving, 'moving', `${holder.name} is offline, so ${target.name} continues ${id} from its last backup.`)
  void untilPlaced(capture, session, target, here, { kind: 'move' }).then(
    (placement) => {
      if (placement === undefined) return sayOn(moving, 'failed', `${target.name} went offline before it took ${id}, so the session stays on ${holder.name}.`)
      if (placement.device === target.id) return sayOn(moving, 'moved', `${target.name} runs ${id}.`)
      sayOn(moving, 'failed', placement.error === undefined ? `The move of ${id} to ${target.name} was called off, so it stays on ${holder.name}.` : `${target.name} could not take the session: ${reasonOf(placement.error)}. It stays on ${holder.name}.`)
    },
    (error: unknown) => sayOn(moving, 'failed', `anyhost could not move the session to ${target.name}: ${reasonOf(error)}. It stays on ${holder.name}.`),
  )
  return moving
}

export async function keepHere(capture: Capture, session: string, here: MoveHere): Promise<boolean> {
  const moving = here.moves.get(session)
  if (moving === undefined || isFinal(moving)) return false
  moving.keeping.abort()
  await want(capture.relay, session, moving.isHeldHere ? capture.device.id : '')
  return true
}

async function resumedHere(capture: Capture, session: string, here: MoveHere, line: string): Promise<string> {
  if (!pausedSessions().includes(session)) return line
  unpause(session)
  return await openHere(capture, session, here).then(
    () => line,
    (error: unknown) => `${line} anyhost could not open it here again: ${messageOf(error)}`,
  )
}

const newMoving = (session: string, target: DeviceRef, isHeldHere: boolean): Moving => ({ session, to: target.name, wanted: target.id, step: 'waiting', line: '', keeping: new AbortController(), ended: Promise.withResolvers<void>(), isHeldHere, handedAt: 0 })

const sayOn = (moving: Moving | undefined, step: MoveStep, line: string): void => {
  if (moving !== undefined) {
    Object.assign(moving, { step, line })
    if (isFinal(moving)) moving.ended.resolve()
  }
  console.error(`${stamp()} ${line}`)
}

async function drainTo(capture: Capture, session: string, target: DeviceRef, here: MoveHere): Promise<Moving> {
  const draining = here.moves.get(session)
  if (draining !== undefined && !isFinal(draining)) return draining
  const { relay } = capture
  const id = session.slice(0, 8)
  const moving = newMoving(session, target, true)
  here.moves.set(session, moving)
  const say = (step: MoveStep, line: string): void => sayOn(moving, step, line)
  const { signal } = moving.keeping
  const tool = journalOf(capture.db, session)?.tool ?? 'claude'
  const running = await runningOf(here, session)
  const isBusy = running !== undefined && statusOf(running) !== 'idle'
  if (isBusy) say('waiting', `Waiting for ${id} to finish its turn.`)
  else say('uploading', `Uploading ${id}.`)
  void (async () => {
    if (isBusy) {
      await untilIdle(session, signal)
      say('uploading', `Uploading ${id}.`)
    }
    const uploading = (isConnected: boolean): void => say('uploading', isConnected ? `Uploading ${id}.` : `Uploading ${id} once the relay at ${relay.url} connects.`)
    await upload(capture, session, tool, here, signal, uploading)
    for (;;) {
      await untilIdle(session, signal)
      signal.throwIfAborted()
      if (await pauseHere(here, session)) break
    }
    await upload(capture, session, tool, here, signal, uploading)
    signal.throwIfAborted()
    stopJournal(capture.db, session, tool, `${stamp()} ${capture.device.name} hands ${session} to ${target.name}, so it uploads no more of it.`)
    await here.flush(session, signal, uploading)
    const forgot = await relay.runOne({ op: 'forget', session })
    if (forgot.status === 409 && forgot.holder.id !== target.id) throw new HeldElsewhere(forgot.holder)
    moving.handedAt = Date.now()
    say('moving', `Paused ${id} here and sealed it. ${target.name} restores it.`)
    await placeSession(capture, session, here)
  })().catch(async (error: unknown) => {
    const holder = error instanceof HeldElsewhere ? error.holder.name : (journalOf(capture.db, session)?.holder ?? '')
    if (holder !== '') {
      await want(relay, session, '', { if: target.id }).catch((failure: unknown) => console.error(`${stamp()} anyhost could not drop the move of ${session}: ${messageOf(failure)}`))
      await stopHere(here, session).catch((failure: unknown) => console.error(`${stamp()} anyhost could not stop the paused copy of ${session}: ${messageOf(failure)}`))
      return say('failed', `${holder} took ${id} over during the move, so it continues there.`)
    }
    holdHere(capture.db, session)
    const isKept = signal.aborted
    if (!isKept) await want(relay, session, '', { error: reasonOf(error), if: target.id }).catch((failure: unknown) => console.error(`${stamp()} anyhost could not drop the move of ${session}: ${messageOf(failure)}`))
    const line = isKept ? `Kept ${id} here, so it does not move to ${target.name}.` : `anyhost could not move the session to ${target.name}: ${reasonOf(error)}. It keeps running here.`
    say('failed', await resumedHere(capture, session, here, line))
  })
  return moving
}

export function placeSession(capture: Capture, session: string, here: MoveHere): Promise<void> {
  for (const placed of here.placed) placed(session)
  const next = (here.placing.get(session) ?? Promise.resolve()).then(() => reconcile(capture, session, here)).catch((error: unknown) => console.error(`${stamp()} anyhost could not place ${session}: ${messageOf(error)}`))
  here.placing.set(session, next)
  void next.finally(() => {
    if (here.placing.get(session) === next) here.placing.delete(session)
  })
  return next
}

async function reconcile(capture: Capture, session: string, here: MoveHere): Promise<void> {
  const { relay, device } = capture
  const placement = capture.holders.placementOf(session)
  const moving = here.moves.get(session)
  const isPaused = pausedSessions().includes(session)
  const isHere = (id: string): boolean => id === '' || id === device.id
  const id = session.slice(0, 8)
  if (moving !== undefined && !isFinal(moving) && moving.step !== 'moving' && placement.wanted !== moving.wanted) moving.keeping.abort()
  if (placement.device === device.id && !isHere(placement.wanted)) {
    const isMoveStarted = (started: Moving | undefined): boolean => started !== undefined && (!isFinal(started) || (started.wanted === placement.wanted && started.keeping.signal.aborted))
    if (isMoveStarted(moving)) return
    const devices = await devicesOf(relay)
    if (isMoveStarted(here.moves.get(session))) return
    const target = devices.get(placement.wanted)
    if (target === undefined || !target.connected || target.removedAt !== undefined) return await want(relay, session, '', { error: `${target?.name ?? placement.wanted} is offline`, if: placement.wanted })
    await drainTo(capture, session, target, here)
    return
  }
  if (!isPaused) {
    if (placement.wanted === device.id) await placeWanted(capture, session, placement, here)
    return
  }
  if (moving !== undefined && !isFinal(moving) && moving.step !== 'moving') return
  const to = moving?.to ?? 'The other machine'
  if (!isHere(placement.device) && placement.wanted === '') {
    await stopHere(here, session)
    const took = moving === undefined || moving.handedAt === 0 ? '' : ` in ${((Date.now() - moving.handedAt) / 1000).toFixed(1)} s`
    here.onStatusElsewhere(placement.device, session, 'idle')
    return sayOn(moving, 'moved', `${(await devicesOf(relay)).get(placement.device)?.name ?? placement.device} restored ${id}${took} and runs it.`)
  }
  if (!isHere(placement.wanted)) {
    if (!isHere(placement.device)) sayOn(moving, 'moving', `${to} took ${id} and restores it. Keep it here takes the session back.`)
    return
  }
  const isTaken = !isHere(placement.device)
  const line = isTaken
    ? `${to} did not answer, so the session keeps running here.`
    : placement.error === undefined
      ? `Kept ${id} here, so it does not move to ${to}.`
      : `${to} could not take the session: ${reasonOf(placement.error)}. It keeps running here.`
  try {
    if (placement.device !== device.id) {
      await takeClaim(relay, session, isTaken ? { take: true, if: { gone: true } } : { take: false })
      await continueHere(capture, session, journalOf(capture.db, session)?.tool ?? 'claude', here)
    } else holdHere(capture.db, session)
    const resumed = await resumedHere(capture, session, here, line)
    if (placement.wanted !== '' || placement.error !== undefined) await want(relay, session, '', { if: placement.wanted })
    sayOn(moving, 'failed', resumed)
  } catch (error) {
    if (!(error instanceof HeldElsewhere)) sayOn(moving, 'failed', `${line} anyhost could not take it back here: ${messageOf(error)}`)
  }
}

async function placeWanted(capture: Capture, session: string, placement: Placement, here: MoveHere): Promise<void> {
  const { relay, device } = capture
  const spec = specOf(placement)
  try {
    if (placement.device !== device.id || (await runningOf(here, session)) === undefined) {
      if (spec?.kind === 'start') await startSession(capture, session, spec, here)
      else await takeSession(capture, session, here)
    }
    await want(relay, session, '', { if: device.id })
  } catch (error) {
    if (error instanceof HeldElsewhere) return
    console.error(`${stamp()} ${device.name} could not place ${session} here: ${messageOf(error)}`)
    await Promise.all(relay.run([{ op: 'forget', session }, { op: 'want', session, device: '', error: messageOf(error), if: { wanted: device.id } }]))
  }
}

async function takeSession(capture: Capture, session: string, here: MoveHere): Promise<void> {
  const { device } = capture
  let isOpened = false
  try {
    console.error(`${stamp()} ${device.name} takes ${session} over.`)
    await stopHere(here, session)
    const { session: listed, cwd } = await restore(capture, session, { take: true, if: { gone: true }, checkouts: here.checkouts, isMove: true })
    isOpened = true
    await runHere(capture, listed.id, here)
    console.error(`${stamp()} ${device.name} runs ${listed.id} in a terminal of herdr-core in ${cwd}.`)
  } catch (error) {
    if (isOpened) await stopHere(here, session).catch((failure: unknown) => console.error(`${stamp()} ${device.name} could not stop the copy it started of ${session}: ${messageOf(failure)}`))
    throw error
  }
}

export async function startNew(capture: Capture, machine: string, cwd: string, prompt: string, here: MoveHere, task?: Task, session: string = crypto.randomUUID()): Promise<string> {
  const { relay, device } = capture
  if (machine === '' || machine === device.name) return await startIn(capture, cwd, prompt, task, session)
  const target = await otherMachine(relay, device, machine, 'Run claude here.')
  if (!target.connected) throw new Error(`${machine} is offline, so no session starts there.`)
  const found = await capture.repositoryOf({ folder: cwd })
  const place = found?.repository === undefined ? undefined : placeOf(found, cwd)
  const branch = place === undefined || found?.isGuarded === true ? '' : (await run(['git', '-C', cwd, 'branch', '--show-current'])).trim()
  const where = place === undefined ? { repo: '', folder: cwd } : { repo: place.repo, repoUrl: place.repoUrl, folder: place.repoFolder }
  const spec: StartSpec = { kind: 'start', from: { id: device.id, name: device.name }, ...where, branch, prompt, ...(task === undefined ? {} : { task }) }
  const placement = await untilPlaced(capture, session, target, here, spec)
  if (placement === undefined) throw new Error(`${machine} went offline before it answered. anyhost list shows whether a session started there.`)
  if (placement.error !== undefined) throw new Error(`${machine} could not start a session: ${reasonOf(placement.error)}.`)
  if (placement.device !== target.id) throw new Error(`The start of a session on ${machine} was called off.`)
  return session
}

async function untilPlaced(capture: Capture, session: string, target: DeviceRef, here: MoveHere, spec: Spec): Promise<Placement | undefined> {
  const { relay, device, holders } = capture
  return await new Promise<Placement | undefined>((resolve, reject) => {
    let isWanted = false
    const stop = (): void => {
      here.placed.delete(placed)
      clearInterval(watching)
    }
    const placed = (changed: string): void => {
      if (changed !== session) return
      const now = holders.placementOf(changed)
      if (now.wanted !== '') isWanted = true
      if (now.wanted !== '' || !isWanted) return
      stop()
      resolve(now)
    }
    const watching = setInterval(() => {
      void devicesOf(relay).then(async (devices) => {
        if (target.id === device.id || devices.get(target.id)?.connected === true || !here.placed.has(placed)) return
        stop()
        await want(relay, session, '', { if: target.id }).then(() => resolve(undefined), reject)
      }, () => undefined)
    }, CONNECTED_MS)
    here.placed.add(placed)
    want(relay, session, target.id, { spec }).catch((error: unknown) => {
      stop()
      reject(error)
    })
  })
}

async function startSession(capture: Capture, session: string, spec: StartSpec, here: MoveHere): Promise<void> {
  const { relay, roots, device } = capture
  if ((await runningOf(here, session)) !== undefined) return
  const writer = (await devicesOf(relay)).get(spec.from.id)?.roots
  if (writer === undefined) throw new Error(`the relay knows no machine ${spec.from.name}`)
  const place = spec.repo === '' ? { repo: '', repoFolder: '', cwd: spec.folder } : { repo: spec.repo, ...(spec.repoUrl === undefined ? {} : { repoUrl: spec.repoUrl }), repoFolder: spec.folder, cwd: '' }
  const cwd = await localFolder(capture, place, writer, here.checkouts)
  await cloneMissing(place, cwd, roots.home, spec.branch)
  await mkdir(cwd, { recursive: true })
  await takeClaim(relay, session, { take: false })
  await startIn(capture, cwd, spec.prompt, spec.task, session)
  console.error(`${stamp()} ${device.name} started ${session} in ${cwd} for ${spec.from.name}.`)
}

async function startIn(capture: Capture, cwd: string, prompt: string, task: Task | undefined, session: string): Promise<string> {
  const { relay, device } = capture
  await cmod(['sessions', 'start', ...(prompt === '' ? [] : [prompt]), ...(task?.title === undefined || task.title === '' ? [] : ['--title', task.title]), ...(task?.parent === undefined || task.parent === '' ? [] : ['--parent', task.parent]), ...(task?.model === undefined ? [] : ['--model', task.model]), ...(task?.effort === undefined ? [] : ['--effort', task.effort]), ...(task?.agentType === undefined ? [] : ['--agent-type', task.agentType]), '--cwd', cwd, '--id', session], { deadlineMs: Infinity })
  await waitFor(session, RUNS, { timeoutMs: RUNNING_MS }).catch((error: unknown) => {
    throw new Error(`cmod did not run the new session ${session.slice(0, 8)} on ${device.name} after it started it: ${messageOf(error)}`)
  })
  await takeClaim(relay, session, { take: false })
  return session
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function sessionOf(capture: Capture, asked: string, listed: () => Promise<readonly { readonly id: string }[]> = async () => (await agentsOf(capture)).agents): Promise<string> {
  if (SESSION_ID.test(asked)) return asked
  const known = (await listed()).map(({ id }) => id).filter((id) => id.startsWith(asked))
  const [session, ...more] = known
  if (session === undefined) throw new Error(`No session's id begins with ${asked}. anyhost list shows every session.`)
  if (more.length > 0) throw new Error(`${known.length} sessions' ids begin with ${asked}. Give more of it.`)
  return session
}

async function heldOf(capture: Capture, asked: string): Promise<{ readonly session: string; readonly holder: DeviceRef | undefined }> {
  const [session, held] = await Promise.all([sessionOf(capture, asked), claimsOf(capture.relay, asked)])
  return { session, holder: held.get(session) }
}

export type Tell = { readonly text: string; readonly keys: readonly string[]; readonly lines: number; readonly sender: string; readonly messages?: number; readonly skip?: number; readonly sleep?: boolean; readonly restart?: boolean; readonly mail?: Mail }
export type Told = { readonly machine: string; readonly session: string; readonly status: AgentStatus; readonly screen: string; readonly messages?: readonly Message[]; readonly terminal?: string; readonly mailed?: Mailed }

async function newestOf(paths: readonly string[]): Promise<string | undefined> {
  const found = await Promise.all(paths.map(async (path) => ({ path, at: (await stat(path).catch(() => undefined))?.mtimeMs })))
  return found.filter(({ at }) => at !== undefined).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]?.path
}

async function newestTranscript(capture: Capture, session: string): Promise<string | undefined> {
  const projects = join(capture.roots.claudeHome, 'projects')
  const known = capture.db
    .query<{ path: string }, [string, string]>('select path from files where session = ?1 and substr(path, -length(?2)) = ?2')
    .all(session, `/${session}.jsonl`)
    .map(({ path }) => path)
    .filter((path) => dirname(dirname(path)) === projects)
  return (await newestOf(known)) ?? (await newestOf((await Array.fromAsync(new Bun.Glob(`*/${session}.jsonl`).scan({ cwd: projects })).catch(() => [])).map((path) => join(projects, path))))
}

async function messagesHere(capture: Capture, session: string, count: number, skip: number): Promise<Message[]> {
  if ((journalOf(capture.db, session)?.tool ?? 'claude') !== 'claude') throw new Error(`anyhost reads the messages of Claude Code sessions, and ${session.slice(0, 8)} is a mod history.`)
  const newest = await newestTranscript(capture, session)
  if (newest === undefined) throw new Error(`${session.slice(0, 8)} has no transcript on ${capture.device.name}.`)
  return await messagesOf(newest, count, skip)
}

const tagged = (told: Tell, machine: string): string => {
  if (told.sender === '') return told.text
  const sender = told.sender.slice(0, 8)
  return `<anyhost from="${sender} on ${machine}" reach="tell_agent ${sender} when done or stuck">${told.text}</anyhost>`
}

async function newestTail(capture: Capture, session: string): Promise<string | undefined> {
  const transcript = await newestTranscript(capture, session)
  return transcript === undefined ? undefined : await transcriptTailOf(transcript)
}

class RunsOutside extends Error {
  constructor(capture: Capture, session: string) {
    super(`${session.slice(0, 8)} runs on ${capture.device.name} outside herdr-core, as in tmux, so anyhost cannot type into it or read it, and leaves it where the person runs it. Opening it in the Herdr app moves it into herdr-core.`)
  }
}

async function runnerHere(capture: Capture, session: string, here: MoveHere): Promise<string | undefined> {
  const address = await here.runnerNow(session)
  if (address !== undefined) return address
  if ((await runningOf(here, session)) === undefined) return undefined
  throw new RunsOutside(capture, session)
}

function terminalOf(capture: Capture, session: string, here: MoveHere, { movesCopy }: { readonly movesCopy: boolean }): Promise<string> {
  const opening = here.opening.get(session)
  const movedLater = (error: unknown): Promise<string> => {
    if (error instanceof RunsOutside) return terminalOf(capture, session, here, { movesCopy })
    throw error
  }
  if (opening !== undefined) return movesCopy ? opening.catch(movedLater) : opening
  const opened = placeInTerminal(capture, session, here, movesCopy).finally(() => here.opening.delete(session))
  here.opening.set(session, opened)
  return opened
}

type LastRun = { readonly tail: string | undefined; readonly cwd: string }

async function lastRunHere(capture: Capture, session: string): Promise<LastRun> {
  const tail = await newestTail(capture, session)
  const known = (tail === undefined ? '' : lastFolderOf(tail)) || workingFolderOf(capture.db, session)
  const cwd = known !== '' && (await stat(known).then((found) => found.isDirectory(), () => false)) ? known : ''
  return { tail, cwd }
}

async function placeInTerminal(capture: Capture, session: string, here: MoveHere, movesCopy: boolean): Promise<string> {
  const ran = await here.runnerNow(session)
  if (ran !== undefined) return ran
  const running = await runningOf(here, session)
  if (running !== undefined && !movesCopy) throw new RunsOutside(capture, session)
  await placeHere(capture, session, here, running !== undefined)
  return await runHere(capture, session, here)
}

async function runHere(capture: Capture, session: string, here: MoveHere): Promise<string> {
  const { device } = capture
  await cmod(['sessions', 'open', session], { deadlineMs: Infinity })
  await waitFor(session, RUNS, { timeoutMs: RUNNING_MS }).catch((error: unknown) => {
    throw new Error(`cmod did not run ${session.slice(0, 8)} on ${device.name} after it opened it: ${messageOf(error)}`)
  })
  const runner = await here.runnerNow(session, RUNNING_MS)
  if (runner === undefined) throw new RunsOutside(capture, session)
  return runner
}

async function placeHere(capture: Capture, session: string, here: MoveHere, isRunning: boolean): Promise<void> {
  const { db } = capture
  const id = session.slice(0, 8)
  if ((journalOf(db, session)?.tool ?? 'claude') !== 'claude') throw new Error(`anyhost runs Claude Code sessions in herdr-core, and ${id} is a mod history.`)
  if (isRunning) {
    await untilIdle(session)
    await stopHere(here, session)
  }
  const run = await lastRunHere(capture, session)
  const holder = capture.holders.known().get(session)
  if (run.tail !== undefined && run.cwd !== '' && (holder === undefined || holder === capture.device.id)) return
  await restore(capture, session, { take: true, if: { gone: true }, checkouts: here.checkouts }).catch((error: unknown) => {
    throw error instanceof HeldElsewhere ? new Error(`${error.holder.name} runs ${id} and is connected, so ${id} opens there and not on ${capture.device.name}.`) : error
  })
}

async function tabHere(capture: Capture, session: string, here: MoveHere): Promise<string> {
  return await here.tabOf(session, async () => openTerminal((await lastRunHere(capture, session)).cwd || homedir(), session, [await cmodPath(), 'sessions', 'attach', session]))
}

const squashed = (text: string): string => text.replace(/\s+/g, ' ').trim()

function isToldIn(line: string, said: string): boolean {
  if (!line.includes('"user"') && !line.includes('"enqueue"')) return false
  const value = JSON.parse(line) as { type?: string; operation?: string; content?: unknown; message?: { content?: unknown } }
  const holds = (content: unknown): boolean =>
    (typeof content === 'string' ? [content] : Array.isArray(content) ? (content as { text?: unknown }[]).map((block) => (typeof block.text === 'string' ? block.text : '')) : []).some((text) => squashed(text).includes(said))
  return (value.type === 'user' && holds(value.message?.content)) || (value.type === 'queue-operation' && value.operation === 'enqueue' && holds(value.content))
}

function holdsInBox(screen: string, said: string): boolean {
  const lines = screen.split('\n')
  const at = lines.findLastIndex((line) => PROMPT_LINE.test(line))
  const box = at < 0 ? '' : squashed(lines.slice(at).join(' '))
  return at >= 0 && (box.includes(said.slice(0, 24)) || PASTED.test(box))
}

function expectLanded(isLanded: () => Promise<boolean>, here: MoveHere): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let isChecking = false
    let isDone = false
    const end = (settle: () => void): void => {
      if (isDone) return
      isDone = true
      stopHearing()
      clearTimeout(limit)
      settle()
    }
    const failed = (error: unknown): void => end(() => reject(error))
    const check = (): void => {
      if (isChecking || isDone) return
      isChecking = true
      void isLanded().then((landed) => {
        isChecking = false
        if (landed) end(() => resolve(true))
      }, failed)
    }
    const stopHearing = here.onRunningChange(check)
    const limit = setTimeout(() => void isLanded().then((landed) => end(() => resolve(landed)), failed), TOLD_LANDS_MS)
    check()
  })
}

async function deliver(capture: Capture, session: string, address: string, text: string, here: MoveHere): Promise<void> {
  const id = session.slice(0, 8)
  const recordOf = (): Promise<string | undefined> => newestTranscript(capture, session)
  const before = await recordOf()
  const from = before === undefined ? 0 : Bun.file(before).size
  const said = squashed(text.trim().split('\n')[0] ?? '')
  const isLanded = async (): Promise<boolean> => {
    const record = await recordOf()
    const after = record === before ? from : 0
    if (record === undefined || Bun.file(record).size <= after) return false
    return (await Bun.file(record).slice(after).text()).split('\n').some((line) => line.trim() !== '' && isToldIn(line, said))
  }
  await sendTo(address, text)
  if (await expectLanded(isLanded, here)) return
  if (!holdsInBox(await readTerminal(address, 0), said)) {
    throw new Error(`anyhost typed the message into ${id} on ${capture.device.name}, and within ${TOLD_LANDS_MS / 1000} s Claude Code neither recorded it nor kept it in its input box.`)
  }
  await pressKeys(address, ['enter'])
  if (await expectLanded(isLanded, here)) return
  throw new Error(`anyhost typed the message into ${id} on ${capture.device.name} and pressed Enter again, and within ${TOLD_LANDS_MS / 1000} s Claude Code did not record it, so it waits in the input box.`)
}

async function tellHere(capture: Capture, session: string, told: Tell, here: MoveHere, sender = capture.device.name): Promise<Omit<Told, 'machine' | 'session'>> {
  const { db, device } = capture
  const id = session.slice(0, 8)
  const holder = journalOf(db, session)?.holder ?? ''
  if (holder !== '') throw new Error(`${id} continues on ${holder}.`)
  if ((told.messages ?? 0) > 0) return { status: await activityOf(here, session), screen: '', messages: await messagesHere(capture, session, told.messages ?? 0, told.skip ?? 0) }
  if (told.sleep === true || told.restart === true) {
    const doing = told.restart === true ? 'restart' : 'put to sleep'
    if ((journalOf(db, session)?.tool ?? 'claude') !== 'claude') throw new Error(`anyhost can ${doing} only Claude Code sessions, and ${id} is a mod history.`)
    const running = await runnerHere(capture, session, here)
    const process = (await runningOf(here, session))?.process.id
    if (process === undefined && told.restart === true) void openHere(capture, session, here).catch((error: unknown) => console.error(`${stamp()} anyhost could not ${doing} ${id}: ${reasonOf(error)}`))
    if (process !== undefined) {
      const stop: Stop = { restart: told.restart === true, process }
      await mkdir(stoppingFolder(), { recursive: true })
      await writeFile(stoppingFile(session), JSON.stringify(stop))
      stopHereOnceIdle(capture, session, here, stop)
    }
    return { status: await activityOf(here, session), screen: running === undefined ? '' : await readTerminal(running, 0) }
  }
  if (told.mail !== undefined) {
    const address = await terminalOf(capture, session, here, { movesCopy: false })
    const mailed = await here.mail(session, told.text, told.mail)
    return { status: await activityOf(here, session), screen: await readTerminal(address, told.lines), terminal: address, mailed }
  }
  const isRead = told.text === '' && told.keys.length === 0
  const address = isRead ? await runnerHere(capture, session, here) : await terminalOf(capture, session, here, { movesCopy: false })
  if (address === undefined) throw new Error(`${id} runs in no terminal of herdr-core on ${device.name}. Tell it something to start it again.`)
  if (told.keys.length > 0) await pressKeys(address, told.keys)
  if (told.text !== '') await deliver(capture, session, address, tagged(told, sender), here)
  return { status: await activityOf(here, session), screen: await readTerminal(address, told.lines), terminal: address }
}

export async function tell(capture: Capture, asked: string, told: Tell, here: MoveHere): Promise<Told> {
  const { relay, device } = capture
  const { session, holder } = await heldOf(capture, asked)
  if (holder === undefined || holder.id === device.id) return { machine: device.name, session, ...(await tellHere(capture, session, told, here)) }
  const answer = await ask(relay, { t: 'tell', id: crypto.randomUUID(), to: holder.id, session, ...told }, AbortSignal.timeout(TELL_MS)).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error(`${holder.name}, which holds ${session.slice(0, 8)}, did not answer within ${TELL_MS / 1000} s. An anyhost older than 0.4.0 there does not answer at all.`)
    throw error
  })
  if (answer.t === 'offline') throw new Error(`${holder.name}, which holds ${session.slice(0, 8)}, is offline. open_agent continues it on another machine.`)
  if ('error' in answer) throw new Error(`${holder.name}: ${answer.error}`)
  here.onStatusElsewhere(holder.id, session, answer.status)
  return { machine: holder.name, session, status: answer.status, screen: answer.screen, ...(answer.messages === undefined ? {} : { messages: answer.messages }), ...(answer.terminal === undefined ? {} : { terminal: answer.terminal }), ...(answer.mailed === undefined ? {} : { mailed: answer.mailed }) }
}

const PLACING: ReadonlySet<Place> = new Set(['focus', 'tab'])

async function placeOnScreen(terminal: string, session: string, place: Place, spaceOfRun: (cwd: string) => Promise<string>): Promise<void> {
  const run = PLACING.has(place) ? await terminalAt(terminal) : undefined
  if (run === undefined || run.labels['herdr.space'] !== undefined) return
  await placeTerminal(terminal, session, await spaceOfRun(run.cwd))
}

async function spaceHere(capture: Capture, session: string, cwd: string): Promise<string> {
  const row = capture.db.query<{ cwd: string; repo: string; repo_folder: string }, [string]>('select cwd, repo, repo_folder from sessions where id = ?').get(session)
  const found = row?.cwd === cwd ? { repo: row.repo, repoFolder: row.repo_folder } : placeOf((await capture.repositoryOf({ session, folder: cwd })) ?? {}, cwd)
  return spaceOf(found.repo === '' ? '' : checkoutOfEntry({ cwd, ...found }, ''))
}

async function spaceThere(capture: Capture, session: string): Promise<string> {
  const entry = (await listSessions(capture)).find(({ id }) => id === session)
  return spaceOf(entry === undefined || entry.repo === '' ? '' : checkoutOfEntry(entry, ''))
}

export async function showAgent(capture: Capture, asked: string, place: Place, here: MoveHere, reachOf: (machine: string) => Promise<string | null>): Promise<{ readonly session: string; readonly machine: string; readonly terminal: string }> {
  const { session, holder } = await heldOf(capture, asked)
  const isHere = holder === undefined || holder.id === capture.device.id
  if (isHere) await terminalOf(capture, session, here, { movesCopy: true })
  else if ((await reachOf(holder.id)) === null) throw new Error(`${holder.name} holds ${session.slice(0, 8)}, and the Herdr app here does not reach ${holder.name}. Add it with add_machine, or move_agent brings the agent here.`)
  const terminal = await tabHere(capture, session, here)
  await placeOnScreen(terminal, session, place, isHere ? (cwd) => spaceHere(capture, session, cwd) : () => spaceThere(capture, session))
  await showTerminal(session, terminal, place)
  return { session, machine: isHere ? capture.device.name : holder.name, terminal }
}

const waitsIn = (running: readonly Running[]): Map<string, string> => new Map(running.flatMap(({ id, process }): [string, string][] => (process.status === 'waiting' ? [[id, process.statusSince ?? process.startedAt]] : [])))

export function noteWaiting(capture: Capture, here: MoveHere, held: () => void): (running: readonly Running[]) => void {
  let waiting: ReadonlyMap<string, string> | undefined
  const noteIfStillWaiting = async (session: string, since: string): Promise<void> => {
    if (waitsIn(await here.running()).get(session) !== since) return
    held()
    const transcript = transcriptOf(capture.roots.claudeHome, session)
    if (transcript !== undefined) await recordSummaryFrom(capture, session, 'claude', [transcript])
    const parent = parentHere(capture.db, session)
    if (parent === '') return
    const id = session.slice(0, 8)
    const note = `${id} waits for an answer on ${capture.device.name}. read_agent ${id} shows its question, and press_keys ${id} answers it.`
    await tell(capture, parent, { text: note, keys: [], lines: 0, sender: session }, here)
  }
  return (running) => {
    const now = waitsIn(running)
    const fresh = waiting === undefined ? [] : [...now].filter(([session, since]) => waiting?.get(session) !== since)
    waiting = now
    for (const [session, since] of fresh)
      setTimeout(() => void noteIfStillWaiting(session, since).catch((error: unknown) => console.error(`${stamp()} anyhost could not tell the parent of ${session.slice(0, 8)} that it waits for an answer: ${messageOf(error)}`)), WAIT_HOLD_MS)
  }
}

export const receiveTell = async (capture: Capture, asked: Extract<Delivered, { readonly t: 'tell' }>, here: MoveHere): Promise<void> =>
  replyTo(
    capture.relay,
    asked,
    await tellHere(capture, asked.session, asked, here, asked.from.name).then(
      ({ status, screen, messages, terminal, mailed }): Reply => ({ t: 'told', id: asked.id, to: asked.from.id, status, screen, ...(messages === undefined ? {} : { messages }), ...(terminal === undefined ? {} : { terminal }), ...(mailed === undefined ? {} : { mailed }) }),
      (error: unknown): Reply => ({ t: 'told', id: asked.id, to: asked.from.id, error: messageOf(error) }),
    ),
  )

const activityOf = async (here: MoveHere, session: string): Promise<AgentStatus> => {
  const running = await runningOf(here, session)
  return running === undefined ? 'idle' : statusOf(running)
}

export const receiveList = async (capture: Capture, asked: Extract<Delivered, { readonly t: 'list' }>, here: MoveHere): Promise<void> =>
  replyTo(capture.relay, asked, { t: 'listed', id: asked.id, to: asked.from.id, ...here.shown() })

export async function statusesElsewhere(capture: Capture): Promise<Map<string, Shown>> {
  const { relay, device } = capture
  const others = [...(await devicesOf(relay)).values()].filter((machine) => machine.id !== device.id && machine.connected && machine.removedAt === undefined)
  const answers = await Promise.all(
    others.map((machine) =>
      ask(relay, { t: 'list', id: crypto.randomUUID(), to: machine.id }, AbortSignal.timeout(LIST_MS)).then(
        (answer) => (answer.t === 'listed' ? [[machine.id, shownFrom(answer)] as const] : []),
        () => [],
      ),
    ),
  )
  return new Map(answers.flat())
}

export async function openHere(capture: Capture, asked: string, here: MoveHere): Promise<{ readonly session: string; readonly terminal: string }> {
  const session = await sessionOf(capture, asked)
  await terminalOf(capture, session, here, { movesCopy: true })
  return { session, terminal: await tabHere(capture, session, here) }
}

export async function forkAgent(capture: Capture, asked: string, message: string, here: MoveHere): Promise<{ readonly session: string; readonly machine: string }> {
  const { relay, device } = capture
  const { session: source, holder } = await heldOf(capture, asked)
  return holder === undefined || holder.id === device.id ? { session: await forkHere(capture, source, message, here), machine: device.name } : { session: await forkThere(relay, holder, source, message), machine: holder.name }
}

async function forkThere(relay: Relay, holder: DeviceRef, source: string, message: string): Promise<string> {
  const answer = await ask(relay, { t: 'fork', id: crypto.randomUUID(), to: holder.id, session: source, message }, AbortSignal.timeout(TELL_MS)).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error(`${holder.name}, which holds ${source.slice(0, 8)}, did not answer within ${TELL_MS / 1000} s. An anyhost older than 0.9.0 there does not answer at all.`)
    throw error
  })
  if (answer.t === 'offline') throw new Error(`${holder.name}, which holds ${source.slice(0, 8)}, is offline, so fork it once ${holder.name} connects, or open it here first.`)
  if ('error' in answer) throw new Error(`${holder.name}: ${answer.error}`)
  return answer.session
}

export const receiveFork = async (capture: Capture, asked: Extract<Delivered, { readonly t: 'fork' }>, here: MoveHere): Promise<void> =>
  replyTo(
    capture.relay,
    asked,
    await forkHere(capture, asked.session, asked.message, here).then(
      (session): Reply => ({ t: 'forked', id: asked.id, to: asked.from.id, session }),
      (error: unknown): Reply => ({ t: 'forked', id: asked.id, to: asked.from.id, error: messageOf(error) }),
    ),
  )

async function forkHere(capture: Capture, source: string, message: string, here: MoveHere): Promise<string> {
  const { db, device, roots } = capture
  const tool = journalOf(db, source)?.tool ?? 'claude'
  if (tool !== 'claude') throw new Error(`anyhost forks Claude Code sessions, and ${source.slice(0, 8)} is a mod history.`)
  const path = transcriptOf(roots.claudeHome, source)
  if (path === undefined) throw new Error(`${source.slice(0, 8)} has no transcript on ${device.name}.`)
  const read = await Bun.file(path).bytes()
  const whole = read.subarray(0, read.lastIndexOf(10) + 1)
  const leaf = message === '' ? lastMessageIn(whole) : message
  if (leaf === undefined) throw new Error(`${source.slice(0, 8)} holds no message to fork from yet.`)
  const session = crypto.randomUUID()
  const forked = await writeFork(source, path, whole, { session, message: leaf, title: `${titleOf(db, source)} (fork)` })
  here.queue(session, 'claude', forked)
  await here.flush(session, new AbortController().signal, () => undefined)
  await writeIndex(capture)
  return session
}

export async function receiveReleased(capture: Capture, session: string, holder: string, here: MoveHere): Promise<void> {
  if (!isFinal(here.moves.get(session)) || pausedSessions().includes(session)) return
  const { device } = capture
  await waitFor(session, ['ready', 'waiting', 'stopped', 'error', 'ended'])
  const held = (await claimsOf(capture.relay, session)).get(session)?.id
  if (held === undefined || held === device.id) return
  const kept = await keepUnsentTurns(capture, session)
  await stopHere(here, session, `${holder} runs this session now.${kept === undefined ? '' : ` Your last turn is kept in ${kept}.`}`).then(
    () => console.error(`${stamp()} ${holder} took ${session} over, so ${device.name} stopped its copy here.`),
    (error: unknown) => console.error(`${stamp()} ${holder} took ${session} over, and ${device.name} could not stop its copy: ${messageOf(error)}`),
  )
}

async function keepUnsentTurns(capture: Capture, session: string): Promise<string | undefined> {
  const path = await newestTranscript(capture, session)
  const uploaded = path === undefined ? undefined : uploadedSizeOf(capture.db, session, path)
  if (path === undefined || uploaded === undefined) return undefined
  const bytes = await Bun.file(path).bytes()
  return await keepConflictedCopy(capture, session, { path, bytes }, new TextDecoder().decode(bytes.subarray(0, uploaded)))
}
