import { expect } from 'bun:test'
import { test } from './test.ts'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { backupOn, installRestic, saved, snapshotAt } from './backups.ts'
import { memoryRelay, until } from './memory.ts'
import { cmodServeOf, HOST, hookOn, idsUntil, isUploaded, LAPTOP, logOf, machineFor, OTHER_SESSION, runningOn, runsOn, sentOn, serveOn, SESSION, transcriptsReadOn, watchList, withCmod, WORKER, type ListedAgent } from './program.ts'
import { openDatabase } from '../src/capture.ts'

type Listed = { readonly id: string; readonly title: string; readonly cwd: string; readonly isRunning: boolean; readonly visitedAt?: string; readonly device?: { readonly id: string; readonly name: string } }
type Refused = { readonly code: number; readonly message: string }
type Change = { readonly session: string; readonly part: string; readonly data?: Listed | null }

const NOT_HELD = -32098
const ANYHOST = { as: { account: 'app+anyhost' } }
const MESSAGES = [{ id: 'm1', role: 'user', text: 'Plan the trip' }]
const USAGE = { model: 'claude-opus-5-5', contextWindow: { tokenCount: 1200 } }
const transcriptIn = (home: string, folder: string, session: string): void => {
  const cwd = join(home, folder)
  const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${session}","message":{"role":"user","content":"Ship it"}}\n`)
}
const transcriptsOf = (line: string): string => line.split(' ')[line.split(' ').indexOf('--transcripts') + 1] ?? ''

async function ownSessionOn(worker: { readonly env: Record<string, string>; readonly socket: string }): Promise<string> {
  const cwd = join(worker.env['HOME'] ?? '', 'notes')
  mkdirSync(cwd, { recursive: true })
  const transcript = join(worker.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${OTHER_SESSION}.jsonl`)
  mkdirSync(join(transcript, '..'), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${OTHER_SESSION}","message":{"role":"user","content":"Write the notes"}}\n`)
  await hookOn(worker.socket, 'started', cwd, OTHER_SESSION)
  await watchList(worker.socket, (agents) => agents.some(({ id, holder }) => id === OTHER_SESSION && holder === WORKER.name))
  return transcript
}

test("cmod's mail to an ended session anyhost lists here resumes that same session id in a terminal of herdr-core, with its whole conversation, and hands the mail to cmod under the account that sent it, typing nothing", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')
  const transcript = await ownSessionOn(worker)
  const conversation = readFileSync(transcript, 'utf8')
  const mail = `<cmod-message from="${SESSION}" title="Plan">Go on</cmod-message>`

  const owned = (await cmod.call('cmod/Sessions', 'session', OTHER_SESSION)) as Listed
  const answer = await cmod.call('cmod/Sessions', 'send', OTHER_SESSION, { type: 'prompt', text: mail, from: { session: SESSION, title: 'Plan' }, replyTo: 7 }, {})
  await cmod.call('cmod/Sessions', 'send', OTHER_SESSION, { type: 'prompt', text: 'Typed', as: 'person' }, {})
  await cmod.call('cmod/Sessions', 'send', OTHER_SESSION, { type: 'prompt', text: 'Pressed', as: { account: 'person', by: 'press' } }, {})
  await cmod.call('cmod/Sessions', 'send', OTHER_SESSION, { type: 'note', text: 'Unnamed' }, {})

  expect({ id: owned.id, isRunning: owned.isRunning, device: owned.device }).toEqual({ id: OTHER_SESSION, isRunning: false, device: { id: WORKER.id, name: WORKER.name } })
  expect(runsOn(worker.folder).map(({ session, command }) => ({ session, command: command.split(' ').slice(-3).join(' ') }))).toEqual([{ session: OTHER_SESSION, command: `claude --resume ${OTHER_SESSION}` }])
  expect(cmod.sent).toEqual([
    [OTHER_SESSION, { text: mail, type: 'prompt', from: { session: SESSION, title: 'Plan' }, replyTo: 7, as: { account: `person+${SESSION}` } }],
    [OTHER_SESSION, { text: 'Typed', type: 'prompt', as: { account: 'person', by: 'type' } }],
    [OTHER_SESSION, { text: 'Pressed', type: 'prompt', as: { account: 'person', by: 'press' } }],
    [OTHER_SESSION, { text: 'Unnamed', type: 'note', as: { account: 'app+anyhost' } }],
  ])
  expect(answer).toEqual({ state: 'queued' })
  expect(sentOn(worker.folder)).toEqual([])
  expect(readFileSync(transcript, 'utf8')).toBe(conversation)
}, 120_000)

