import { expect, spyOn } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import zlib from 'node:zlib'
import { NOTHING_SHOWN } from '../src/activity.ts'
import { chunkKey, compressHot, decompress, encodeRecord, openCapture, openDatabase, piecesOf, QUIET_MS, REWRITE_OPS_PER_DAY, rewriteNext, rewriteProgress, sealQuiet, sha256, writeIndex, type Capture, type IndexedSession, type RecordHeader } from '../src/capture.ts'
import type { Device } from '../src/device.ts'
import { forkAgent, type MoveHere } from '../src/move.ts'
import { restore } from '../src/resume.ts'
import { agentsOf, downloadJournal } from '../src/sessions.ts'
import { forkedTranscript, piecesFrom } from '../src/transcript.ts'
import { eventLoopDuring, failTest, memoryRelay, noCode, until, type MemoryRelay } from './memory.ts'
import { anyhostOn, captureOn, HOST, isUploaded, machineFor, metadataLine, serveOn, SESSION, temporaryFolder, uploadFiles } from './program.ts'

const mac: Device = { id: 'device-mac', name: 'mac', os: 'darwin', arch: 'arm64' }
const server: Device = { id: 'device-server', name: 'server', os: 'linux', arch: 'x64' }
const PARENT = 'f0f0f0f0-0000-4000-8000-000000000000'

function moverOf(capture: Capture): MoveHere {
  const queued = new Map<string, Set<string>>()
  return {
    moves: new Map(),
    placing: new Map(),
    placed: new Set(),
    problems: failTest,
    checkouts: '',
    opening: new Map(),
    stopping: new Map(),
    running: async () => [],
    shown: () => NOTHING_SHOWN,
    onRunningChange: () => () => undefined,
    onStatusElsewhere: () => undefined,
    runnerNow: async () => undefined,
    tabOf: (...[, open]) => open(),
    mail: async () => ({ state: 'delivered' }),
    queue: (session, _tool, path) => void queued.set(session, (queued.get(session) ?? new Set()).add(path)),
    flush: async (session) => {
      const paths = queued.get(session) ?? new Set()
      queued.delete(session)
      await uploadFiles(capture, session, ...paths)
    },
  }
}

function conversation(session: string, cwd: string, turns: number, saidBytes = 600): string {
  let parentUuid: string | null = null
  const lines = [JSON.stringify({ type: 'custom-title', customTitle: 'Plan the trip', sessionId: session })]
  for (let turn = 0; turn < turns; turn += 1) {
    const uuid = crypto.randomUUID()
    const role = turn % 2 === 0 ? 'user' : 'assistant'
    const said = Buffer.from(crypto.getRandomValues(new Uint8Array(saidBytes))).toString('hex')
    lines.push(JSON.stringify({ parentUuid, isSidechain: false, cwd, sessionId: session, version: '2.1.300', type: role, message: { role, content: said }, uuid, timestamp: new Date(Date.UTC(2026, 10, 14, 9, turn)).toISOString() }))
    parentUuid = uuid
  }
  return `${lines.join('\n')}\n`
}

const turnOf = (session: string, said: string, parentUuid: string | null = null): string =>
  `${JSON.stringify({ parentUuid, type: 'user', message: { role: 'user', content: said }, uuid: crypto.randomUUID(), sessionId: session })}\n`

const messagesIn = (text: string): string[] => text.split('\n').filter((line) => line.includes('"type":"user"') || line.includes('"type":"assistant"')).map((line) => (JSON.parse(line) as { uuid: string }).uuid)

const bucketBytes = async (relay: MemoryRelay): Promise<number> => {
  let total = 0
  for (let cursor: string | undefined, listed; (listed = await relay.objects.list({ ...(cursor === undefined ? {} : { cursor }) })); ) {
    for (const { key, size } of listed.objects) if (key.startsWith('journals/') || key.startsWith('chunks/') || key.startsWith('bases/')) total += size
    if (!listed.truncated) break
    cursor = listed.cursor
  }
  return total
}

