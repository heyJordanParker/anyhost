import { expect } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openDatabase } from '../src/capture.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, cmodServeOf, hookOn, idsUntil, isUploaded, LAPTOP, loggedIn, logOf, machineFor, OTHER_SESSION, postTo, runningOn, script, serveOn, SESSION, watchList, watchMachines, whenUploaded, withCmod, WORKER, workerOn, type ListedAgent, type ListedMachine } from './program.ts'

const THIRD_SESSION = '33333333-4444-5555-6666-777777777777'

const firstPassRead = (lists: () => string[]): Promise<void> => until(() => lists().some((line) => line.includes('--every-project')), "the first backup pass's read of every session cmod lists here")

test("the backup pass asks only this machine's cmod which sessions ended, so no other machine hears from it", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], { ANYHOST_BACKUP_MS: '3600000', ANYHOST_STOP_MS: '120000' })
  const lists = (): string[] => logOf(laptop.folder, 'lists.log')

  await firstPassRead(lists)

  const asked = `sessions list --every-project --device ${laptop.env['ANYHOST_DEVICE_ID']}`
  expect(lists().filter((line) => line.includes('--every-project') && line !== `${asked} --json` && line !== `${asked} --since 1h --json`)).toEqual([])
  expect(lists()).toContain(`${asked} --json`)
}, 60_000)

test("while anyhost cannot hear cmod, a hook that changes no running session only asks this machine's cmod which sessions run, so an idle machine sends nothing to the others", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], { ANYHOST_BACKUP_MS: '3600000', ANYHOST_STOP_MS: '120000', CMOD_MOD: '' })
  const lists = (): string[] => logOf(laptop.folder, 'lists.log')
  const hookRead = async (): Promise<void> => {
    await hookOn(laptop.socket, 'turnEnd', laptop.cwd)
    await anyhostOn(laptop.env, ['list', '--json', '--brief'])
  }
  await firstPassRead(lists)
  await hookRead()
  const before = lists()

  for (let hook = 0; hook < 3; hook++) await hookRead()

  const after = lists().slice(before.length)
  expect(after.length).toBeGreaterThanOrEqual(3)
  expect(new Set(after)).toEqual(new Set([`sessions list --running --device ${laptop.env['ANYHOST_DEVICE_ID']} --json`]))
}, 60_000)

test("a session whose status changes only reads which sessions run, and reads the sessions cmod ended once one stops running", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], { ANYHOST_BACKUP_MS: '3600000', ANYHOST_STOP_MS: '120000' })
  const lists = (): string[] => logOf(laptop.folder, 'lists.log')
  const listed = async (): Promise<string | undefined> => (JSON.parse((await anyhostOn(laptop.env, ['list', '--json', '--brief'])).out) as { agents: { id: string; status: string }[] }).agents.find(({ id }) => id === SESSION)?.status
  await firstPassRead(lists)
  await laptop.status('busy')
  await listed()
  const before = lists()

  for (const status of ['idle', 'busy', 'idle'] as const) await laptop.status(status)
  const status = await listed()

  expect(status).toBe('idle')
  expect(lists().slice(before.length).filter((line) => !line.startsWith('sessions list --running'))).toEqual([])
}, 60_000)

test("another machine's status, its pin and its going offline reach this machine's list as they happen, with no read of the relay on a timer", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await machineFor(relay, WORKER)
  await serveOn({ ...worker.env, ANYHOST_RESYNC_MS: '3600000' })
  const listed = (isDone: (agent: ListedAgent | undefined) => boolean): Promise<void> => watchList(worker.socket, (agents) => isDone(agents.find(({ id }) => id === SESSION)))
  const isLaptopConnected = (machines: readonly ListedMachine[]): boolean | undefined => machines.find(({ id }) => id === LAPTOP.id)?.connected

  await laptop.status('busy')
  await listed((agent) => agent?.status === 'working')
  await anyhostOn(laptop.env, ['pin', SESSION])
  await listed((agent) => agent !== undefined && agent.pinned !== '')
  await watchMachines(worker.socket, (machines) => isLaptopConnected(machines) === true)
  laptop.child.kill()
  await watchMachines(worker.socket, (machines) => isLaptopConnected(machines) === false)
}, 60_000)