test("cmod/Sessions names no holder while this machine cannot reach its relay, whose claims may have changed, so cmod keeps the session's Board schedules waiting, and names the holder once the relay is back", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  const reconnect = relay.disconnect(WORKER.id)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')

  const unreached = await cmod.call('cmod/Sessions', 'session', OTHER_SESSION).then(
    () => ({ code: 0, message: 'session answered' }),
    (error: unknown) => ({ code: (error as Refused).code, message: (error as Refused).message }),
  )
  reconnect()
  await ownSessionOn(worker)
  const held = (await cmod.call('cmod/Sessions', 'session', OTHER_SESSION)) as Listed

  expect(unreached.message).toBe(`${WORKER.name} cannot reach its relay, so anyhost cannot tell which machine holds ${OTHER_SESSION.slice(0, 8)} now.`)
  expect(unreached.code).not.toBe(NOT_HELD)
  expect(held.device).toEqual({ id: WORKER.id, name: WORKER.name })
}, 120_000)

test('a session cmod deletes on this machine lists as Deleted in anyhost', async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')
  await ownSessionOn(worker)
  await watchList(worker.socket, (agents) => agents.some(({ id, deleted }) => id === OTHER_SESSION && !deleted))
  await cmod.listens('cmod/Sessions', 'Change')

  await cmod.tell('cmod/Sessions', 'Change', { session: OTHER_SESSION, part: 'deleted' })

  await watchList(worker.socket, (agents) => agents.some(({ id, deleted }) => id === OTHER_SESSION && deleted))
}, 60_000)

test('a session cmod deletes before anything of it reached R2 leaves the list, as nothing of it is left to open', async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 3600 })
  const cmod = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')
  await cmod.listens('cmod/Sessions', 'Change')
  const cwd = join(worker.env['HOME'] ?? '', 'notes')
  const transcript = join(worker.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${OTHER_SESSION}.jsonl`)
  mkdirSync(cwd, { recursive: true })
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${OTHER_SESSION}","message":{"role":"user","content":"Reply with ok"}}\n`)
  await hookOn(worker.socket, 'started', cwd, OTHER_SESSION)
  await watchList(worker.socket, (agents) => agents.some(({ id, holder, deleted }) => id === OTHER_SESSION && holder === '' && !deleted))
  rmSync(transcript)

  await cmod.tell('cmod/Sessions', 'Change', { session: OTHER_SESSION, part: 'deleted' })

  expect(await idsUntil(worker.socket, (ids) => !ids.has(OTHER_SESSION))).toEqual([])
}, 60_000)

test('a session whose history neither this machine nor R2 holds leaves the list once anyhost starts, also from the list kept in R2, while one with its file here or its history in R2 stays', async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 3600 })
  const cmod = cmodServeOf(worker)
  const home = worker.env['HOME'] ?? ''
  const [gone, goneInR2, onDisk, inR2, inR2Only] = ['aaaaaaaa-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-00000000000b', 'cccccccc-0000-4000-8000-00000000000c', 'dddddddd-0000-4000-8000-00000000000d', 'eeeeeeee-0000-4000-8000-00000000000e'] as const
  const db = openDatabase(join(worker.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  for (const id of [gone, onDisk, inR2]) {
    db.query("insert into sessions (id, tool, title, first_prompt, cwd, last_activity) values (?, 'claude', 'Ship it', 'Ship it', ?, '2026-12-14T10:00:00.000Z')").run(id, join(home, 'work'))
  }
  db.close()
  const entry = { tool: 'claude', title: 'Ship it', firstPrompt: 'Ship it', cwd: join(home, 'work'), repo: '', repoFolder: '', lastActivity: '2026-12-14T10:00:00.000Z', deleted: false }
  await relay.objects.put(`sessions/${WORKER.id}/index.json`, new TextEncoder().encode(JSON.stringify([{ ...entry, id: goneInR2, size: 0 }, { ...entry, id: inR2Only, size: 100 }])))
  for (const id of [inR2, inR2Only]) await relay.objects.put(`journals/${id}/sealed/0-100.zst`, new Uint8Array(10))
  transcriptIn(home, 'work', onDisk)

  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')

  expect(await idsUntil(worker.socket, (ids) => ids.has(inR2Only) && !ids.has(gone) && !ids.has(goneInR2))).toEqual([onDisk, inR2, inR2Only])
}, 60_000)

