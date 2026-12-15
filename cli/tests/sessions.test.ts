import { Database } from 'bun:sqlite'
import type { Metadata } from '@cmodjs/core/records.js'
import { expect } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { checkoutOf, compressHot, followSummary, FRAME_BYTES, journalOf, QUIET_MS, recordSummary, relistSessions, seal, sealQuiet, uploadSessions, writeIndex, type Capture } from '../src/capture.ts'
import { NOTHING_SHOWN } from '../src/activity.ts'
import { HeldElsewhere, takeClaim } from '../src/claims.ts'
import { devicesOf, type Device, type MachineRoots } from '../src/device.ts'
import { restore } from '../src/resume.ts'
import { agentsOf, downloadJournal, listSessions, type Agent } from '../src/sessions.ts'
import type { AgentStatus } from '../../relay/protocol.ts'
import { organize, pin, settle, sharedOf, snooze, type Organize, type Shared } from '../src/shared.ts'
import { movedTo, orderDropOf, pinDropOf } from '../../herdr/anyhost/lists.js'
import { copyT3Marks } from '../src/t3.ts'
import { SUMMARY_RULES } from '../src/transcript.ts'
import { test } from './test.ts'
import { failTest, memoryRelay, until, type MemoryRelay } from './memory.ts'
import { captureOn, SESSION, temporaryFolder, uploadFiles } from './program.ts'

const mac: Device = { id: 'device-mac', name: 'mac', os: 'darwin', arch: 'arm64' }
const server: Device = { id: 'device-server', name: 'server', os: 'linux', arch: 'x64' }
async function captured(relay: MemoryRelay, device: Device, session: string, prompt: string, cwd = '/work'): Promise<Capture> {
  const { roots, capture } = captureOn(device, relay)
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":${JSON.stringify(prompt)}},"cwd":"${cwd}","sessionId":"${session}"}\n`)
  await uploadFiles(capture, session, transcript)
  await writeIndex(capture)
  return capture
}

function transcriptOf(roots: MachineRoots, session: string, prompt: string): string {
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":${JSON.stringify(prompt)}},"cwd":"/work","sessionId":"${session}"}\n`)
  return transcript
}


test("a session the index alone lists, or whose row predates its last reply, is summarized once from its transcript's head and tail, and a Codex journal that never held its rollout stays unlisted", async () => {
  const relay = await memoryRelay()
  const [home, state] = [join(temporaryFolder(), 'home'), join(temporaryFolder(), 'state')]
  const { roots, capture: before } = captureOn(mac, relay, home, state)
  const kept = 'aaaaaaaa-0000-0000-0000-000000000001'
  const older = 'bbbbbbbb-0000-0000-0000-000000000002'
  const codex = '01a184d3-0f52-7951-bfb3-87495207e7d0'
  const line = (value: object): string => `${JSON.stringify(value)}\n`
  const prompt = (session: string, text: string): string => line({ type: 'user', timestamp: '2026-11-01T09:00:00.000Z', message: { role: 'user', content: text }, cwd: '/work', sessionId: session })
  const reply = (session: string, text: string, at: string): string => line({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }] }, cwd: '/work', sessionId: session })
  const keptTranscript = transcriptOf(roots, kept, 'Plan the release')
  writeFileSync(keptTranscript, prompt(kept, 'Plan the release'))
  const olderTranscript = transcriptOf(roots, older, 'Fix the deploy')
  writeFileSync(olderTranscript, `${prompt(older, 'Fix the deploy')}${reply(older, 'The deploy works again.', '2026-11-02T10:00:00.000Z')}`)
  await uploadFiles(before, kept, keptTranscript)
  await uploadFiles(before, older, olderTranscript)
  await writeIndex(before)
  before.db.query('delete from sessions where id = ?').run(kept)
  before.db.query("update sessions set last_said = '' where id = ?").run(older)
  const filler = line({ type: 'progress', data: 'x'.repeat(1000) }).repeat(1500)
  appendFileSync(keptTranscript, `${filler}{"type":"assistant","message":{"content":[{"type":"text","text":"cut off\n${filler}${reply(kept, 'Released 1.2.0.', '2026-11-03T11:00:00.000Z')}`)
  const rollout = join(roots.codexHome, 'sessions', '2026', '10', '29', `rollout-2026-10-29T01-23-06-${codex}.jsonl.zst`)
  mkdirSync(dirname(rollout), { recursive: true })
  writeFileSync(rollout, await compressHot(new TextEncoder().encode(line({ type: 'session_meta', payload: { id: codex, cwd: '/work', originator: 'codex_exec' } }))))
  const index = JSON.parse(new TextDecoder().decode(await relay.read(`sessions/${mac.id}/index.json`))) as object[]
  const codexEntry = { id: codex, tool: 'codex', title: '', firstPrompt: '', cwd: '', repo: '', repoFolder: '', entrypoint: '', lastActivity: '2026-11-11T08:00:00.000Z', size: 120, deleted: false }
  await before.relay.runOne({ op: 'put', key: `sessions/${mac.id}/index.json`, bytes: new TextEncoder().encode(JSON.stringify([...index, codexEntry])) })
  await before.relay.runOne({ op: 'put', key: `journals/${codex}/hot/0000000000000000.zst`, bytes: await compressHot(new TextEncoder().encode('{}\n')) })
  const { capture } = captureOn(mac, relay, home, state)

  expect(await relistSessions(capture)).toBe(2)
  await writeIndex(capture)

  const listed = (await listSessions(capture)).map(({ id, firstPrompt, lastSaid, lastActivity }) => ({ id, firstPrompt, lastSaid, lastActivity }))
  expect(listed.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: kept, firstPrompt: 'Plan the release', lastSaid: 'Released 1.2.0.', lastActivity: '2026-11-03T11:00:00.000Z' },
    { id: older, firstPrompt: 'Fix the deploy', lastSaid: 'The deploy works again.', lastActivity: '2026-11-02T10:00:00.000Z' },
  ])
  expect(await relistSessions(capture)).toBe(0)
})

test("a row an older anyhost summarized as a tool it ran shows the transcript's own last reply once the program starts, or none when the transcript holds none", async () => {
  const relay = await memoryRelay()
  const [home, state] = [join(temporaryFolder(), 'home'), join(temporaryFolder(), 'state')]
  const { roots, capture: before } = captureOn(mac, relay, home, state)
  const [replied, ranOnly] = [crypto.randomUUID(), crypto.randomUUID()]
  const said = (session: string, content: object[]): string => `${JSON.stringify({ type: 'assistant', cwd: '/work', sessionId: session, message: { role: 'assistant', content } })}\n`
  const bash = { type: 'tool_use', name: 'Bash', input: { command: 'bun test' } }
  writeFileSync(transcriptOf(roots, replied, 'Fix the deploy'), `${readFileSync(transcriptOf(roots, replied, 'Fix the deploy'), 'utf8')}${said(replied, [{ type: 'text', text: 'The deploy works again.' }])}${said(replied, [bash])}`)
  writeFileSync(transcriptOf(roots, ranOnly, 'Run the tests'), `${readFileSync(transcriptOf(roots, ranOnly, 'Run the tests'), 'utf8')}${said(ranOnly, [bash])}`)
  for (const session of [replied, ranOnly]) await uploadFiles(before, session, join(roots.claudeHome, 'projects', '-work', `${session}.jsonl`))
  before.db.query("update sessions set last_said = 'Bash: bun test', titled = ? where id in (?, ?)").run(SUMMARY_RULES - 1, replied, ranOnly)
  const { capture } = captureOn(mac, relay, home, state)

  await relistSessions(capture)

  const lastSaid = (session: string): string | undefined => capture.db.query<{ last_said: string }, [string]>('select last_said from sessions where id = ?').get(session)?.last_said
  expect([lastSaid(replied), lastSaid(ranOnly)]).toEqual(['The deploy works again.', ''])
})

