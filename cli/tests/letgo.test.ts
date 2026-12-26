import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openBackup, type Backup } from '../src/backup.ts'
import { captureCode, restoreCode } from '../src/code.ts'
import { journalOf, letGoOf, sealJournal, sealQuiet, startCode, writeIndex, type Capture, type Code } from '../src/capture.ts'
import type { Device } from '../src/device.ts'
import { isCodeWaiting } from '../src/kept.ts'
import { codeDue, copyCode, keepCode, letGo, letGoDue, letGoOfHeld } from '../src/letgo.ts'
import { restore } from '../src/resume.ts'
import { recordBackedUp, sessionsToBackUp } from '../src/snapshots.ts'
import { failTest, memoryRelay, type MemoryRelay } from './memory.ts'
import { captureOn, SESSION, temporaryFolder, uploadFiles } from './program.ts'
import { test, whenTestEnds } from './test.ts'

const mac: Device = { id: 'device-mac', name: 'mac', os: 'darwin', arch: 'arm64' }
const server: Device = { id: 'device-server', name: 'server', os: 'linux', arch: 'x64' }
const DAY_MS = 86_400_000
const restic = Bun.which('restic') ?? 'restic'
const code: Code = { captureCode, restoreCode }

const git = (cwd: string, ...args: readonly string[]): string => {
  const ran = Bun.spawnSync(['git', '-C', cwd, '-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args])
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString())
  return ran.stdout.toString()
}

const lineOf = (text: string, cwd: string): string => `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: text }, uuid: crypto.randomUUID(), sessionId: SESSION, timestamp: new Date().toISOString() })}\n`

function computerOn(relay: MemoryRelay, device: Device, home = join(temporaryFolder(), 'home')) {
  const state = temporaryFolder()
  let backup: Backup | undefined
  const { capture, roots } = captureOn(device, relay, home, state, code, 0, async ({ folder }) => ({ root: folder }) as Awaited<ReturnType<Capture['repositoryOf']>>, {
    backup: () => (backup ??= openBackup({ relay: capture.relay, device, folder: join(state, 'backup'), program: restic })),
  })
  whenTestEnds(() => backup?.close())
  const work = join(home, 'work')
  const transcript = join(roots.claudeHome, 'projects', '-work', `${SESSION}.jsonl`)
  mkdirSync(join(roots.claudeHome, 'projects', '-work'), { recursive: true })
  return { capture, roots, home, work, transcript }
}
type Computer = ReturnType<typeof computerOn>

async function snapshot({ capture }: Computer, isHeld = true): Promise<void> {
  const { paths, reached } = await sessionsToBackUp(capture.db, capture.device, isHeld ? await capture.holders.current() : new Map())
  await capture.backup().snapshotFiles('sessions', paths)
  recordBackedUp(capture.db, reached)
}

async function uploadCode({ capture, work }: Computer): Promise<void> {
  startCode(capture, SESSION, 'claude', failTest, true)
  while (capture.codeRuns.has(SESSION) || isCodeWaiting(capture.db, SESSION)) {
    await capture.codeRuns.get(SESSION)
    await uploadFiles(capture, SESSION, `${work}/`)
  }
}

const idleDays = (capture: Capture, days: number): void => void capture.db.query('update journals set written_at = ? where session = ?').run(Date.now() - days * DAY_MS, SESSION)

async function leaves({ capture, home }: Computer): Promise<void> {
  while (capture.codeRuns.size > 0) await Promise.all(capture.codeRuns.values())
  capture.relay.close()
  rmSync(home, { recursive: true })
}

const olderCopyIn = async (relay: MemoryRelay): Promise<string[]> => (await relay.keys('')).filter((key) => (key.startsWith(`journals/${SESSION}/`) && /\/(sealed|compacted)\//.test(key)) || key.startsWith(`chunks/${SESSION}/`))

async function sessionOn(computer: Computer): Promise<void> {
  const { capture, work, transcript } = computer
  mkdirSync(work, { recursive: true })
  git(work, 'init', '-q', '-b', 'main')
  writeFileSync(join(work, 'route.md'), 'Lisbon\n')
  git(work, 'add', '-A')
  git(work, 'commit', '-qm', 'Start the route')
  writeFileSync(transcript, lineOf('Plan the trip', work))
  await uploadFiles(capture, SESSION, transcript)
  await writeIndex(capture)
}

async function moveOlderCopy(computer: Computer): Promise<void> {
  await copyCode(computer.capture, failTest)
  await snapshot(computer)
  await letGoOfHeld(computer.capture, failTest)
}

test('a session unused for a day leaves the older store once the backup holds it, and restores whole on another machine, with an uncommitted edit, a staged file, an unpushed commit, and what was before a compaction', async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  const before = join(laptop.roots.claudeHome, 'projects', '-work', SESSION, 'summarized.jsonl')
  mkdirSync(join(laptop.roots.claudeHome, 'projects', '-work', SESSION))
  writeFileSync(before, lineOf('Before the compaction', laptop.work))
  await uploadFiles(laptop.capture, SESSION, before)
  writeFileSync(join(laptop.work, 'route.md'), 'Lisbon\nPorto\n')
  writeFileSync(join(laptop.work, 'hotels.md'), 'By the river\n')
  git(laptop.work, 'add', 'hotels.md')
  await uploadCode(laptop)
  idleDays(laptop.capture, 2)

  await sealJournal(laptop.capture, SESSION, 'claude', failTest)
  const held = await olderCopyIn(relay)
  await moveOlderCopy(laptop)
  const [left, transcript] = [await olderCopyIn(relay), readFileSync(laptop.transcript, 'utf8')]
  await leaves(laptop)
  const mini = computerOn(relay, server, laptop.home)
  const { cwd, later } = await restore(mini.capture, SESSION, { take: true, isMove: true })
  await later

  expect(held.length).toBeGreaterThan(0)
  expect(left).toEqual([])
  expect(cwd).toBe(laptop.work)
  expect(readFileSync(mini.transcript, 'utf8')).toBe(transcript)
  expect(readFileSync(before, 'utf8')).toContain('Before the compaction')
  expect(readFileSync(join(cwd, 'route.md'), 'utf8')).toBe('Lisbon\nPorto\n')
  expect(git(cwd, 'status', '--porcelain').trim().split('\n').map((line) => line.trim()).sort()).toEqual(['A  hotels.md', 'M route.md'])
  expect(git(cwd, 'log', '-1', '--format=%s').trim()).toBe('Start the route')
}, 60_000)

test('a session used again after it left the older store goes up whole from a new start, and restores with its newer turn and its newer edit', async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  writeFileSync(join(laptop.work, 'route.md'), 'Lisbon\nPorto\n')
  await uploadCode(laptop)
  idleDays(laptop.capture, 2)
  await moveOlderCopy(laptop)
  const end = journalOf(laptop.capture.db, SESSION)?.end ?? 0
  const isLetGo = letGoOf(laptop.capture.db, SESSION)

  appendFileSync(laptop.transcript, lineOf('Book the train', laptop.work))
  writeFileSync(join(laptop.work, 'route.md'), 'Lisbon\nPorto\nBraga\n')
  await uploadFiles(laptop.capture, SESSION, laptop.transcript)
  await uploadCode(laptop)
  await sealQuiet(laptop.capture, failTest)
  const transcript = readFileSync(laptop.transcript, 'utf8')
  await leaves(laptop)
  const mini = computerOn(relay, server, laptop.home)
  const { cwd } = await restore(mini.capture, SESSION, { take: true, isMove: true })

  expect([end > 0, isLetGo]).toEqual([true, 1])
  expect((await relay.keys(`journals/${SESSION}/`)).filter((key) => key.includes('/backup/'))).toEqual([])
  expect(readFileSync(mini.transcript, 'utf8')).toBe(transcript)
  expect(readFileSync(join(cwd, 'route.md'), 'utf8')).toBe('Lisbon\nPorto\nBraga\n')
}, 60_000)

test("while a session goes up again a restore reads the backup, and the machine that restored it uploads it whole", async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  writeFileSync(join(laptop.work, 'route.md'), 'Lisbon\nPorto\n')
  await uploadCode(laptop)
  idleDays(laptop.capture, 2)
  await moveOlderCopy(laptop)
  const transcript = readFileSync(laptop.transcript, 'utf8')
  appendFileSync(laptop.transcript, lineOf('Book the train', laptop.work))
  await uploadFiles(laptop.capture, SESSION, laptop.transcript)
  await leaves(laptop)
  const mini = computerOn(relay, server, laptop.home)

  const { cwd } = await restore(mini.capture, SESSION, { take: true, isMove: true })
  const restored = readFileSync(mini.transcript, 'utf8')
  await uploadFiles(mini.capture, SESSION, `${cwd}/`)
  await sealQuiet(mini.capture, failTest)
  await leaves(mini)
  const studio = computerOn(relay, { ...server, id: 'device-studio', name: 'studio' }, laptop.home)
  const again = await restore(studio.capture, SESSION, { take: true, isMove: true })

  expect(restored).toBe(transcript)
  expect((await relay.keys(`journals/${SESSION}/`)).filter((key) => key.includes('/backup/'))).toEqual([])
  expect(readFileSync(studio.transcript, 'utf8')).toBe(transcript)
  expect(readFileSync(join(again.cwd, 'route.md'), 'utf8')).toBe('Lisbon\nPorto\n')
}, 60_000)

