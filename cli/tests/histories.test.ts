import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { keepWaitingCode } from '../src/kept.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, captureOn, dataFolderOn, HOST, isUploaded, LAPTOP, machineFor, serveOn, SESSION, uploadFiles } from './program.ts'

const MOD = 'diary'
const FIRST = '{"said":"Plan the trip"}\n'
const SECOND = '{"said":"Book the train"}\n'


test("anyhost resume --data places another machine's copy of a mod's data folder into this machine's empty one byte for byte, which this machine keeps as its own history, and refuses a folder that holds a file", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST, { uploadEvery: 0 })
  const folder = dataFolderOn(host, MOD)
  const files = { [join('day', '2026-11-13.jsonl')]: `${FIRST}${SECOND}`, 'notes.md': 'Lisbon, then Porto\n', [join('items', 'trip.bin')]: '\u0000\u0001 seat 42' }
  await serveOn(host.env)
  await until(() => relay.isConnected(HOST.id), 'the host connecting')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  await until(() => isUploaded(relay, `${MOD}@${HOST.id}`, 'Lisbon, then Porto') && isUploaded(relay, `${MOD}@${HOST.id}`, 'seat 42') && isUploaded(relay, `${MOD}@${HOST.id}`, 'Book the train'), "the host's data uploaded", 30_000)
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 0 })
  const there = dataFolderOn(laptop, MOD)
  mkdirSync(there, { recursive: true })
  writeFileSync(join(there, 'kept.txt'), 'the laptop wrote this\n')
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')

  const refused = await anyhostOn(laptop.env, ['resume', '--data', MOD, '--from', HOST.name])
  const keptAfterRefusal = readdirSync(there)
  rmSync(join(there, 'kept.txt'))
  const placed = await anyhostOn(laptop.env, ['resume', '--data', MOD, '--from', HOST.name])
  await until(() => isUploaded(relay, `${MOD}@${LAPTOP.id}`, 'Lisbon, then Porto'), "the laptop's own history of the placed folder uploaded", 30_000)

  expect(refused.code).toBe(1)
  expect(refused.err).toContain(`${there} holds files already`)
  expect(keptAfterRefusal).toEqual(['kept.txt'])
  expect(placed).toMatchObject({ code: 0, err: '' })
  for (const name of Object.keys(files)) expect(readFileSync(join(there, name))).toEqual(readFileSync(join(folder, name)))
  expect((await relay.claims()).get(`${MOD}@${HOST.id}`)).toBe(HOST.id)
  expect((await relay.claims()).get(`${MOD}@${LAPTOP.id}`)).toBe(LAPTOP.id)
}, 90_000)

test("cmod's Board files that predate the program upload as this machine's own history, and a session's threads and schedules upload in that session's journal, so a move carries them", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 0 })
  const home = laptop.env['HOME'] ?? ''
  const store = join(laptop.env['XDG_DATA_HOME'] ?? '', 'cmod')
  const files = {
    [join(home, '.claude', 'projects', '-work', `${SESSION}.jsonl`)]: `{"type":"user","cwd":"${join(home, 'work')}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`,
    [join(store, 'board', 'trips', '6649fe37-1.jsonl')]: '{"text":"Who books Porto?"}\n',
    [join(store, 'board', 'schedules.jsonl')]: '{"every":"30m","text":"Check the fares"}\n',
    [join(store, 'sessions', SESSION, 'threads', `${SESSION}-1.jsonl`)]: '{"text":"Wake when the fare drops"}\n',
    [join(store, 'sessions', SESSION, 'schedules.jsonl')]: '{"in":"5m","text":"Look at the fares again"}\n',
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }

  await serveOn(laptop.env)
  await until(
    async () => ['Who books Porto?', 'Check the fares'].every((text) => isUploaded(relay, `cmod-board@${LAPTOP.id}`, text)) && ['Wake when the fare drops', 'Look at the fares again'].every((text) => isUploaded(relay, SESSION, text)) && (await relay.claims()).get(`cmod-board@${LAPTOP.id}`) === LAPTOP.id,
    'the Board and the session folder uploaded, and this machine holding the Board',
    30_000,
  )

  expect(['Wake when the fare drops', 'Look at the fares again'].some((text) => isUploaded(relay, `cmod-board@${LAPTOP.id}`, text))).toBe(false)
}, 60_000)

test('code that waited when the program ended goes up once it runs again, though its session writes nothing more', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST, { uploadEvery: 0 })
  const home = host.env['HOME'] ?? ''
  const transcript = join(home, '.claude', 'projects', '-work-trip', `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Plan the trip' }, cwd: join(home, 'trip'), sessionId: SESSION })}\n`)
  const { capture } = captureOn(HOST, relay, home, join(host.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  await uploadFiles(capture, SESSION, transcript)
  keepWaitingCode(capture.db, SESSION, { folder: join(home, 'trip'), record: 'aa11', header: new TextEncoder().encode('the record'), parts: [{ sha256: 'bb22', bytes: new TextEncoder().encode('an edit nobody uploaded') }] })
  capture.relay.close()
  capture.db.close()

  await serveOn(host.env)

  await until(() => isUploaded(relay, SESSION, 'an edit nobody uploaded') && isUploaded(relay, SESSION, 'the record'), 'the waiting code uploaded', 30_000)
}, 60_000)
