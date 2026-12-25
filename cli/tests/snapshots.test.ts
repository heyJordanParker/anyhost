import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Backup } from '../src/backup.ts'
import { openDatabase } from '../src/capture.ts'
import { backupOn, exportOf, installRestic } from './backups.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, databasesOn, dataFolderOn, HOST, LAPTOP, machineFor, OTHER_SESSION, PASS_MS, serveOn, SESSION, spawnForTest, temporaryFolder, WORKER } from './program.ts'
import { resultOf, test } from './test.ts'

const timesOf = async (backup: Backup, tag: string): Promise<string[]> => {
  const child = spawnForTest([backup.program, 'snapshots', '--json', '--tag', tag, '--insecure-no-password', '--no-lock'], { env: { ...process.env, ...backup.env } })
  return (JSON.parse((await new Response(child.stdout).text()) || '[]') as { readonly time: string }[]).map(({ time }) => time).sort()
}

const restoredFrom = async (backup: Backup, tag: string): Promise<string> => {
  const folder = temporaryFolder()
  await spawnForTest([backup.program, 'restore', 'latest', '--host', HOST.id, '--tag', tag, '--target', folder, '--insecure-no-password', '--quiet', '--no-lock'], { env: { ...process.env, ...backup.env }, stderr: 'ignore' }).exited
  return folder
}