const NOW = Date.parse('2026-11-15T12:00:00.000Z')
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString()
const idOf = (n: number): string => `aaaaaaaa-0000-0000-0000-00000000000${n}`

async function listedWith(sessions: readonly { readonly lastActivity: string; readonly lastPromptAt?: string; readonly parent?: string; readonly source?: string; readonly cwd?: string }[], shared: object, statuses: Readonly<Record<string, AgentStatus>> = {}) {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  const entry = { tool: 'claude', title: '', firstPrompt: 'Plan the trip', cwd: '/work', repo: '', repoFolder: '', entrypoint: 'cli', size: 10, lastPromptAt: '', source: '' }
  await relay.objects.put(`sessions/${mac.id}/index.json`, new TextEncoder().encode(JSON.stringify(sessions.map((session, at) => ({ ...entry, id: idOf(at + 1), ...session })))))
  await relay.objects.put('shared.json', new TextEncoder().encode(JSON.stringify(shared)))
  const listed = await agentsOf(capture, { ...NOTHING_SHOWN, statuses }, undefined, new Map(), undefined, NOW)
  const byId = (field: 'state' | 'stateSince' | 'isAsking' | 'snoozedUntil') => sessions.map((_, at) => listed.agents.find(({ id }) => id === idOf(at + 1))?.[field])
  return { capture, relay, listed, byId }
}

const parentsIn = async (capture: Capture): Promise<(string | undefined)[]> => {
  const { agents } = await agentsOf(capture)
  return [1, 2, 3, 4, 5].map((n) => agents.find(({ id }) => id === idOf(n))?.parent)
}
const recent = { lastActivity: hoursAgo(1) }

test('a task a subagent starts lists under the agent above that subagent', async () => {
  const { capture } = await listedWith([recent, { ...recent, parent: idOf(1) }, { ...recent, parent: idOf(2) }, recent, recent], {})

  expect(await parentsIn(capture)).toEqual(['', idOf(1), idOf(1), '', ''])
})

test('a fork an agent starts lists under the agent at the top of it, whichever session it copies', async () => {
  const { capture } = await listedWith([recent, { ...recent, parent: idOf(1), source: idOf(1) }, { ...recent, parent: idOf(1), source: idOf(4) }, recent, { ...recent, parent: idOf(2), source: idOf(4) }], {})

  expect(await parentsIn(capture)).toEqual(['', idOf(1), idOf(1), '', idOf(1)])
})

test("a fork you make lists beside the session it copies: an agent's at the top, and a subagent's under that subagent's agent", async () => {
  const { capture } = await listedWith([recent, { ...recent, parent: idOf(1) }, { ...recent, source: idOf(1) }, { ...recent, source: idOf(2) }, recent], {})

  expect(await parentsIn(capture)).toEqual(['', idOf(1), '', idOf(1), ''])
})

test("a session an agent runs in a temporary folder, as a probe started outside any agent's tasks, stays off the list, while a task in one lists under its agent", async () => {
  const { listed } = await listedWith([recent, { ...recent, cwd: '/private/tmp/probe' }, { ...recent, cwd: '/tmp/probe', parent: idOf(1) }], {})
  expect(listed.agents.map(({ id, parent }) => [id, parent])).toEqual([
    [idOf(1), ''],
    [idOf(3), idOf(1)],
  ])
})

test('a pin clears a settle and a snooze, and a settle clears a pin and a snooze', async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  const session = idOf(1)
  const stateOf = (shared: Shared) => ({ pinned: shared.pinned[session] !== undefined, settled: shared.settled[session]?.settled, snoozed: shared.snoozed[session] !== undefined })

  await pin(capture.relay, session, true)
  const pinnedAndSnoozed = stateOf(await snooze(capture.relay, session, hoursAgo(-24)))
  const settled = stateOf(await settle(capture.relay, session, true))
  await snooze(capture.relay, session, hoursAgo(-24))
  const pinned = stateOf(await pin(capture.relay, session, true))

  expect(pinnedAndSnoozed).toEqual({ pinned: true, settled: false, snoozed: true })
  expect(settled).toEqual({ pinned: false, settled: true, snoozed: false })
  expect(pinned).toEqual({ pinned: true, settled: false, snoozed: false })
})

test('a restore of a deleted session brings its transcript back as it was before the deletion, so it lists as a session again', async () => {
  const relay = await memoryRelay()
  const session = 'aaaaaaaa-0000-0000-0000-000000000001'
  const { roots, capture } = captureOn(mac, relay)
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  const line = (home: string): string => `{"type":"user","message":{"role":"user","content":"Run the eval worker"},"cwd":"${home}/work","sessionId":"${session}"}\n`
  mkdirSync(dirname(transcript), { recursive: true })
  mkdirSync(join(roots.home, 'work'))
  writeFileSync(transcript, line(roots.home))
  await uploadFiles(capture, session, transcript)
  rmSync(transcript)
  await uploadFiles(capture, session, transcript)
  await writeIndex(capture)
  const restorer = captureOn(server, relay)

  await restore(restorer.capture, session, { take: true })

  expect(readFileSync(join(restorer.roots.home, '.claude', 'projects', '-work', `${session}.jsonl`), 'utf8')).toBe(line(restorer.roots.home))
  expect((await listSessions(restorer.capture)).find(({ id, device }) => id === session && device === server.id)?.deleted).toBe(false)
})

test('a session another machine resumed refuses resume without --take, and --take takes it back', async () => {
  const relay = await memoryRelay()
  const session = 'aaaaaaaa-0000-0000-0000-000000000001'
  const onMac = await captured(relay, mac, session, 'Plan the release', temporaryFolder())
  const onServer = captureOn(server, relay)
  await restore(onServer.capture, session, { take: false })

  await expect(restore(onMac, session, { take: false })).rejects.toThrow(`This session continues on server. Run anyhost resume ${session} --take to continue it here.`)
  await expect(takeClaim(onMac.relay, session, { take: false })).rejects.toBeInstanceOf(HeldElsewhere)
  await restore(onMac, session, { take: true })
  expect((await relay.claims()).get(session)).toBe(mac.id)
})

