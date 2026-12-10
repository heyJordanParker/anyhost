import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeIndex, type Capture } from '../src/capture.ts'
import type { Device, MachineRoots } from '../src/device.ts'
import { purgeSession } from '../src/purges.ts'
import { agentsOf } from '../src/sessions.ts'
import { askPurge, sharedOf } from '../src/shared.ts'
import { memoryRelay, type MemoryRelay } from './memory.ts'
import { captureOn, metadataLine, OTHER_SESSION, SESSION, uploadFiles } from './program.ts'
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

const readOf = (capture: Capture) => async () => ({ shared: await sharedOf(capture.relay), agents: (await agentsOf(capture)).agents, onScreen: new Set<string>() })

test('purging refuses an agent with no parent, even one asked to purge, and its journal and files stay', async () => {
  const relay = await memoryRelay()
  const { capture, parent } = await family(relay)
  const journal = await relay.keys(`journals/${PARENT}/`)
  await askPurge(capture.relay, PARENT)

  const refused = await purgeSession(capture, PARENT, readOf(capture)).then(() => '', (error: unknown) => (error instanceof Error ? error.message : String(error)))

  expect(journal.length).toBeGreaterThan(0)
  expect(refused).toBe(`anyhost purges no ${PARENT.slice(0, 8)}: it has no parent, and anyhost purges only a subagent.`)
  expect(await relay.keys(`journals/${PARENT}/`)).toEqual(journal)
  expect(existsSync(parent)).toBe(true)
})

test("a deleted subagent's purge removes its journal, chunks and files, keeps its row as Purged, and leaves its parent whole", async () => {
  const relay = await memoryRelay()
  const { capture, parent, child } = await family(relay)
  const parentJournal = await relay.keys(`journals/${PARENT}/`)
  const childJournal = await relay.keys(`journals/${CHILD}/`)
  await askPurge(capture.relay, CHILD)

  await purgeSession(capture, CHILD, readOf(capture))
  const listed = (await agentsOf(capture)).agents.find(({ id }) => id === CHILD)

  expect(childJournal.length).toBeGreaterThan(0)
  expect([await relay.keys(`journals/${CHILD}/`), await relay.keys(`chunks/${CHILD}/`), existsSync(child)]).toEqual([[], [], false])
  expect({ title: listed?.title, parent: listed?.parent, state: listed?.state }).toEqual({ title: 'Book the hotel', parent: PARENT, state: 'purged' })
  expect([await relay.keys(`journals/${PARENT}/`), existsSync(parent)]).toEqual([parentJournal, true])
})
