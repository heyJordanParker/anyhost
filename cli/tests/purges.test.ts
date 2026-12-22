import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeIndex, type Capture } from '../src/capture.ts'
import type { Device, MachineRoots } from '../src/device.ts'
import { purgeSession } from '../src/purges.ts'
import { agentsOf } from '../src/sessions.ts'
import { askPurge } from '../src/shared.ts'
import { MARKS_DATABASE } from '../src/marks.ts'
import { memoryRelay, statusOn, until, type MemoryRelay } from './memory.ts'
import { captureOn, databasesOn, machineFor, metadataLine, OTHER_SESSION, PASS_MS, serveOn, SESSION, uploadFiles, WORKER } from './program.ts'
import { test } from './test.ts'

const mac: Device = { id: 'device-mac', name: 'mac', os: 'darwin', arch: 'arm64' }
const PARENT = SESSION
const CHILD = OTHER_SESSION

const transcriptOf = (roots: MachineRoots, session: string, prompt: string): string => {
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":${JSON.stringify(prompt)}},"cwd":"/work","sessionId":"${session}"}\n`)
  return transcript
}

async function family(relay: MemoryRelay): Promise<{ readonly capture: Capture; readonly parent: string; readonly child: string }> {
  const { roots, capture } = captureOn(mac, relay)
  const parent = transcriptOf(roots, PARENT, 'Plan the trip')
  const child = transcriptOf(roots, CHILD, 'Book the hotel')
  appendFileSync(child, metadataLine({ parent: PARENT }))
  await uploadFiles(capture, PARENT, parent)
  await uploadFiles(capture, CHILD, child)
  await writeIndex(capture)
  return { capture, parent, child }
}

const readOf = (capture: Capture) => async () => ({ shared: capture.marks.shared(), agents: (await agentsOf(capture)).agents, onScreen: new Set<string>() })

test('purging refuses an agent with no parent, even one asked to purge, and its journal and files stay', async () => {
  const relay = await memoryRelay()
  const { capture, parent } = await family(relay)
  const journal = await relay.journal(PARENT)
  await askPurge(capture.marks, PARENT)

  const refused = await purgeSession(capture, PARENT, readOf(capture)).then(() => '', (error: unknown) => (error instanceof Error ? error.message : String(error)))

  expect(journal.length).toBeGreaterThan(0)
  expect(refused).toBe(`anyhost purges no ${PARENT.slice(0, 8)}: it has no parent, and anyhost purges only a subagent.`)
  expect(await relay.journal(PARENT)).toEqual(journal)
  expect(existsSync(parent)).toBe(true)
})

test("a deleted subagent's purge removes its journal, chunks and files, keeps its row as Purged, and leaves its parent whole", async () => {
  const relay = await memoryRelay()
  const { capture, parent, child } = await family(relay)
  const parentJournal = await relay.journal(PARENT)
  const childJournal = await relay.journal(CHILD)
  await askPurge(capture.marks, CHILD)

  await purgeSession(capture, CHILD, readOf(capture))
  const listed = (await agentsOf(capture)).agents.find(({ id }) => id === CHILD)

  expect(childJournal.length).toBeGreaterThan(0)
  expect([await relay.journal(CHILD), await relay.keys(`chunks/${CHILD}/`), existsSync(child)]).toEqual([[], [], false])
  expect({ title: listed?.title, parent: listed?.parent, state: listed?.state }).toEqual({ title: 'Book the hotel', parent: PARENT, state: 'purged' })
  expect([await relay.journal(PARENT), existsSync(parent)]).toEqual([parentJournal, true])
})

test('a subagent settled past the purge days keeps its history while another machine cannot be read, also after a restart, and goes once every machine was read', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, mac)
  await machineFor(relay, WORKER)
  const theirs = databasesOn(relay, WORKER)
  await theirs.create({ name: MARKS_DATABASE, isReplicated: true })
  theirs.fail(new Error('asleep'))
  const folder = join(laptop.env['HOME'] ?? '', '.claude', 'projects', '-work')
  mkdirSync(folder, { recursive: true })
  const child = join(folder, `${CHILD}.jsonl`)
  const longAgo = new Date(Date.now() - 60 * 86_400_000)
  writeFileSync(child, `${JSON.stringify({ type: 'user', timestamp: longAgo.toISOString(), cwd: '/work', sessionId: CHILD, message: { role: 'user', content: 'Book the hotel' } })}\n${metadataLine({ parent: PARENT })}`)
  utimesSync(child, longAgo, longAgo)
  const env = { ...laptop.env, ANYHOST_BACKUP_MS: PASS_MS }
  const isDue = async (): Promise<boolean> => (await statusOn(laptop.socket)).purges.some(({ id }) => id === CHILD)
  const asked = (): number => theirs.calls.filter((call) => call === 'changes').length
  const refusedTwice = async (): Promise<void> => {
    await until(isDue, 'the subagent coming due', 20_000)
    const before = asked()
    await until(() => asked() >= before + 2, 'two passes asking the other machine', 20_000)
  }

  const first = await serveOn(env)
  await refusedTwice()
  first.child.kill('SIGKILL')
  await first.child.exited
  await serveOn(env)
  await refusedTwice()
  const isKept = existsSync(child)
  theirs.fail(undefined)
  await until(() => !existsSync(child), 'the purge', 30_000)

  expect(isKept).toBe(true)
}, 120_000)