test('a journal compacted after its transcript went up whole twice and its code changed restores the same files and code from fewer bytes, once the next seal deleted what it replaced', async () => {
  const relay = await memoryRelay()
  const session = 'abababab-0000-4000-8000-00000000000c'
  const home = join(temporaryFolder(), 'home')
  const cwd = join(home, 'work', 'shop')
  const transcript = join(home, '.claude', 'projects', '-work-shop', `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  const sha256 = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
  const partOf = (hash: string): string => `anyhost:code/${session}/parts/${hash}`
  const codeOf = (bytes: Uint8Array): { header: Uint8Array; parts: { path: string; bytes: Uint8Array }[] } => ({
    header: new TextEncoder().encode(`${JSON.stringify({ session, parts: [[sha256(bytes), bytes.length, 'record']] })}\n`),
    parts: [{ path: partOf(sha256(bytes)), bytes }],
  })
  const uncommitted = 256 * 1024
  let code = codeOf(crypto.getRandomValues(new Uint8Array(uncommitted)))
  const writer = captureOn(mac, relay, home, undefined, { captureCode: async () => code, restoreCode: async () => '' }).capture
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":${JSON.stringify(text)}},"cwd":${JSON.stringify(cwd)},"sessionId":"${session}"}\n`
  const uploaded = async (): Promise<void> => {
    await uploadFiles(writer, session, transcript)
    await writer.codeRuns.get(session)
    await uploadFiles(writer, session, `${cwd}/`)
  }
  writeFileSync(transcript, line('Ship it'))
  await uploaded()
  writeFileSync(transcript, `${line('Ship it, with its tests')}${line('Again')}`)
  await uploaded()
  appendFileSync(transcript, line('Once more'))
  code = codeOf(crypto.getRandomValues(new Uint8Array(uncommitted)))
  await uploaded()
  writeFileSync(transcript, `${line('Ship it, with its tests and docs')}${line('Again')}${line('Once more')}`)
  await uploaded()
  await writeIndex(writer)

  const journalBytes = async (): Promise<number> => (await relay.objects.list({ prefix: `journals/${session}/` })).objects.reduce((total, { size }) => total + size, 0) + (await relay.hot(session)).reduce((total, { length }) => total + length, 0)
  const restoredHome = join(temporaryFolder(), 'home')
  const restoredBy = async (device: Device): Promise<{ capture: Capture; files: Record<string, string>; code: string[] }> => {
    rmSync(restoredHome, { recursive: true, force: true })
    const given: string[] = []
    const restoreCode = async (header: Uint8Array, readPart: (path: string) => Promise<Uint8Array>, folder: string): Promise<string> => {
      const { parts } = JSON.parse(new TextDecoder().decode(header)) as { parts: [string, number, string][] }
      given.push(new TextDecoder().decode(header), folder)
      for (const [hash] of parts) given.push(sha256(await readPart(partOf(hash))))
      return folder
    }
    const { capture } = captureOn(device, relay, restoredHome, undefined, { captureCode: async () => undefined, restoreCode }, 0)
    await restore(capture, session, { take: true })
    const files = readdirSync(restoredHome, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    return { capture, files: Object.fromEntries(files.map((entry) => [relative(restoredHome, join(entry.parentPath, entry.name)), readFileSync(join(entry.parentPath, entry.name), 'utf8')])), code: given }
  }
  const before = await restoredBy(server)
  const bytesBefore = await journalBytes()

  await sealQuiet(before.capture, failTest, Date.now() + QUIET_MS + 1)
  await sealQuiet(before.capture, failTest, Date.now() + QUIET_MS + 2)
  const keys = await relay.keys(`journals/${session}/`)
  expect(keys.map((key) => key.split('/')[2])).toEqual(['compacted'])
  const after = await restoredBy({ id: 'device-c', name: 'laptop', os: 'linux', arch: 'arm64' })

  expect(after.files).toEqual(before.files)
  expect(Object.values(after.files)).toContain(`${line('Ship it, with its tests and docs').replaceAll(home, restoredHome)}${line('Again').replaceAll(home, restoredHome)}${line('Once more').replaceAll(home, restoredHome)}`)
  expect(after.code).toEqual(before.code)
  expect(after.code).toEqual([new TextDecoder().decode(code.header), join(restoredHome, 'work', 'shop'), sha256(code.parts[0]?.bytes ?? new Uint8Array())])
  expect(journalOf(after.capture.db, session)?.end).toBe(journalOf(before.capture.db, session)?.end)
  expect(await journalBytes()).toBeLessThan(bytesBefore - uncommitted)
})

test("restore onto another home rewrites the writer's paths, and a /rewind backup of a plan as its plan, while a working folder backup keeps its bytes", async () => {
  const relay = await memoryRelay()
  const session = 'ffffffff-0000-4000-8000-000000000006'
  const first = join(temporaryFolder(), 'alice')
  const second = join(temporaryFolder(), 'bob')
  const encoded = (path: string): string => path.replace(/[^a-zA-Z0-9]/g, '-')
  const a = captureOn(mac, relay, first)
  const b = captureOn(server, relay, second)
  const at = (home: string) => ({
    transcript: join(home, '.claude', 'projects', encoded(join(home, 'work', 'shop')), `${session}.jsonl`),
    plan: join(home, '.claude', 'plans', 'shop.md'),
    planBackup: join(home, '.claude', 'file-history', session, 'aaaa1111@v1'),
    notesBackup: join(home, '.claude', 'file-history', session, 'bbbb2222@v1'),
  })
  const there = at(first)
  for (const path of Object.values(there)) mkdirSync(dirname(path), { recursive: true })
  const plan = `# Shop\n\nRead ${join(first, '.claude', 'plans', 'shop.md')} again.\n`
  const tracked = { [there.plan]: { backupFileName: 'aaaa1111@v1', version: 1 }, 'notes.md': { backupFileName: 'bbbb2222@v1', version: 1 } }
  writeFileSync(
    there.transcript,
    `{"type":"user","message":{"role":"user","content":"Plan the shop"},"cwd":${JSON.stringify(join(first, 'work', 'shop'))},"sessionId":"${session}"}\n` +
      `{"type":"file-history-snapshot","messageId":"m1","snapshot":{"messageId":"m1","trackedFileBackups":${JSON.stringify(tracked)}},"isSnapshotUpdate":false}\n`,
  )
  writeFileSync(there.plan, plan)
  writeFileSync(there.planBackup, plan)
  writeFileSync(there.notesBackup, `notes kept at ${first}/work/shop\n`)
  await uploadFiles(a.capture, session, ...Object.values(there))
  await writeIndex(a.capture)

  await restore(b.capture, session, { take: false })

  const here = at(second)
  const moved = `# Shop\n\nRead ${join(second, '.claude', 'plans', 'shop.md')} again.\n`
  expect([readFileSync(here.plan, 'utf8'), readFileSync(here.planBackup, 'utf8')]).toEqual([moved, moved])
  expect(readFileSync(here.notesBackup, 'utf8')).toBe(`notes kept at ${first}/work/shop\n`)
  expect(readFileSync(here.transcript, 'utf8')).toContain(`"cwd":${JSON.stringify(join(second, 'work', 'shop'))}`)
})

test('a file rewritten in place that is larger than one frame, as a mod database of many GiB, is never read into memory, and its problem says why anyhost keeps no copy', async () => {
  const relay = await memoryRelay()
  const session = 'ffffffff-0000-4000-8000-000000000007'
  const { roots, capture } = captureOn(mac, relay)
  const encoded = (path: string): string => path.replace(/[^a-zA-Z0-9]/g, '-')
  const transcript = join(roots.claudeHome, 'projects', encoded(join(roots.home, 'work')), `${session}.jsonl`)
  const backup = join(roots.claudeHome, 'file-history', session, 'cccc3333@v1')
  for (const path of [transcript, backup]) mkdirSync(dirname(path), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Keep the database"},"cwd":${JSON.stringify(join(roots.home, 'work'))},"sessionId":"${session}"}\n`)
  writeFileSync(backup, '')
  truncateSync(backup, FRAME_BYTES + 1)
  const problems = new Map<string, string>()

  await Promise.all(uploadSessions(capture, [{ session, tool: 'claude', paths: new Set([transcript, backup]) }], { set: (key, error) => void problems.set(key, String(error)), clear: (key) => void problems.delete(key) }).map(([, left]) => left))

  expect([...problems]).toEqual([[backup, `Error: anyhost keeps no copy of this file: it is 0.1 GiB, and a file rewritten in place goes up whole, which anyhost does up to ${FRAME_BYTES / 2 ** 20} MiB, while a log or transcript of any size goes up in chunks.`]])
})

test('a session restores on another machine byte for byte from the bucket alone, and that machine continues its journal', async () => {
  const relay = await memoryRelay()
  const session = 'cccccccc-0000-4000-8000-000000000003'
  const other = 'dddddddd-0000-4000-8000-000000000004'
  const home = join(temporaryFolder(), 'home')
  const a = captureOn(mac, relay, home)
  const claude = join(home, '.claude')
  const cwd = join(home, 'work', 'trip')
  const transcript = join(claude, 'projects', '-work-trip', `${session}.jsonl`)
  const plan = join(claude, 'plans', 'trip.md')
  const task = join(claude, 'tasks', session, '1.json')
  const toolResult = join(claude, 'projects', '-work-trip', session, 'tool-results', 'b1.txt')
  const history = join(claude, 'history.jsonl')
  for (const path of [transcript, plan, task, toolResult]) mkdirSync(dirname(path), { recursive: true })
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":${JSON.stringify(text)}},"cwd":${JSON.stringify(cwd)},"entrypoint":"cli","sessionId":"${session}"}\n`
  const uploadA = (...paths: string[]): Promise<Set<string>[]> => uploadFiles(a.capture, session, ...paths)

  writeFileSync(transcript, `${line('Plan the trip')}{"type":"attachment","attachment":{"planFilePath":${JSON.stringify(plan)}},"sessionId":"${session}"}\n`)
  writeFileSync(plan, '# Trip\n')
  writeFileSync(task, '{"status":"pending","subject":"book the train"}')
  writeFileSync(history, `{"display":"elsewhere","project":"/work","sessionId":"${other}"}\n{"display":"Plan the trip","project":${JSON.stringify(cwd)},"sessionId":"${session}"}\n`)
  await uploadA(transcript, history)
  writeFileSync(toolResult, 'a long Bash output\n'.repeat(1000))
  appendFileSync(transcript, line('Run the build'))
  await uploadA(transcript, toolResult)
  await seal(a.capture, session)
  writeFileSync(task, '{"status":"done"}')
  writeFileSync(plan, '# Trip\n\n1. Book the 08:15 train\n')
  appendFileSync(transcript, line('Book it'))
  await uploadA(transcript, task, plan)
  await writeIndex(a.capture)
  const originals = new Map([transcript, plan, task, toolResult].map((path) => [path, readFileSync(path)]))

  rmSync(claude, { recursive: true })
  writeFileSync(join(home, 'unrelated'), '')
  mkdirSync(claude)
  writeFileSync(history, `{"display":"here before","project":"/work","sessionId":"${other}"}\n`)
  const b = captureOn(server, relay, home)
  const { cwd: continued } = await restore(b.capture, session, { take: false })

  expect(continued).toBe(cwd)
  for (const [path, bytes] of originals) expect(readFileSync(path).equals(bytes)).toBe(true)
  expect(readFileSync(history, 'utf8')).toBe(`{"display":"here before","project":"/work","sessionId":"${other}"}\n{"display":"Plan the trip","project":${JSON.stringify(cwd)},"sessionId":"${session}"}\n`)
  const end = journalOf(b.capture.db, session)?.end ?? 0
  expect(end).toBeGreaterThan(0)

  appendFileSync(transcript, line('Continue on server'))
  await uploadFiles(b.capture, session, transcript)
  expect((await relay.hot(session)).map(({ start }) => start)).toContain(end)
  const replayed = await downloadJournal(b.capture.relay, session, temporaryFolder(), ({ path }) => path)
  expect(readFileSync(replayed.files.get(transcript)?.staged ?? '').equals(readFileSync(transcript))).toBe(true)
  expect(replayed.files.get(transcript)?.segments.map(({ device }) => device)).toEqual([mac.id, mac.id, mac.id, server.id])
})

test("a session comes back to a machine that kept a longer copy, although the history its last writer had holds a prompt the journal never got", async () => {
  const relay = await memoryRelay()
  const session = '88888888-0000-4000-8000-000000000008'
  const a = captureOn(mac, relay)
  const b = captureOn(server, relay)
  const at = (home: string) => ({ transcript: join(home, '.claude', 'projects', '-work', `${session}.jsonl`), history: join(home, '.claude', 'history.jsonl') })
  const prompt = (text: string): string => `{"display":"${text}","project":"/work","sessionId":"${session}"}\n`
  const there = at(a.roots.home)
  mkdirSync(dirname(there.transcript), { recursive: true })
  writeFileSync(there.transcript, `{"type":"user","message":{"role":"user","content":"Plan the release"},"cwd":${JSON.stringify(join(a.roots.home, 'work'))},"sessionId":"${session}"}\n`)
  writeFileSync(there.history, prompt('Plan the release'))
  await uploadFiles(a.capture, session, ...Object.values(there))
  await writeIndex(a.capture)
  const here = at(b.roots.home)
  mkdirSync(dirname(here.history), { recursive: true })
  writeFileSync(here.history, prompt('Refused on server'))
  await restore(b.capture, session, { take: true })
  appendFileSync(here.history, prompt('Ship it'))
  await uploadFiles(b.capture, session, here.history)
  await writeIndex(b.capture)

  const journaled = readFileSync(there.transcript)
  appendFileSync(there.transcript, `{"type":"user","message":{"role":"user","content":"${'one more prompt '.repeat(20)}"},"sessionId":"${session}"}\n`)
  await restore(a.capture, session, { take: true })
  expect(readFileSync(there.history, 'utf8')).toBe(`${prompt('Plan the release')}${prompt('Ship it')}`)
  expect(readFileSync(there.transcript).equals(journaled)).toBe(true)
})

test('a plan and a task the session deleted stay gone after a restore, also on a machine that kept them', async () => {
  const relay = await memoryRelay()
  const session = '66666666-0000-4000-8000-000000000006'
  const a = captureOn(mac, relay)
  const b = captureOn(server, relay)
  const at = (home: string) => ({
    transcript: join(home, '.claude', 'projects', '-work', `${session}.jsonl`),
    task: join(home, '.claude', 'tasks', session, '1.json'),
    plan: join(home, '.claude', 'plans', 'trip.md'),
  })
  const there = at(a.roots.home)
  for (const path of Object.values(there)) mkdirSync(dirname(path), { recursive: true })
  writeFileSync(there.transcript, `{"type":"attachment","attachment":{"planFilePath":${JSON.stringify(there.plan)}},"cwd":${JSON.stringify(a.roots.home)},"sessionId":"${session}"}\n`)
  writeFileSync(there.task, '{"subject":"book the train"}')
  writeFileSync(there.plan, '# Trip\n')
  await uploadFiles(a.capture, session, ...Object.values(there))
  await writeIndex(a.capture)
  await restore(b.capture, session, { take: true })
  const here = at(b.roots.home)
  expect([existsSync(here.task), existsSync(here.plan)]).toEqual([true, true])
  rmSync(here.plan)
  rmSync(here.task)
  await uploadFiles(b.capture, session, here.plan, here.task)
  await writeIndex(b.capture)

  await restore(a.capture, session, { take: true })
  expect([existsSync(there.task), existsSync(there.plan), existsSync(there.transcript)]).toEqual([false, false, true])
  const c = captureOn({ id: 'device-c', name: 'laptop', os: 'linux', arch: 'arm64' }, relay)
  await restore(c.capture, session, { take: true })
  const third = at(c.roots.home)
  expect([existsSync(third.task), existsSync(third.plan), existsSync(third.transcript)]).toEqual([false, false, true])
})

test("a session stays in its repository's project after its checkout is renamed and after its folder leaves the repository, and a session in a bare repository's folder joins that repository's project", async () => {
  const relay = await memoryRelay()
  const { roots, capture } = captureOn(mac, relay)
  const code = temporaryFolder()
  const remote = 'git@github.com:alice/dent.git'
  const [checkout, bare, shell] = [join(code, 'creator-income-blueprint'), join(code, 'dent'), join(code, 'shell')]
  for (const folder of [checkout, bare]) {
    mkdirSync(join(folder, 'app'), { recursive: true })
    Bun.spawnSync(['git', 'init', '-q', folder])
    Bun.spawnSync(['git', '-C', folder, 'remote', 'add', 'origin', remote])
  }
  Bun.spawnSync(['git', '-C', bare, 'config', 'core.bare', 'true'])
  mkdirSync(shell)
  const [renamed, wandered, inBare] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  const say = async (session: string, cwd: string): Promise<void> => {
    const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
    mkdirSync(dirname(transcript), { recursive: true })
    appendFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Ship it"},"cwd":${JSON.stringify(cwd)},"sessionId":"${session}"}\n`)
    await uploadFiles(capture, session, transcript)
  }
  for (const [session, cwd] of [[renamed, checkout], [wandered, checkout], [inBare, bare]] as const) await say(session, cwd)

  renameSync(checkout, join(code, 'renamed'))
  await say(renamed, join(checkout, 'app'))
  await say(wandered, shell)
  await writeIndex(capture)

  const index = JSON.parse(new TextDecoder().decode(await relay.read(`sessions/${mac.id}/index.json`))) as { id: string; repo: string }[]
  expect(Object.fromEntries(index.map(({ id, repo }) => [id, repo]))).toEqual({ [renamed]: remote, [wandered]: remote, [inBare]: remote })
})

test("a transcript cut short, replaced or rewritten shows its own last reply, never one the file held before, and a subagent's reply leaves its row", async () => {
  const relay = await memoryRelay()
  const { roots, capture } = captureOn(mac, relay)
  const session = crypto.randomUUID()
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  const subagent = join(dirname(transcript), session, 'subagents', 'agent-a1.jsonl')
  mkdirSync(dirname(subagent), { recursive: true })
  const prompt = `{"type":"user","message":{"role":"user","content":"Ship it"},"cwd":"/work","sessionId":"${session}"}\n`
  const reply = (text: string): string => `{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":${JSON.stringify(text)}}]},"cwd":"/work","sessionId":"${session}"}\n`
  let written = 0
  const lastSaidAfter = async (path: string, text: string): Promise<string | undefined> => {
    writeFileSync(path, text)
    written += 1
    utimesSync(path, new Date(), new Date(Date.now() + written * 1000))
    await followSummary(capture, session, 'claude', path)
    await uploadFiles(capture, session, path)
    await writeIndex(capture)
    const index = JSON.parse(new TextDecoder().decode(await relay.read(`sessions/${mac.id}/index.json`))) as { id: string; lastSaid: string }[]
    return index.find(({ id }) => id === session)?.lastSaid
  }

  const said = [
    await lastSaidAfter(transcript, `${prompt}${reply('Alpha shipped.')}${reply('Beta shipped, with a long note about the release that runs on.')}`),
    await lastSaidAfter(transcript, `${prompt}${reply('Gamma shipped.')}`),
    await lastSaidAfter(transcript, `${prompt}${reply('Omega shipped.')}`),
    await lastSaidAfter(subagent, reply('Inside the subagent.')),
    await lastSaidAfter(transcript, prompt),
  ]

  expect(said).toEqual(['Beta shipped, with a long note about the release that runs on.', 'Gamma shipped.', 'Omega shipped.', 'Omega shipped.', ''])
})

test.serial("a folder whose git never answers, as one macOS holds behind a privacy prompt, reads as no repository within GIT_MS, so the start's relist goes on", async () => {
  const bin = temporaryFolder()
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexec tail -f /dev/null\n', { mode: 0o755 })
  const folder = join(temporaryFolder(), 'Downloads')
  mkdirSync(folder)
  const path = process.env['PATH']
  process.env['PATH'] = `${bin}:${path}`
  const read = checkoutOf(folder).finally(() => (process.env['PATH'] = path))

  expect(await read).toEqual({ repo: '', folder: '' })
})

test("a session whose deleted folder never named a repository takes the one its parent folder's sessions name, once the program starts, unless they name two", async () => {
  const relay = await memoryRelay()
  const { roots, capture } = captureOn(mac, relay)
  const code = join(roots.home, 'Developer')
  const [design, deleted, blog, loose] = [join(code, 'dent', 'worktrees', 'design'), join(code, 'dent', 'worktrees', 'schema-b'), join(code, 'blog'), join(code, 'notes')]
  for (const [folder, remote] of [[design, 'git@github.com:alice/dent.git'], [blog, 'git@github.com:alice/blog.git']] as const) {
    mkdirSync(folder, { recursive: true })
    Bun.spawnSync(['git', 'init', '-q', folder])
    Bun.spawnSync(['git', '-C', folder, 'remote', 'add', 'origin', remote])
  }
  for (const folder of [deleted, loose]) mkdirSync(folder, { recursive: true })
  const sessions = { design: crypto.randomUUID(), deleted: crypto.randomUUID(), blog: crypto.randomUUID(), loose: crypto.randomUUID() }
  for (const [name, cwd] of [['design', design], ['deleted', deleted], ['blog', blog], ['loose', loose]] as const) {
    const transcript = join(roots.home, '.claude', 'projects', '-work', `${sessions[name]}.jsonl`)
    mkdirSync(dirname(transcript), { recursive: true })
    writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Ship it"},"cwd":${JSON.stringify(cwd)},"sessionId":"${sessions[name]}"}\n`)
    await uploadFiles(capture, sessions[name], transcript)
  }
  for (const folder of [deleted, loose]) rmSync(folder, { recursive: true })

  await relistSessions(capture)
  await writeIndex(capture)

  const index = JSON.parse(new TextDecoder().decode(await relay.read(`sessions/${mac.id}/index.json`))) as { id: string; repo: string }[]
  const repos = Object.fromEntries(index.map(({ id, repo }) => [id, repo]))
  expect([repos[sessions.design], repos[sessions.deleted], repos[sessions.blog], repos[sessions.loose]]).toEqual(['git@github.com:alice/dent.git', 'git@github.com:alice/dent.git', 'git@github.com:alice/blog.git', ''])
})

test('resume puts a repository this machine lacks beside the checkouts it has, or in the checkouts folder the person chose', async () => {
  const relay = await memoryRelay()
  const session = '55555555-0000-4000-8000-000000000005'
  const home = join(temporaryFolder(), 'home')
  const writer = captureOn(mac, relay, home, undefined, { captureCode: async () => ({ header: new TextEncoder().encode('header'), parts: [] }), restoreCode: async () => '' }).capture
  const cwd = join(home, 'work', 'shop')
  const transcript = join(home, '.claude', 'projects', '-work-shop', `${session}.jsonl`)
  for (const folder of [cwd, dirname(transcript)]) mkdirSync(folder, { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Ship it"},"cwd":${JSON.stringify(cwd)},"sessionId":"${session}"}\n`)
  await uploadFiles(writer, session, transcript)
  await writer.codeRuns.get(session)
  await uploadFiles(writer, session, `${cwd}/`)
  const index = JSON.parse(new TextDecoder().decode(await relay.read(`sessions/${mac.id}/index.json`))) as Record<string, unknown>[]
  await relay.objects.put(`sessions/${mac.id}/index.json`,new TextEncoder().encode(JSON.stringify(index.map((entry) => ({ ...entry, repo: 'git@github.com:alice/shop.git', repoFolder: '' })))))

  const restoredInto = async (setUp: (folder: string, capture: Capture) => Promise<void>, checkouts?: string): Promise<string> => {
    const folder = join(temporaryFolder(), 'bob')
    const given: string[] = []
    const restoreCode = async (_header: Uint8Array, _readPart: unknown, at: string): Promise<string> => {
      given.push(at)
      mkdirSync(at, { recursive: true })
      Bun.spawnSync(['git', 'init', '-q', at])
      Bun.spawnSync(['git', '-C', at, 'remote', 'add', 'origin', 'git@github.com:alice/shop.git'])
      return at
    }
    const restorer = captureOn(server, relay, folder, undefined, { captureCode: async () => undefined, restoreCode }).capture
    await setUp(folder, restorer)
    await restore(restorer, session, { take: true, ...(checkouts === undefined ? {} : { checkouts: checkouts.replace('<home>', folder) }) })
    return (given[0] ?? '').replace(folder, '<home>')
  }
  const withCheckouts = async (folder: string, capture: Capture): Promise<void> => {
    for (const name of ['blog', 'docs']) {
      const repo = join(folder, 'code', name)
      mkdirSync(repo, { recursive: true })
      Bun.spawnSync(['git', 'init', '-q', repo])
      Bun.spawnSync(['git', '-C', repo, 'remote', 'add', 'origin', `git@github.com:bob/${name}.git`])
      await recordSummary(capture, crypto.randomUUID(), 'claude', [`{"type":"user","cwd":${JSON.stringify(repo)}}\n`], 1, new Date().toISOString())
    }
  }
  const ranInElsewhere = async (folder: string, capture: Capture): Promise<void> => {
    for (const [name, id] of [['code/shop', crypto.randomUUID()], ['elsewhere/shop', session]] as const) {
      const repo = join(folder, name)
      mkdirSync(repo, { recursive: true })
      Bun.spawnSync(['git', 'init', '-q', repo])
      Bun.spawnSync(['git', '-C', repo, 'remote', 'add', 'origin', 'git@github.com:alice/shop.git'])
      await recordSummary(capture, id, 'claude', [`{"type":"user","cwd":${JSON.stringify(repo)}}\n`], 1, new Date().toISOString())
    }
  }
  expect(await restoredInto(withCheckouts)).toBe('<home>/code/shop')
  expect(await restoredInto(async () => undefined)).toBe('<home>/shop')
  expect(await restoredInto(withCheckouts, '<home>/src')).toBe('<home>/src/shop')
  expect(await restoredInto(ranInElsewhere)).toBe('<home>/elsewhere/shop')
  const onDesktop = async (folder: string): Promise<void> => {
    const desktop = join(folder, 'Desktop')
    mkdirSync(desktop, { recursive: true })
    Bun.spawnSync(['git', 'init', '-q', desktop])
    Bun.spawnSync(['git', '-C', desktop, 'remote', 'add', 'origin', 'git@github.com:alice/shop.git'])
  }
  expect(await restoredInto(onDesktop)).toBe(process.platform === 'darwin' ? '<home>/shop' : '<home>/Desktop')
  const inBareRepository = async (folder: string): Promise<void> => {
    const bare = join(folder, 'shop-bare')
    mkdirSync(bare, { recursive: true })
    Bun.spawnSync(['git', 'init', '-q', bare])
    Bun.spawnSync(['git', '-C', bare, 'config', 'core.bare', 'true'])
    Bun.spawnSync(['git', '-C', bare, 'remote', 'add', 'origin', 'git@github.com:alice/shop.git'])
  }
  expect(await restoredInto(inBareRepository)).toBe('<home>/shop')
}, 30_000)

async function takenOver(isOffline: boolean) {
  const relay = await memoryRelay()
  const session = '77777777-0000-4000-8000-000000000007'
  const state = join(temporaryFolder(), 'state')
  const old = captureOn(mac, relay, undefined, state)
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"cwd":${JSON.stringify(join(old.roots.home, 'work'))},"sessionId":"${session}"}\n`
  const transcript = join(old.roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, line('Plan the release'))
  await uploadFiles(old.capture, session, transcript)
  await writeIndex(old.capture)
  if (isOffline) old.capture.relay.close()
  const taker = captureOn(server, relay)
  if (isOffline) await until(async () => (await devicesOf(taker.capture.relay)).get(mac.id)?.connected === false)
  await restore(taker.capture, session, { take: true })
  appendFileSync(transcript, line('Keep going'))
  return { relay, session, old, state, transcript, taker }
}

test('a restore over a turn only this machine holds, as one a sleeping machine took after another took the session, keeps that turn as a conflicted copy, once', async () => {
  const { relay, session, old, state, transcript } = await takenOver(true)
  appendFileSync(transcript, `{"type":"assistant","uuid":"only-on-mac","message":{"role":"assistant","content":"Kept going here"},"sessionId":"${session}"}\n`)
  const back = captureOn(mac, relay, old.roots.home, state)
  await until(() => back.capture.relay.state.is === 'connected')

  await restore(back.capture, session, { take: true })
  await restore(back.capture, session, { take: true })

  const copies = readdirSync(dirname(transcript)).filter((name) => name !== `${session}.jsonl`)
  expect(copies).toHaveLength(1)
  const copy = readFileSync(join(dirname(transcript), copies[0] ?? ''), 'utf8')
  expect(copy).toContain('Kept going here')
  expect(copy).toContain(`"sessionId":"${(copies[0] ?? '').replace('.jsonl', '')}"`)
  expect(copy).toContain('"customTitle":"Plan the release (conflicted copy from mac)"')
  expect(readFileSync(transcript, 'utf8')).not.toContain('Kept going here')
})

test("T3 Code's database in WAL mode reads while T3 Code is closed and left no -shm file, which SQLite refuses to open read-only", async () => {
  const relay = await memoryRelay()
  const settledThere = 'aaaaaaaa-0000-0000-0000-00000000000d'
  const { roots, capture } = captureOn(mac, relay)
  await uploadFiles(capture, settledThere, transcriptOf(roots, settledThere, 'Plan the trip'))
  await writeIndex(capture)
  const t3 = join(temporaryFolder(), 'statev2.sqlite')
  const state = new Database(t3)
  state.run('pragma journal_mode = wal')
  state.run('create table orchestration_v2_projection_threads (thread_id text primary key, archived_at text, deleted_at text, updated_at text not null, payload_json text not null)')
  state.run('create table orchestration_v2_projection_provider_threads (provider_thread_id text primary key, thread_id text, payload_json text not null)')
  state.query('insert into orchestration_v2_projection_threads values (?, null, null, ?, ?)').run('thread-settled', '2026-11-10T08:00:00.000Z', JSON.stringify({ settledOverride: 'settled', settledAt: '2026-11-10T08:00:00.000Z' }))
  state.query('insert into orchestration_v2_projection_provider_threads values (?, ?, ?)').run('provider-thread-settled', 'thread-settled', JSON.stringify({ nativeThreadRef: { nativeId: settledThere } }))
  state.close()
  rmSync(`${t3}-shm`, { force: true })
  rmSync(`${t3}-wal`, { force: true })

  await copyT3Marks(capture.relay, capture.db, t3)

  expect(existsSync(`${t3}-shm`)).toBe(false)
  expect((await agentsOf(capture)).agents.find(({ id }) => id === settledThere)?.state).toBe('settled')
})

test('a session follows the first rule that matches it, a rule you define before the defaults, Background for a headless run and Agents for every other', async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  const entry = { tool: 'claude', title: '', cwd: '/work', repo: '', repoFolder: '', entrypoint: 'cli', size: 10, lastActivity: new Date().toISOString(), firstPrompt: 'Plan the trip', parent: '', isHeadless: false, metadata: {} }
  await relay.objects.put(`sessions/${mac.id}/index.json`, new TextEncoder().encode(JSON.stringify([
    { ...entry, id: 'aaaaaaaa-0000-0000-0000-000000000001' },
    { ...entry, id: 'bbbbbbbb-0000-0000-0000-000000000002', isHeadless: true },
    { ...entry, id: 'cccccccc-0000-0000-0000-000000000003', isHeadless: true, metadata: { nightly: { team: 'nightly' } } },
  ])))
  await organize(capture.relay, mac.id, [{ op: 'defineRules', rules: [{ name: 'Nightly', match: { metadata: { nightly: { team: 'nightly' } } }, list: 'hidden', open: 'peek', notify: false }] }])

  const { agents } = await agentsOf(capture)

  expect(Object.fromEntries(agents.map(({ id, rule }) => [id.slice(0, 8), rule.name]))).toEqual({ aaaaaaaa: 'Agents', bbbbbbbb: 'Background', cccccccc: 'Nightly' })
  await expect(organize(capture.relay, mac.id, [{ op: 'defineRules', rules: [{ name: 'Odd', match: {}, list: 'sideways' as 'inbox', open: 'tab', notify: true }] }])).rejects.toThrow('A rule lists a session in inbox, background or hidden, and opens it as a tab or a peek.')
})

test("a Codex session keeps its metadata in anyhost's own record, which a tag sets and takes off", async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  const codex = { tool: 'codex', title: '', cwd: '/work', repo: '', repoFolder: '', entrypoint: 'codex-tui', size: 10, lastActivity: new Date().toISOString(), firstPrompt: 'Find the osprey', parent: '', isHeadless: false, metadata: {}, id: 'dddddddd-0000-0000-0000-000000000004' }
  await relay.objects.put(`sessions/${mac.id}/index.json`, new TextEncoder().encode(JSON.stringify([codex])))
  const listed = async (): Promise<{ readonly tags: readonly string[]; readonly metadata: Metadata } | undefined> => (await agentsOf(capture)).agents.find(({ id }) => id === codex.id)

  await organize(capture.relay, mac.id, [{ op: 'defineTag', id: 'bug', name: 'Bug', color: 'red' }, { op: 'tagSession', session: codex.id, tags: { bug: true, ops: true } }])
  const tagged = await listed()
  await organize(capture.relay, mac.id, [{ op: 'tagSession', session: codex.id, tags: { bug: false } }])

  expect(tagged).toMatchObject({ tags: ['bug'], metadata: { anyhost: { tags: ['bug', 'ops'] } } })
  expect(await listed()).toMatchObject({ tags: [], metadata: { anyhost: { tags: ['ops'] } } })
})

test('a change of an op the program does not know, as an older pane sends, is refused and leaves shared.json as it was', async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  await organize(capture.relay, mac.id, [{ op: 'defineTag', id: 'bug', name: 'Bug', color: 'red' }])

  const refused = organize(capture.relay, mac.id, [{ op: 'labelSession', session: SESSION, labels: { bug: '' } } as unknown as Organize])

  await expect(refused).rejects.toThrow('anyhost changes nothing, as it knows no change called labelSession.')
  expect((await sharedOf(capture.relay)).tags).toEqual({ bug: { name: 'Bug', color: 'red' } })
})

test('a new pin lists on top of the pins you ordered, and a pin dropped above it lands at the very top', async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  const [dent, cmod, jarvis] = ['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000003']
  await pin(capture.relay, dent, true)
  await pin(capture.relay, cmod, true)
  await organize(capture.relay, mac.id, [{ op: 'movePins', sessions: [dent, cmod], before: null }])
  await pin(capture.relay, jarvis, true)
  const pinned = (await agentsOf(capture)).pinOrder

  await organize(capture.relay, mac.id, [{ op: 'movePins', sessions: [cmod], before: jarvis }])

  expect([pinned, (await agentsOf(capture)).pinOrder]).toEqual([
    [jarvis, dent, cmod],
    [cmod, jarvis, dent],
  ])
})

test('an unpinned inbox session dropped above the first pinned row is pinned in the top row', async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  const [jarvis, dent, copium] = ['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000003']
  await pin(capture.relay, dent, true)
  await pin(capture.relay, jarvis, true)
  const drawn = (await agentsOf(capture)).pinOrder

  const plan = pinDropOf([...drawn, copium], copium, 0, false)
  if (plan?.pin === true) await pin(capture.relay, copium, true)
  if (plan !== null) await organize(capture.relay, mac.id, [{ op: 'movePins', sessions: plan.sessions, before: plan.before }])

  expect([drawn, (await agentsOf(capture)).pinOrder]).toEqual([
    [jarvis, dent],
    [copium, jarvis, dent],
  ])
})

test('a project dropped above one nobody dragged lands in the top row', async () => {
  const relay = await memoryRelay()
  const { capture } = captureOn(mac, relay)
  await organize(capture.relay, mac.id, [{ op: 'moveProjects', projects: ['acme/dent', 'acme/cmod'], before: null }])
  const drawn = ['acme/parkerlabs', 'acme/dent', 'acme/cmod', 'none']

  const { items, before } = orderDropOf(movedTo(drawn, 1, 0), 'none')
  await organize(capture.relay, mac.id, [{ op: 'moveProjects', projects: items, before }])

  expect((await agentsOf(capture)).projectOrder).toEqual(['acme/dent', 'acme/parkerlabs', 'acme/cmod'])
})

test("a restore opens a session's transcript before the history its last compaction summarized, and fetches no chunk of a transcript a later rewrite replaced", async () => {
  const relay = await memoryRelay()
  const session = 'aaaaaaaa-0000-0000-0000-000000000002'
  const { roots, capture } = captureOn(mac, relay)
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  const summarized = join(dirname(transcript), session, 'summarized.jsonl')
  const segment = join(dirname(transcript), session, 'summarized', '1.jsonl')
  const turn = (at: number): string => `{"type":"user","uuid":"${crypto.randomUUID()}","message":{"role":"user","content":"Step ${at} ${'of the migration '.repeat(20)}"},"sessionId":"${session}"}\n`
  const history = Array.from({ length: 8000 }, (_, at) => turn(at)).join('')
  const older = Array.from({ length: 4000 }, (_, at) => turn(at)).join('')
  const kept = (home: string): string => `{"type":"system","subtype":"compact_boundary","cwd":"${home}/work","sessionId":"${session}"}\n`
  mkdirSync(join(dirname(transcript), session, 'summarized'), { recursive: true })
  mkdirSync(join(roots.home, 'work'))
  writeFileSync(transcript, history)
  await uploadFiles(capture, session, transcript)
  writeFileSync(summarized, history)
  writeFileSync(segment, older)
  writeFileSync(transcript, kept(roots.home))
  await uploadFiles(capture, session, transcript, summarized, segment)
  await writeIndex(capture)
  const restorer = captureOn(server, relay)
  const chunkGets = (): number => relay.requests.flat().filter((op) => op.op === 'get' && op.key.startsWith('chunks/')).length
  relay.requests.length = 0

  const { later } = await restore(restorer.capture, session, { take: true })
  const placedFirst = { transcript: readFileSync(join(restorer.roots.home, '.claude', 'projects', '-work', `${session}.jsonl`), 'utf8'), chunkGets: chunkGets() }
  await later

  const placed = join(restorer.roots.home, '.claude', 'projects', '-work', session, 'summarized.jsonl')
  expect(placedFirst).toEqual({ transcript: kept(restorer.roots.home), chunkGets: 0 })
  expect(readFileSync(placed, 'utf8')).toBe(history)
  expect(readFileSync(join(dirname(placed), 'summarized', '1.jsonl'), 'utf8')).toBe(older)
  expect(restorer.capture.db.query<{ local_size: number }, [string]>('select local_size from files where path = ?').get(placed)?.local_size).toBe(history.length)
  expect(chunkGets()).toBe(new Set(relay.requests.flat().flatMap((op) => (op.op === 'get' && op.key.startsWith('chunks/') ? [op.key] : []))).size)
})

test("a list after one session's status changes rebuilds only that session and its family, and every other session keeps the Agent it had", async () => {
  const { capture, listed } = await listedWith([recent, { ...recent, parent: idOf(1) }, recent, recent, recent], {})

  const again = await agentsOf(capture, { ...NOTHING_SHOWN, statuses: { [idOf(2)]: 'waiting' }, since: { [idOf(2)]: NOW - 60_000 } }, undefined, new Map(), undefined, NOW)

  const agentOf = (agents: readonly { readonly id: string }[], n: number) => agents.find(({ id }) => id === idOf(n))
  expect([1, 2, 3, 4, 5].map((n) => agentOf(again.agents, n) === agentOf(listed.agents, n))).toEqual([false, false, true, true, true])
  expect([1, 2].map((n) => again.agents.find(({ id }) => id === idOf(n))).map((agent) => [agent?.status, agent?.isAsking])).toEqual([['', true], ['waiting', true]])
})

test("a list after a machine writes its index again, with one session changed, rebuilds only that session's Agent", async () => {
  const { capture, relay, listed } = await listedWith([recent, recent, recent, recent, recent], {})
  const key = `sessions/${mac.id}/index.json`
  const index = JSON.parse(new TextDecoder().decode(await relay.read(key))) as { readonly id: string }[]
  await relay.objects.put(key, new TextEncoder().encode(JSON.stringify(index.map((entry) => (entry.id === idOf(5) ? { ...entry, title: 'Book the hotel' } : entry)))))
  await capture.relay.read([key])

  const again = await agentsOf(capture, { ...NOTHING_SHOWN, statuses: {} }, undefined, new Map(), undefined, NOW)

  expect([1, 2, 3, 4, 5].map((n) => listed.agents.includes(again.agents.find(({ id }) => id === idOf(n)) as Agent))).toEqual([true, true, true, true, false])
  expect(again.agents.find(({ id }) => id === idOf(5))?.title).toBe('Book the hotel')
})
