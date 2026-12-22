import { expect } from 'bun:test'
import { test } from './test.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { cmodServeOf, DESKTOP, isUploaded, killMachine, OTHER_SESSION, LAPTOP, postTo, runningOn, runsOn, SESSION, stepsOf, WORKER, workerOn } from './program.ts'

const movesOn = async (machine: { readonly env: Record<string, string> }) => {
  const { provides, call } = cmodServeOf(machine)
  await provides('cmod/Move')
  return {
    move: (session: string, { id, name }: { readonly id: string; readonly name: string }) => call('cmod/Move', 'move', session, { id, name }),
    backup: (session: string) => call('cmod/Move', 'backup', session) as Promise<{ readonly takenAt: string } | null>,
  }
}

test("cmod/Move's move answers once the other machine runs the session, and never asks cmod to move it", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)

  expect(await (await movesOn(laptop)).move(SESSION, WORKER)).toBeNull()

  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
}, 60_000)

test("cmod/Move's move on a machine that holds no copy of the session moves it from its holder to a third, after its turn ends", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  const desktop = await workerOn(relay, undefined, DESKTOP)
  await laptop.status('busy')

  const asked = (await movesOn(desktop)).move(SESSION, WORKER)
  const { last } = await stepsOf(laptop.socket, new Set(['waiting']))
  expect(last.to).toBe(WORKER.name)
  expect(runsOn(worker.folder)).toEqual([])
  await laptop.status('idle')

  expect(await asked).toBeNull()
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
  expect(runsOn(desktop.folder)).toEqual([])
}, 60_000)

test("cmod/Move's move continues a session of a machine that is off from its last backup, whose time backup answers, with its uncommitted files", async () => {
  const relay = await memoryRelay()
  const before = Date.now()
  const laptop = await runningOn(relay)
  await until(() => isUploaded(relay, SESSION, 'Plan the trip'), 'the session uploading', 15_000)
  const worker = await workerOn(relay)
  const desktop = await workerOn(relay, undefined, DESKTOP)
  killMachine(laptop)
  await until(() => !relay.isConnected(LAPTOP.id), 'the laptop going off')
  const moves = await movesOn(desktop)

  const takenAt = Date.parse((await moves.backup(SESSION))?.takenAt ?? '')
  expect(takenAt).toBeGreaterThanOrEqual(before - 1000)
  expect(takenAt).toBeLessThanOrEqual(Date.now())
  expect(await moves.backup(OTHER_SESSION)).toBeNull()
  expect(await moves.move(SESSION, WORKER)).toBeNull()

  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
  const home = worker.env['HOME'] ?? ''
  const cwd = join(home, 'work')
  expect(readFileSync(join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`), 'utf8')).toContain('Plan the trip')
}, 60_000)

test('a session moves to this machine once its holder goes off while the move waits for its turn to end', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await until(() => isUploaded(relay, SESSION, 'Plan the trip'), 'the session uploading', 15_000)
  const worker = await workerOn(relay)
  await laptop.status('busy')
  let refusals = 0
  relay.before = (op) => (op.op === 'claim' && op.if?.gone === true ? void (refusals += 1) : undefined)

  const asked = (await movesOn(worker)).move(SESSION, WORKER)
  await stepsOf(laptop.socket, new Set(['waiting']))
  await until(() => refusals > 0, 'the worker asking for the session')
  await Bun.sleep(1000)
  expect(runsOn(worker.folder)).toEqual([])
  killMachine(laptop)

  expect(await asked).toBeNull()
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
}, 60_000)

test("cmod/Move's move says why a session does not move, and backup throws while the relay cannot be read", async () => {
  const relay = await memoryRelay()
  await runningOn(relay)
  const worker = await workerOn(relay)
  const moves = await movesOn(worker)

  await expect(moves.move(SESSION, LAPTOP)).rejects.toThrow(`The session runs on ${LAPTOP.name} already.`)
  relay.before = (op) => (op.op === 'hot' ? void relay.disconnect(WORKER.id) : undefined)
  await expect(moves.backup(SESSION)).rejects.toThrow('did not answer when this session was last backed up')
  await expect(moves.backup(SESSION)).rejects.toThrow('503')
}, 60_000)

test('Keep it here on the machine that asked for a move leaves the session with its holder', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  await laptop.status('busy')

  const asked = (await movesOn(worker)).move(SESSION, WORKER)
  asked.catch(() => undefined)
  await stepsOf(laptop.socket, new Set(['waiting']))
  expect((await postTo(worker.socket, '/move/keep', { session: SESSION })).status).toBe(200)

  await expect(asked).rejects.toThrow(`so it stays on ${LAPTOP.name}.`)
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  expect(laptop.claude.exitCode).toBeNull()
}, 60_000)
