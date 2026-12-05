import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, configOf, hookOn, isIndexed, killMachine, LAPTOP, logOf, machineFor, postTo, roots, runningOn, runsOn, script, serveOn, SESSION, terminalOn, tripOn, trust, trustedIn, WORKER, workerOn } from './program.ts'

test('an open of a session a terminal here runs answers that terminal and starts nothing', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  terminalOn(laptop, 'opened-before')

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })

  expect(opened.body).toMatchObject({ session: SESSION, terminal: 'opened-before' })
  expect(runsOn(laptop.folder)).toEqual([])
}, 60_000)

test("an open runs Claude Code itself in the session's terminal, resumed in the folder it last ran in, which Claude Code then trusts, with no anyhost process in between", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect(opened.status).toBe(200)
  expect(runsOn(laptop.folder).map(({ cwd, command }) => ({ cwd, command: command.split(' ').slice(-3).join(' ') }))).toEqual([{ cwd: laptop.cwd, command: `claude --resume ${SESSION}` }])
  expect(runsOn(laptop.folder)[0]?.command).not.toContain(' run ')
  expect(trustedIn(laptop)).toEqual([realpathSync(laptop.cwd)])
}, 60_000)

test("an open of a sleeping session whose folder Claude Code trusts already answers within 2 s while another program holds Claude Code's config lock, and leaves the lock and the config as they were", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.claude.kill('SIGKILL')
  await laptop.claude.exited
  trust(laptop, laptop.cwd)
  const config = readFileSync(configOf(laptop), 'utf8')
  const lock = `${configOf(laptop)}.lock`
  mkdirSync(lock)

  const askedAt = Date.now()
  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })
  const tookMs = Date.now() - askedAt

  expect(opened.status).toBe(200)
  expect(tookMs).toBeLessThan(2000)
  expect(statSync(lock).isDirectory()).toBe(true)
  expect(readFileSync(configOf(laptop), 'utf8')).toBe(config)
  expect(runsOn(laptop.folder).map(({ cwd }) => cwd)).toEqual([laptop.cwd])
}, 60_000)

test('a session working in another terminal, as in tmux, moves into one terminal of herdr-core only once its turn and its background commands ended, however many opens ask for it meanwhile', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.status('busy')

  const opens = [postTo(laptop.socket, '/agents/open', { session: SESSION }), postTo(laptop.socket, '/agents/open', { session: SESSION.slice(0, 8) })]
  await Bun.sleep(1500)
  const whileWorking = { stopped: laptop.claude.signalCode, terminals: runsOn(laptop.folder).length }
  laptop.status('shell')
  await Bun.sleep(1500)
  const whileItsCommandRuns = { stopped: laptop.claude.signalCode, terminals: runsOn(laptop.folder).length }
  laptop.status('idle')
  const [first, second] = await Promise.all(opens)

  expect(whileWorking).toEqual({ stopped: null, terminals: 0 })
  expect(whileItsCommandRuns).toEqual({ stopped: null, terminals: 0 })
  expect([first?.status, second?.status]).toEqual([200, 200])
  expect(second?.body['terminal']).toBe(first?.body['terminal'])
  expect(laptop.claude.signalCode).toBe('SIGTERM')
  expect(runsOn(laptop.folder).map(({ session }) => session)).toEqual([SESSION])
}, 60_000)

