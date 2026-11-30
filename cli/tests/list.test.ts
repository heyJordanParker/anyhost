import { expect } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { statusOf } from '../src/claude.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, hookOn, isUploaded, LAPTOP, machineFor, OTHER_SESSION, postTo, runningOn, serveOn, SESSION, spawnForTest, temporaryFolder, WORKER, workerOn } from './program.ts'

test('a session whose record says busy after its turn ended, as while its background agents run, lists its main agent idle with background work, and statusOf reads working', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const claudeHome = laptop.env['CLAUDE_CONFIG_DIR'] ?? ''
  writeFileSync(join(claudeHome, 'sessions', `${laptop.claude.pid}.json`), JSON.stringify({ pid: laptop.claude.pid, sessionId: SESSION, kind: 'interactive', cwd: laptop.cwd, status: 'busy', statusUpdatedAt: Date.now() - 60_000 }))
  const listed = async (): Promise<{ status: string; background: boolean } | undefined> =>
    ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; status: string; background: boolean }[] }).agents.find(({ id }) => id === SESSION)
  await until(async () => (await listed()) !== undefined, 'the session listed')
  await hookOn(laptop.socket, 'turnStart', laptop.cwd)
  const inTurn = await listed()

  await hookOn(laptop.socket, 'turnEnd', laptop.cwd)

  expect([inTurn?.status, inTurn?.background]).toEqual(['working', false])
  expect(await listed()).toMatchObject({ status: 'idle', background: true })
  expect(await statusOf(claudeHome, SESSION)).toBe('working')
}, 60_000)

test('a session whose record Claude Code left with bytes after its JSON, as when two of its writes cross, still lists running, follows its turns, and never lists the stale busy as background work', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const claudeHome = laptop.env['CLAUDE_CONFIG_DIR'] ?? ''
  writeFileSync(join(claudeHome, 'sessions', `${laptop.claude.pid}.json`), `${JSON.stringify({ pid: laptop.claude.pid, sessionId: SESSION, kind: 'interactive', cwd: laptop.cwd, status: 'busy', statusUpdatedAt: Date.now() - 60_000 })}}`)
  const listed = async (): Promise<{ status: string; background: boolean } | undefined> => {
    const agent = ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; status: string; background: boolean }[] }).agents.find(({ id }) => id === SESSION)
    return agent === undefined ? undefined : { status: agent.status, background: agent.background }
  }

  await hookOn(laptop.socket, 'turnStart', laptop.cwd)
  const turning = await listed()
  await hookOn(laptop.socket, 'turnEnd', laptop.cwd)

  expect([turning, await listed()]).toEqual([{ status: 'working', background: false }, { status: 'idle', background: false }])
  expect(await statusOf(claudeHome, SESSION)).toBe('working')
}, 60_000)

test('a record that says shell, as while a background command or Monitor runs after the turn, reads working, and one Claude Code handed to the background reads idle', async () => {
  const claudeHome = join(temporaryFolder(), '.claude')
  mkdirSync(join(claudeHome, 'sessions'), { recursive: true })
  const recorded = (session: string, record: Record<string, unknown>): void => {
    const copy = spawnForTest(['sleep', '600'])
    writeFileSync(join(claudeHome, 'sessions', `${copy.pid}.json`), JSON.stringify({ pid: copy.pid, sessionId: session, kind: 'interactive', cwd: '/', ...record }))
  }
  const handedOff = 'b0000000-0000-4000-8000-000000000000'
  recorded(SESSION, { status: 'shell', statusUpdatedAt: Date.now() })
  recorded(handedOff, { status: 'busy', statusUpdatedAt: Date.now(), parkedJobId: 'a1b2c3d4' })

  expect([await statusOf(claudeHome, SESSION), await statusOf(claudeHome, handedOff)]).toEqual(['working', 'idle'])
})

