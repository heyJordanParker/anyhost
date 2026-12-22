import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Backup } from '../src/backup.ts'
import { openDatabase } from '../src/capture.ts'
import { EXPORT_TO_STDOUT } from '../src/snapshots.ts'
import { backupOn, exportOf, installRestic } from './backups.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, databasesOn, dataFolderOn, holdExports, HOST, isIndexed, isUploaded, LAPTOP, machineFor, OTHER_SESSION, PASS_MS, serveOn, SESSION, spawnForTest, temporaryFolder, whenUploaded, WORKER } from './program.ts'
import { test } from './test.ts'

const timesOf = async (backup: Backup, session: string): Promise<string[]> => {
  const child = spawnForTest([backup.program, 'snapshots', '--json', '--tag', `session=${session}`, '--insecure-no-password', '--no-lock'], { env: { ...process.env, ...backup.env } })
  return (JSON.parse((await new Response(child.stdout).text()) || '[]') as { readonly time: string }[]).map(({ time }) => time).sort()
}

const withRestic = (env: Record<string, string>): Record<string, string> => {
  installRestic(env)
  return { ...env, ANYHOST_BACKUP_MS: PASS_MS, ANYHOST_SNAPSHOT_MS: PASS_MS }
}

test('a session snapshotted on one machine restores its newest snapshot on another, byte for byte, and R2 holds it only under backup/', async () => {
  const relay = await memoryRelay()
  const host = await backupOn(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  await host.backup.snapshot(SESSION, exportOf('Plan the trip\n'))
  await host.backup.snapshot(OTHER_SESSION, exportOf('Fix the login\n'))
  await host.backup.snapshot(SESSION, exportOf('Plan the trip\nBook the train\n'))

  const restored = join(laptop.folder, 'restored')
  const isFound = await laptop.backup.restore(SESSION, restored)

  expect(isFound).toBe(true)
  expect(readFileSync(restored, 'utf8')).toBe('Plan the trip\nBook the train\n')
  expect((await relay.keys('')).filter((key) => !key.startsWith('backup/'))).toEqual([])
}, 60_000)

test('a session with no snapshot restores nothing', async () => {
  const relay = await memoryRelay()
  const { backup, folder } = await backupOn(relay, HOST)
  await backup.snapshot(OTHER_SESSION, exportOf('Fix the login\n'))
  const restored = join(folder, 'restored')

  expect(await backup.restore(SESSION, restored)).toBe(false)
  expect(existsSync(restored)).toBe(false)
}, 60_000)

test('an export that fails part way leaves no snapshot', async () => {
  const relay = await memoryRelay()
  const { backup, folder } = await backupOn(relay, HOST)

  await expect(backup.snapshot(SESSION, ['sh', '-c', 'echo Plan; exit 1'])).rejects.toThrow('restic backup failed')

  expect(await backup.restore(SESSION, join(folder, 'restored'))).toBe(false)
}, 60_000)

test('an export that fails before its reader opens fails its snapshot at once, and leaves nothing that waits', async () => {
  const relay = await memoryRelay()
  const { backup, folder } = await backupOn(relay, HOST)
  const slowCat = join(folder, 'cat')
  const failing = join(folder, 'cmod')
  writeFileSync(slowCat, '#!/bin/sh\n/bin/sleep 0.3\nexec /bin/cat "$@"\n', { mode: 0o755 })
  writeFileSync(failing, '#!/bin/sh\nexit 3\n', { mode: 0o755 })

  await expect(backup.snapshot(SESSION, ['env', `PATH=${folder}:${process.env['PATH']}`, 'sh', '-c', EXPORT_TO_STDOUT, 'sh', failing, SESSION, join(folder, 'pipe')])).rejects.toThrow('restic backup failed')

  expect(await backup.restore(SESSION, join(folder, 'restored'))).toBe(false)
}, 15_000)

test("a machine's later snapshots list only the locks in R2, also once another machine added some", async () => {
  const relay = await memoryRelay()
  const { backup } = await backupOn(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  await backup.snapshot(SESSION, exportOf('Plan the trip\n'))
  await laptop.backup.snapshot(OTHER_SESSION, exportOf('Fix the login\n'))
  const listed: string[] = []
  relay.before = (op) => (op.op === 'list' ? void listed.push(op.prefix) : undefined)

  await backup.snapshot(SESSION, exportOf('Plan the trip\nBook the train\n'))

  expect(listed).toEqual(['backup/locks/', 'backup/locks/'])
}, 60_000)

test('a snapshot never counts on a file another machine removed since this one listed the backup', async () => {
  const relay = await memoryRelay()
  const { backup, folder } = await backupOn(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const removed = `${'Fix the login '.repeat(2000)}\n`
  await laptop.backup.snapshot(OTHER_SESSION, exportOf(removed), Date.parse('2026-11-01T09:00:00Z'))
  await laptop.backup.snapshot(OTHER_SESSION, exportOf('Fix the logout\n'), Date.parse('2026-11-20T09:00:00Z'))
  await backup.snapshot(SESSION, exportOf('Plan the trip\n'))
  await laptop.backup.forget([OTHER_SESSION], '7d')
  await laptop.backup.prune()

  await backup.snapshot(SESSION, exportOf(removed))

  const restored = join(folder, 'restored')
  expect(await laptop.backup.restore(SESSION, restored)).toBe(true)
  expect(readFileSync(restored, 'utf8')).toBe(removed)
}, 60_000)

test('two machines that snapshot into an empty bucket at once share one repository', async () => {
  const relay = await memoryRelay()
  const [host, laptop] = await Promise.all([backupOn(relay, HOST), backupOn(relay, LAPTOP)])
  await Promise.all([host.backup.snapshot(SESSION, exportOf('Plan the trip\n')), laptop.backup.snapshot(OTHER_SESSION, exportOf('Fix the login\n'))])

  const restored = join(laptop.folder, 'restored')
  expect(await laptop.backup.restore(SESSION, restored)).toBe(true)
  expect(readFileSync(restored, 'utf8')).toBe('Plan the trip\n')
}, 60_000)

test('forget keeps a snapshot a day for the days it is given, counted from the newest, and always the newest', async () => {
  const relay = await memoryRelay()
  const { backup } = await backupOn(relay, HOST)
  await backup.snapshot(OTHER_SESSION, exportOf('Fix the login\n'))
  for (const time of ['2026-11-01 09:00:00', '2026-11-08 09:00:00', '2026-11-10 09:00:00', '2026-11-10 17:00:00', '2026-11-14 09:00:00']) await backup.snapshot(SESSION, exportOf(time), Date.parse(`${time}Z`))

  await backup.forget([SESSION, OTHER_SESSION], '7d')

  const kept = await timesOf(backup, SESSION)
  expect(kept.map((time) => time.slice(0, 13))).toEqual(['2026-11-08T09', '2026-11-10T17', '2026-11-14T09'])
  expect(await backup.restore(OTHER_SESSION, join(temporaryFolder(), 'other'))).toBe(true)
}, 60_000)

test('the program snapshots a session as it changes, and again once it changed and the interval passed', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const transcript = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work', `${SESSION}.jsonl`)
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${SESSION}"}\n`
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, line('Plan the trip'))
  const restored = join(laptop.folder, 'restored')
  const holds = async (text: string): Promise<boolean> => (await laptop.backup.restore(SESSION, restored)) && readFileSync(restored, 'utf8').includes(text)

  await serveOn(withRestic(host.env))
  await until(() => holds('Plan the trip'), 'the first snapshot', 60_000)
  appendFileSync(transcript, line('Book the train'))
  await until(() => holds('Book the train'), 'the next snapshot', 60_000)

  expect(readFileSync(restored, 'utf8')).toBe(readFileSync(transcript, 'utf8'))
}, 120_000)

test("the program forgets a session's snapshots past its own backup.keep, and any other session's past 30 days", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const { backup } = await backupOn(relay, LAPTOP)
  const daysAgo = (days: number): number => Date.now() - days * 86_400_000
  for (const session of [SESSION, OTHER_SESSION]) for (const days of [40, 10, 1]) await backup.snapshot(session, exportOf(`${days} days ago`), daysAgo(days))
  const db = openDatabase(join(host.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  db.query("insert into sessions (id, tool, metadata) values (?, 'claude', ?), (?, 'claude', '')").run(SESSION, JSON.stringify({ metadata: { anyhost: { backup: { keep: '7d' } } } }), OTHER_SESSION)
  db.close()

  await serveOn(withRestic(host.env))
  await until(async () => (await timesOf(backup, OTHER_SESSION)).length === 2 && (await timesOf(backup, SESSION)).length === 1, 'the forget', 60_000)

  const daysOf = async (session: string): Promise<number[]> => (await timesOf(backup, session)).map((time) => Math.round((Date.now() - Date.parse(time)) / 86_400_000))
  expect(await daysOf(SESSION)).toEqual([1])
  expect(await daysOf(OTHER_SESSION)).toEqual([10, 1])
}, 120_000)

test("the program snapshots each mod's data folder with its files", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const { backup, folder } = await backupOn(relay, LAPTOP)
  const data = dataFolderOn(host, 'dent')
  mkdirSync(data)
  writeFileSync(join(data, 'settings.json'), '{"theme":"dark"}')

  await serveOn(withRestic(host.env))
  await until(async () => (await backup.newest()).has(`dent@${HOST.id}`), "the snapshot of the mod's data", 60_000)

  const restored = join(folder, 'restored')
  await spawnForTest([backup.program, 'restore', 'latest', '--tag', `session=dent@${HOST.id}`, '--target', restored, '--insecure-no-password', '--quiet', '--retry-lock', '1m'], { env: { ...process.env, ...backup.env } }).exited
  expect(readFileSync(join(restored, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
}, 120_000)

test('a session whose transcript left this machine is snapshotted from its journal, as the export cmod imports', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const home = host.env['HOME'] ?? ''
  const name = `projects/-work/${SESSION}.jsonl`
  const transcript = join(home, '.claude', name)
  const text = `{"type":"user","cwd":"${home}/work","message":{"role":"user","content":"Plan the trip"},"sessionId":"${SESSION}"}\n`
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, text)
  const writer = await serveOn({ ...host.env, ANYHOST_BACKUP_MS: PASS_MS })
  await whenUploaded(relay, () => isUploaded(relay, SESSION, 'Plan the trip'))
  await until(() => isIndexed(relay, HOST, SESSION), 'the index', 60_000)
  writer.child.kill()
  await writer.child.exited
  rmSync(transcript)
  const { backup, folder } = await backupOn(relay, LAPTOP)
  const restored = join(folder, 'restored')

  await serveOn(withRestic(host.env))
  await until(() => backup.restore(SESSION, restored), 'the snapshot from the journal', 60_000)

  const [header = '', entry = '', ...content] = readFileSync(restored, 'utf8').split('\n')
  expect(JSON.parse(header)).toMatchObject({ format: 'cmod-export', version: 2, harness: 'claude-code', session: SESSION, cwd: join(home, 'work'), roots: { home, claude: join(home, '.claude') } })
  expect(JSON.parse(entry)).toEqual({ name: `claude/${name}`, from: 0, length: text.length })
  expect(content.join('\n')).toBe(text)
}, 120_000)

test('a session only R2 holds is snapshotted while the export of a session here is still running', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const projects = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work')
  const line = (session: string, text: string): string => `{"type":"user","cwd":"${host.env['HOME']}/work","message":{"role":"user","content":"${text}"},"sessionId":"${session}"}\n`
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, `${SESSION}.jsonl`), line(SESSION, 'Plan the trip'))
  utimesSync(join(projects, `${SESSION}.jsonl`), new Date(), new Date(Date.now() - 3_600_000))
  writeFileSync(join(projects, `${OTHER_SESSION}.jsonl`), line(OTHER_SESSION, 'Fix the login'))
  const writer = await serveOn({ ...host.env, ANYHOST_BACKUP_MS: PASS_MS })
  await whenUploaded(relay, () => isUploaded(relay, SESSION, 'Plan the trip') && isUploaded(relay, OTHER_SESSION, 'Fix the login'))
  await until(() => isIndexed(relay, HOST, SESSION), 'the index', 60_000)
  writer.child.kill()
  await writer.child.exited
  rmSync(join(projects, `${SESSION}.jsonl`))
  holdExports(host.env)
  const { backup } = await backupOn(relay, LAPTOP)

  await serveOn(withRestic(host.env))
  await until(async () => (await backup.newest()).has(SESSION), 'the snapshot from the journal', 60_000)

  expect((await backup.newest()).has(OTHER_SESSION)).toBe(false)
}, 120_000)