test("a session's older copy stays until a snapshot holds its newest turn and its newest code", async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  await uploadCode(laptop)
  idleDays(laptop.capture, 2)
  await snapshot(laptop)
  const withoutCode = letGoDue(laptop.capture)
  await keepCode(laptop.capture, SESSION)
  const beforeSnapshot = letGoDue(laptop.capture)
  await snapshot(laptop)
  const held = letGoDue(laptop.capture)
  appendFileSync(laptop.transcript, lineOf('Book the train', laptop.work))
  const isLetGo = await letGo(laptop.capture, SESSION, failTest)

  expect([withoutCode, beforeSnapshot, held]).toEqual([[], [], [SESSION]])
  expect(isLetGo).toBe(false)
  expect(letGoOf(laptop.capture.db, SESSION)).toBe(0)
}, 60_000)

test('a session in use whose older copy is too big to tidy gives its code to the backup without a read of that copy, starts over, and restores whole after it', async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  await uploadCode(laptop)
  await sealJournal(laptop.capture, SESSION, 'claude', failTest)
  laptop.capture.db.query('update journals set compacted_kept = ?, compact_after = ? where session = ?').run(2 ** 60, 4_102_444_800_000, SESSION)
  const due = codeDue(laptop.capture)
  let isRead = false
  relay.before = (op) => {
    if (op.op === 'get' && op.key.startsWith(`journals/${SESSION}/`)) isRead = true
    return undefined
  }
  await copyCode(laptop.capture, failTest)
  await uploadCode(laptop)
  appendFileSync(laptop.transcript, lineOf('Book the hotel', laptop.work))
  await uploadFiles(laptop.capture, SESSION, laptop.transcript)
  const dueInUse = codeDue(laptop.capture)
  relay.before = () => undefined
  await moveOlderCopy(laptop)
  const left = await olderCopyIn(relay)

  utimesSync(laptop.transcript, new Date(), new Date())
  appendFileSync(laptop.transcript, lineOf('Book the train', laptop.work))
  await uploadFiles(laptop.capture, SESSION, laptop.transcript)
  await sealQuiet(laptop.capture, failTest)
  const transcript = readFileSync(laptop.transcript, 'utf8')
  await leaves(laptop)
  const mini = computerOn(relay, server, laptop.home)
  await restore(mini.capture, SESSION, { take: true, isMove: true })

  expect([due, dueInUse, isRead]).toEqual([[SESSION], [], false])
  expect(left).toEqual([])
  expect(letGoDue(laptop.capture)).toEqual([])
  expect(readFileSync(mini.transcript, 'utf8')).toBe(transcript)
}, 60_000)