async function laptopOff() {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, { uploadEvery: 0 })
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')
  await ownSessionOn(worker)
  await hookOn(laptop.socket, 'renamed', laptop.cwd, SESSION, '', 'Plan the trip')
  await watchList(worker.socket, (agents) => agents.some(({ id, deleted }) => id === SESSION && !deleted) && isUploaded(relay, SESSION, 'Plan the trip'))
  await cmod.listen('cmod/Sessions', 'Change')
  const listed = async (): Promise<Listed[]> => (await cmod.call('cmod/Sessions', 'sessions', { everyProject: true })) as Listed[]
  const changes = (): Change[] => cmod.heard.filter(({ event }) => event === 'Change').map(({ payload }) => payload as Change)
  const listedOnChange = async (isDone: (sessions: readonly Listed[]) => boolean): Promise<Listed[]> => {
    for (;;) {
      const told = changes().length
      const next = cmod.once(() => changes().length > told)
      const now = await listed()
      if (isDone(now)) return now
      await next
    }
  }
  const reconnect = relay.disconnect(LAPTOP.id)
  const whileOff = await listedOnChange((sessions) => sessions.some(({ id }) => id === SESSION))
  const refusal = (method: string, ...params: readonly unknown[]): Promise<Refused> =>
    cmod.call('cmod/Sessions', method, ...params).then(
      () => ({ code: 0, message: `${method} answered` }),
      (error: unknown) => ({ code: (error as Refused).code, message: (error as Refused).message }),
    )
  return { relay, laptop, worker, cmod, listed, changes, listedOnChange, whileOff, reconnect, refusal }
}

test("cmod/Sessions reads the messages and usage of a session of a machine that is off from its journal in R2, through cmod's --transcripts on a Claude Code folder that holds the session's transcript while cmod runs and is gone after", async () => {
  const { laptop, worker, cmod } = await laptopOff()
  const seen = transcriptsReadOn(worker, { messages: MESSAGES, usage: USAGE })

  const messages = await cmod.call('cmod/Sessions', 'read', SESSION, 'messages', { last: 2 })
  const usage = await cmod.call('cmod/Sessions', 'usage', SESSION, null, { task: 'agent-1' })
  const [readMessages = '', readUsage = ''] = logOf(seen, 'argv.log')

  expect(readMessages).toBe(`sessions read messages ${SESSION} --transcripts ${transcriptsOf(readMessages)} --last 2 --json`)
  expect(readUsage).toBe(`sessions read usage ${SESSION} --transcripts ${transcriptsOf(readUsage)} --task agent-1 --json`)
  expect(readFileSync(join(seen, 'messages', basename(dirname(laptop.transcript)), `${SESSION}.jsonl`), 'utf8')).toBe(readFileSync(laptop.transcript, 'utf8'))
  expect([readMessages, readUsage].map((line) => existsSync(dirname(transcriptsOf(line))))).toEqual([false, false])
  expect(messages).toEqual(MESSAGES)
  expect(usage).toEqual(USAGE)
}, 120_000)