test('a session that left files and no transcript is no failed snapshot', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const claude = join(host.env['HOME'] ?? '', '.claude')
  mkdirSync(join(claude, 'projects', '-work'), { recursive: true })
  mkdirSync(join(claude, 'session-env', SESSION), { recursive: true })
  writeFileSync(join(claude, 'projects', '-work', `${OTHER_SESSION}.jsonl`), `{"type":"user","message":{"role":"user","content":"Fix the login"},"sessionId":"${OTHER_SESSION}"}\n`)
  utimesSync(join(claude, 'projects', '-work', `${OTHER_SESSION}.jsonl`), new Date(), new Date(Date.now() - 3_600_000))
  writeFileSync(join(claude, 'session-env', SESSION, 'start.sh'), 'export TRIP=Lisbon\n')
  const { backup } = await backupOn(relay, LAPTOP)

  const { logged } = await serveOn(withRestic(host.env))
  await until(async () => (await backup.newest()).has(OTHER_SESSION), 'the snapshot of the session with a transcript', 60_000)

  expect(logged()).not.toContain(`snapshot ${SESSION}`)
}, 120_000)

test('a new machine that is alone shows the project names another machine backed up', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const copy = join(laptop.folder, 'marks')
  const isBackedUp = async (): Promise<boolean> => (await laptop.backup.restore(`database@mod:anyhost@${HOST.id}`, copy)) && readFileSync(copy, 'utf8').includes('Lisbon')
  const first = await serveOn(withRestic(host.env))
  await until(async () => (await anyhostOn(host.env, ['project-name', 'acme/trip', 'Lisbon'])).code === 0, 'the name', 20_000)
  await until(isBackedUp, 'the backup of the marks', 40_000)
  first.child.kill('SIGKILL')
  await first.child.exited
  databasesOn(relay, HOST).fail(new Error('gone'))

  const server = await machineFor(relay, WORKER)
  await serveOn(withRestic(server.env))
  const nameThere = async (): Promise<string | undefined> => ((await (await fetch('http://localhost/agents', { unix: server.socket })).json()) as { readonly projectNames?: Record<string, string> }).projectNames?.['acme/trip']
  await until(async () => (await nameThere()) === 'Lisbon', 'the name on the new machine', 40_000)
}, 120_000)