test("one anyhost list carries this machine, every machine, and the status another machine reports for its session once that machine answered, so the sidebar reads all three in one call", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  await laptop.status('busy')

  type Listed = { here: string; machines: { id: string; connected: boolean; herdr: string | null }[]; agents: { id: string; status: string }[] }
  const listed = async (): Promise<Listed> => JSON.parse((await anyhostOn(worker.env, ['list', '--json', '--brief'])).out) as Listed
  await until(async () => (await listed()).agents.find(({ id }) => id === SESSION)?.status === 'working', "the laptop's status reaching the worker")
  const { here, machines, agents } = await listed()

  expect(here).toBe(WORKER.id)
  expect(machines.map(({ id, connected, herdr }) => ({ id, connected, herdr })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([LAPTOP, WORKER].map(({ id }) => ({ id, connected: true, herdr: null })).sort((a, b) => a.id.localeCompare(b.id)))
  expect(agents.find(({ id }) => id === SESSION)?.status).toBe('working')
}, 60_000)

test('an agent whose turn ended while its background tasks run lists as idle with its tasks running, and never as working', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  type Listed = { agents: { id: string; status: string; background: boolean; state: string }[] }
  const agent = async () => (JSON.parse((await anyhostOn(laptop.env, ['list', '--json'])).out) as Listed).agents.find(({ id }) => id === SESSION)
  await laptop.status('busy')
  const working = await agent()

  await laptop.status('shell')
  const tasks = await agent()

  expect([working?.status, working?.background]).toEqual(['working', false])
  expect([tasks?.status, tasks?.background]).toEqual(['idle', true])
  expect(tasks?.state).not.toBe('working')
}, 60_000)

test("the sidebar's list names a task's parent from its first moment, before its transcript records it, and the terminal cmod runs it in", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  type Listed = { agents: { id: string; parent: string; runner: string }[] }
  const agent = async () => (JSON.parse((await anyhostOn(laptop.env, ['list', '--json', '--brief'])).out) as Listed).agents.find(({ id }) => id === SESSION)

  writeFileSync(join(laptop.folder, 'cmod.parents'), `${SESSION} ${OTHER_SESSION}\n`)
  writeFileSync(join(laptop.folder, 'cmod.runners'), `${SESSION} t2n5\n`)
  await laptop.status('busy')

  expect(await agent()).toMatchObject({ parent: OTHER_SESSION, runner: 't2n5' })
}, 60_000)

test("a task keeps the parent cmod names for it once it stops running, so it stays under its agent", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const parentOf = (agents: readonly ListedAgent[]): string | undefined => agents.find(({ id }) => id === SESSION)?.parent
  writeFileSync(join(laptop.folder, 'cmod.parents'), `${SESSION} ${OTHER_SESSION}\n`)
  await laptop.status('busy')
  await watchList(laptop.socket, (agents) => parentOf(agents) === OTHER_SESSION)

  laptop.claude.kill('SIGKILL')
  await laptop.claude.exited
  await hookOn(laptop.socket, 'ended', laptop.cwd)
  await watchList(laptop.socket, (agents) => agents.find(({ id }) => id === SESSION)?.status === '')

  expect(parentOf(JSON.parse((await anyhostOn(laptop.env, ['list', '--json'])).out).agents)).toBe(OTHER_SESSION)
}, 60_000)

