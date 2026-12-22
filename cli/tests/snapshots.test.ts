import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openBackup } from '../src/backup.ts'
import { memoryRelay, until, welcomed, type MemoryRelay } from './memory.ts'
import { HOST, LAPTOP, machineFor, OTHER_SESSION, PASS_MS, roots, serveOn, SESSION, spawnForTest, temporaryFolder } from './program.ts'
import { test, whenTestEnds } from './test.ts'

const backupOn = async (relay: MemoryRelay, device: typeof HOST) => {
  const folder = temporaryFolder()
  const client = relay.connect(device, roots(folder))
  await welcomed(client)
  const backup = openBackup({ relay: client, device, folder, program: Bun.which('restic') ?? 'restic' })
  whenTestEnds(() => backup.close())
  return { backup, folder }
}

const exportOf = (text: string): readonly string[] => {
  const path = join(temporaryFolder(), 'export')
  writeFileSync(path, text)
  return ['cat', path]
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
  const snapshotAt = async (session: string, time: string): Promise<void> => {
    const child = spawnForTest([backup.program, 'backup', '--quiet', '--insecure-no-password', '--tag', `session=${session}`, '--time', time, '--stdin-filename', session, '--stdin'], { env: { ...process.env, ...backup.env }, stdin: Buffer.from(time) })
    if ((await child.exited) !== 0) throw new Error(await new Response(child.stderr).text())
  }
  await backup.snapshot(OTHER_SESSION, exportOf('Fix the login\n'))
  for (const time of ['2026-11-01 09:00:00', '2026-11-08 09:00:00', '2026-11-10 09:00:00', '2026-11-10 17:00:00', '2026-11-14 09:00:00']) await snapshotAt(SESSION, time)

  await backup.forget('7d')

  const child = spawnForTest([backup.program, 'snapshots', '--json', '--insecure-no-password'], { env: { ...process.env, ...backup.env } })
  const kept = (JSON.parse(await new Response(child.stdout).text()) as { readonly time: string; readonly tags: readonly string[] }[]).filter(({ tags }) => tags.includes(`session=${SESSION}`))
  expect(kept.map(({ time }) => time.slice(0, 13)).sort()).toEqual(['2026-11-08T09', '2026-11-10T17', '2026-11-14T09'])
  expect(await backup.restore(OTHER_SESSION, join(temporaryFolder(), 'other'))).toBe(true)
}, 60_000)

test('the program snapshots a session as it changes, and again once it changed and the interval passed', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  mkdirSync(join(host.env['XDG_DATA_HOME'] ?? '', 'anyhost'), { recursive: true })
  symlinkSync(Bun.which('restic') ?? 'restic', join(host.env['XDG_DATA_HOME'] ?? '', 'anyhost', 'restic'))
  const laptop = await backupOn(relay, LAPTOP)
  const transcript = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work', `${SESSION}.jsonl`)
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${SESSION}"}\n`
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, line('Plan the trip'))
  const restored = join(laptop.folder, 'restored')
  const holds = async (text: string): Promise<boolean> => (await laptop.backup.restore(SESSION, restored)) && readFileSync(restored, 'utf8').includes(text)

  await serveOn({ ...host.env, ANYHOST_BACKUP_MS: PASS_MS, ANYHOST_SNAPSHOT_MS: PASS_MS })
  await until(() => holds('Plan the trip'), 'the first snapshot', 60_000)
  appendFileSync(transcript, line('Book the train'))
  await until(() => holds('Book the train'), 'the next snapshot', 60_000)

  expect(readFileSync(restored, 'utf8')).toBe(readFileSync(transcript, 'utf8'))
}, 120_000)