test("one anyhost list carries this machine, every machine, and the status another machine reports for its session once that machine answered, so the sidebar reads all three in one call", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  laptop.status('busy')

  type Listed = { here: string; machines: { id: string; connected: boolean; herdr: string | null }[]; agents: { id: string; status: string }[] }
  const listed = async (): Promise<Listed> => JSON.parse((await anyhostOn(worker.env, ['list', '--json', '--brief'])).out) as Listed
  await until(async () => (await listed()).agents.find(({ id }) => id === SESSION)?.status === 'working', "the laptop's status reaching the worker")
  const { here, machines, agents } = await listed()

  expect(here).toBe(WORKER.id)
  expect(machines.map(({ id, connected, herdr }) => ({ id, connected, herdr })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([LAPTOP, WORKER].map(({ id }) => ({ id, connected: true, herdr: null })).sort((a, b) => a.id.localeCompare(b.id)))
  expect(agents.find(({ id }) => id === SESSION)?.status).toBe('working')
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
  await until(() => isUploaded(relay, SESSION, 'Trip to Lisbon'), 'the rename uploaded', 3000)
  await until(async () => (await session())?.title === 'Trip to Lisbon', 'the rename listed', 3000)

  await hookOn(laptop.socket, 'moved', moved)
  expect((await session())?.cwd).toBe(moved)
}, 60_000)

test("a session's repository is read again at its hooks, so a folder that becomes a repository and then gains a remote lists under it while the session runs", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 3600 })
  await serveOn(laptop.env)
  const trip = join(laptop.env['HOME'] ?? '', 'trip')
  const cwd = join(trip, 'plans')
  mkdirSync(cwd, { recursive: true })
  const transcript = join(laptop.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:00:00.000Z","message":{"role":"user","content":"Plan the trip"}}\n`)
  type Listed = { readonly agents: readonly { readonly id: string; readonly repo: string; readonly repoFolder: string }[] }
  const placeOf = async (): Promise<{ readonly repo: string; readonly repoFolder: string } | undefined> => {
    const agent = ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as Listed).agents.find(({ id }) => id === SESSION)
    return agent === undefined ? undefined : { repo: agent.repo, repoFolder: agent.repoFolder }
  }
  const git = async (...args: string[]): Promise<number> => await spawnForTest(['git', '-C', trip, ...args]).exited

  await hookOn(laptop.socket, 'started', cwd)
  const plain = await placeOf()
  await git('init', '-q')
  await hookOn(laptop.socket, 'turnEnd', cwd)
  const local = await placeOf()
  await git('remote', 'add', 'origin', 'git@github.com:someone/trip.git')
  await hookOn(laptop.socket, 'turnEnd', cwd)

  expect([plain, local, await placeOf()]).toEqual([
    { repo: '', repoFolder: '' },
    { repo: '', repoFolder: 'plans' },
    { repo: 'git@github.com:someone/trip.git', repoFolder: 'plans' },
  ])
}, 60_000)

test("a /rename lists the moment its hook answers, before Claude Code writes the name into the transcript and while no upload reaches the relay, an agent name written after it never replaces it, and a session named before its first prompt lists by that name", async () => {
  const relay = await memoryRelay()
  relay.before = (op) => (op.op === 'put' && op.key.startsWith('journals/') ? new Promise<void>(() => undefined) : undefined)
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 3600 })
  await serveOn(laptop.env)
  const home = laptop.env['HOME'] ?? ''
  const cwd = join(home, 'work')
  mkdirSync(cwd, { recursive: true })
  const transcriptOf = (session: string): string => join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
  mkdirSync(dirname(transcriptOf(SESSION)), { recursive: true })
  writeFileSync(transcriptOf(SESSION), `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","timestamp":"2026-11-14T10:00:00.000Z","message":{"role":"user","content":"Plan the trip"}}\n`)
  writeFileSync(transcriptOf(OTHER_SESSION), `{"type":"custom-title","customTitle":"Packing list","sessionId":"${OTHER_SESSION}"}\n{"type":"agent-setting","agentSetting":"cto","sessionId":"${OTHER_SESSION}"}\n{"type":"system","subtype":"local_command","cwd":"${cwd}","sessionId":"${OTHER_SESSION}","timestamp":"2026-11-14T10:00:00.000Z"}\n`)
  type Listed = { readonly agents: readonly { readonly id: string; readonly title: string }[] }
  const titles = async (): Promise<Record<string, string>> => Object.fromEntries(((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as Listed).agents.map(({ id, title }) => [id, title]))

  await hookOn(laptop.socket, 'started', cwd)
  const started = await titles()
  await hookOn(laptop.socket, 'renamed', cwd, SESSION, '', 'Trip to Lisbon')
  const renamed = await titles()
  appendFileSync(transcriptOf(SESSION), `{"type":"custom-title","customTitle":"Trip to Lisbon","sessionId":"${SESSION}"}\n{"type":"agent-name","agentName":"cto","sessionId":"${SESSION}"}\n`)
  await hookOn(laptop.socket, 'turnEnd', cwd)
  const written = await titles()
  await hookOn(laptop.socket, 'renamed', cwd, OTHER_SESSION)

  expect([started, renamed, written, await titles()]).toEqual([{ [SESSION]: 'Plan the trip' }, { [SESSION]: 'Trip to Lisbon' }, { [SESSION]: 'Trip to Lisbon' }, { [SESSION]: 'Trip to Lisbon', [OTHER_SESSION]: 'Packing list' }])
}, 60_000)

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