test('a running session whose parent cmod removed lists with none, so it gets a row of its own', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const parentOf = (agents: readonly ListedAgent[]): string | undefined => agents.find(({ id }) => id === SESSION)?.parent
  writeFileSync(join(laptop.folder, 'cmod.parents'), `${SESSION} ${OTHER_SESSION}\n`)
  await laptop.status('busy')
  await watchList(laptop.socket, (agents) => parentOf(agents) === OTHER_SESSION)

  writeFileSync(join(laptop.folder, 'cmod.parents'), '')
  await laptop.status('idle')

  await watchList(laptop.socket, (agents) => parentOf(agents) === '')
}, 60_000)

const forkFile = (folder: string, session: string, source: string, cwd: string): void =>
  writeFileSync(join(folder, `${session}.jsonl`), `{"type":"user","cwd":"${cwd}","sessionId":"${session}","forkedFrom":{"sessionId":"${source}","messageUuid":"${crypto.randomUUID()}"},"message":{"role":"user","content":"Answer the review"}}\n`)

test("a session cmod runs as a copy of an agent is on no list, and a fork that is no copy keeps its own row", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  cmodServeOf(laptop).keys.set(OTHER_SESSION, { instance: SESSION })
  for (const session of [OTHER_SESSION, THIRD_SESSION]) {
    forkFile(dirname(laptop.transcript), session, SESSION, laptop.cwd)
    await hookOn(laptop.socket, 'started', laptop.cwd, session)
  }

  await watchList(laptop.socket, (agents) => agents.some(({ id }) => id === THIRD_SESSION))

  const idsIn = async (...options: string[]): Promise<string[]> => (JSON.parse((await anyhostOn(laptop.env, ['list', '--json', ...options])).out) as { agents: ListedAgent[] }).agents.map(({ id }) => id).toSorted()
  expect(await idsIn()).toEqual([SESSION, THIRD_SESSION].toSorted())
  expect(await idsIn('--brief')).toEqual([SESSION, THIRD_SESSION].toSorted())
}, 60_000)

test("a copy anyhost listed before it reached cmod leaves the list, and a client that follows the list hears it go", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  cmodServeOf(worker).keys.set(OTHER_SESSION, { instance: SESSION })
  const db = openDatabase(join(worker.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  for (const [id, source] of [[SESSION, ''], [OTHER_SESSION, SESSION], [THIRD_SESSION, SESSION]] as const) {
    db.query("insert into sessions (id, tool, title, first_prompt, cwd, source, last_activity) values (?, 'claude', 'Ship it', 'Ship it', ?, ?, '2026-12-14T10:00:00.000Z')").run(id, join(worker.env['HOME'] ?? '', 'work'), source)
    const transcript = join(worker.env['HOME'] ?? '', '.claude', 'projects', '-work', `${id}.jsonl`)
    mkdirSync(dirname(transcript), { recursive: true })
    writeFileSync(transcript, `{"type":"user","sessionId":"${id}","message":{"role":"user","content":"Ship it"}}\n`)
  }
  db.close()
  await serveOn(withCmod(worker.env))

  const listed = await idsUntil(worker.socket, (ids) => ids.has(THIRD_SESSION) && !ids.has(OTHER_SESSION))

  expect(listed).toEqual([SESSION, THIRD_SESSION].toSorted())
}, 60_000)

const ORCHESTRATOR = { name: 'orchestrator', color: 'yellow' }
const ARCHITECT = { name: 'architect', color: 'purple' }
const asCmodSays = (role: { readonly name: string; readonly color: string }): object => ({ ...role, description: 'Runs a project.', instructions: 'Own the work.', permissions: { deny: [], ask: [] }, metadata: {} })
const rolesOn = async (env: Record<string, string>, session: string): Promise<unknown> => (JSON.parse((await anyhostOn(env, ['list', '--json', '--brief'])).out) as { agents: ListedAgent[] }).agents.find(({ id }) => id === session)?.roles

test("a running session lists the name and color of each of its roles, on its computer and on another one, and still does once it ended", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], { ANYHOST_BACKUP_MS: '1000' })
  const worker = await workerOn(relay)
  expect(await rolesOn(laptop.env, SESSION)).toEqual([])
  writeFileSync(join(laptop.folder, 'cmod.roles'), `${SESSION} ${JSON.stringify([ORCHESTRATOR, ARCHITECT].map(asCmodSays))}\n`)
  await laptop.status('busy')

  const hasRoles = (agents: readonly ListedAgent[]): boolean => agents.some(({ id, roles = [] }) => id === SESSION && roles.length === 2)
  await watchList(laptop.socket, hasRoles)
  await watchList(worker.socket, hasRoles)
  laptop.claude.kill('SIGKILL')
  await laptop.claude.exited
  await hookOn(laptop.socket, 'ended', laptop.cwd)
  await watchList(laptop.socket, (agents) => agents.some(({ id, status }) => id === SESSION && status === ''))

  expect(await rolesOn(laptop.env, SESSION)).toEqual([ORCHESTRATOR, ARCHITECT])
  expect(await rolesOn(worker.env, SESSION)).toEqual([ORCHESTRATOR, ARCHITECT])
}, 60_000)

