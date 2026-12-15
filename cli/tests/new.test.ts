import { expect } from 'bun:test'
import { test } from './test.ts'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, cmodServeOf, programRun, killMachine, LAPTOP, logOf, machineFor, runsOn, serveOn, spawnForTest, startedOn, tripOn, withCmod, WORKER, workerOn } from './program.ts'

test('anyhost new starts a session on the worker in a terminal of herdr-core in its clone of the same repository, as the machine the session wants', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  const cmod = cmodServeOf(laptop)
  await serveOn(withCmod(laptop.env))
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)
  const origin = new TextDecoder().decode(Bun.spawnSync(['git', '-C', checkout, 'config', '--get', 'remote.origin.url']).stdout).trim()
  cmod.keys.set(join(checkout, 'plans'), { repository: 'example.com/ada/trip', repositoryUrl: origin, root: checkout })

  const { code, out } = await anyhostOn(laptop.env, ['new', WORKER.name, join(checkout, 'plans')])

  const [run, ...more] = runsOn(worker.folder)
  expect(more).toEqual([])
  expect(code).toBe(0)
  expect(out).toBe(`${WORKER.name} started ${run?.session.slice(0, 8)} in a terminal of herdr-core there.\n`)
  expect(run?.command).toBe(`claude --session-id ${run?.session}`)
  expect((await relay.claims()).get(run?.session ?? '')).toBe(WORKER.id)
  const workerCwd = join(worker.env['HOME'] ?? '', 'trip', 'plans')
  expect(readFileSync(join(workerCwd, 'route.md'), 'utf8')).toBe('Lisbon, then Porto\n')
  expect(realpathSync(run?.cwd ?? '')).toBe(realpathSync(workerCwd))
}, 60_000)

test('anyhost new to a worker whose program ends after it took the start ends with the reason once the relay counts it gone', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay, (folder) => writeFileSync(join(folder, 'hang'), '60'))
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)

  const started = spawnForTest(programRun(laptop.env, 'new', WORKER.name, join(checkout, 'plans')).argv, { env: programRun(laptop.env, 'new', WORKER.name, join(checkout, 'plans')).env, stdout: 'pipe', stderr: 'pipe' })
  await until(() => startedOn(worker) !== '', 'the worker starting the session', 30_000)
  killMachine(worker)
  const endedAt = Date.now()
  const [code, err] = await Promise.all([started.exited, new Response(started.stderr).text()])

  expect(Date.now() - endedAt).toBeLessThan(25_000)
  expect(code).toBe(1)
  expect(err.trim()).toBe(`${WORKER.name} went offline before it answered. anyhost list shows whether a session started there.`)
}, 60_000)

test('anyhost new whose laptop sleeps as the worker marks the start done prints the session once it wakes and exits 0, with one session started there', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)
  let release = (): void => undefined
  const held = new Promise<void>((resolve) => (release = resolve))
  relay.before = (op) => (op.op === 'want' && op.device === '' && op.if?.wanted === WORKER.id ? held : undefined)

  const started = spawnForTest(programRun(laptop.env, 'new', WORKER.name, join(checkout, 'plans')).argv, { env: programRun(laptop.env, 'new', WORKER.name, join(checkout, 'plans')).env, stdout: 'pipe', stderr: 'pipe' })
  await until(() => startedOn(worker) !== '', 'the worker starting the session', 30_000)
  const wake = relay.silence(LAPTOP.id)
  release()
  await Bun.sleep(12_000)
  await wake()
  const [code, out] = await Promise.all([started.exited, new Response(started.stdout).text()])

  expect(out).toBe(`${WORKER.name} started ${startedOn(worker).slice(0, 8)} in a terminal of herdr-core there.\n`)
  expect(code).toBe(0)
  expect(runsOn(worker.folder)).toHaveLength(1)
}, 90_000)

test('anyhost new run by an agent starts the session as its task, so it lists under that agent and never as a session of your own', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)
  const agent = '11111111-2222-3333-4444-555555555555'

  const { code } = await anyhostOn({ ...laptop.env, CLAUDE_CODE_SESSION_ID: agent }, ['new', WORKER.name, join(checkout, 'plans'), 'Book the train'])

  const [run] = runsOn(worker.folder)
  expect(code).toBe(0)
  expect(logOf(worker.folder, 'cmod.log').filter((line) => line.startsWith('sessions start'))).toEqual([`sessions start Book the train --parent ${agent} --cwd ${run?.cwd} --id ${run?.session}`])
}, 60_000)
