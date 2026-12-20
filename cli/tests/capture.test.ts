import { Database } from 'bun:sqlite'
import { expect, spyOn } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { MAX_MESSAGE_BYTES } from '../../relay/protocol.ts'
import {
  chainOf, changedFiles, CHANGED_FILES, CHUNKED_FROM, compressHot, continueJournal, decompress, encodeRecord, framesOf, isCodePart, journalOf, openCapture, openDatabase, ownIndex, QUIET_MS, spoolOf,
  sealJournal, sealQuiet, sessionsOf, startLineOffsets, uploadSessions, type Problems, type RecordHeader,
} from '../src/capture.ts'
import type { Device, MachineRoots } from '../src/device.ts'
import { UploadQueue } from '../src/serve.ts'
import { downloadJournal } from '../src/sessions.ts'
import { codexState, messagesOf, summarize, UNSUMMARIZED, type Tool } from '../src/transcript.ts'
import { MEMORY, failTest, memoryRelay, noCode, welcomed, type MemoryRelay } from './memory.ts'
import { SESSION, temporaryFolder } from './program.ts'

const OTHER = '99999999-2222-3333-4444-555555555555'
const TRIP = join(temporaryFolder(), 'trip')
mkdirSync(TRIP)
const deviceA: Device = { id: 'device-a', name: 'anyhost-a', os: 'linux', arch: 'arm64' }
const deviceB: Device = { id: 'device-b', name: 'anyhost-b', os: 'linux', arch: 'arm64' }
const lines = [
  `{"type":"custom-title","customTitle":"Plan the trip","sessionId":"${SESSION}"}\n`,
  `{"parentUuid":null,"type":"user","message":{"role":"user","content":"Book a train to Sofia 🚆, ще пътувам утре"},"cwd":${JSON.stringify(TRIP)},"entrypoint":"cli","sessionId":"${SESSION}"}\n`,
  `{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Booked the 08:15 — seat 42."}]},"cwd":${JSON.stringify(TRIP)},"sessionId":"${SESSION}"}\n`,
]
const decoded = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const rootsUnder = (folder: string): MachineRoots => ({ home: join(folder, 'home'), claudeHome: join(folder, 'home', '.claude'), claudeTmp: join(folder, 'tmp', 'claude-1000'), codexHome: join(folder, 'home', '.codex') })