type Listed = { readonly version: string; readonly agents: readonly { readonly id: string; readonly archived: boolean }[] }
const agentsOn = async (socket: string): Promise<Listed> => (await (await fetch('http://localhost/agents', { unix: socket })).json()) as Listed

test('a list read after the first answers from memory, waiting on no relay read however slow the relay is', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await agentsOn(laptop.socket)
  relay.delayMs = 3000

  const started = Date.now()
  const listed = await agentsOn(laptop.socket)
  const tookMs = Date.now() - started

  expect(listed.agents.map(({ id }) => id)).toEqual([SESSION])
  expect(tookMs).toBeLessThan(500)
}, 60_000)

test('an archive shows in the next list read from what the program wrote, waiting on no read of shared.json however slow the relay is', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await agentsOn(laptop.socket)
  await postTo(laptop.socket, '/agents/archive', { session: SESSION, archived: true })
  relay.delayMs = 3000

  const started = Date.now()
  const listed = await agentsOn(laptop.socket)
  const tookMs = Date.now() - started

  expect(listed.agents.find(({ id }) => id === SESSION)?.archived).toBe(true)
  expect(tookMs).toBeLessThan(500)
}, 60_000)

test("a restarted program answers its first list read from the list it gave before, while the relay answers nothing, then moves the version once it read the relay again", async () => {
  const relay = await memoryRelay()
  await runningOn(relay)
  const worker = await workerOn(relay)
  await until(async () => (await agentsOn(worker.socket)).agents.some(({ id }) => id === SESSION), "the worker listing the laptop's session")

  worker.child.kill('SIGKILL')
  await worker.child.exited
  relay.stalled = true
  await serveOn(worker.env)
  const started = Date.now()
  const kept = await agentsOn(worker.socket)
  const tookMs = Date.now() - started

  expect(kept.agents.map(({ id }) => id)).toContain(SESSION)
  expect(tookMs).toBeLessThan(1000)
  relay.stalled = false
  const fresh = (await (await fetch(`http://localhost/agents?after=${encodeURIComponent(kept.version)}`, { unix: worker.socket })).json()) as Listed
  expect(fresh.version).not.toBe(kept.version)
  expect(fresh.agents.map(({ id }) => id)).toContain(SESSION)
}, 60_000)

test('a list read that waits with the version of a program since restarted answers at once, so the sidebar follows the new program without waiting out each read', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 3600 })
  const first = await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const versionOf = async (after?: string): Promise<string> => ((await (await fetch(`http://localhost/agents${after === undefined ? '' : `?after=${encodeURIComponent(after)}`}`, { unix: laptop.socket })).json()) as { version: string }).version
  for (let n = 0; n < 3; n += 1) await hookOn(laptop.socket, 'turnEnd', laptop.env['HOME'] ?? '')
  const before = await versionOf()

  first.child.kill('SIGKILL')
  await first.child.exited
  await serveOn(laptop.env)
  const started = Date.now()
  await versionOf(before)

  expect(Date.now() - started).toBeLessThan(5000)
}, 60_000)
