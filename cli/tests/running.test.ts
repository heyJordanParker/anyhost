import { expect } from 'bun:test'
import { test } from './test.ts'
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { memoryRelay } from './memory.ts'
import { cmodServeOf, LAPTOP, logOf, machineFor, postTo, problemsOn, serveOn, SESSION, spawnForTest, watchList, withCmod } from './program.ts'
import { whenTestEnds } from './test.ts'

const CHANGES = 20

async function runningWithCmod() {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const home = laptop.env['HOME'] ?? ''
  const cwd = join(home, 'work')
  mkdirSync(cwd, { recursive: true })
  const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`)
  const cmod = cmodServeOf(laptop)
  await serveOn(withCmod({ ...laptop.env, ANYHOST_BACKUP_MS: '3600000' }))
  await cmod.listens('cmod/Sessions', 'Change')
  const claude = spawnForTest(['sleep', '600'])
  const record = (status: string): void => writeFileSync(join(home, '.claude', 'sessions', `${claude.pid}.json`), JSON.stringify({ pid: claude.pid, sessionId: SESSION, kind: 'interactive', cwd, status, statusUpdatedAt: Date.now() }))
  const statusIs = (status: string): Promise<void> => watchList(laptop.socket, (agents) => agents.some(({ id, status: listed }) => id === SESSION && listed === status))
  record('busy')
  await cmod.tell('cmod/Sessions', 'Change', { session: SESSION, part: 'status' })
  await statusIs('working')
  const lists = (): string[] => logOf(laptop.folder, 'lists.log').filter((line) => line.startsWith('sessions list --running'))
  return { cmod, record, statusIs, lists, cwd, socket: laptop.socket }
}

test("a running session's status changes read only that session from cmod, never every session that runs here", async () => {
  const { cmod, record, statusIs, lists } = await runningWithCmod()
  const listed = lists().length
  const read = cmod.reads.length

  for (let change = 1; change <= CHANGES; change++) {
    const isBusy = change % 2 === 0
    record(isBusy ? 'busy' : 'idle')
    await cmod.tell('cmod/Sessions', 'Change', { session: SESSION, part: 'status' })
    await statusIs(isBusy ? 'working' : 'idle')
  }

  expect(lists().slice(listed)).toEqual([])
  expect(cmod.reads.slice(read)).toEqual(Array.from({ length: CHANGES }, () => SESSION))
}, 60_000)

test("a running session's status changes that carry the session's status read nothing from cmod", async () => {
  const { cmod, record, statusIs, lists } = await runningWithCmod()
  const listed = lists().length
  const read = cmod.reads.length

  for (let change = 1; change <= CHANGES; change++) {
    const isBusy = change % 2 === 0
    record(isBusy ? 'busy' : 'idle')
    await cmod.tell('cmod/Sessions', 'Change', { session: SESSION, part: 'status', status: { process: (await cmod.session(SESSION))?.process } })
    await statusIs(isBusy ? 'working' : 'idle')
  }

  expect(lists().slice(listed)).toEqual([])
  expect(cmod.reads.slice(read)).toEqual([])
}, 60_000)

test("the hooks a running session posts read nothing from cmod while anyhost hears cmod's Changes", async () => {
  const { cmod, lists, cwd, socket } = await runningWithCmod()
  const listed = lists().length
  const read = cmod.reads.length

  for (const event of ['turnStart', 'asked', 'turnEnd', 'renamed']) await postTo(socket, '/sessions/changed', { session: SESSION, folder: cwd, event, at: new Date().toISOString() })

  expect(lists().slice(listed)).toEqual([])
  expect(cmod.reads.slice(read)).toEqual([])
}, 60_000)

test('a burst of status changes for one session reads that session at most twice', async () => {
  const { cmod, record, statusIs, lists } = await runningWithCmod()
  const listed = lists().length
  const read = cmod.reads.length

  record('idle')
  await Promise.all(Array.from({ length: CHANGES }, () => cmod.tell('cmod/Sessions', 'Change', { session: SESSION, part: 'status' })))
  await statusIs('idle')

  expect(lists().slice(listed)).toEqual([])
  expect(cmod.reads.slice(read).length).toBeGreaterThanOrEqual(1)
  expect(cmod.reads.slice(read).length).toBeLessThanOrEqual(2)
}, 60_000)

test('a cmod command that never answers stops only itself: serve starts its backups, and names the command that gave no answer', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cmodScript = join(laptop.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')
  writeFileSync(cmodScript, readFileSync(cmodScript, 'utf8').replace('"options get anyhost --json")', '"options get anyhost --json") exec sleep 600 ;;\n  "never")'))
  const heartbeat = join(laptop.env['XDG_STATE_HOME'] ?? '', 'anyhost', 'heartbeat')
  const beats = new Promise<void>((resolve) => {
    const watcher = watch(dirname(heartbeat), () => {
      if (!existsSync(heartbeat)) return
      watcher.close()
      resolve()
    })
    whenTestEnds(() => watcher.close())
  })

  const { logs } = await serveOn({ ...laptop.env, ANYHOST_CMOD_DEADLINE_MS: '2000' })
  await beats
  await logs('options: Error: cmod options get gave no answer in 2 s, so anyhost stopped it.')

  expect(await problemsOn(laptop.socket)).toEqual([expect.stringContaining('options: Error: cmod options get gave no answer in 2 s, so anyhost stopped it.')])
}, 60_000)