function machine(device: Device, relay: MemoryRelay, folder = temporaryFolder(), code = noCode, onCode?: (session: string, tool: Tool, folder: string) => void, compactLagMs?: number) {
  const roots = rootsUnder(folder)
  const transcript = join(roots.home, '.claude', 'projects', '-work-trip', `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  const capture = openCapture(relay.connect(device, roots), device, roots, {
    db: openDatabase(join(folder, 'state')),
    code,
    codeEveryMs: 0,
    ...(onCode === undefined ? {} : { onCode }),
    ...(compactLagMs === undefined ? {} : { compactLagMs }),
  })
  const upload = (...paths: string[]): Promise<Set<string>[]> => Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'claude', paths: new Set(paths) }], failTest).map(([, left]) => left))
  return { roots, transcript, capture, upload }
}

function recordsOf(body: Uint8Array): { header: RecordHeader; text: string }[] {
  const records: { header: RecordHeader; text: string }[] = []
  for (let at = 0; at < body.length; ) {
    const newline = body.indexOf(10, at)
    const header = JSON.parse(decoded(body.subarray(at, newline))) as RecordHeader
    records.push({ header, text: decoded(body.subarray(newline + 1, newline + 1 + header.size)) })
    at = newline + 1 + header.size
  }
  return records
}

const hotFrames = async (relay: MemoryRelay, session = SESSION): Promise<number[]> => (await relay.hot(session)).map(({ start }) => start)
const frameOf = async (relay: MemoryRelay, key: string): Promise<Uint8Array> => decompress((await relay.read(key)) ?? new Uint8Array())

test('offset capture never re-uploads a byte', async () => {
  const relay = await memoryRelay()
  const { transcript, upload } = machine(deviceA, relay)
  writeFileSync(transcript, lines[0] ?? '')
  await upload(transcript)
  appendFileSync(transcript, `${lines[1]}${lines[2]?.slice(0, 20)}`)
  await upload(transcript)
  await upload(transcript)
  appendFileSync(transcript, lines[2]?.slice(20) ?? '')
  await upload(transcript)

  const records = recordsOf(await relay.hotBytes(SESSION)).filter(({ header }) => header.path === transcript)
  expect(records.map(({ text }) => text)).toEqual(lines)
  expect(records.map(({ header }) => header.at)).toEqual([0, Buffer.byteLength(lines[0] ?? ''), Buffer.byteLength(`${lines[0]}${lines[1]}`)])
  expect(records.at(-1)?.header.after).toEqual({ size: Bun.file(transcript).size, sha256: new Bun.CryptoHasher('sha256').update(readFileSync(transcript)).digest('hex') })
  expect(await hotFrames(relay)).toHaveLength(3)
})

test('a code part of 1 MiB or more goes up as chunks under each session that holds it, once each, and each session restores it byte for byte', async () => {
  const relay = await memoryRelay()
  const bytes = new TextEncoder().encode('+a line of a large file\n'.repeat(Math.ceil(CHUNKED_FROM / 20)))
  const partOf = (session: string): string => `anyhost:code/${session}/parts/ff66`
  const { transcript, capture } = machine(deviceA, relay, temporaryFolder(), {
    captureCode: async (_folder, session) => ({ header: new TextEncoder().encode(`{"session":"${session}"}`), parts: [{ path: partOf(session), bytes }] }),
    restoreCode: async (_header, _readPart, at) => at,
  })
  const other = join(dirname(transcript), `${OTHER}.jsonl`)
  writeFileSync(transcript, lines[1] ?? '')
  writeFileSync(other, (lines[1] ?? '').replace(SESSION, OTHER))
  const upload = (session: string, path: string): Promise<Set<string>[]> => Promise.all(uploadSessions(capture, [{ session, tool: 'claude', paths: new Set([path]) }], failTest).map(([, left]) => left))
  for (const [session, path] of [[SESSION, transcript], [OTHER, other]] as const) {
    await upload(session, path)
    await capture.codeRuns.get(session)
    await upload(session, `${TRIP}/`)
  }

  expect(relay.puts.filter(({ key }) => key.startsWith('chunks/')).map(({ key }) => key.split('/')[1])).toEqual([SESSION, OTHER])
  for (const session of [SESSION, OTHER]) {
    const records = recordsOf(await relay.hotBytes(session))
    expect(records.filter(({ header }) => header.path === partOf(session)).map(({ header }) => [header.size, header.chunks?.length])).toEqual([[0, 1]])
    const replayed = await downloadJournal(capture.relay, session, temporaryFolder(), ({ path }) => path)
    expect(Buffer.from(readFileSync(replayed.files.get(partOf(session))?.staged ?? '')).equals(Buffer.from(bytes))).toBe(true)
  }
})

test('a session whose files last changed over a day ago, as one a machine backs up late, keeps no code, and keeps it again once it works', async () => {
  const relay = await memoryRelay()
  const captured: string[] = []
  const { transcript, capture, upload } = machine(deviceA, relay, temporaryFolder(), {
    captureCode: async (_folder, session) => (captured.push(session), undefined),
    restoreCode: async (_header, _readPart, at) => at,
  })
  mkdirSync(TRIP, { recursive: true })
  writeFileSync(transcript, lines[1] ?? '')
  const monthAgo = new Date(Date.now() - 30 * 86_400_000)
  utimesSync(transcript, monthAgo, monthAgo)
  await upload(transcript)
  expect([captured, [...capture.codeRuns.keys()]]).toEqual([[], []])

  appendFileSync(transcript, lines[2] ?? '')
  await upload(transcript)
  await capture.codeRuns.get(SESSION)
  expect(captured).toEqual([SESSION])
})

test('a line still being written waits for its end', async () => {
  const relay = await memoryRelay()
  const { transcript, upload } = machine(deviceA, relay)
  writeFileSync(transcript, lines[0]?.slice(0, 10) ?? '')
  await upload(transcript)
  expect([relay.puts, relay.requests]).toEqual([[], []])
})

test("a session's tool results, plan, pasted text and history lines enter its journal, and its built-in subagents stay out", async () => {
  const relay = await memoryRelay()
  const { roots, transcript, upload } = machine(deviceA, relay)
  const claude = join(roots.home, '.claude')
  const plan = join(claude, 'plans', 'trip-plan.md')
  const subagents = [join(dirname(transcript), SESSION, 'subagents', 'agent-a1.jsonl'), join(dirname(transcript), SESSION, 'subagents', 'agent-a1.meta.json')]
  const files = {
    toolResult: join(dirname(transcript), SESSION, 'tool-results', 'b1.txt'),
    checkpoint: join(claude, 'file-history', SESSION, 'abc@v1'),
    task: join(claude, 'tasks', SESSION, '1.json'),
    environment: join(claude, 'session-env', SESSION, 'sessionstart-hook-1.sh'),
    paste: join(claude, 'paste-cache', '2d31b27c874ade1a.txt'),
    plan,
  }
  for (const [name, path] of [...Object.entries(files), ...subagents.map((path) => ['subagent', path] as const)]) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${name}\n`)
  }
  const atomicWrite = join(dirname(transcript), SESSION, 'custom-title.json.tmp.2cbcf23f')
  writeFileSync(atomicWrite, '{}')
  writeFileSync(transcript, `${lines[0]}{"type":"attachment","attachment":{"type":"plan_mode","planFilePath":${JSON.stringify(plan)}},"sessionId":"${SESSION}"}\n`)
  const mine = `{"display":"book it","pastedContents":{"1":{"id":1,"type":"text","contentHash":"2d31b27c874ade1a"}},"project":"/work/trip","sessionId":"${SESSION}"}\n`
  writeFileSync(join(claude, 'history.jsonl'), `{"display":"other","pastedContents":{},"project":"/work","sessionId":"${OTHER}"}\n${mine}`)
  await upload(transcript)

  const records = recordsOf(await relay.hotBytes(SESSION))
  for (const [name, path] of Object.entries(files)) expect(records.find(({ header }) => header.path === path)?.text).toBe(`${name}\n`)
  expect(records.find(({ header }) => header.path === join(claude, 'history.jsonl'))?.text).toBe(mine)
  expect(records.filter(({ header }) => [atomicWrite, ...subagents].includes(header.path))).toEqual([])
})

test('a frame over 1 MiB goes up by HTTP beside the request, and the journal reads it back byte for byte', async () => {
  const relay = await memoryRelay()
  const { transcript, upload, capture } = machine(deviceA, relay)
  const toolResults = ['a', 'b', 'c'].map((name) => join(dirname(transcript), SESSION, 'tool-results', `${name}.txt`))
  mkdirSync(dirname(toolResults[0] ?? ''), { recursive: true })
  const incompressible = toolResults.map(() => Buffer.from(crypto.getRandomValues(new Uint8Array(MAX_MESSAGE_BYTES / 2))).toString('base64'))
  for (const [index, path] of toolResults.entries()) writeFileSync(path, incompressible[index] ?? '')
  writeFileSync(transcript, lines[0] ?? '')
  await upload(transcript, ...toolResults)

  const [frame] = await relay.hot(SESSION)
  expect((await relay.read(frame?.key ?? ''))?.length).toBeGreaterThan(MAX_MESSAGE_BYTES)
  expect(relay.requests.flat().some((op) => op.op === 'put' && op.key === frame?.key)).toBe(false)
  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect(toolResults.map((path) => readFileSync(replayed.files.get(path)?.staged ?? '', 'utf8'))).toEqual(incompressible)
})

