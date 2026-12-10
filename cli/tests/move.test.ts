import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hotKey } from '../src/capture.ts'
import { memoryRelay, until } from './memory.ts'
import { claimOn, LAPTOP, logOf, postTo, roots, runningOn, runsOn, serveOn, SESSION, stepsOf, stopsOf, textOfFrame, WORKER, workerOn } from './program.ts'

test("a move waits for the turn to end, releases the laptop's copy through cmod, uploads and seals the session, and the worker restores it and opens it through cmod, which resumes it as the same agent", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  let isEndedAsWorkerRan = false
  void until(() => runsOn(worker.folder).length > 0, 'the worker running the session', 60_000).then(() => (isEndedAsWorkerRan = stopsOf(laptop.folder, SESSION) > 0))
  await laptop.status('busy')

  const asked = await postTo(laptop.socket, '/move', { session: SESSION.slice(0, 8), machine: WORKER.name })
  expect(asked.status).toBe(200)
  expect(asked.body).toMatchObject({ session: SESSION, to: WORKER.name })
  await Bun.sleep(500)
  const waiting = (await claimOn(laptop.socket)).move
  expect(waiting).toEqual({ to: WORKER.name, step: 'waiting', line: `Waiting for ${SESSION.slice(0, 8)} to finish its turn.` })
  await laptop.status('idle')
  const { steps, last } = await stepsOf(laptop.socket, undefined, [waiting?.step ?? ''])

  expect(steps).toEqual(['waiting', 'uploading', 'moving', 'moved'])
  expect(last.line).toMatch(new RegExp(`^${WORKER.name} restored ${SESSION.slice(0, 8)} in \\d+\\.\\d s and runs it\\.$`))
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
  expect((await relay.keys(`journals/${SESSION}/`)).every((key) => key.includes('/sealed/'))).toBe(true)
  const workerHome = worker.env['HOME'] ?? ''
  const workerCwd = join(workerHome, 'work')
  expect(readFileSync(join(workerCwd, 'notes.txt'), 'utf8')).toBe('the plan for the trip\n')
  expect(readFileSync(join(workerHome, '.claude', 'projects', workerCwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`), 'utf8')).toContain(`"cwd":"${workerCwd}"`)
  const [started, ...more] = runsOn(worker.folder)
  expect(more).toEqual([])
  expect(started).toMatchObject({ session: SESSION, command: `claude --resume ${SESSION}` })
  expect(logOf(worker.folder, 'cmod.log').filter((line) => line.startsWith('sessions open'))).toEqual([`sessions open ${SESSION}`])
  expect(realpathSync(started?.cwd ?? '')).toBe(realpathSync(workerCwd))
  expect(isEndedAsWorkerRan).toBe(true)
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions release') || line.startsWith('sessions end'))).toEqual([`sessions release ${SESSION}`])
  expect(await claimOn(laptop.socket)).toMatchObject({ machine: WORKER.name, move: { step: 'moved' } })
}, 60_000)

test('a move of a session whose first frame R2 lost uploads its files whole again, and the worker restores every byte', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  writeFileSync(laptop.transcript, `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Book the train"}}\n`, { flag: 'a' })
  await until(() => relay.puts.some(({ key, body }) => key.includes('/hot/') && textOfFrame(body).includes('Book the train')), 'the second line uploading', 15_000)
  await relay.objects.delete(hotKey(SESSION, 0))
  const worker = await workerOn(relay)

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  const { last } = await stepsOf(laptop.socket)

  expect(last.step).toBe('moved')
  expect(await relay.keys(`journals/${SESSION}/hot/`)).toEqual([])
  const workerHome = worker.env['HOME'] ?? ''
  const workerCwd = join(workerHome, 'work')
  const restored = readFileSync(join(workerHome, '.claude', 'projects', workerCwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`), 'utf8')
  expect(restored).toBe(readFileSync(laptop.transcript, 'utf8').replaceAll(laptop.env['HOME'] ?? '', workerHome))
  expect(readFileSync(join(workerCwd, 'notes.txt'), 'utf8')).toBe('the plan for the trip\n')
}, 60_000)

test('a move to a machine that is offline keeps the session here, with its claim, running on', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await relay.join(WORKER, roots('/home/worker'))

  const asked = await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })

  expect(asked).toMatchObject({ status: 400, body: { message: `${WORKER.name} is offline, so the session keeps running here.` } })
  expect((await claimOn(laptop.socket)).move).toBeUndefined()
  expect(await relay.wanted()).toEqual(new Map())
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  expect((await claimOn(laptop.socket)).machine).toBeUndefined()
  expect(stopsOf(laptop.folder, SESSION)).toBe(0)
  expect(runsOn(laptop.folder)).toEqual([])
}, 60_000)

test('a move the worker cannot take takes the claim back, opens the session here again through cmod, and the laptop captures it again', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay, (folder) => writeFileSync(join(folder, 'fail'), 'Claude Code is not logged in.'))

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  const { last } = await stepsOf(laptop.socket)

  expect(last.line).toStartWith(`${WORKER.name} could not take the session: `)
  expect(last.line).toContain('Claude Code is not logged in.')
  expect(last.line).toEndWith('. It keeps running here.')
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  expect((await claimOn(laptop.socket)).machine).toBeUndefined()
  await until(async () => (await claimOn(worker.socket)).machine === LAPTOP.name, 'the worker hearing it lost the session')
  expect(runsOn(laptop.folder).map(({ session, command }) => ({ session, command }))).toEqual([{ session: SESSION, command: `claude --resume ${SESSION}` }])
  const frames = relay.puts.filter(({ key }) => key.startsWith(`journals/${SESSION}/hot/`)).length
  writeFileSync(laptop.transcript, `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"And the hotel"}}\n`, { flag: 'a' })
  await until(() => relay.puts.filter(({ key }) => key.startsWith(`journals/${SESSION}/hot/`)).length > frames, 'the next line uploading', 15_000)
}, 60_000)

test('a program that restarts while a move released its copy opens that session here again through cmod once the relay welcomes it, as this machine still holds the session', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.child.kill('SIGTERM')
  await laptop.child.exited
  const paused = join(laptop.env['XDG_STATE_HOME'] ?? '', 'anyhost', 'paused')
  mkdirSync(paused, { recursive: true })
  writeFileSync(join(paused, `${SESSION}.json`), '')
  laptop.claude.kill('SIGKILL')
  await laptop.claude.exited

  await serveOn(laptop.env)

  await until(() => runsOn(laptop.folder).some((run) => run.session === SESSION), 'the program opening the released session again', 15_000)
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions open'))).toEqual([`sessions open ${SESSION}`])
}, 60_000)