async function headersOf(relay: MemoryRelay, session: string): Promise<RecordHeader[]> {
  const headers: RecordHeader[] = []
  const sealed = await Promise.all((await relay.keys(`journals/${session}/`)).sort().map(async (key) => await decompress((await relay.read(key)) ?? new Uint8Array())))
  for (const body of [...sealed, await relay.hotBytes(session)]) {
    for (let at = 0; at < body.length; ) {
      const newline = body.indexOf(10, at)
      const header = JSON.parse(new TextDecoder().decode(body.subarray(at, newline))) as RecordHeader
      headers.push(header)
      at = newline + 1 + header.size
    }
  }
  return headers
}

async function writtenByOlderAnyhost(relay: MemoryRelay, capture: Capture, session: string): Promise<void> {
  capture.db.query('delete from rewrites where session = ?').run(session)
  await relay.objects.delete(`journals/${session}/rewritten-4`)
}

async function parentOn(relay: MemoryRelay, turns = 900, home = join(temporaryFolder(), 'home'), saidBytes = 600) {
  const a = captureOn(mac, relay, home)
  const cwd = join(home, 'work')
  mkdirSync(cwd, { recursive: true })
  const folder = join(a.roots.claudeHome, 'projects', '-work')
  mkdirSync(folder, { recursive: true })
  const history = conversation(PARENT, cwd, turns, saidBytes)
  const parent = join(folder, `${PARENT}.jsonl`)
  writeFileSync(parent, history)
  await uploadFiles(a.capture, PARENT, parent)
  await writeIndex(a.capture)
  return { a, home, cwd, folder, parent, history }
}

test('a fork, a split at an earlier message and a duplicate each restore byte-exact on another machine where the source is neither held nor present', async () => {
  const relay = await memoryRelay()
  const { a, home, folder, history } = await parentOn(relay, 300)
  const messages = messagesIn(history)
  const mover = moverOf(a.capture)
  const fork = (await forkAgent(a.capture, PARENT, '', mover)).session
  appendFileSync(join(folder, `${fork}.jsonl`), turnOf(fork, 'Go on in the fork', messages.at(-1)))
  await uploadFiles(a.capture, fork, join(folder, `${fork}.jsonl`))
  const split = (await forkAgent(a.capture, PARENT, messages[100] ?? '', mover)).session
  const duplicate = (await forkAgent(a.capture, PARENT, '', mover)).session
  const written = new Map([fork, split, duplicate].map((session) => [session, readFileSync(join(folder, `${session}.jsonl`), 'utf8')]))
  await writeIndex(a.capture)

  rmSync(a.roots.claudeHome, { recursive: true })
  const b = captureOn(server, relay, home)
  for (const session of [fork, split, duplicate]) await restore(b.capture, session, { take: true })

  for (const [session, text] of written) expect(readFileSync(join(folder, `${session}.jsonl`), 'utf8')).toBe(text)
  expect(written.get(split)?.split('\n').filter((line) => line.includes('"forkedFrom"'))).toHaveLength(101)
  expect(written.get(duplicate)).toContain(`"forkedFrom":{"sessionId":"${PARENT}","messageUuid":"${messages.at(-1)}"}`)
  expect(readFileSync(join(folder, `${fork}.jsonl`), 'utf8')).toContain('Go on in the fork')
  expect((await relay.claims()).get(PARENT)).toBe(mac.id)
  expect([fork, split, duplicate].map((session) => b.capture.db.query<{ source: string }, [string]>('select source from sessions where id = ?').get(session)?.source)).toEqual([PARENT, PARENT, PARENT])
}, 60_000)

test('a fork lists at once, titled after its source, and its first record names the source chunks it derives from', async () => {
  const relay = await memoryRelay()
  const { a, folder } = await parentOn(relay, 300)
  const { session } = await forkAgent(a.capture, PARENT.slice(0, 8), '', moverOf(a.capture))

  const [first] = await headersOf(relay, session)
  expect(first).toMatchObject({ path: join(folder, `${session}.jsonl`), at: 0, size: 0, fork: { session, source: PARENT, title: 'Plan the trip (fork)' } })
  expect(first?.chunks?.every(([name]) => name.length === 64)).toBe(true)
  expect(a.capture.db.query<{ title: string }, [string]>('select title from sessions where id = ?').get(session)?.title).toBe('Plan the trip (fork)')
})