test('a code record whose upload failed goes up with the next drain, since captureCode counts its parts as written', async () => {
  const relay = await memoryRelay()
  let isOffline = false
  relay.refuse = (op) => (isOffline && op.op === 'put' ? 'connect ECONNREFUSED' : undefined)
  const bundle = { path: `anyhost:code/${SESSION}/parts/cc33`, bytes: new TextEncoder().encode('a bundle') }
  const captures = [
    { header: new TextEncoder().encode('header 1'), parts: [bundle] },
    { header: new TextEncoder().encode('header 2'), parts: [] },
  ]
  const { transcript, capture, upload } = machine(deviceA, relay, temporaryFolder(), { captureCode: async () => captures.shift(), restoreCode: async (_header, _readPart, at) => at })
  writeFileSync(transcript, lines[1] ?? '')
  await upload(transcript)
  await capture.codeRuns.get(SESSION)
  isOffline = true
  await expect(upload(`${TRIP}/`)).rejects.toThrow('ECONNREFUSED')
  isOffline = false
  appendFileSync(transcript, lines[2] ?? '')
  await upload(transcript)
  await capture.codeRuns.get(SESSION)
  await upload(`${TRIP}/`)

  const code = recordsOf(await relay.hotBytes(SESSION))
    .filter(({ header }) => isCodePart(header.path) || header.path.endsWith('/'))
    .map(({ header, text }) => `${header.path} ${text}`)
  expect(code).toEqual([`${bundle.path} a bundle`, `${TRIP}/ header 1`, `${TRIP}/ header 2`])
})

test('a session another machine holds refuses this machine\'s frames, and it stops capturing the session', async () => {
  const relay = await memoryRelay()
  const a = machine(deviceA, relay)
  const b = machine(deviceB, relay)
  writeFileSync(a.transcript, lines[0] ?? '')
  writeFileSync(b.transcript, lines[1] ?? '')
  await a.upload(a.transcript)

  expect(await b.upload(b.transcript)).toEqual([new Set()])
  expect(await hotFrames(relay)).toEqual([0])
  expect(journalOf(b.capture.db, SESSION)).toMatchObject({ holder: 'anyhost-a', stopped: expect.stringContaining('anyhost-a took the session') })
})

test('a file the session deleted goes up as a deletion record, heard from the watcher or found by the backup', async () => {
  const relay = await memoryRelay()
  const { roots, transcript, upload, capture } = machine(deviceA, relay)
  const task = join(roots.home, '.claude', 'tasks', SESSION, '1.json')
  const plan = join(roots.home, '.claude', 'plans', 'trip-plan.md')
  for (const path of [task, plan]) mkdirSync(dirname(path), { recursive: true })
  writeFileSync(task, '{"subject":"book the train"}')
  writeFileSync(plan, '# Trip\n')
  writeFileSync(transcript, `${lines[1]}{"type":"attachment","attachment":{"planFilePath":${JSON.stringify(plan)}},"sessionId":"${SESSION}"}\n`)
  await upload(transcript, task)
  rmSync(task)
  await upload(task)
  rmSync(plan)
  expect(await changedFiles(capture)).toEqual(new Map([[SESSION, new Set([plan])]]))
  await upload(plan)
  expect(await changedFiles(capture)).toEqual(new Map())

  const deletions = recordsOf(await relay.hotBytes(SESSION)).filter(({ header }) => header.after === null)
  expect(deletions.map(({ header }) => [header.path, header.at, header.size])).toEqual([
    [task, 0, 0],
    [plan, 0, 0],
  ])
  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect([replayed.files.has(task), replayed.files.has(plan), [...replayed.deleted]]).toEqual([false, false, [task, plan]])
  writeFileSync(task, '{"subject":"pack the bag"}')
  await upload(task)
  const again = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect([readFileSync(again.files.get(task)?.staged ?? '', 'utf8'), [...again.deleted]]).toEqual(['{"subject":"pack the bag"}', [plan]])
})

const position = (at: number): string => String(at).padStart(16, '0')

test("a journal's frames are its sealed and compacted objects and the Pool's batched frames, and no other object under it", () => {
  const listed = [{ key: `journals/${SESSION}/hot/${position(0)}.zst`, size: 259 }]
  expect(framesOf(SESSION, listed)).toEqual({ frames: [], sealedEnd: 0, stale: [] })
})

const rewritten = lines.join('').replace('Plan the trip', 'Plan the long trip')

async function rewrittenAndSealed(relay: MemoryRelay, { transcript, upload, capture }: ReturnType<typeof machine>): Promise<number> {
  writeFileSync(transcript, lines[1] ?? '')
  await upload(transcript)
  writeFileSync(transcript, `${lines[2]}${lines[1]}`)
  await upload(transcript)
  appendFileSync(transcript, lines[0] ?? '')
  await upload(transcript)
  writeFileSync(transcript, rewritten)
  await upload(transcript)
  const records = recordsOf(await relay.hotBytes(SESSION)).map(({ header }) => [header.at, header.checkout ?? ''])
  expect(records).toEqual([[0, ''], [0, TRIP], [Buffer.byteLength(`${lines[2]}${lines[1]}`), TRIP], [0, TRIP]])
  await sealJournal(capture, SESSION, 'claude', failTest)
  return journalOf(capture.db, SESSION)?.end ?? 0
}

