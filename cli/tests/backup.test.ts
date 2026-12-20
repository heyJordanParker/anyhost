import { expect, setSystemTime } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, chmodSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { journalOf, openCapture, openDatabase, uploadSessions } from '../src/capture.ts'
import { failTest, memoryRelay, noCode, until, welcomed } from './memory.ts'
import { decoder, HOST, isUploaded, isWatcherProblem, machineFor, OTHER_SESSION, PASS_MS, problemsOn, ranAnHourAgo, roots, serveOn, SESSION, whenUploaded } from './program.ts'

test.serial("the program's start stats every captured file, and uploads a line a quiet session gained while the program did not run", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const home = host.env['HOME'] ?? ''
  const transcript = join(home, '.claude', 'projects', '-work', `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${SESSION}"}\n`
  writeFileSync(transcript, line('Plan the trip'))
  const db = openDatabase(join(host.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  const capture = openCapture(relay.connect(HOST, roots(home)), HOST, roots(home), { db, code: noCode })
  await welcomed(capture.relay)
  setSystemTime(new Date(Date.now() - 60 * 60_000))
  await Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'claude', paths: new Set([transcript]) }], failTest).map(([, left]) => left))
  setSystemTime()
  const end = journalOf(db, SESSION)?.end ?? 0
  capture.relay.close()
  db.close()
  appendFileSync(transcript, line('Book the train'))

  await serveOn(host.env)
  await until(() => isUploaded(relay, SESSION, 'Book the train'), 'the line uploaded')
  expect((await relay.hot(SESSION)).map(({ start }) => start)).toContain(end)
  expect(decoder.decode(await relay.hotBytes(SESSION))).toEndWith(line('Book the train'))
}, 20_000)

test.serial('the program backs up every transcript on the machine, also one written before its last run that it never captured', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const home = host.env['HOME'] ?? ''
  const transcriptOf = (session: string): string => join(home, '.claude', 'projects', '-work', `${session}.jsonl`)
  const line = (session: string, text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${session}"}\n`
  mkdirSync(dirname(transcriptOf(SESSION)), { recursive: true })
  writeFileSync(transcriptOf(SESSION), line(SESSION, 'Plan the trip'))
  const db = openDatabase(join(host.env['XDG_STATE_HOME'] ?? '', 'anyhost'))
  const capture = openCapture(relay.connect(HOST, roots(home)), HOST, roots(home), { db, code: noCode })
  await welcomed(capture.relay)
  await Promise.all(uploadSessions(capture, [{ session: SESSION, tool: 'claude', paths: new Set([transcriptOf(SESSION)]) }], failTest).map(([, left]) => left))
  capture.relay.close()
  db.close()
  const old = join(dirname(transcriptOf(SESSION)), OTHER_SESSION, 'subagents', 'agent-a1.jsonl')
  mkdirSync(dirname(old), { recursive: true })
  writeFileSync(transcriptOf(OTHER_SESSION), line(OTHER_SESSION, 'Pack the bags'))
  writeFileSync(old, line(OTHER_SESSION, 'Find the hotel'))
  const monthAgo = new Date(Date.now() - 30 * 86_400_000)
  for (const path of [transcriptOf(OTHER_SESSION), old]) utimesSync(path, monthAgo, monthAgo)
  ranAnHourAgo(host)

  const uploaded = whenUploaded(relay, () => isUploaded(relay, OTHER_SESSION, 'Pack the bags'))
  await serveOn(host.env)
  await uploaded
  expect(isUploaded(relay, OTHER_SESSION, 'Find the hotel')).toBe(false)
}, 30_000)

test.serial('the program never backs up a built-in subagent transcript, also one written while it runs', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const home = host.env['HOME'] ?? ''
  const transcript = join(home, '.claude', 'projects', '-work', `${SESSION}.jsonl`)
  const subagent = join(dirname(transcript), SESSION, 'subagents', 'agent-a1.jsonl')
  const line = (text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${SESSION}"}\n`
  mkdirSync(dirname(subagent), { recursive: true })
  writeFileSync(transcript, line('Plan the trip'))
  writeFileSync(subagent, line('Find the hotel'))
  const first = whenUploaded(relay, () => isUploaded(relay, SESSION, 'Plan the trip'))
  await serveOn(host.env)
  await first

  const second = whenUploaded(relay, () => isUploaded(relay, SESSION, 'Book the train'))
  appendFileSync(subagent, line('Find the train'))
  appendFileSync(transcript, line('Book the train'))
  await second

  expect([isUploaded(relay, SESSION, 'Find the hotel'), isUploaded(relay, SESSION, 'Find the train')]).toEqual([false, false])
}, 30_000)

test('a watched folder the watcher cannot watch at its start, as one removed after the program found it, costs only that folder: the watcher gets ready and hears a new session, and the next backup pass lists that folder and uploads a session written there', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const sessionEnv = join(host.env['HOME'] ?? '', '.claude', 'session-env')
  mkdirSync(sessionEnv)
  chmodSync(sessionEnv, 0)
  try {
    const served = await serveOn({ ...host.env, ANYHOST_BACKUP_MS: PASS_MS })
    await until(() => served.logged().includes(`anyhost hears no change in a folder under ${sessionEnv}`), 'the watch failing')
    const transcript = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work', `${SESSION}.jsonl`)
    mkdirSync(dirname(transcript), { recursive: true })
    writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Plan the trip"},"sessionId":"${SESSION}"}\n`)
    await until(() => isUploaded(relay, SESSION, 'Plan the trip'), 'the new session uploaded', 30_000)
    expect((await problemsOn(host.socket)).filter(isWatcherProblem)).toEqual([])
  } finally {
    chmodSync(sessionEnv, 0o755)
  }
  const hook = join(sessionEnv, SESSION, 'sessionstart-hook-0.sh')
  mkdirSync(dirname(hook))
  writeFileSync(hook, 'export TRIP=train\n')
  await until(() => isUploaded(relay, SESSION, 'export TRIP=train'), 'the file in the lost folder uploaded', 75_000)
}, 120_000)
