import { expect } from 'bun:test'
import { test } from './test.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, statusOn, until, welcomed } from './memory.ts'
import { claimOn, DESKTOP, postTo, roots, runningOn, SESSION, stepsOf, WORKER, workerOn } from './program.ts'
test('a move whose session another machine takes while it waits ends failed within seconds, the program answering meanwhile, and leaves the session with that machine', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await workerOn(relay)
  const desktop = relay.connect(DESKTOP, roots('/home/desktop'))
  await welcomed(desktop)
  laptop.status('busy')
  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  await stepsOf(laptop.socket, new Set(['waiting']))

  await desktop.run([{ op: 'claim', session: SESSION, take: true }])[0]
  await until(async () => (await claimOn(laptop.socket)).machine === DESKTOP.name, 'the laptop hearing it')
  writeFileSync(join(laptop.cwd, 'notes.txt'), 'the plan for the trip, by train\n')
  laptop.status('idle')
  const idleAt = Date.now()
  const { last } = await stepsOf(laptop.socket)

  expect(Date.now() - idleAt).toBeLessThan(10_000)
  expect(last).toEqual({ to: WORKER.name, step: 'failed', line: `${DESKTOP.name} took ${SESSION.slice(0, 8)} over during the move, so it continues there.` })
  const askedAt = Date.now()
  await statusOn(laptop.socket)
  expect(Date.now() - askedAt).toBeLessThan(2000)
  expect((await relay.claims()).get(SESSION)).toBe(DESKTOP.id)
  expect((await claimOn(laptop.socket)).machine).toBe(DESKTOP.name)
}, 60_000)