test('a restore that listed the journal before a compaction reads it whole after it, and the next seal deletes the sealed frame the compaction replaced', async () => {
  const relay = await memoryRelay()
  const writer = machine(deviceA, relay, temporaryFolder(), noCode, undefined, 0)
  const end = await rewrittenAndSealed(relay, writer)
  const sealedKey = `journals/${SESSION}/sealed/${position(0)}-${position(end)}.zst`
  const listed = framesOf(SESSION, await writer.capture.relay.list(`journals/${SESSION}/`)).frames
  const journal = await frameOf(relay, sealedKey)

  await sealQuiet(writer.capture, failTest, Date.now() + 1)
  const [compactedKey = ''] = await relay.keys(`journals/${SESSION}/compacted/`)
  expect(compactedKey).toMatch(new RegExp(`/compacted/${position(0)}-${position(end)}-\\d{16}\\.zst$`))
  expect(await relay.keys(`journals/${SESSION}/`)).toEqual([compactedKey, sealedKey])
  expect(recordsOf(await frameOf(relay, compactedKey)).map(({ header, text }) => [header.at, text])).toEqual([
    [0, lines[1] ?? ''],
    [0, rewritten],
  ])
  const read: Uint8Array[] = []
  for await (const { bytes } of chainOf(writer.capture.relay, listed, 0)) read.push(bytes)
  expect(Buffer.concat(read).equals(Buffer.from(journal))).toBe(true)

  await sealQuiet(writer.capture, failTest, Date.now() + 2)
  expect(await relay.keys(`journals/${SESSION}/`)).toEqual([compactedKey])
  const replayed = await downloadJournal(writer.capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect([readFileSync(replayed.files.get(writer.transcript)?.staged ?? '', 'utf8'), replayed.end, replayed.sealedEnd]).toEqual([rewritten, end, end])
})

test("a compaction keeps only the session's last code record and the parts it names, the one record a resume restores", async () => {
  const relay = await memoryRelay()
  const folder = temporaryFolder()
  const [trip, camp] = ['trip', 'camp'].map((name) => join(rootsUnder(folder).home, 'work', name))
  const partOf = (at: string): string => `anyhost:code/${SESSION}/parts/${basename(at)}`
  const writer = machine(deviceA, relay, folder, {
    captureCode: async (at) => ({
      header: new TextEncoder().encode(`${JSON.stringify({ at, parts: [[basename(at), 4, 'record']] })}\n`),
      parts: [{ path: partOf(at), bytes: new TextEncoder().encode(basename(at)) }],
    }),
    restoreCode: async (_header, _readPart, at) => at,
  }, undefined, 0)
  for (const [index, at] of [trip, camp].entries()) {
    mkdirSync(at ?? '', { recursive: true })
    appendFileSync(writer.transcript, (lines[index + 1] ?? '').replace(JSON.stringify(TRIP), JSON.stringify(at)))
    await writer.upload(writer.transcript)
    await writer.capture.codeRuns.get(SESSION)
    await writer.upload(`${at}/`)
  }
  expect(recordsOf(await relay.hotBytes(SESSION)).filter(({ header }) => header.path.endsWith('/')).map(({ header }) => header.path)).toEqual([`${trip}/`, `${camp}/`])
  await sealJournal(writer.capture, SESSION, 'claude', failTest)

  await sealQuiet(writer.capture, failTest, Date.now() + 1)
  await sealQuiet(writer.capture, failTest, Date.now() + 2)
  const replayed = await downloadJournal(writer.capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect([[...replayed.code.keys()], replayed.files.has(partOf(trip ?? '')), replayed.files.has(partOf(camp ?? ''))]).toEqual([[`${camp}/`], false, true])
})

test("a compaction keeps a whole copy that another machine's append to the same file builds on, so the journal still replays", async () => {
  const relay = await memoryRelay()
  const { capture } = machine(deviceA, relay, temporaryFolder(), noCode, undefined, 0)
  const rootsIn = (home: string) => ({ home, claudeHome: `${home}/.claude`, claudeTmp: '/tmp/claude-501', codexHome: `${home}/.codex` })
  await relay.join({ id: 'mac', name: 'mac', os: 'darwin', arch: 'arm64' }, rootsIn('/Users/ada'))
  await relay.join({ id: 'devbox', name: 'devbox', os: 'linux', arch: 'x64' }, rootsIn('/home/ada'))
  const record = (device: string, path: string, at: number, text: string): Uint8Array[] =>
    encodeRecord({ device, path, at, size: Buffer.byteLength(text), after: { size: at + Buffer.byteLength(text), sha256: '' } }, new TextEncoder().encode(text))
  const journal = Buffer.concat([
    ...record('mac', '/Users/ada/log.jsonl', 0, 'one\n'),
    ...record('devbox', '/home/ada/log.jsonl', 4, 'two\n'),
    ...record('mac', '/Users/ada/state.json', 0, '{"step":1}'),
    ...record('mac', '/Users/ada/log.jsonl', 0, 'three\n'),
    ...record('mac', '/Users/ada/state.json', 0, '{"step":2}'),
  ])
  await relay.objects.put(`journals/${SESSION}/sealed/${position(0)}-${position(journal.length)}.zst`, await compressHot(journal))
  continueJournal(capture.db, { session: SESSION, tool: 'claude', end: journal.length, sealed: journal.length }, [])
  await welcomed(capture.relay)

  await sealQuiet(capture, failTest, Date.now() + 1)
  const [compactedKey = ''] = await relay.keys(`journals/${SESSION}/compacted/`)
  const compacted = await frameOf(relay, compactedKey)
  expect(compactedKey).toMatch(new RegExp(`/compacted/${position(0)}-${position(journal.length)}-\\d{16}\\.zst$`))
  expect(recordsOf(compacted).map(({ header, text }) => `${header.path} ${text}`)).toEqual(['/Users/ada/log.jsonl one\n', '/home/ada/log.jsonl two\n', '/Users/ada/log.jsonl three\n', '/Users/ada/state.json {"step":2}'])
  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => `/here/${basename(path)}`)
  expect([...replayed.files].map(([path, { staged }]) => `${path} ${readFileSync(staged, 'utf8')}`)).toEqual(['/here/log.jsonl three\n', '/here/state.json {"step":2}'])
})

test('a Codex rollout that Codex compresses starts no session when anyhost never captured it, and stays the transcript of one it did', async () => {
  const relay = await memoryRelay()
  const { roots, capture } = machine(deviceA, relay)
  const upload = (session: string, path: string): Promise<Set<string>[]> => Promise.all(uploadSessions(capture, [{ session, tool: 'codex', paths: new Set([path]) }], failTest).map(([, left]) => left))
  const old = '01a07f21-07a8-70f0-a8e9-f7d92c6c7694'
  const compressedOld = join(roots.codexHome, 'sessions', '2026', '09', '08', `rollout-2026-09-08T06-47-46-${old}.jsonl`)
  mkdirSync(dirname(compressedOld), { recursive: true })
  writeFileSync(`${compressedOld}.zst`, new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0]))
  await upload(old, compressedOld)
  expect(journalOf(capture.db, old)).toBeUndefined()

  const rollout = join(roots.codexHome, 'sessions', '2026', '11', '04', `rollout-2026-11-04T14-54-13-${SESSION}.jsonl`)
  mkdirSync(dirname(rollout), { recursive: true })
  writeFileSync(rollout, `{"type":"session_meta","payload":{"id":"${SESSION}","cwd":${JSON.stringify(TRIP)}}}\n`)
  await upload(SESSION, rollout)
  const compressed = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3])
  writeFileSync(`${rollout}.zst`, compressed)
  rmSync(rollout)
  await upload(SESSION, rollout)
  await upload(SESSION, `${rollout}.zst`)

  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect([...replayed.files.keys()].filter((path) => path.includes('rollout-'))).toEqual([`${rollout}.zst`])
  expect([...replayed.deleted]).toEqual([rollout])
  expect((await ownIndex(capture)).find(({ id }) => id === SESSION)?.deleted).toBe(false)
})