test("an open of a session whose transcript is on this machine resumes it in the folder it last worked in, with no row of it in anyhost.db and nothing of it in R2", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 3600 })
  await serveOn(worker.env)
  await until(() => relay.isConnected(WORKER.id), 'the machine connecting')
  const cwd = join(worker.env['HOME'] ?? '', 'plans')
  mkdirSync(cwd, { recursive: true })
  const transcript = join(worker.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(join(transcript, '..'), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`)

  const opened = await postTo(worker.socket, '/agents/open', { session: SESSION })

  expect(opened.status).toBe(200)
  expect(runsOn(worker.folder).map(({ cwd: folder, session }) => ({ folder, session }))).toEqual([{ folder: cwd, session: SESSION }])
  expect(await relay.keys(`journals/${SESSION}/`)).toEqual([])
}, 60_000)

const herdrAppOn = (folder: string): void => void
  script(join(folder, 'bin', 'herdr-app'), `#!/bin/sh\ncase "$1" in\n  ls) printf '{"spaces":[{"tabs":[{"terminals":[{"terminal":"t0","pane":"p0"},{"terminal":"t1","pane":"p1"},{"terminal":"t2","pane":"p2"},{"terminal":"t3","pane":"p3"},{"terminal":"t4","pane":"p4"}]}]}]}' ;;\nesac\n`)

const placedOn = (folder: string): Map<string, string> =>
  new Map(logOf(folder, 'labels.log').flatMap((line) => {
    const space = /herdr\.space=(\S+)/.exec(line)?.[1]
    const tab = /herdr\.tab=(\S+)/.exec(line)?.[1]
    return space === undefined || tab === undefined ? [] : [[tab, space] as const]
  }))

test('each worktree of a repository shows its sessions in a Herdr space of its own, keyed by its root folder, while sessions outside git and in a temporary folder keep their one space each, and an open alone places none', async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 3600 })
  herdrAppOn(worker.folder)
  await serveOn(worker.env)
  await until(() => relay.isConnected(WORKER.id), 'the machine connecting')
  const home = worker.env['HOME'] ?? ''
  const main = join(home, 'app')
  const fix = join(home, 'app-fix')
  const git = (...args: string[]): void => void Bun.spawnSync(['git', '-c', 'user.name=Me', '-c', 'user.email=me@example.com', ...args], { stdout: 'ignore', stderr: 'ignore' })
  mkdirSync(join(main, 'src'), { recursive: true })
  git('-C', main, 'init', '--initial-branch', 'main')
  git('-C', main, 'remote', 'add', 'origin', 'git@github.com:me/app.git')
  git('-C', main, 'commit', '--allow-empty', '-m', 'Start')
  git('-C', main, 'worktree', 'add', '-b', 'fix', fix)
  const sessions = [
    { id: '11111111-1111-4111-8111-111111111111', cwd: join(main, 'src') },
    { id: '22222222-2222-4222-8222-222222222222', cwd: main },
    { id: '33333333-3333-4333-8333-333333333333', cwd: fix },
    { id: '44444444-4444-4444-8444-444444444444', cwd: join(home, 'notes') },
    { id: '55555555-5555-4555-8555-555555555555', cwd: join(worker.folder, 'tmp', `claude-${process.getuid?.() ?? 0}`, 'scratch') },
  ]
  for (const { id, cwd } of sessions) {
    mkdirSync(cwd, { recursive: true })
    const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`)
    mkdirSync(join(transcript, '..'), { recursive: true })
    writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${id}","message":{"role":"user","content":"Plan the trip"}}\n`)
  }

  for (const { id } of sessions) expect((await postTo(worker.socket, '/agents/open', { session: id })).status).toBe(200)
  const placedByOpen = placedOn(worker.folder)
  for (const { id } of sessions) expect((await postTo(worker.socket, '/agents/show', { session: id })).status).toBe(200)

  const keyOf = (checkout: string): string => `anyhost-w-${new Bun.CryptoHasher('sha256').update(checkout).digest('hex').slice(0, 12)}`
  expect(placedByOpen).toEqual(new Map())
  expect(sessions.map(({ id }) => placedOn(worker.folder).get(id.slice(0, 8)))).toEqual([keyOf(main), keyOf(main), keyOf(fix), 'anyhost-none', 'anyhost-temporary'])
}, 60_000)

