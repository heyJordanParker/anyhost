import { expect } from 'bun:test'
import { test } from './test.ts'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { indexKeyOf } from '../src/sessions.ts'
import { claimOn, cmodServeOf, holdClones, hookOn, isIndexed, isUploaded, LAPTOP, logOf, machineFor, OTHER_SESSION, postTo, programRun, roots, runningOn, runsOn, serveOn, SESSION, spawnForTest, stepsOf, temporaryFolder, stopsOf, uploadsOf, withCmod, WORKER, workerOn } from './program.ts'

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

test('a session that started since the last upload moves once its first turn ends, and the worker runs it with what was said in it', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 900 })
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const [home, workerHome] = [laptop.env['HOME'] ?? '', worker.env['HOME'] ?? '']
  const transcriptIn = (folder: string): string => join(folder, '.claude', 'projects', join(folder, 'work').replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(join(home, 'work'), { recursive: true })
  mkdirSync(dirname(transcriptIn(home)), { recursive: true })
  writeFileSync(transcriptIn(home), `{"type":"user","cwd":"${join(home, 'work')}","sessionId":"${SESSION}","message":{"role":"user","content":"Book the hotel"}}\n`)
  const claude = spawnForTest(['sleep', '600'])
  const status = (value: string): void => writeFileSync(join(home, '.claude', 'sessions', `${claude.pid}.json`), JSON.stringify({ pid: claude.pid, sessionId: SESSION, kind: 'interactive', cwd: join(home, 'work'), status: value, statusUpdatedAt: Date.now() }))
  status('busy')
  await hookOn(laptop.socket, 'started', join(home, 'work'))
  const holder = (await relay.claims()).get(SESSION)
  await until(() => isIndexed(relay, LAPTOP, SESSION), "the laptop's index listing the session", 15_000)
  await relay.objects.delete(indexKeyOf(LAPTOP.id))

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  await until(() => /waits for|could not place/.test(worker.logged()), 'the worker answering the move while the turn runs')
  status('idle')
  await hookOn(laptop.socket, 'turnEnd', join(home, 'work'))
  const { last } = await stepsOf(laptop.socket)

  expect(holder).toBeUndefined()
  expect(last.line).toMatch(/restored .* and runs it\.$/)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
  expect(readFileSync(transcriptIn(workerHome), 'utf8')).toContain('Book the hotel')
}, 60_000)

test('a move of a session whose first frame R2 lost uploads its files whole again, and the worker restores every byte', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  writeFileSync(laptop.transcript, `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Book the train"}}\n`, { flag: 'a' })
  await until(() => isUploaded(relay, SESSION, 'Book the train'), 'the second line uploading', 15_000)
  const [first] = await relay.hot(SESSION)
  await relay.objects.delete(first?.key ?? '')
  const worker = await workerOn(relay)

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  const { last } = await stepsOf(laptop.socket)

  expect(last.step).toBe('moved')
  expect(await relay.hot(SESSION)).toEqual([])
  const workerHome = worker.env['HOME'] ?? ''
  const workerCwd = join(workerHome, 'work')
  const restored = readFileSync(join(workerHome, '.claude', 'projects', workerCwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`), 'utf8')
  expect(restored).toBe(readFileSync(laptop.transcript, 'utf8').replaceAll(laptop.env['HOME'] ?? '', workerHome))
  expect(readFileSync(join(workerCwd, 'notes.txt'), 'utf8')).toBe('the plan for the trip\n')
}, 60_000)

test('a move uploads its session while the backup is still at a large session, as after a restart', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  const linesOf = (session: string): string => `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${session}","message":{"role":"user","content":"${'Book the ferry. '.repeat(100_000)}"}}\n`
  const backup = Promise.withResolvers<void>()
  let isBackingUp = false
  relay.before = (op) => (op.op === 'commit' && op.frames.some(({ session }) => session === OTHER_SESSION) ? ((isBackingUp = true), backup.promise) : undefined)
  writeFileSync(join(dirname(laptop.transcript), `${OTHER_SESSION}.jsonl`), linesOf(OTHER_SESSION))
  await until(() => isBackingUp, 'the backup of the large session')
  writeFileSync(laptop.transcript, linesOf(SESSION), { flag: 'a' })

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  const { last } = await stepsOf(laptop.socket)
  const isStillBackingUp = !(await relay.claims()).has(OTHER_SESSION)
  backup.resolve()

  expect(last.step).toBe('moved')
  expect(isStillBackingUp).toBe(true)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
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
  const frames = uploadsOf(relay, SESSION)
  writeFileSync(laptop.transcript, `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"And the hotel"}}\n`, { flag: 'a' })
  await until(() => uploadsOf(relay, SESSION) > frames, 'the next line uploading', 15_000)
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

test("while a move fills a new checkout no folder is in its place, and a start there waits, then finds the moved session's commits and files", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], withCmod({}))
  const worker = await workerOn(relay)
  const clones = holdClones(worker)
  const origin = join(temporaryFolder(), 'work.git')
  const git = (...args: string[]): void => void Bun.spawnSync(['git', '-C', laptop.cwd, '-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args], { stderr: 'ignore' })
  git('init', '-q', '--bare', '-b', 'main', origin)
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', origin)
  git('add', '.')
  git('commit', '-q', '-m', 'Plan the trip')
  git('push', '-q', 'origin', 'main')
  writeFileSync(join(laptop.cwd, 'hotel.txt'), 'booked\n')
  git('add', '.')
  git('commit', '-q', '-m', 'Book the hotel')
  writeFileSync(join(laptop.cwd, 'train.txt'), 'not yet\n')
  cmodServeOf(laptop).keys.set(laptop.cwd, { repository: 'example.com/ada/work', repositoryUrl: origin, root: laptop.cwd })
  const place = join(worker.env['HOME'] ?? '', 'work')

  expect((await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })).status).toBe(200)
  await until(() => clones.cloned().length > 0, 'the worker cloning', 30_000)
  const run = programRun(laptop.env, 'new', WORKER.name, laptop.cwd, 'Pack')
  const started = spawnForTest(run.argv, { env: run.env, stdout: 'pipe', stderr: 'inherit' })
  await until(async () => (await relay.wanted()).size === 2, 'the start being wanted', 15_000)
  await Bun.sleep(2000)

  expect(existsSync(place)).toBe(false)
  expect(runsOn(worker.folder)).toEqual([])

  clones.release()
  expect(await started.exited).toBe(0)
  expect((await stepsOf(laptop.socket)).last.step).toBe('moved')
  expect(runsOn(worker.folder).map(({ cwd }) => realpathSync(cwd))).toEqual([realpathSync(place), realpathSync(place)])
  expect(readFileSync(join(place, 'hotel.txt'), 'utf8')).toBe('booked\n')
  expect(readFileSync(join(place, 'train.txt'), 'utf8')).toBe('not yet\n')
  expect(Bun.spawnSync(['git', '-C', place, 'log', '-1', '--format=%s']).stdout.toString().trim()).toBe('Book the hotel')
  expect(clones.cloned()).toHaveLength(1)
}, 90_000)