test('cmod/Sessions reads a session of a machine that is off from the backup, once its older copy left R2', async () => {
  const { relay, laptop, worker, cmod } = await laptopOff()
  installRestic(worker.env)
  const { backup, folder } = await backupOn(relay, HOST)
  const manifest = join(folder, 'backup', 'sessions', `${SESSION}.json`)
  mkdirSync(dirname(manifest), { recursive: true })
  writeFileSync(manifest, JSON.stringify({ session: SESSION, tool: 'claude', files: [laptop.transcript] }))
  await saved(backup, 'databases', join(folder, 'log'), 'Plan the trip\n')
  await snapshotAt(backup, LAPTOP.id, 'sessions', [manifest, laptop.transcript], '2026-11-14 09:00:00')
  await relay.objects.put(`journals/${SESSION}/backup/0000000001000000`, JSON.stringify({ device: LAPTOP.id, manifest, files: [laptop.transcript] }))
  const seen = transcriptsReadOn(worker, { messages: MESSAGES })

  const messages = await cmod.call('cmod/Sessions', 'read', SESSION, 'messages', { last: 2 })

  expect(messages).toEqual(MESSAGES)
  expect(readFileSync(join(seen, 'messages', basename(dirname(laptop.transcript)), `${SESSION}.jsonl`), 'utf8')).toBe(readFileSync(laptop.transcript, 'utf8'))
}, 120_000)

test("cmod/Sessions answers each action on a session of a machine that is off as anyhost's own routes do: opening it is refused and never moves it here, running it is refused with why, a visit marks it, a delete marks it Deleted where it is, and a task on that machine is refused while a task on a machine that is on is not held", async () => {
  const { relay, worker, cmod, listed, changes, refusal } = await laptopOff()
  const offline = `${LAPTOP.name}, which holds ${SESSION.slice(0, 8)}, is offline. open_agent continues it on another machine.`
  const visitedAt = '2026-11-20T10:00:00.000Z'
  const isTold = (part: string): boolean => changes().some((change) => change.session === SESSION && change.part === part)

  const refused = {
    open: await refusal('open', SESSION, null, {}),
    send: await refusal('send', SESSION, { type: 'prompt', text: 'Go on', as: 'session' }, { caller: OTHER_SESSION }),
    note: await refusal('send', SESSION, { type: 'note', text: 'Go on' }, {}),
    abort: await refusal('abort', SESSION, null, {}),
    end: await refusal('end', SESSION, null, {}),
    callTool: await refusal('callTool', SESSION, { name: 'Read', input: {} }, {}),
    search: await refusal('search', 'trip', { everyProject: true }),
    startTask: await refusal('startTask', OTHER_SESSION, { prompt: 'Plan the return', title: 'Return', device: LAPTOP.id }, { caller: OTHER_SESSION }),
    startTaskHere: await refusal('startTask', OTHER_SESSION, { prompt: 'Plan the return', title: 'Return', device: WORKER.id }, { caller: OTHER_SESSION }),
  }
  const surfaces = await cmod.call('cmod/Sessions', 'surfaces', SESSION, null, {})
  await cmod.call('cmod/Sessions', 'visit', SESSION, visitedAt)
  await cmod.once(() => isTold('visit'))
  const visited = (await listed()).find(({ id }) => id === SESSION)?.visitedAt
  await cmod.call('cmod/Sessions', 'delete', SESSION, null, {})
  await cmod.once(() => isTold('deleted'))
  await watchList(worker.socket, async () => !(await listed()).some(({ id }) => id === SESSION))
  const claims = await relay.claims()

  expect(Object.fromEntries(Object.entries(refused).map(([method, { message }]) => [method, message]))).toEqual({
    open: `${LAPTOP.name} is offline`,
    send: offline,
    note: offline,
    abort: offline,
    end: offline,
    callTool: `${SESSION.slice(0, 8)} is a session of ${LAPTOP.name}, which is off, and anyhost calls no tool in a session.`,
    search: 'anyhost keeps the sessions of machines that are off as journals in R2, with no index of their messages, so it searches none of them.',
    startTask: `${LAPTOP.name} is offline, so no session starts there.`,
    startTaskHere: `This provider holds no session ${OTHER_SESSION}.`,
  })
  expect(Object.entries(refused).flatMap(([method, { code }]) => (code === NOT_HELD ? [method] : []))).toEqual(['startTaskHere'])
  expect(surfaces).toEqual([])
  expect(visited).toBe(visitedAt)
  expect(claims.get(SESSION)).toBe(LAPTOP.id)
}, 120_000)