const databaseIn = async (backup: Backup, name: string): Promise<string> => {
  const folder = await restoredFrom(backup, 'databases')
  const logs = await Array.fromAsync(new Bun.Glob(`**/databases/${encodeURIComponent(name)}/*.jsonl`).scan({ cwd: folder }))
  return logs.map((log) => readFileSync(join(folder, log), 'utf8')).join('')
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

test("one snapshot holds every file a computer names, costs the same calls however many changed, and skips a file that is gone", async () => {
  const relay = await memoryRelay()
  const host = await backupOn(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const files = Array.from({ length: 40 }, (_, index) => join(host.folder, 'projects', `session ${index}.jsonl`))
  mkdirSync(join(host.folder, 'projects'))
  for (const path of files) writeFileSync(path, `Plan ${path}\n`)
  const take = (): Promise<void> => host.backup.snapshotFiles('sessions', [...files, join(host.folder, 'gone')])
  await take()
  const callsWhile = async (changed: readonly string[]): Promise<number> => {
    let calls = 0
    for (const path of changed) appendFileSync(path, 'Book the train\n')
    relay.before = (op) => (op.op === 'list' || op.op === 'put' ? void calls++ : undefined)
    await take()
    relay.before = () => undefined
    return calls
  }

  const one = await callsWhile(files.slice(0, 1))
  const all = await callsWhile(files)

  expect(all).toBe(one)
  const restored = await restoredFrom(laptop.backup, 'sessions')
  expect(files.map((path) => readFileSync(join(restored, path), 'utf8'))).toEqual(files.map((path) => readFileSync(path, 'utf8')))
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

  expect(await resultOf(backup.snapshot(SESSION, ['sh', '-c', 'echo Plan; exit 1']))).toThrow('restic backup failed')

  expect(await backup.restore(SESSION, join(folder, 'restored'))).toBe(false)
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

  await backup.forget(`session=${SESSION}`, '7d')

  const kept = await timesOf(backup, `session=${SESSION}`)
  expect(kept.map((time) => time.slice(0, 13))).toEqual(['2026-11-08T09', '2026-11-10T17', '2026-11-14T09'])
  expect(await backup.restore(OTHER_SESSION, join(temporaryFolder(), 'other'))).toBe(true)
}, 60_000)

test('a restore and the cleanup of old snapshots never run at once, so neither waits for the other\'s lock', async () => {
  const relay = await memoryRelay()
  const folder = temporaryFolder()
  const [program, ran] = [join(folder, 'restic'), join(folder, 'ran')]
  writeFileSync(program, `#!/bin/sh\necho "start $1" >> '${ran}'\n'${Bun.which('restic')}' "$@"\ncode=$?\necho "end $1" >> '${ran}'\nexit $code\n`, { mode: 0o755 })
  const { backup } = await backupOn(relay, HOST, program)
  await backup.snapshot(SESSION, exportOf('Fix the login\n'))
  const restores = Array.from({ length: 3 }, (_, index) => backup.restore(SESSION, join(folder, `copy-${index}`)))

  const [, ...restored] = await Promise.all([backup.forget(`session=${SESSION}`, '7d').then(() => backup.prune()), ...restores, backup.restore(SESSION, join(folder, 'last'))])

  expect(restored).toEqual([true, true, true, true])
  const running = new Set<string>()
  const beside: string[] = []
  for (const line of readFileSync(ran, 'utf8').trim().split('\n')) {
    const [step = '', command = ''] = line.split(' ')
    if (step === 'end') running.delete(command)
    else {
      if (running.size > 0 && [command, ...running].some((each) => each === 'forget' || each === 'prune')) beside.push(`${command} beside ${[...running].join(' and ')}`)
      running.add(command)
    }
  }
  expect(beside).toEqual([])
}, 60_000)

const lineOf = (session: string, text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${session}"}\n`

test('the program snapshots the sessions used in the last 7 days together as one of them changes, with the files a resume reads and never the project it works in', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const claude = join(host.env['HOME'] ?? '', '.claude')
  const inWork = (...path: readonly string[]): string => join(claude, 'projects', '-work', ...path)
  const old = '33333333-4444-5555-6666-777777777777'
  const kept = [inWork(`${SESSION}.jsonl`), inWork(`${OTHER_SESSION}.jsonl`), join(claude, 'file-history', SESSION, 'plan@v1')]
  const project = join(host.env['HOME'] ?? '', 'trip')
  const left = [inWork(`${old}.jsonl`), inWork(SESSION, 'subagents', 'agent-1.jsonl'), inWork(SESSION, 'summarized', '1.jsonl'), join(project, 'route.md')]
  for (const path of [...kept, ...left]) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, lineOf(SESSION, 'Plan the trip'))
  }
  const weekAgo = new Date(Date.now() - 8 * 86_400_000)
  utimesSync(left[0] ?? '', weekAgo, weekAgo)
  const db = openDatabase(join(host.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  db.query('insert into files (session, path) values (?, ?)').run(SESSION, `${project}/`)
  db.close()
  const holdsAll = async (): Promise<boolean> => {
    const restored = await restoredFrom(laptop.backup, 'sessions')
    return kept.every((path) => existsSync(join(restored, path)) && readFileSync(join(restored, path), 'utf8') === readFileSync(path, 'utf8'))
  }

  await serveOn(withRestic(host.env))
  await until(holdsAll, 'the first snapshot', 60_000)
  appendFileSync(kept[0] ?? '', lineOf(SESSION, 'Book the train'))
  await until(holdsAll, 'the next snapshot', 60_000)

  const restored = await restoredFrom(laptop.backup, 'sessions')
  expect(left.filter((path) => existsSync(join(restored, path)))).toEqual([])
  expect([...(await laptop.backup.newest()).keys()]).toEqual([])
}, 120_000)

test("the program forgets this computer's old snapshots of its sessions after 7 days and of its mods' data after 30, and no other snapshot", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const { backup } = await backupOn(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const file = join(temporaryFolder(), 'plan')
  writeFileSync(file, 'Plan the trip\n')
  const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
  const take = async (from: Backup, device: string, tag: string): Promise<void> => {
    for (const days of [40, 10, 1]) await spawnForTest([from.program, 'backup', file, '--host', device, '--tag', tag, '--time', daysAgo(days), '--insecure-no-password', '--quiet'], { env: { ...process.env, ...from.env } }).exited
  }
  await backup.snapshot(SESSION, exportOf('Plan the trip\n'), Date.now() - 40 * 86_400_000)
  await take(backup, HOST.id, 'sessions')
  await take(backup, HOST.id, 'data')
  await take(laptop.backup, LAPTOP.id, 'sessions')

  await serveOn(withRestic(host.env))
  await until(async () => (await timesOf(laptop.backup, 'data')).length === 2, 'the forget', 60_000)

  expect((await timesOf(laptop.backup, 'sessions')).length).toBe(1 + 3)
  expect((await timesOf(laptop.backup, `session=${SESSION}`)).length).toBe(1)
}, 120_000)

test("the program snapshots each mod's data folder with its files", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const { backup } = await backupOn(relay, LAPTOP)
  const data = dataFolderOn(host, 'dent')
  const settings = join(data, 'settings.json')
  mkdirSync(data)
  writeFileSync(settings, '{"theme":"dark"}')

  await serveOn(withRestic(host.env))
  await until(async () => existsSync(join(await restoredFrom(backup, 'data'), settings)), "the snapshot of the mod's data", 60_000)

  expect(readFileSync(join(await restoredFrom(backup, 'data'), settings), 'utf8')).toBe('{"theme":"dark"}')
}, 120_000)

test('a new machine that is alone shows the project names another machine backed up', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const isBackedUp = async (): Promise<boolean> => (await databaseIn(laptop.backup, 'mod:anyhost')).includes('Lisbon')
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

test('a new machine that is alone gets the whole Board another machine backed up, with a post written after the first snapshot', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const here = databasesOn(relay, HOST)
  await here.create({ name: 'board', isReplicated: true })
  await here.create({ name: 'mod:dent', isReplicated: false })
  here.put('board', { id: 'e/1', body: { text: 'Plan the trip' }, base: null })
  here.put('mod:dent', { id: 'draft', body: { text: 'Only on the host' }, base: null })
  const first = await serveOn(withRestic(host.env))
  await until(async () => (await databaseIn(laptop.backup, 'board')).includes('Plan the trip'), 'the first snapshot', 40_000)
  here.put('board', { id: 'e/2', body: { text: 'Book the train' }, base: null })
  await until(async () => (await databaseIn(laptop.backup, 'board')).includes('Book the train'), 'the next snapshot', 40_000)
  first.child.kill('SIGKILL')
  await first.child.exited
  here.fail(new Error('gone'))

  const server = await machineFor(relay, WORKER)
  const there = databasesOn(relay, WORKER)
  await serveOn(withRestic(server.env))
  await until(() => there.names().includes('board') && there.ids('board').length === 2, 'the Board on the new machine', 40_000)

  expect([there.get('board', 'e/1'), there.get('board', 'e/2')]).toEqual([here.get('board', 'e/1'), here.get('board', 'e/2')])
  expect(there.names()).not.toContain('mod:dent')
}, 120_000)

test('the logs come back from a folder whose path holds a hidden folder, as every real one does', async () => {
  const relay = await memoryRelay()
  const host = await backupOn(relay, HOST)
  const laptop = await backupOn(relay, LAPTOP)
  const logs = join(host.folder, '.local', 'state', 'databases')
  mkdirSync(join(logs, 'board'), { recursive: true })
  writeFileSync(join(logs, 'board', '1.jsonl'), '{}\n')
  await host.backup.snapshotFiles('databases', [logs])

  const [restored = ''] = await laptop.backup.restoreFiles('databases', HOST.id, temporaryFolder(), [])

  expect(readFileSync(join(restored, 'board', '1.jsonl'), 'utf8')).toBe('{}\n')
}, 60_000)