test('a Codex session whose rollout Codex already compressed goes up with that rollout, and lists its folder, prompt and last reply from it', async () => {
  const relay = await memoryRelay()
  const { roots, capture } = machine(deviceA, relay)
  const rollout = join(roots.codexHome, 'sessions', '2026', '11', '04', `rollout-2026-11-04T14-54-13-${SESSION}.jsonl.zst`)
  mkdirSync(dirname(rollout), { recursive: true })
  const rolloutLines = [
    { timestamp: '2026-11-04T13:15:00.000Z', type: 'session_meta', payload: { id: SESSION, cwd: TRIP, originator: 'codex-tui' } },
    { timestamp: '2026-11-04T13:15:01.000Z', type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Find the osprey in notes.md' }] } } },
    { timestamp: '2026-11-04T13:15:09.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The osprey is on line 12.' }] } },
  ]
  writeFileSync(rollout, await compressHot(new TextEncoder().encode(rolloutLines.map((line) => `${JSON.stringify(line)}\n`).join(''))))
  const history = join(roots.codexHome, 'history.jsonl')
  writeFileSync(history, `{"session_id":"${SESSION}","ts":1793798101,"text":"Find the osprey in notes.md"}\n`)

  await Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'codex', paths: new Set([history]) }], failTest).map(([, left]) => left))

  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect([...replayed.files.keys()].sort()).toEqual([history, rollout])
  const row = capture.db.query<{ first_prompt: string; cwd: string; entrypoint: string; last_said: string; last_activity: string }, [string]>('select first_prompt, cwd, entrypoint, last_said, last_activity from sessions where id = ?').get(SESSION)
  expect(row).toEqual({ first_prompt: 'Find the osprey in notes.md', cwd: TRIP, entrypoint: 'codex-tui', last_said: 'The osprey is on line 12.', last_activity: '2026-11-04T13:15:09.000Z' })
})

test("a Codex thread on a machine with no Codex database gets its name into the row Codex makes, as Codex writes it", async () => {
  const relay = await memoryRelay()
  const { roots, capture } = machine(deviceA, relay)
  const upload = (path: string): Promise<Set<string>[]> => Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'codex', paths: new Set([path]) }], failTest).map(([, left]) => left))
  const rollout = join(roots.codexHome, 'sessions', '2026', '11', '04', `rollout-2026-11-04T14-54-13-${SESSION}.jsonl`)
  mkdirSync(dirname(rollout), { recursive: true })
  writeFileSync(rollout, `{"type":"session_meta","payload":{"id":"${SESSION}","cwd":${JSON.stringify(TRIP)}}}\n`)
  const index = (name: string): string => `{"id":"${SESSION}","thread_name":"${name}","updated_at":"2026-11-04T13:15:48Z"}\n`
  writeFileSync(join(roots.codexHome, 'session_index.jsonl'), `${index('Trip notes')}${index('Osprey sighting notes')}`)
  await upload(rollout)
  const wal = `${codexState(roots)}-wal`
  expect(await sessionsOf(capture, wal)).toEqual([{ session: SESSION, tool: 'codex' }])

  const codex = new Database(codexState(roots))
  codex.run('create table threads (id text primary key, title text not null, name text)')
  codex.query('insert into threads values (?, ?, null)').run(SESSION, 'What bird is named in notes.md?')
  await upload(codexState(roots))

  expect(codex.query<{ name: string }, [string]>('select name from threads where id = ?').get(SESSION)?.name).toBe('Osprey sighting notes')
  codex.close()
  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect(JSON.parse(readFileSync(replayed.files.get(codexState(roots))?.staged ?? '', 'utf8'))).toEqual({ id: SESSION, title: 'What bird is named in notes.md?', name: 'Osprey sighting notes' })
  expect(await sessionsOf(capture, wal)).toEqual([])
})

test('a session whose first upload never landed is swept and uploaded by the next pass, as a program killed mid-upload left three sessions out of R2', async () => {
  const relay = await memoryRelay()
  const { transcript, capture } = machine(deviceA, relay)
  writeFileSync(transcript, `${lines[0]}${lines[1]}`)
  relay.refuse = (op) => (op.op === 'put' ? 'R2 is down' : undefined)
  const quiet: Problems = { set: () => undefined, clear: () => undefined }
  await Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'claude', paths: new Set([transcript]) }], quiet).map(([, left]) => left.catch(() => new Set())))
  relay.refuse = () => undefined

  const missed = await changedFiles(capture)
  expect(missed).toEqual(new Map([[SESSION, new Set([transcript])]]))
  await Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'claude', paths: missed.get(SESSION) ?? new Set() }], failTest).map(([, left]) => left))
  const replayed = await downloadJournal(capture.relay, SESSION, temporaryFolder(), ({ path }) => path)
  expect(readFileSync(replayed.files.get(transcript)?.staged ?? '', 'utf8')).toBe(`${lines[0]}${lines[1]}`)
})

async function lostFrame(relay: MemoryRelay) {
  const { roots, transcript, upload, capture } = machine(deviceA, relay)
  const toolResult = join(dirname(transcript), SESSION, 'tool-results', 'b1.txt')
  mkdirSync(dirname(toolResult), { recursive: true })
  for (const line of lines) {
    appendFileSync(transcript, line)
    appendFileSync(toolResult, `ran ${line.length}\n`)
    await upload(transcript, toolResult)
  }
  const [, lost] = await relay.hot(SESSION)
  await relay.objects.delete(lost?.key ?? '')
  rmSync(join(spoolOf(capture.db, SESSION), String(lost?.start)))
  const end = journalOf(capture.db, SESSION)?.end ?? 0
  const quiet = (journalOf(capture.db, SESSION)?.writtenAt ?? 0) + QUIET_MS + 60_000
  return { roots, transcript, toolResult, upload, capture, lostAt: lost?.start ?? 0, end, quiet }
}