test("a sleeping session lists the roles cmod answers as anyhost starts, and new ones after a session tells of a change, which ten tells at once read once and no clock reads", async () => {
  const relay = await memoryRelay()
  const env = { ANYHOST_BACKUP_MS: '1000', ANYHOST_RESYNC_MS: '100' }
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], env)
  const asleep = (roles: readonly object[]): void => writeFileSync(join(laptop.folder, 'cmod.asleep'), JSON.stringify([{ id: OTHER_SESSION, roles }]))
  const wholeReads = (): number => logOf(laptop.folder, 'lists.log').filter((line) => line.startsWith('sessions list --every-project') && !line.includes('--since')).length
  const lists = async (roles: readonly object[]): Promise<void> => await watchList(laptop.socket, (agents) => agents.some((agent) => agent.id === OTHER_SESSION && Bun.deepEquals(agent.roles ?? [], roles)))
  writeFileSync(join(dirname(laptop.transcript), `${OTHER_SESSION}.jsonl`), `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${OTHER_SESSION}","message":{"role":"user","content":"Answer the review"}}\n`)
  await hookOn(laptop.socket, 'started', laptop.cwd, OTHER_SESSION)
  await lists([])
  laptop.child.kill()
  await laptop.child.exited
  asleep([asCmodSays(ORCHESTRATOR)])
  await serveOn({ ...laptop.env, ...env })
  await lists([ORCHESTRATOR])
  const before = wholeReads()

  asleep([asCmodSays({ ...ORCHESTRATOR, color: 'green' })])
  await Promise.all(Array.from({ length: 10 }, () => postTo(laptop.socket, '/roles/changed', {})))
  await lists([{ ...ORCHESTRATOR, color: 'green' }])
  asleep([])
  await postTo(laptop.socket, '/roles/changed', {})
  await lists([])

  expect(wholeReads() - before).toBe(2)
}, 60_000)

test("a session an agent started lists under that agent when anyhost never heard it run, and still does once cmod lists it with none", async () => {
  const relay = await memoryRelay()
  const env = { ANYHOST_BACKUP_MS: '1000', ANYHOST_RESYNC_MS: '100' }
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], env)
  const cmodLists = (session: object): void => writeFileSync(join(laptop.folder, 'cmod.asleep'), JSON.stringify([{ id: OTHER_SESSION, ...session }]))
  const lists = async (parent: string): Promise<void> => await watchList(laptop.socket, (agents) => agents.some((agent) => agent.id === OTHER_SESSION && agent.parent === parent))
  writeFileSync(join(dirname(laptop.transcript), `${OTHER_SESSION}.jsonl`), `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${OTHER_SESSION}","message":{"role":"user","content":"Reply with ok"}}\n`)
  await hookOn(laptop.socket, 'started', laptop.cwd, OTHER_SESSION)
  await lists('')
  laptop.child.kill()
  await laptop.child.exited

  cmodLists({ parent: SESSION })
  await serveOn({ ...laptop.env, ...env })
  await lists(SESSION)
  cmodLists({ roles: [asCmodSays(ORCHESTRATOR)] })
  await postTo(laptop.socket, '/roles/changed', {})
  await watchList(laptop.socket, (agents) => agents.some(({ id, roles = [] }) => id === OTHER_SESSION && roles.length === 1))

  await lists(SESSION)
}, 60_000)