test('anyhost fork asks the program, which forks the session it holds into one that lists at once, titled after it, with it as source and no parent', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  await serveOn(host.env)
  const folder = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${SESSION}.jsonl`), conversation(SESSION, join(host.env['HOME'] ?? '', 'work'), 20))
  await until(() => isUploaded(relay, SESSION, 'Plan the trip'), 'The source went up')

  const forked = await anyhostOn(host.env, ['fork', SESSION.slice(0, 8)])
  const session = /into ([0-9a-f-]{36}) on anyhost-a\.$/m.exec(forked.out)?.[1] ?? ''
  const listed = JSON.parse((await anyhostOn(host.env, ['list', '--json'])).out) as { readonly agents: readonly { readonly id: string; readonly title: string; readonly parent: string; readonly source: string }[] }
  const brief = JSON.parse((await anyhostOn(host.env, ['list', '--json', '--brief'])).out) as { readonly agents: readonly { readonly id: string; readonly source: string }[] }

  expect([forked.code, forked.err]).toEqual([0, ''])
  expect(readFileSync(join(folder, `${session}.jsonl`), 'utf8')).toContain(`"forkedFrom":{"sessionId":"${SESSION}"`)
  expect(listed.agents.find(({ id }) => id === session)).toMatchObject({ title: 'Plan the trip (fork)', parent: '', source: SESSION })
  expect(listed.agents.find(({ id }) => id === SESSION)).toMatchObject({ parent: '', source: '' })
  expect(brief.agents.find(({ id }) => id === session)?.source).toBe(SESSION)
}, 60_000)

test('a fork anyhost makes of a subagent lists under that subagent\'s parent, beside it', async () => {
  const relay = await memoryRelay()
  const { a, parent } = await parentOn(relay, 4)
  const top = 'a0a0a0a0-0000-4000-8000-000000000000'
  appendFileSync(parent, metadataLine({ parent: top }))
  await uploadFiles(a.capture, PARENT, parent)
  await writeIndex(a.capture)

  const { session } = await forkAgent(a.capture, PARENT, '', moverOf(a.capture))
  const { agents } = await agentsOf(a.capture)

  expect([PARENT, session].map((id) => agents.find((agent) => agent.id === id)?.parent)).toEqual([top, top])
})

const rewrittenFork = (history: string, fork: string, said: string): string =>
  `{"type":"history-suppression","sessionId":"${fork}","cause":"fork_inherit"}\n${history.replaceAll(PARENT, fork).replaceAll('"version":"2.1.300"', '"version":"2.1.322"')}${turnOf(fork, said)}`


test('a file streamed in pieces cuts at the very bytes a cut of the whole file does, a line longer than a chunk included', async () => {
  const lines = Array.from({ length: 9000 }, (_, at) => `{"type":"user","uuid":"${crypto.randomUUID()}","text":"${'x'.repeat((at * 7919) % 9000)}"}\n`)
  lines.splice(4000, 0, `{"type":"assistant","text":"${'y'.repeat(20 * 2 ** 20)}"}\n`)
  const bytes = new TextEncoder().encode(lines.join(''))
  const path = join(temporaryFolder(), 'big.jsonl')
  writeFileSync(path, bytes)
  const appended = Buffer.byteLength(lines.slice(0, 100).join(''))
  const streamed = async (from: number): Promise<string[]> => {
    const names: string[] = []
    for await (const piece of piecesFrom(path, from, bytes.length)) names.push(sha256(piece))
    return names
  }

  expect(bytes.length).toBeGreaterThan(3 * 16 * 2 ** 20)
  expect(await streamed(0)).toEqual(piecesOf(bytes).map(sha256))
  expect(await streamed(appended)).toEqual(piecesOf(bytes.subarray(appended)).map(sha256))
})

test('a chunk whose delta does not round-trip goes up whole, and still restores byte-exact', async () => {
  const relay = await memoryRelay()
  const { a, home, folder, history } = await parentOn(relay)
  const parentBytes = await bucketBytes(relay)
  const decompressed = zlib.zstdDecompress
  const spied = spyOn(zlib, 'zstdDecompress').mockImplementation(((bytes: zlib.InputType, options: zlib.ZstdOptions, done: zlib.CompressCallback) =>
    decompressed(bytes, options, (error, out) => {
      if ('dictionary' in options) out[0] = (out[0] ?? 0) ^ 1
      done(error, out)
    })) as typeof zlib.zstdDecompress)
  whenTestEnds(() => spied.mockRestore())
  const fork = 'f0f0f0f0-0000-4000-8000-000000000001'
  const path = join(folder, `${fork}.jsonl`)
  const text = rewrittenFork(history, fork, 'Only in the fork')
  writeFileSync(path, text)
  await uploadFiles(a.capture, fork, path)
  await writeIndex(a.capture)
  spied.mockRestore()

  for (const key of await relay.keys('chunks/')) expect(new TextDecoder().decode((await relay.read(key))?.subarray(0, 3))).toBe('{}\n')
  expect((await bucketBytes(relay)) - parentBytes).toBeGreaterThan(parentBytes * 0.5)
  rmSync(a.roots.claudeHome, { recursive: true })
  const b = captureOn(server, relay, home)
  await restore(b.capture, fork, { take: true })
  expect(readFileSync(path, 'utf8')).toBe(text)
}, 60_000)

const position = (at: number): string => String(at).padStart(16, '0')
const C = zlib.constants

function oldDelta(bytes: Uint8Array, base: Uint8Array): Uint8Array {
  const compressed = zlib.zstdCompressSync(bytes, { params: { [C.ZSTD_c_compressionLevel]: 3, [C.ZSTD_c_windowLog]: 24 }, dictionary: base } as zlib.ZstdOptions)
  return Buffer.concat([Buffer.from(`${JSON.stringify({ size: compressed.length, from: 0, to: base.length })}\n`), compressed])
}

async function replayedOf(relay: MemoryRelay, session: string): Promise<Map<string, string>> {
  const reader: Device = { id: 'device-reader', name: 'reader', os: 'linux', arch: 'x64' }
  const replayed = await downloadJournal(relay.connect(reader, { home: '/x', claudeHome: '/x/.claude', claudeTmp: '/x/tmp', codexHome: '/x/.codex' }), session, temporaryFolder(), ({ path }) => path)
  const texts = new Map<string, string>()
  for (const [path, file] of replayed.files) {
    const bytes = readFileSync(file.staged)
    expect({ path, size: bytes.length, sha256: sha256(bytes) }).toEqual({ path, size: file.last.after.size, sha256: file.last.after.sha256 })
    texts.set(path, bytes.toString('utf8'))
  }
  return texts
}

async function oldFormOn(relay: MemoryRelay, home: string) {
  const writer = captureOn(mac, relay, home)
  await writer.capture.relay.runOne({ op: 'devices' })
  const fork = 'f0f0f0f0-0000-4000-8000-000000000001'
  const folder = join(writer.roots.claudeHome, 'projects', '-work')
  const transcript = join(folder, `${fork}.jsonl`)
  const output = join(folder, fork, 'tool-results', 'b1.txt')
  const history = conversation(PARENT, join(home, 'work'), 900)
  const base = Buffer.from(history.slice(history.indexOf('\n') + 1))
  const forked = rewrittenFork(history, fork, 'Only in the fork')
  const turn = turnOf(fork, 'Book the train')
  const at = (header: Omit<RecordHeader, 'device'>, body: string | Uint8Array): Uint8Array[] => encodeRecord({ device: mac.id, ...header }, typeof body === 'string' ? Buffer.from(body) : body)
  const after = (text: string) => ({ size: Buffer.byteLength(text), sha256: sha256(Buffer.from(text)) })
  const baseName = sha256(base)
  const compacted = Buffer.concat([
    ...at({ path: output, at: 0, size: Buffer.byteLength('the first output\n'), after: after('the first output\n') }, 'the first output\n'),
    ...((delta) => at({ path: transcript, at: 0, size: delta.length, after: after(forked), base: baseName }, delta))(oldDelta(Buffer.from(forked), base)),
  ])
  const sealed = Buffer.concat([
    ...at({ path: output, at: 0, size: Buffer.byteLength('the second output\n'), after: after('the second output\n') }, 'the second output\n'),
    ...at({ path: transcript, at: Buffer.byteLength(forked), size: Buffer.byteLength(turn), after: after(`${forked}${turn}`) }, turn),
  ])
  const end = compacted.length + sealed.length
  await relay.objects.put(`bases/${baseName}`, zlib.zstdCompressSync(base))
  await relay.objects.put(`journals/${fork}/compacted/${position(0)}-${position(compacted.length)}.zst`, await compressHot(compacted))
  await relay.objects.put(`journals/${fork}/sealed/${position(compacted.length)}-${position(end)}.zst`, await compressHot(sealed))
  const entry: IndexedSession = { id: fork, tool: 'claude', title: 'Plan the trip', firstPrompt: 'Only in the fork', cwd: join(home, 'work'), repo: '', repoFolder: '', entrypoint: 'cli', lastSaid: '', lastActivity: '2026-11-14T09:00:00.000Z', lastPromptAt: '', source: '', size: end, deleted: false, parent: '', isHeadless: false, metadata: {} }
  await relay.objects.put(`sessions/${mac.id}/index.json`, JSON.stringify([entry]))
  return { fork, transcript, output, written: new Map([[transcript, `${forked}${turn}`], [output, 'the second output\n']]) }
}


test("once every journal is rewritten and R2 holds no shared chunk, the rewrite pass lists nothing in R2 again", async () => {
  const relay = await memoryRelay()
  const { a } = await parentOn(relay, 4)
  await rewriteNext(a.capture, failTest)
  const before = relay.requests.length

  await rewriteNext(a.capture, failTest, Date.now() + 2 * 3_600_000)

  expect(relay.requests.slice(before).flat().filter(({ op }) => op === 'list')).toEqual([])
}, 60_000)

test("a new session's journal is written under the current rules, so no rewrite reads it back from R2", async () => {
  const relay = await memoryRelay()
  const { a } = await parentOn(relay, 4)
  await sealQuiet(a.capture, failTest, Date.now() + QUIET_MS + 1)
  const before = relay.requests.length

  const rewritten = await rewriteNext(a.capture, failTest)

  expect(rewritten).toBeUndefined()
  expect(relay.requests.slice(before).flat().filter(({ op }) => op === 'get')).toEqual([])
  expect(rewriteProgress(a.capture)).toEqual({ done: 1, journals: 1 })
}, 60_000)

test('a rewrite the program stopped in the middle of waits a day as a failed one does, instead of starting over at the next start', async () => {
  const relay = await memoryRelay()
  const { a, parent, history } = await parentOn(relay, 4)
  await writtenByOlderAnyhost(relay, a.capture, PARENT)
  await sealQuiet(a.capture, failTest, Date.now() + QUIET_MS + 1)
  let isListing = false
  relay.before = (op) => (op.op === 'list' && op.prefix === `journals/${PARENT}/` ? ((isListing = true), new Promise<void>(() => undefined)) : undefined)
  void rewriteNext(a.capture, failTest).catch(() => undefined)
  await until(() => isListing, 'the rewrite listing the journal')
  relay.before = () => undefined
  const restarted = openCapture(relay.connect(mac, a.roots), mac, a.roots, { db: openDatabase(dirname(a.capture.db.filename)), code: noCode, codeEveryMs: 0 })

  const passes = [await rewriteNext(restarted, failTest), await rewriteNext(restarted, failTest, Date.now() + 86_400_000 + 1)]

  expect(passes).toEqual([undefined, PARENT])
  expect(rewriteProgress(restarted)).toEqual({ done: 1, journals: 1 })
  expect((await replayedOf(relay, PARENT)).get(parent)).toBe(history)
}, 60_000)

const third: Device = { id: 'device-third', name: 'third', os: 'linux', arch: 'x64' }

test('two machines race for one journal nobody holds, and exactly one of them rewrites it', async () => {
  const relay = await memoryRelay()
  const { fork, written } = await oldFormOn(relay, join(temporaryFolder(), 'home'))
  const [b, c] = [captureOn(server, relay), captureOn(third, relay)]

  const passes = await Promise.all([rewriteNext(b.capture, failTest), rewriteNext(c.capture, failTest)])

  expect(passes).toContain(fork)
  expect(relay.puts.filter(({ key }) => key.startsWith(`journals/${fork}/next/`))).toHaveLength(1)
  expect(relay.puts.filter(({ key }) => key.startsWith(`journals/${fork}/compacted/`))).toHaveLength(1)
  expect(await relay.keys(`journals/${fork}/`)).toEqual([expect.stringMatching(/\/compacted\/\d{16}-\d{16}-0000000000000001\.zst$/), `journals/${fork}/rewritten-4`])
  expect((await relay.claims()).has(fork)).toBe(false)
  expect(await replayedOf(relay, fork)).toEqual(written)
  expect(await Promise.all([rewriteNext(b.capture, failTest), rewriteNext(c.capture, failTest)])).toEqual([undefined, undefined])
}, 60_000)

test('every machine reads not yet while one journal nobody holds keeps its old form, and done once one machine rewrote it', async () => {
  const relay = await memoryRelay()
  const { fork } = await oldFormOn(relay, join(temporaryFolder(), 'home'))
  const [b, c] = [captureOn(server, relay), captureOn(third, relay)]
  b.capture.db.query('insert into rewrites (session, done, at, ops) values (?, 0, ?, ?)').run('spent', Date.now(), REWRITE_OPS_PER_DAY)

  const spent = [await rewriteNext(b.capture, failTest), rewriteProgress(b.capture)]
  b.capture.db.run("delete from rewrites where session = 'spent'")
  const rewritten = [await rewriteNext(b.capture, failTest), rewriteProgress(b.capture)]
  const elsewhere = [await rewriteNext(c.capture, failTest), rewriteProgress(c.capture)]

  expect(spent).toEqual([undefined, { done: 0, journals: 1 }])
  expect(rewritten).toEqual([fork, { done: 1, journals: 1 }])
  expect(elsewhere).toEqual([undefined, { done: 1, journals: 1 }])
}, 60_000)

test('a fork of version 1 derives exactly these bytes from this source, so every fork record keeps restoring as later versions come', async () => {
  const source = [
    '{"type":"custom-title","customTitle":"Plan","sessionId":"s"}',
    '{"parentUuid":null,"isSidechain":false,"type":"user","message":{"role":"user","content":"Book a train"},"uuid":"u1","sessionId":"s"}',
    '{"parentUuid":null,"isSidechain":false,"type":"user","message":{"role":"user","content":"Not \\q JSON"},"uuid":"u1","sessionId":"s"}',
    '{"parentUuid":"u1","isSidechain":false,"type":"assistant","message":{"role":"assistant","content":"Booked"},"uuid":"a1","sessionId":"s"}',
    '{"type":"content-replacement","sessionId":"s","replacements":[{"kind":"tool-result","id":"t1"}]}',
    '{"parentUuid":"a1","isSidechain":false,"type":"user","message":{"role":"user","content":"And a hotel"},"uuid":"u2","sessionId":"s"}',
    '',
  ].join('\n')
  const fork = { version: 1, session: 'f', source: 's', message: 'a1', title: 'Plan (fork)', time: '2026-11-15T00:00:00.000Z' }

  expect(new TextDecoder().decode((await forkedTranscript(new TextEncoder().encode(source), fork)).bytes)).toBe(
    [
      '{"parentUuid":null,"isSidechain":false,"type":"user","message":{"role":"user","content":"Book a train"},"uuid":"u1","sessionId":"f","forkedFrom":{"sessionId":"s","messageUuid":"u1"}}',
      '{"parentUuid":"u1","isSidechain":false,"type":"assistant","message":{"role":"assistant","content":"Booked"},"uuid":"a1","sessionId":"f","forkedFrom":{"sessionId":"s","messageUuid":"a1"}}',
      '{"type":"custom-title","customTitle":"Plan (fork)","sessionId":"f"}',
      '',
    ].join('\n'),
  )
  await expect(forkedTranscript(new TextEncoder().encode(source), { ...fork, version: 2 })).rejects.toThrow('of version 2, which a newer anyhost wrote')
})

test("a fork's derivation over a 37 MB source lets timers run while it reads", async () => {
  const history = conversation(PARENT, '/work', 20_000, 800)
  const fork = { version: 1, session: SESSION, source: PARENT, message: messagesIn(history).at(-1) ?? '', title: 'Plan the trip (fork)', time: '2026-11-15T00:00:00.000Z' }

  const loop = await eventLoopDuring(async () => await forkedTranscript(new TextEncoder().encode(history), fork))

  expect(messagesIn(new TextDecoder().decode(loop.value.bytes))).toEqual(messagesIn(history))
  expect(loop.ticks).toBeGreaterThan(0)
})

test('a chunk whose key already holds other bytes is written over once read, and a file of 1 MiB or more that is no log or transcript stays in its record', async () => {
  const relay = await memoryRelay()
  const { a, home, parent, history } = await parentOn(relay, 4)
  const grown = `${history}${conversation(PARENT, join(home, 'work'), 900).split('\n').slice(1).join('\n')}`
  const [first] = piecesOf(new TextEncoder().encode(grown).subarray(Buffer.byteLength(history)))
  await relay.objects.put(chunkKey(PARENT, sha256(first ?? new Uint8Array())), new TextEncoder().encode('{}\nnot zstd'))
  const result = join(dirname(parent), PARENT, 'tool-results', 'big.txt')
  mkdirSync(dirname(result), { recursive: true })
  writeFileSync(result, 'y'.repeat(2 * 2 ** 20))
  const logged = spyOn(console, 'error').mockImplementation(() => undefined)
  whenTestEnds(() => logged.mockRestore())
  writeFileSync(parent, grown)
  await uploadFiles(a.capture, PARENT, parent, result)

  const headers = await headersOf(relay, PARENT)
  expect(headers.find(({ path }) => path === result)).toMatchObject({ at: 0, size: 2 * 2 ** 20 })
  expect(headers.find(({ path }) => path === result)?.chunks).toBeUndefined()
  expect(logged).toHaveBeenCalledWith(expect.stringContaining('holds other bytes'))
  expect((await replayedOf(relay, PARENT)).get(parent)).toBe(grown)
}, 60_000)

test('a chunk no record names any more leaves R2 at the first rewrite a day after another rewrite found it unnamed, and a chunk the journal names stays', async () => {
  const relay = await memoryRelay()
  const { a, parent, history } = await parentOn(relay)
  await writtenByOlderAnyhost(relay, a.capture, PARENT)
  const named = await relay.keys(`chunks/${PARENT}/`)
  const orphan = chunkKey(PARENT, sha256(new TextEncoder().encode('a piece of a version no record names any more')))
  await relay.objects.put(orphan, new TextEncoder().encode('{}\nzstd'))
  await sealQuiet(a.capture, failTest, Date.now() + QUIET_MS + 1)
  const now = Date.now()

  expect(await rewriteNext(a.capture, failTest, now)).toBe(PARENT)
  const found = await relay.keys(`chunks/${PARENT}/`)
  expect(await rewriteNext(a.capture, failTest, now + 86_400_000 - 1)).toBeUndefined()
  expect(await rewriteNext(a.capture, failTest, now + 86_400_000)).toBe(PARENT)

  expect(named.length).toBeGreaterThan(0)
  expect(found).toEqual([...named, orphan].sort())
  expect(await relay.keys(`chunks/${PARENT}/`)).toEqual(named)
  expect((await replayedOf(relay, PARENT)).get(parent)).toBe(history)
}, 60_000)

test("a journal whose records name chunks in the shared chunks/ folder of an older anyhost gets its own copy of them at its rewrite, the shared ones leave R2 a day after every journal has its own, and it restores without them", async () => {
  const relay = await memoryRelay()
  const { a, parent, history } = await parentOn(relay)
  await writtenByOlderAnyhost(relay, a.capture, PARENT)
  const own = await relay.keys(`chunks/${PARENT}/`)
  for (const key of own) {
    await relay.objects.put(`chunks/${key.split('/')[2]}`, (await relay.read(key)) ?? new Uint8Array())
    await relay.objects.delete(key)
  }
  await sealQuiet(a.capture, failTest, Date.now() + QUIET_MS + 1)

  const now = Date.now()
  expect(await rewriteNext(a.capture, failTest, now)).toBe(PARENT)
  const kept = await relay.keys('chunks/')
  await rewriteNext(a.capture, failTest, now + 86_400_000)

  expect(own.length).toBeGreaterThan(0)
  expect(kept).toEqual([...own, ...own.map((key) => `chunks/${key.split('/')[2]}`)].sort())
  expect(await relay.keys('chunks/')).toEqual(own)
  expect((await replayedOf(relay, PARENT)).get(parent)).toBe(history)
}, 60_000)