test('a journal R2 lost a frame of, whose transcript is gone here, names the lost span once as a problem, and no seal reads it each minute', async () => {
  const relay = await memoryRelay()
  const { transcript, toolResult, capture, lostAt, end, quiet } = await lostFrame(relay)
  rmSync(transcript)
  const problems: string[] = []
  const recording: Problems = { set: (key, error) => void problems.push(`${key}: ${String(error)}`), clear: () => undefined }

  expect((await sealQuiet(capture, recording, quiet)).get(SESSION)).toContain(toolResult)
  expect(problems).toEqual([
    `journal ${SESSION}: The journal of ${SESSION} in R2 reaches byte ${lostAt}, and anyhost-a counted ${end}, and holds no transcript of the session to upload again, so a restore of the session lacks what the journal held from byte ${lostAt}.`,
  ])
  const asked = relay.requests.length
  expect(await sealQuiet(capture, recording, quiet + 60_000)).toEqual(new Map())
  const checked = relay.requests.length
  for (const minute of [2, 3]) expect(await sealQuiet(capture, recording, quiet + minute * 60_000)).toEqual(new Map())
  expect(relay.requests.slice(asked).flat().filter(({ op }) => op === 'get')).toEqual([])
  expect([relay.requests.length, problems.length]).toEqual([checked, 1])
})

test('a seal that keeps failing is tried again after 1, 2, 4 and 8 minutes, and a seal that succeeds ends the wait', async () => {
  const relay = await memoryRelay()
  const { transcript, upload, capture } = machine(deviceA, relay)
  writeFileSync(transcript, lines[0] ?? '')
  await upload(transcript)
  const quiet = (journalOf(capture.db, SESSION)?.writtenAt ?? 0) + QUIET_MS + 60_000
  let isFailing = true
  relay.refuse = (op) => (isFailing && op.op === 'list' ? 'R2 answered 500' : undefined)
  const problems: string[] = []
  const recording: Problems = { set: (key, error) => void problems.push(`${key}: ${String(error)}`), clear: () => undefined }
  const pass = async (minute: number): Promise<boolean> => {
    const asked = relay.requests.length
    await sealQuiet(capture, recording, quiet + minute * 60_000)
    return relay.requests.slice(asked).some((ops) => ops.some(({ op }) => op === 'list'))
  }

  const tried: number[] = []
  for (let minute = 0; minute <= 15; minute += 1) if (await pass(minute)) tried.push(minute)
  expect(tried).toEqual([0, 1, 3, 7, 15])
  expect(problems).toHaveLength(5)
  isFailing = false
  let sealedAt = 16
  while (!(await pass(sealedAt))) sealedAt += 1
  expect(sealedAt).toBe(31)
  expect(journalOf(capture.db, SESSION)?.sealed).toBe(journalOf(capture.db, SESSION)?.end ?? -1)
  appendFileSync(transcript, lines[1] ?? '')
  await upload(transcript)
  isFailing = true
  const later = (journalOf(capture.db, SESSION)?.writtenAt ?? 0) + QUIET_MS + 60_000 - quiet
  const minute = Math.ceil(later / 60_000)
  expect([await pass(minute), await pass(minute + 1)]).toEqual([true, true])
})

test('a lines file names the sessions that wrote new lines, and never the lines before the first start', async () => {
  const relay = await memoryRelay()
  const { roots, capture } = machine(deviceA, relay)
  const history = join(roots.home, '.claude', 'history.jsonl')
  writeFileSync(history, `{"display":"old","project":"/work","sessionId":"${OTHER}"}\n`)
  await startLineOffsets(capture)
  appendFileSync(history, `{"display":"new","project":"/work","sessionId":"${SESSION}"}\n`)
  expect(await sessionsOf(capture, history)).toEqual([{ session: SESSION, tool: 'claude' }])
  expect(await sessionsOf(capture, history)).toEqual([])
})

test('the queue at 0 tries a failed upload again by itself, 1 second later and then twice as long each time', async () => {
  const tries: number[] = []
  const failures: string[] = []
  const started = Date.now()
  const queue = new UploadQueue(
    0,
    (sessions) =>
      sessions.map((changed) => {
        tries.push(Date.now() - started)
        if (tries.length < 3) return [changed, Promise.reject(new Error('connect ECONNREFUSED'))] as const
        expect([...changed.paths]).toEqual(['/a'])
        return [changed, Promise.resolve(new Set<string>())] as const
      }),
    (session) => void failures.push(session),
  )
  queue.add(SESSION, 'claude', '/a')
  await Bun.sleep(3200)
  expect(tries.map((at) => Math.round(at / 1000))).toEqual([0, 1, 3])
  expect(failures).toEqual([SESSION, SESSION])
  expect(queue.pending).toBe(0)
})

test("the working folder is the session's own, never a folder a tool call names", () => {
  const claude = summarize(UNSUMMARIZED, `{"type":"assistant","message":{"content":[{"type":"tool_use","input":{"cwd":"/elsewhere"}}]},"cwd":"/work/app"}\n`, 'claude')
  const codex = summarize(
    UNSUMMARIZED,
    `{"timestamp":"2026-10-27T20:02:13.653Z","type":"session_meta","payload":{"id":"x","cwd":"/Users/ada","originator":"codex_cli_rs","source":"cli"}}\n{"timestamp":"2026-10-27T20:02:20.000Z","type":"response_item","payload":{"arguments":{"cwd":"file:///Users/ada/other"}}}\n`,
    'codex',
  )
  expect([claude.cwd, codex.cwd, codex.entrypoint]).toEqual(['/work/app', '/Users/ada', 'codex_cli_rs'])
})

