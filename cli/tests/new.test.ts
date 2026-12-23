import { expect } from 'bun:test'
import { test } from './test.ts'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openDatabase } from '../src/capture.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, cmodServeOf, holdClones, programRun, killMachine, LAPTOP, logOf, machineFor, runsOn, serveOn, spawnForTest, startedOn, tripOn, withCmod, WORKER, workerOn } from './program.ts'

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

test('anyhost new --agent-type runs the session as that agent, on another machine and on this one', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const plans = join(tripOn(laptop), 'plans')
  const startsOn = (folder: string): readonly string[] => logOf(folder, 'cmod.log').filter((line) => line.startsWith('sessions start'))

  const there = await anyhostOn(laptop.env, ['new', WORKER.name, plans, 'Book the train', '--agent-type', 'planner'])
  const here = await anyhostOn(laptop.env, ['new', LAPTOP.name, plans, 'Book the hotel', '--agent-type', 'planner'])

  expect([there.code, here.code]).toEqual([0, 0])
  expect(startsOn(worker.folder)).toEqual([expect.stringMatching(/^sessions start Book the train --agent-type planner --cwd /)])
  expect(startsOn(laptop.folder)).toEqual([expect.stringMatching(/^sessions start Book the hotel --agent-type planner --cwd /)])
}, 60_000)

test('two starts on a worker that still clones the repository each run once in the whole checkout, an app told its session starts by itself and anyhost new waiting', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  const clones = holdClones(worker)
  const cmod = cmodServeOf(laptop)
  await serveOn({ ...withCmod(laptop.env), ANYHOST_START_ANSWER_MS: '2000' })
  await cmod.provides('anyhost/Machines')
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)
  const plans = join(checkout, 'plans')
  const origin = new TextDecoder().decode(Bun.spawnSync(['git', '-C', checkout, 'config', '--get', 'remote.origin.url']).stdout).trim()
  cmod.keys.set(plans, { repository: 'example.com/ada/trip', repositoryUrl: origin, root: checkout })
  const place = join(worker.env['HOME'] ?? '', 'trip')

  const run = programRun(laptop.env, 'new', WORKER.name, plans, 'Book the hotel')
  const waiting = spawnForTest(run.argv, { env: run.env, stdout: 'pipe', stderr: 'pipe' })
  await until(() => clones.cloned().length > 0, 'the worker cloning', 30_000)
  const told = await cmod.call('anyhost/Machines', 'start', WORKER.id, plans, 'Book the train').then(() => 'started', (error: unknown) => (error as Error).message)

  expect(told).toMatch(new RegExp(`${WORKER.name} is still getting trip ready\\. Session [0-9a-f]{8} starts there by itself once it is, so do not start it again\\. If it is not listed in 30 minutes, its start failed\\.$`))
  expect(waiting.exitCode).toBe(null)
  expect(runsOn(worker.folder)).toEqual([])
  expect(existsSync(place)).toBe(false)

  clones.release()
  expect(await waiting.exited).toBe(0)
  await until(() => runsOn(worker.folder).length === 2, 'both sessions running', 30_000)
  const runs = runsOn(worker.folder)
  expect(runs.map(({ command }) => command.replace(/^.* /, '')).toSorted()).toEqual(['hotel', 'train'])
  expect(runs.some(({ session }) => session.startsWith(/Session (\w+)/.exec(told)?.[1] ?? '-'))).toBe(true)
  expect(runs.map(({ cwd }) => realpathSync(cwd))).toEqual([realpathSync(join(place, 'plans')), realpathSync(join(place, 'plans'))])
  expect(readFileSync(join(place, 'plans', 'route.md'), 'utf8')).toBe('Lisbon, then Porto\n')
  expect(clones.cloned()).toHaveLength(1)
}, 90_000)

test('two starts at once on a worker whose deleted checkout still lists sessions, one of them now in the home folder, share one clone beside the real checkout', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await machineFor(relay, WORKER)
  const home = worker.env['HOME'] ?? ''
  const blog = join(home, 'code', 'blog')
  const deleted = join(home, 'elsewhere', 'trip')
  Bun.spawnSync(['git', 'init', '-q', blog])
  const db = openDatabase(join(worker.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  for (const [cwd, repo] of [[blog, 'example.com/ada/blog'], [deleted, 'example.com/ada/trip'], [home, 'example.com/ada/trip']] as const) {
    const session = crypto.randomUUID()
    const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
    mkdirSync(dirname(transcript), { recursive: true })
    writeFileSync(transcript, `${JSON.stringify({ type: 'user', cwd, sessionId: session, message: { role: 'user', content: 'Ship it' } })}\n`)
    db.query("insert into sessions (id, tool, cwd, repo, repo_url, repo_folder, last_activity) values (?, 'claude', ?, ?, ?, '', ?)").run(session, cwd, repo, `git@${repo}.git`, new Date().toISOString())
  }
  db.close()
  const clones = holdClones(worker)
  const [here, there] = [cmodServeOf(laptop), cmodServeOf(worker)]
  there.keys.set(blog, { repository: 'example.com/ada/blog', root: blog })
  await serveOn(withCmod(laptop.env))
  await serveOn(withCmod(worker.env))
  await until(() => relay.isConnected(LAPTOP.id) && relay.isConnected(WORKER.id), 'both machines connecting')
  const checkout = tripOn(laptop)
  const origin = new TextDecoder().decode(Bun.spawnSync(['git', '-C', checkout, 'config', '--get', 'remote.origin.url']).stdout).trim()
  here.keys.set(checkout, { repository: 'example.com/ada/trip', repositoryUrl: origin, root: checkout })
  there.remembered.set(deleted, { repository: 'example.com/ada/trip', repositoryUrl: origin, root: deleted })

  const starts = ['Book the hotel', 'Book the train'].map((prompt) => {
    const run = programRun(laptop.env, 'new', WORKER.name, checkout, prompt)
    return spawnForTest(run.argv, { env: run.env, stdout: 'pipe', stderr: 'pipe' })
  })
  await until(() => clones.cloned().length > 0, 'the worker cloning', 30_000)
  clones.release()

  expect(await Promise.all(starts.map((start) => start.exited))).toEqual([0, 0])
  const place = join(home, 'code', 'trip')
  expect(runsOn(worker.folder).map(({ cwd }) => realpathSync(cwd))).toEqual([realpathSync(place), realpathSync(place)])
  expect(clones.cloned()).toHaveLength(1)
  expect(existsSync(deleted)).toBe(false)
}, 90_000)