test("a change Claude Code reports, a new session, a /rename and a /cd alike, reaches a list read that waits for it at once, long before the next upload", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 3600 })
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const home = laptop.env['HOME'] ?? ''
  const cwd = join(home, 'work')
  const moved = join(home, 'elsewhere')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(moved, { recursive: true })
  const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:00:00.000Z","message":{"role":"user","content":"Plan the trip"}}\n`)
  type Listed = { readonly version: string; readonly agents: readonly { readonly id: string; readonly title: string; readonly cwd: string }[] }
  const listed = async (after?: string): Promise<Listed> => (await (await fetch(`http://localhost/agents${after === undefined ? '' : `?after=${after}`}`, { unix: laptop.socket })).json()) as Listed
  const session = async (): Promise<Listed['agents'][number] | undefined> => (await listed()).agents.find(({ id }) => id === SESSION)

  const before = await listed()
  expect(before.agents.map(({ id }) => id)).toEqual([])
  const waiting = listed(before.version)
  expect(await Promise.race([waiting.then(() => 'answered'), Bun.sleep(500).then(() => 'waiting')])).toBe('waiting')

  await hookOn(laptop.socket, 'started', cwd)
  expect((await waiting).version).not.toBe(before.version)
  await until(async () => (await session())?.title === 'Plan the trip', 'the new session listed', 3000)

  appendFileSync(transcript, `{"type":"custom-title","customTitle":"Trip to Lisbon","sessionId":"${SESSION}"}\n`)
  await hookOn(laptop.socket, 'renamed', cwd)
  await until(async () => (await session())?.title === 'Trip to Lisbon', 'the rename listed', 3000)

  await hookOn(laptop.socket, 'moved', moved)
  expect((await session())?.cwd).toBe(moved)
}, 60_000)

test("a session in ~/Downloads, which cmod names a folder macOS guards with a privacy prompt, starts and uploads with no git run in its folder there, while a session in a checkout keeps its code", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 1 })
  const home = laptop.env['HOME'] ?? ''
  const [guarded, checkout] = [join(home, 'Downloads', 'invoices'), join(home, 'work')]
  for (const folder of [guarded, checkout]) mkdirSync(folder, { recursive: true })
  Bun.spawnSync(['git', 'init', '-q', checkout])
  script(join(laptop.folder, 'bin', 'git'), `#!/bin/sh\nprintf '%s %s\\n' "$PWD" "$*" >> ${JSON.stringify(join(laptop.folder, 'git.log'))}\nexec ${Bun.which('git')} "$@"\n`)
  const cmod = cmodServeOf(laptop)
  cmod.guarded.add(join(home, 'Downloads'))
  await serveOn(withCmod(laptop.env))
  for (const [session, cwd, prompt] of [[SESSION, guarded, 'Sort the invoices'], [OTHER_SESSION, checkout, 'Ship the site']] as const) {
    const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
    mkdirSync(dirname(transcript), { recursive: true })
    writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${session}","timestamp":"2026-11-14T10:00:00.000Z","message":{"role":"user","content":"${prompt}"}}\n`)
    await hookOn(laptop.socket, 'started', cwd, session)
  }

  await whenUploaded(relay, () => isUploaded(relay, SESSION, 'Sort the invoices'))
  await loggedIn(laptop.folder, 'git.log', (line) => line.endsWith('rev-parse --is-bare-repository') && line.includes('/home/work'))

  expect(logOf(laptop.folder, 'git.log').some((line) => line.includes('Downloads'))).toBe(false)
}, 30_000)