test('a Claude Code session T3 Code started and a terminal continued names the terminal as its app', () => {
  const inT3 = summarize(UNSUMMARIZED, '{"type":"user","entrypoint":"t3-code","cwd":"/work/app"}\n', 'claude')
  expect(summarize(inT3, '{"type":"user","entrypoint":"cli","cwd":"/work/app"}\n', 'claude').entrypoint).toBe('cli')
})

test("read_agent's messages keep the person's own words of a message the Claude app opens with a system reminder", async () => {
  const reminder = '<system-reminder>\nThe user started this session without choosing a project folder.\n</system-reminder>'
  const hi = JSON.stringify({ type: 'user', timestamp: '2026-11-14T10:00:00.000Z', message: { role: 'user', content: [{ type: 'text', text: reminder }, { type: 'text', text: 'hi' }] } })
  const transcript = join(temporaryFolder(), `${SESSION}.jsonl`)
  writeFileSync(transcript, `${hi}\n`)
  expect(await messagesOf(transcript, 5)).toEqual([{ role: 'user', at: '2026-11-14T10:00:00.000Z', text: 'hi' }])
})

test('a session says last what its agent last said or asked, never a tool it ran, so its row shows what needs you', () => {
  const said = (content: unknown): string => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } })
  const replied = summarize(UNSUMMARIZED, `${said([{ type: 'text', text: '```text\n[█████░░░] 46%\n```\nThe **login** works now.\n\nI changed `two` files.' }])}\n`, 'claude')
  const asking = summarize(replied, `${said([{ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question: 'Ship it to staging?' }] } }])}\n`, 'claude')
  const running = summarize(asking, `${said([{ type: 'text', text: 'Running the tests.' }, { type: 'tool_use', name: 'Bash', input: { command: 'bun test' } }])}\n`, 'claude')
  const ranOnly = summarize(running, `${said([{ type: 'tool_use', name: 'Bash', input: { command: 'cd /work/schema-b && bun start' } }])}\n`, 'claude')
  const subagent = summarize(ranOnly, `${JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'inside' }] } })}\n`, 'claude')
  const codex = summarize(UNSUMMARIZED, `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done in Codex.' }] } })}\n${JSON.stringify({ type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"command":["ls"]}' } })}\n`, 'codex')
  const progress = summarize(UNSUMMARIZED, `${said([{ type: 'text', text: 'PHP# [█████░░░] 46% of the files' }])}\n`, 'claude')
  expect([replied.lastSaid, asking.lastSaid, running.lastSaid, ranOnly.lastSaid, subagent.lastSaid, codex.lastSaid, progress.lastSaid]).toEqual(['The login works now. I changed two files.', 'Ship it to staging?', 'Running the tests.', 'Running the tests.', 'Running the tests.', 'Done in Codex.', 'PHP# 46% of the files'])
})

