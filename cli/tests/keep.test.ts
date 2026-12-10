import { expect } from 'bun:test'
import { test } from './test.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { claimOn, copiesOn, hookOn, isUploaded, keepsWriting, LAPTOP, postTo, runningOn, SESSION, stepsOf, WORKER, workerOn } from './program.ts'

test("Keep it here after the worker ran the session and wrote to it, before it marked the move done, brings the session back, leaves the laptop taking the next prompt with no fork, and stops the worker's copy", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay, (folder) => writeFileSync(join(folder, 'appends'), `{"type":"permission-mode","permissionMode":"default","sessionId":"${SESSION}"}\n`))
  let release = (): void => undefined
  const done = new Promise<void>((resolve) => (release = resolve))
  relay.before = (op) => (op.op === 'want' && op.device === '' && op.if?.wanted === WORKER.id ? done : undefined)

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  await until(() => isUploaded(relay, SESSION, '"permission-mode"'), 'the worker uploading what its resume wrote', 30_000)
  expect((await postTo(laptop.socket, '/move/keep', { session: SESSION })).status).toBe(200)
  release()
  const { last } = await stepsOf(laptop.socket)
  await until(() => copiesOn(worker.folder).some((copy) => !copy.isRunning), 'the worker stopping its copy as the laptop took the session back', 30_000)

  expect(last).toEqual({ to: WORKER.name, step: 'failed', line: `Kept ${SESSION.slice(0, 8)} here, so it does not move to ${WORKER.name}.` })
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  writeFileSync(laptop.transcript, `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"And the hotel"}}\n`, { flag: 'a' })
  await hookOn(laptop.socket, 'turnStart', laptop.cwd)
  await until(() => isUploaded(relay, SESSION, 'And the hotel'), 'the next prompt uploading', 15_000)
  expect((await claimOn(laptop.socket)).machine).toBeUndefined()
  expect(laptop.logged()).not.toContain('Another machine wrote byte')
  expect(laptop.claude.exitCode).toBeNull()
}, 90_000)

test('Keep it here while the move waits for the turn to end keeps the session here, with its claim', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await workerOn(relay)
  laptop.status('busy')

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  await stepsOf(laptop.socket, new Set(['waiting']))
  expect((await postTo(laptop.socket, '/move/keep', { session: SESSION })).status).toBe(200)
  const { last } = await stepsOf(laptop.socket)

  expect(last).toEqual({ to: WORKER.name, step: 'failed', line: `Kept ${SESSION.slice(0, 8)} here, so it does not move to ${WORKER.name}.` })
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  await until(async () => (await relay.wanted()).size === 0, 'the laptop dropping the move')
  expect((await claimOn(laptop.socket)).machine).toBeUndefined()
  expect(laptop.claude.exitCode).toBeNull()
  expect((await postTo(laptop.socket, '/move/keep', { session: SESSION })).status).toBe(400)
}, 60_000)

test("Keep it here while a session that keeps writing uploads ends the move's drains, so the session's puts come at the program's uploadEvery from then on", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await workerOn(relay)
  const writer = keepsWriting(laptop)
  relay.delayMs = 300

  const asked = await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  expect(asked.body['step']).toBe('uploading')
  expect((await postTo(laptop.socket, '/move/keep', { session: SESSION })).status).toBe(200)
  const { last } = await stepsOf(laptop.socket)
  await Bun.sleep(1000)
  const frames = (): number => relay.puts.filter(({ key }) => key.startsWith(`journals/${SESSION}/hot/`)).length
  const kept = frames()
  await Bun.sleep(6000)
  const after = frames() - kept
  writer.stop()

  expect(last).toEqual({ to: WORKER.name, step: 'failed', line: `Kept ${SESSION.slice(0, 8)} here, so it does not move to ${WORKER.name}.` })
  expect(after).toBeGreaterThan(0)
  expect(after).toBeLessThanOrEqual(2)
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
}, 60_000)