test("a machine going offline tells cmod each session it holds once, with the session's data so no listener reads it back, its return takes each out of the answer with null data, and this machine's own relay reconnect, with every other machine as it was, tells nothing", async () => {
  const { relay, cmod, changes, reconnect } = await laptopOff()
  const told = (from: number): Change[] => changes().slice(from).filter(({ session, part }) => session === SESSION && part === 'running')
  const nextTold = (from: number): Promise<void> => cmod.once(() => told(from).length > 0)
  const wentOff = told(0)

  const beforeBack = changes().length
  reconnect()
  await nextTold(beforeBack)
  const cameBack = told(beforeBack)
  const beforeOwn = changes().length
  relay.disconnect(WORKER.id)()
  await until(() => relay.isConnected(WORKER.id), 'the worker connecting again')
  const reconnected = changes().length
  relay.disconnect(LAPTOP.id)
  await nextTold(reconnected)

  expect(wentOff.map(({ data }) => data?.device)).toEqual([{ id: LAPTOP.id, name: LAPTOP.name }])
  expect(cameBack.map(({ data }) => data)).toEqual([null])
  expect(told(beforeOwn).map(({ data }) => ({ id: data?.id, device: data?.device }))).toEqual([{ id: SESSION, device: { id: LAPTOP.id, name: LAPTOP.name } }])
}, 120_000)

test("once cmod runs, each session an older anyhost keyed by its remote hands that remote to cmod, and lists under the repository cmod then names, its own or the one cmod kept", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  const home = worker.env['HOME'] ?? ''
  const [handed, kept, keyless] = ['aaaaaaaa-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-00000000000b', 'cccccccc-0000-4000-8000-00000000000c']
  cmod.keys.set(kept, { repository: 'github.com/alice/blog', repositoryUrl: 'git@github.com:alice/blog.git' })
  const db = openDatabase(join(worker.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  for (const [id, repo] of [[handed, 'git@github.com:alice/dent.git'], [kept, 'https://github.com/alice/blog'], [keyless, '']] as const) {
    db.query("insert into sessions (id, tool, title, first_prompt, cwd, repo, last_activity) values (?, 'claude', 'Ship it', 'Ship it', ?, ?, '2026-12-14T10:00:00.000Z')").run(id, join(home, 'work'), repo)
    transcriptIn(home, 'work', id)
  }
  db.close()

  await serveOn(withCmod(worker.env))
  const repos = new Map<string, string | undefined>()
  await watchList(worker.socket, (agents) => {
    for (const agent of agents) repos.set(agent.id, (agent as { readonly repo?: string }).repo)
    return repos.get(handed) === 'github.com/alice/dent' && repos.get(kept) === 'github.com/alice/blog'
  })

  expect(cmod.updated.toSorted()).toEqual([[handed, { repositoryUrl: 'git@github.com:alice/dent.git' }, ANYHOST], [kept, { repositoryUrl: 'https://github.com/alice/blog' }, ANYHOST]])
})

test("anyhost logs each repository it gives cmod, and a key it gave clears through cmod, after which the session lists under what cmod names and anyhost never gives it again", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  const handed = 'aaaaaaaa-0000-4000-8000-00000000000a'
  const db = openDatabase(join(worker.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  db.query("insert into sessions (id, tool, title, first_prompt, cwd, repo, last_activity) values (?, 'claude', 'Ship it', 'Ship it', ?, 'git@github.com:alice/dent.git', '2026-12-14T10:00:00.000Z')").run(handed, join(worker.env['HOME'] ?? '', 'work'))
  transcriptIn(worker.env['HOME'] ?? '', 'work', handed)
  db.close()
  const serve = await serveOn(withCmod(worker.env))
  const repoOf = (agents: readonly ListedAgent[]): string | undefined => (agents.find(({ id }) => id === handed) as { readonly repo?: string } | undefined)?.repo
  await watchList(worker.socket, (agents) => repoOf(agents) === 'github.com/alice/dent')

  expect(cmod.update(handed, null)).toBeUndefined()
  await watchList(worker.socket, (agents) => repoOf(agents) === '')

  expect(serve.logged()).toContain(`anyhost gave cmod git@github.com:alice/dent.git for session ${handed}, and cmod names github.com/alice/dent.`)
  expect(cmod.updated).toEqual([[handed, { repositoryUrl: 'git@github.com:alice/dent.git' }, ANYHOST]])
})