test("a session's last prompt time is its person's last message, never a tool result, a background task's note or its agent's answer", () => {
  const line = (value: object): string => `${JSON.stringify(value)}\n`
  const asked = line({ type: 'user', timestamp: '2026-11-15T09:00:00.000Z', message: { role: 'user', content: 'Plan the trip' } })
  const result = line({ type: 'user', timestamp: '2026-11-15T09:01:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] } })
  const note = line({ type: 'user', timestamp: '2026-11-15T09:02:00.000Z', message: { role: 'user', content: '<task-notification>The background command finished.</task-notification>' } })
  const answered = line({ type: 'assistant', timestamp: '2026-11-15T09:03:00.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Booked.' }] } })
  const codex = line({ timestamp: '2026-11-15T10:00:00.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'Book the hotel' } })

  const claude = summarize(UNSUMMARIZED, `${asked}${result}${note}${answered}`, 'claude')
  expect([claude.lastPromptAt, claude.lastActivity]).toEqual(['2026-11-15T09:00:00.000Z', '2026-11-15T09:03:00.000Z'])
  expect(summarize(UNSUMMARIZED, codex, 'codex').lastPromptAt).toBe('2026-11-15T10:00:00.000Z')
})

test('the database keeps what one relay holds, and a welcome from another relay starts it over with the code parts it named, though its bucket has the same name', async () => {
  const folder = temporaryFolder()
  const parts = join(folder, 'state', 'code', SESSION, 'repo.json')
  const journals = (db: Database): number => db.query<{ count: number }, []>('select count(*) as count from journals').get()?.count ?? -1
  const uploaded = async ({ transcript, upload }: ReturnType<typeof machine>): Promise<void> => {
    writeFileSync(transcript, lines.join(''))
    await upload(transcript)
    mkdirSync(dirname(parts), { recursive: true })
    writeFileSync(parts, '{}')
  }
  const relay = await memoryRelay()
  const first = machine(deviceA, relay, folder)
  await uploaded(first)

  await welcomed(machine(deviceA, relay, folder).capture.relay)
  expect([journals(first.capture.db), existsSync(parts)]).toEqual([1, true])
  first.capture.db.run("update bucket set url = ''")
  await welcomed(machine(deviceA, relay, folder).capture.relay)
  expect([journals(first.capture.db), existsSync(parts)]).toEqual([1, true])
  expect(first.capture.db.query<{ url: string; name: string }, []>('select url, name from bucket').get()).toEqual({ url: relay.url, name: MEMORY })

  const another = machine(deviceA, await memoryRelay(), folder)
  await welcomed(another.capture.relay)
  expect([journals(another.capture.db), existsSync(parts)]).toEqual([0, false])
  await uploaded(another)
  const otherBucket = machine(deviceA, await memoryRelay('anyhost-other'), folder)
  await welcomed(otherBucket.capture.relay)
  expect([journals(otherBucket.capture.db), existsSync(parts)]).toEqual([0, false])
})

test('a database of a newer anyhost is refused whole, so an older anyhost drops none of its sessions', async () => {
  const relay = await memoryRelay()
  const folder = temporaryFolder()
  const { transcript, upload, capture } = machine(deviceA, relay, folder)
  writeFileSync(transcript, lines.join(''))
  await upload(transcript)
  capture.db.run('pragma user_version = 99')
  capture.db.close()

  expect(() => openDatabase(join(folder, 'state'))).toThrow(`${join(folder, 'state', 'anyhost.db')} is a database of a newer anyhost, at version 99, and this anyhost reads version 20, so it changes nothing there. Update anyhost on this machine.`)
  const kept = new Database(join(folder, 'state', 'anyhost.db'))
  expect(kept.query<{ count: number }, []>('select count(*) as count from sessions').get()?.count).toBe(1)
})

test('the backup pass reads only the files written since the pass before, through their mtime, not every file of every journal', () => {
  const db = openDatabase(temporaryFolder())

  const plan = db.query<{ detail: string }, [number, null]>(`explain query plan ${CHANGED_FILES}`).all(Date.now(), null).map(({ detail }) => detail)

  expect(plan.find((step) => step.includes(' files '))).toMatch(/^SEARCH files USING INDEX \w+ \(mtime>\?\)$/)
})

const sessionsRowsRead = (db: Database): (() => number) => {
  let read = 0
  const query = db.query.bind(db)
  spyOn(db, 'query').mockImplementation(((sql: string) => {
    const statement = query(sql)
    if (!/\bfrom sessions\b/.test(sql)) return statement
    return new Proxy(statement, {
      get: (target, key) => {
        if (key === 'all') return (...params: never[]) => {
          const rows = target.all(...params)
          read += rows.length
          return rows
        }
        if (key === 'get') return (...params: never[]) => {
          const row = target.get(...params)
          read += row === null ? 0 : 1
          return row
        }
        const value = Reflect.get(target, key) as unknown
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
      },
    })
  }) as typeof db.query)
  return () => read
}

const listedSessions = (db: Database, count: number): string[] => {
  const ids = Array.from({ length: count }, (_, at) => `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`)
  for (const [at, id] of ids.entries()) db.query("insert into sessions (id, tool, first_prompt, cwd, last_activity) values (?, 'claude', 'Plan the trip', ?, ?)").run(id, TRIP, `2026-12-14T10:${String(at).padStart(2, '0')}:00.000Z`)
  return ids
}

test("a list after one session's write reads only that session's row", async () => {
  const relay = await memoryRelay()
  const { capture } = machine(deviceA, relay)
  const ids = listedSessions(capture.db, 40)
  await ownIndex(capture)
  const rowsRead = sessionsRowsRead(capture.db)

  const written = ids[7] ?? ''
  capture.db.query('update sessions set last_activity = ? where id = ?').run('2026-12-14T11:00:00.000Z', written)
  const listed = await ownIndex(capture)

  expect(rowsRead()).toBe(1)
  expect(listed.map(({ id }) => id)).toEqual([written, ...ids.filter((id) => id !== written).reverse()])
  expect(listed[0]?.lastActivity).toBe('2026-12-14T11:00:00.000Z')
})

test('a list after the program starts again, or after another process pruned past its cursor, reads every row once and misses no change', async () => {
  const relay = await memoryRelay()
  const folder = temporaryFolder()
  const { capture } = machine(deviceA, relay, folder)
  const ids = listedSessions(capture.db, 40)
  await ownIndex(capture)
  const other = machine(deviceA, relay, folder).capture
  other.db.query('delete from sessions where id = ?').run(ids[3] ?? '')
  await ownIndex(other)
  const restarted = machine(deviceA, relay, folder).capture
  const [readByRestarted, readByPruned] = [sessionsRowsRead(restarted.db), sessionsRowsRead(capture.db)]

  const afterRestart = await ownIndex(restarted)
  const afterPrune = await ownIndex(capture)
  const fullReads = [readByRestarted(), readByPruned()]
  restarted.db.query('update sessions set last_activity = ? where id = ?').run('2026-12-14T11:00:00.000Z', ids[9] ?? '')
  await ownIndex(restarted)

  expect(fullReads).toEqual([39, 39])
  expect(readByRestarted()).toBe(40)
  expect([afterRestart, afterPrune].map((listed) => listed.some(({ id }) => id === ids[3]))).toEqual([false, false])
  expect([afterRestart, afterPrune].map((listed) => listed.length)).toEqual([39, 39])
})

test("an upload pass writes one R2 object for every session it carries, and each session's journal reads back from it", async () => {
  const relay = await memoryRelay()
  const { roots, capture } = machine(deviceA, relay)
  const sessions = Array.from({ length: 12 }, (_, at) => `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`)
  const transcripts = sessions.map((session) => {
    const transcript = join(roots.home, '.claude', 'projects', '-work-trip', `${session}.jsonl`)
    writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Plan trip ${session}"},"cwd":${JSON.stringify(TRIP)},"sessionId":"${session}"}\n`)
    return transcript
  })
  const pass = (): Promise<Set<string>[]> => Promise.all(uploadSessions(capture, sessions.map((session, at) => ({ session, tool: 'claude' as const, paths: new Set([transcripts[at] ?? '']) })), failTest).map(([, left]) => left))
  await pass()
  for (const transcript of transcripts) appendFileSync(transcript, `{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Booked."}]},"sessionId":"x"}\n`)
  const before = relay.requests.length

  await pass()
  const puts = relay.requests.slice(before).flat().filter((op) => op.op === 'put')
  const replayed = await Promise.all(sessions.map((session) => downloadJournal(capture.relay, session, temporaryFolder(), ({ path }) => path)))

  expect(puts.length).toBe(1)
  expect(replayed.map((journal, at) => readFileSync(journal.files.get(transcripts[at] ?? '')?.staged ?? '', 'utf8').endsWith('"Booked."}]},"sessionId":"x"}\n'))).toEqual(sessions.map(() => true))
})

test("a mod's history, whose name is longer than a session's id, reads its hot frames and seals", async () => {
  const relay = await memoryRelay()
  const { capture, transcript, upload } = machine(deviceA, relay)
  const history = `cmod@${'5f2ba0b2ff3041dd81ce5d7fb79d4a51'}`
  writeFileSync(transcript, lines[0] ?? '')
  await upload(transcript)

  const answers = [await capture.relay.runOne({ op: 'hot', session: history }), await capture.relay.runOne({ op: 'sealed', session: history, end: 0 })]

  expect(answers.map(({ status }) => status)).toEqual([200, 200])
})