test('a transcript deleted by hand after its session left the older store is named, and restores from an older snapshot', async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  await uploadCode(laptop)
  idleDays(laptop.capture, 8)
  await moveOlderCopy(laptop)
  const transcript = readFileSync(laptop.transcript, 'utf8')
  rmSync(laptop.transcript)
  const { paths, lost } = await sessionsToBackUp(laptop.capture.db, mac, new Map())
  await laptop.capture.backup().snapshotFiles('sessions', paths)

  const mini = computerOn(relay, server, laptop.home)
  await restore(mini.capture, SESSION, { take: true })

  expect([...lost]).toEqual([SESSION])
  expect(readFileSync(mini.transcript, 'utf8')).toBe(transcript)
}, 60_000)

test('a snapshot restores a file whose name holds the signs restic reads as a pattern', async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  const files = ['plan [draft].md', 'cost $HOME *.md', 'what?.md', 'back\\slash.md'].map((name) => join(temporaryFolder(), name))
  for (const path of files) writeFileSync(path, `In ${path}\n`)
  await laptop.capture.backup().snapshotFiles('sessions', files)

  const target = join(temporaryFolder(), 'restored')
  const missing = await laptop.capture.backup().restorePaths('sessions', mac.id, target, [...files, '/never/there.md'])

  expect(missing).toEqual(['/never/there.md'])
  expect(files.map((path) => readFileSync(join(target, path), 'utf8'))).toEqual(files.map((path) => `In ${path}\n`))
}, 60_000)

test('a rename or a second read of a session the backup holds starts no upload', async () => {
  const relay = await memoryRelay()
  const laptop = computerOn(relay, mac)
  await sessionOn(laptop)
  await uploadCode(laptop)
  idleDays(laptop.capture, 2)
  await moveOlderCopy(laptop)
  const [keys, side] = [(await relay.keys('')).length, join(laptop.roots.claudeHome, 'file-history', SESSION, 'plan@v1')]
  mkdirSync(join(laptop.roots.claudeHome, 'file-history', SESSION), { recursive: true })
  writeFileSync(side, 'A side file\n')

  await uploadFiles(laptop.capture, SESSION, laptop.transcript, side)
  const { paths } = await sessionsToBackUp(laptop.capture.db, mac, new Map())

  expect((await relay.keys('')).length).toBe(keys)
  expect(paths).toContain(side)
  expect([existsSync(side), statSync(side).size]).toEqual([true, 12])
}, 60_000)