test("a reply the agent writes mid-turn reaches the list as it is written, long before the next upload, and a tool it runs after leaves that reply", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 3600 })
  await serveOn(laptop.env)
  const cwd = join(laptop.env['HOME'] ?? '', 'work')
  mkdirSync(cwd, { recursive: true })
  const transcript = join(laptop.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:00:00.000Z","message":{"role":"user","content":"Book the trip"}}\n`)
  await hookOn(laptop.socket, 'started', cwd)
  await hookOn(laptop.socket, 'turnStart', cwd)
  const lastSaid = (agents: readonly ListedAgent[]): string | undefined => (agents.find(({ id }) => id === SESSION) as { lastSaid?: string } | undefined)?.lastSaid
  await watchList(laptop.socket, (agents) => lastSaid(agents) !== undefined)

  appendFileSync(transcript, `{"type":"assistant","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:01:00.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Booked the hotel."}]}}\n`)
  await watchList(laptop.socket, (agents) => lastSaid(agents) === 'Booked the hotel.')
  appendFileSync(transcript, `{"type":"assistant","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:02:00.000Z","message":{"role":"assistant","content":[{"type":"tool_use","name":"Bash","input":{"command":"cd /work/flights && bun book"}}]}}\n`)
  appendFileSync(transcript, `{"type":"assistant","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:03:00.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Booked the flight."}]}}\n`)

  const said: string[] = []
  await watchList(laptop.socket, (agents) => {
    said.push(lastSaid(agents) ?? '')
    return said.at(-1) === 'Booked the flight.'
  })
  expect(said.filter((text) => text.startsWith('Bash'))).toEqual([])
}, 20_000)

test('a session a /clear started lists the session it continues from as its source, and keeps it', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 3600 })
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const cwd = join(laptop.env['HOME'] ?? '', 'work')
  mkdirSync(cwd, { recursive: true })
  const transcript = join(laptop.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:00:00.000Z","message":{"role":"user","content":"Start the next task"}}\n`)
  const sourceOf = async (): Promise<string | undefined> => ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; source: string }[] }).agents.find(({ id }) => id === SESSION)?.source

  await hookOn(laptop.socket, 'started', cwd, SESSION, OTHER_SESSION)
  await hookOn(laptop.socket, 'turnStart', cwd, SESSION, OTHER_SESSION)
  await until(async () => (await sourceOf()) === OTHER_SESSION, 'the cleared session listing its source', 10_000)
  appendFileSync(transcript, `{"type":"assistant","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:01:00.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Started."}]}}\n`)
  await hookOn(laptop.socket, 'turnEnd', cwd)
  await until(() => isUploaded(relay, SESSION, 'Started.'), 'the reply uploaded', 10_000)

  expect(await sourceOf()).toBe(OTHER_SESSION)
}, 60_000)


test("a working session's activity lists on this machine and on another machine, and an idle one lists none", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  type Listed = { agents: { id: string; status: string; activity: string }[] }
  const agentOn = async (env: Record<string, string>) => (JSON.parse((await anyhostOn(env, ['list', '--json', '--brief'])).out) as Listed).agents.find(({ id }) => id === SESSION)
  await laptop.status('busy', Date.now(), 'Printing a word')

  await until(async () => (await agentOn(worker.env))?.activity === 'Printing a word', "the laptop's activity reaching the worker")
  const here = await agentOn(laptop.env)
  await laptop.status('idle')
  await until(async () => (await agentOn(worker.env))?.status === 'idle', "the laptop's idle status reaching the worker")
  const idleThere = await agentOn(worker.env)
  const idleHere = await agentOn(laptop.env)

  expect(here?.activity).toBe('Printing a word')
  expect(idleThere?.activity).toBe('')
  expect(idleHere?.activity).toBe('')
}, 60_000)