test("a sleeping session whose row in anyhost.db names its worktree shows in that worktree's space, as git names it", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  herdrAppOn(laptop.folder)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the machine connecting')
  const checkout = tripOn(laptop)
  const fix = `${checkout}-fix`
  Bun.spawnSync(['git', '-C', checkout, 'worktree', 'add', '-b', 'fix', fix], { stdout: 'ignore', stderr: 'ignore' })
  const cwd = join(fix, 'plans')
  const transcript = join(laptop.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(join(transcript, '..'), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`)
  await hookOn(laptop.socket, 'started', cwd)
  await until(() => isIndexed(relay, LAPTOP, SESSION), "the machine's index listing the session")

  expect((await postTo(laptop.socket, '/agents/show', { session: SESSION })).status).toBe(200)

  expect(placedOn(laptop.folder)).toEqual(new Map([[SESSION.slice(0, 8), `anyhost-w-${new Bun.CryptoHasher('sha256').update(fix).digest('hex').slice(0, 12)}`]]))
}, 60_000)

test('an open continues a session here from R2 while the machine that ran it is gone, and answers its terminal', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  killMachine(laptop)
  type Machines = { readonly machines: readonly { readonly id: string; readonly connected: boolean }[] }
  const isLaptopGone = async (): Promise<boolean> => !((await (await fetch('http://localhost/machines', { unix: worker.socket })).json()) as Machines).machines.some(({ id, connected }) => id === LAPTOP.id && connected)
  await until(isLaptopGone, 'the Pool counting the laptop gone', 60_000)

  const opened = await postTo(worker.socket, '/agents/open', { session: SESSION.slice(0, 8) })
  const again = await postTo(worker.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect([opened.status, opened.body['message']]).toEqual([200, undefined])
  expect([opened.body['session'], opened.body['machine'], typeof opened.body['terminal']]).toEqual([SESSION, WORKER.name, 'string'])
  expect(again.body).toEqual(opened.body)
  expect(runsOn(worker.folder).map(({ session, command }) => ({ session, command: command.split(' ').slice(-3).join(' ') }))).toEqual([{ session: SESSION, command: `claude --resume ${SESSION}` }])
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
}, 90_000)

test('an open of a session a connected machine runs, as a click on a list read before that machine connected again asks, takes nothing and leaves its copy running there', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)

  const opened = await postTo(worker.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect(opened.status).toBe(400)
  expect(opened.body['message']).toBe(`${LAPTOP.name} runs ${SESSION.slice(0, 8)} and is connected, so ${SESSION.slice(0, 8)} opens there and not on ${WORKER.name}.`)
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  expect(runsOn(worker.folder)).toEqual([])
  expect(laptop.claude.exitCode).toBeNull()
}, 60_000)

test("anyhost open with a session's first 8 characters continues a session another machine's index lists and no machine claims, as the one-time import leaves one", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  killMachine(laptop)
  await relay.connect(LAPTOP, roots(laptop.env['HOME'] ?? '')).runOne({ op: 'forget', session: SESSION })
  const worker = await workerOn(relay)
  const claimedBefore = (await relay.claims()).has(SESSION)

  const opened = await anyhostOn(worker.env, ['open', SESSION.slice(0, 8)])

  expect(claimedBefore).toBe(false)
  expect(opened).toMatchObject({ code: 0, err: '' })
  expect(opened.out).toStartWith(`${SESSION.slice(0, 8)} runs on ${WORKER.name} in terminal `)
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
}, 90_000)

test("a short id two listed sessions' ids begin with names neither, and asks for more of the id", async () => {
  const relay = await memoryRelay()
  const listed = (id: string): object => ({ id, tool: 'claude', title: '', firstPrompt: 'Plan the trip', cwd: '/home/laptop/work', repo: '', repoFolder: '', entrypoint: 'cli', lastActivity: '2026-11-15T09:00:00.000Z', size: 120, deleted: false })
  const index = [listed('abcd1234-0000-4000-8000-000000000001'), listed('abcd1234-0000-4000-8000-000000000002')]
  await relay.connect(LAPTOP, roots('/home/laptop')).runOne({ op: 'put', key: `sessions/${LAPTOP.id}/index.json`, bytes: new TextEncoder().encode(JSON.stringify(index)) })
  const worker = await workerOn(relay)

  const opened = await anyhostOn(worker.env, ['open', 'abcd'])

  expect(opened.code).toBe(1)
  expect(opened.err).toContain("2 sessions' ids begin with abcd. Give more of it.")
  expect(runsOn(worker.folder)).toEqual([])
}, 60_000)

test("a session this machine holds wakes here while the relay answers nothing, as after a reboot before it connects", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  relay.stalled = true

  const opened = await Promise.race([postTo(laptop.socket, '/agents/open', { session: SESSION }), Bun.sleep(8000).then(() => 'still waiting')])

  expect(opened).toMatchObject({ status: 200, body: { session: SESSION } })
  expect(runsOn(laptop.folder).map(({ cwd }) => cwd)).toEqual([laptop.cwd])
}, 60_000)

test('an archived session this machine holds wakes here while the relay answers nothing, as after a reboot before it connects', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await postTo(laptop.socket, '/agents/archive', { session: SESSION, archived: true })
  relay.stalled = true

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })

  expect(opened).toMatchObject({ status: 200, body: { session: SESSION } })
  expect(runsOn(laptop.folder).map(({ cwd }) => cwd)).toEqual([laptop.cwd])
}, 30_000)

test('an open of an archived session, as an agent or anyhost open asks, restores it, so the backup pass leaves its new terminal running', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const stateNow = async (): Promise<string | undefined> => ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; state: string }[] }).agents.find(({ id }) => id === SESSION)?.state
  await until(async () => (await stateNow()) !== undefined, 'the laptop listing the session')
  await postTo(laptop.socket, '/agents/archive', { session: SESSION, archived: true })
  await until(async () => (await stateNow()) === 'archived', 'the laptop listing the session archived')
  const read = async (after: string): Promise<{ readonly version: string; readonly agents: readonly { readonly id: string; readonly state: string }[] }> =>
    (await (await fetch(`http://localhost/agents${after === '' ? '' : `?after=${encodeURIComponent(after)}`}`, { unix: laptop.socket })).json()) as { version: string; agents: { id: string; state: string }[] }
  const before = await read('')

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })
  let held = { version: before.version, state: 'archived' }
  while (held.state === 'archived') {
    const patch = await read(held.version)
    held = { version: patch.version, state: patch.agents.find(({ id }) => id === SESSION)?.state ?? held.state }
  }

  expect({ status: opened.status, state: held.state }).toEqual({ status: 200, state: 'inbox' })
}, 60_000)
