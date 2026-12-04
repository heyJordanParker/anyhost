import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { watch } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { WAIT_HOLD_MS } from './times.ts'
import { CTO, hookOn, isIndexed, isUploaded, LAPTOP, machineFor, OTHER_SESSION, PASS_MS, postTo, runningOn, runsOn, sentOn, serveOn, SESSION, tripOn, watchList, WORKER, workerOn } from './program.ts'

test('an agent started on another machine for an agent gets its first message from that agent and its machine, lists it as its parent, answers its last messages from there, and is purged once deleted', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)

  const started = await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: checkout, prompt: 'Book the train', parent: CTO })
  const session = String(started.body['session'])
  await until(() => sentOn(worker.folder).length > 0, 'the first message going in')
  const cwd = runsOn(worker.folder)[0]?.cwd ?? ''
  const transcript = join(worker.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
  const line = (value: object): string => `${JSON.stringify({ sessionId: session, cwd, ...value })}\n`
  mkdirSync(join(transcript, '..'), { recursive: true })
  writeFileSync(
    transcript,
    line({ type: 'user', timestamp: '2026-11-12T10:00:00.000Z', message: { role: 'user', content: '<anyhost from="c7000000 on anyhost-b" reach="tell_agent c7000000 when done or stuck">Book the train</anyhost>' } }) +
      line({ type: 'assistant', timestamp: '2026-11-12T10:00:01.000Z', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text: 'Looking at the trains.' }] } }) +
      line({ type: 'assistant', timestamp: '2026-11-12T10:00:02.000Z', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'tool_use', id: 'tool_1', name: 'Bash', input: {} }] } }) +
      line({ type: 'user', timestamp: '2026-11-12T10:00:03.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool_1', content: 'the 9:15 is free' }] } }) +
      line({ type: 'assistant', timestamp: '2026-11-12T10:00:04.000Z', message: { id: 'msg_2', role: 'assistant', content: [{ type: 'text', text: 'Booked the 9:15 train.' }] } }),
  )
  await until(() => isUploaded(relay, session, 'Booked the 9:15 train.'), 'the worker uploading the transcript', 30_000)
  await until(() => isIndexed(relay, WORKER, session), "the worker's index listing the session")

  const read = await postTo(laptop.socket, '/agents/tell', { session: session.slice(0, 8), messages: 2 })
  const earlier = await postTo(laptop.socket, '/agents/tell', { session: session.slice(0, 8), messages: 1, skip: 1 })
  const parentOf = async (): Promise<string | undefined> => ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; parent: string }[] }).agents.find(({ id }) => id === session)?.parent
  await until(async () => (await parentOf()) !== undefined, 'the laptop listing the session')
  const parent = await parentOf()
  const deleted = await postTo(laptop.socket, '/agents/delete', { session: session.slice(0, 8) })
  const state = ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; state: string }[] }).agents.find(({ id }) => id === session)?.state

  expect(sentOn(worker.folder)).toEqual(['t0 <anyhost from="c7000000 on anyhost-b" reach="tell_agent c7000000 when done or stuck">Book the train</anyhost>'])
  expect(read).toMatchObject({ status: 200, body: { machine: WORKER.name, messages: [{ role: 'assistant', at: '2026-11-12T10:00:01.000Z', text: 'Looking at the trains.' }, { role: 'assistant', at: '2026-11-12T10:00:04.000Z', text: 'Booked the 9:15 train.' }] } })
  expect(earlier).toMatchObject({ status: 200, body: { messages: [{ role: 'assistant', at: '2026-11-12T10:00:01.000Z', text: 'Looking at the trains.' }] } })
  expect(parent).toBe(CTO)
  expect(deleted).toEqual({ status: 200, body: { session } })
  expect(state).toBe('purged')
}, 90_000)

test('a subagent an agent starts runs in a terminal with no tab of its own, while a session started for no agent gets its tab', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)

  const subagent = String((await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: checkout, prompt: 'Book the train', parent: CTO })).body['session'])
  const own = String((await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: checkout, prompt: 'Book the hotel' })).body['session'])
  await until(() => sentOn(worker.folder).length === 2, 'both first messages going in', 30_000)
  const spaceOf = new Map(readFileSync(join(worker.folder, 'spaces.log'), 'utf8').trim().split('\n').map((line) => line.split(' ') as [string, string]))

  expect(spaceOf.get(subagent)).toBe('')
  expect(spaceOf.get(own)).toStartWith('anyhost-w-')
}, 90_000)

const workingAgain = (socket: string): Promise<void> => watchList(socket, (agents) => agents.some(({ id, status }) => id === SESSION && status === 'working'))

const agentStartingSubagents = async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.status('idle')
  expect((await postTo(laptop.socket, '/agents/open', { session: SESSION })).status).toBe(200)
  const worker = await workerOn(relay)
  const checkout = tripOn(laptop)
  const records = join(worker.env['CLAUDE_CONFIG_DIR'] ?? '', 'sessions')
  mkdirSync(records, { recursive: true })
  const subagent = async (prompt: string) => {
    const stop = new AbortController()
    const changes = watch(records, { signal: stop.signal })
    const started = await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: checkout, prompt, parent: SESSION })
    const child = String(started.body['session'])
    const busyRecord = (): string => readdirSync(records).filter((name) => name.endsWith('.json')).map((name) => join(records, name)).find((path) => readFileSync(path, 'utf8').includes(child) && readFileSync(path, 'utf8').includes('"status":"busy"')) ?? ''
    if (busyRecord() === '') for await (const { filename } of changes) if (filename !== null && busyRecord() !== '') break
    stop.abort()
    const record = busyRecord()
    const turn = (status: string, more: object = {}): number => {
      const at = Date.now()
      writeFileSync(record, JSON.stringify({ ...(JSON.parse(readFileSync(record, 'utf8')) as object), status, statusUpdatedAt: at, ...more }))
      return at
    }
    const id = child.slice(0, 8)
    const note = `t0 <anyhost from="${id} on ${WORKER.name}" reach="tell_agent ${id} when done or stuck">${id} waits for an answer on ${WORKER.name}. read_agent ${id} shows its question, and press_keys ${id} answers it.</anyhost>`
    return { turn, note }
  }
  return { laptop, subagent }
}

test('an agent that keeps waiting at a permission prompt on another machine past the hold tells the agent that started it which keys answer it, once', async () => {
  const { laptop, subagent } = await agentStartingSubagents()
  const { turn, note } = await subagent('Book the train')

  const waitingAt = turn('waiting')
  await workingAgain(laptop.socket)

  expect(Date.now() - waitingAt).toBeGreaterThanOrEqual(WAIT_HOLD_MS)
  expect(sentOn(laptop.folder)).toEqual([note])
}, 120_000)

test('of two subagents that wait, the agent that started them gets a note only for the one still waiting past the hold, and none for the one whose wait ended', async () => {
  const { laptop, subagent } = await agentStartingSubagents()
  const answered = await subagent('Book the train')
  const held = await subagent('Book the hotel')

  answered.turn('waiting')
  answered.turn('busy')
  held.turn('waiting')
  await workingAgain(laptop.socket)

  expect(sentOn(laptop.folder)).toEqual([held.note])
}, 120_000)

test('an agent that waits, is answered and waits again past the hold tells the agent that started it once, for the second wait', async () => {
  const { laptop, subagent } = await agentStartingSubagents()
  const { turn, note } = await subagent('Book the train')

  turn('waiting')
  turn('busy')
  const heldAt = turn('waiting')
  await workingAgain(laptop.socket)

  expect(Date.now() - heldAt).toBeGreaterThanOrEqual(WAIT_HOLD_MS)
  expect(sentOn(laptop.folder)).toEqual([note])
}, 120_000)

test('an agent that waits past the hold for input an MCP server asked for tells the agent that started it too', async () => {
  const { laptop, subagent } = await agentStartingSubagents()
  const { turn, note } = await subagent('Book the train')

  const waitingAt = turn('waiting', { waitingFor: 'input needed' })
  await workingAgain(laptop.socket)

  expect(Date.now() - waitingAt).toBeGreaterThanOrEqual(WAIT_HOLD_MS)
  expect(sentOn(laptop.folder)).toEqual([note])
}, 120_000)

test('an agent that starts waiting while its machine hears no change of Claude Code records still tells the agent that started it, at the next backup pass', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.status('idle')
  expect((await postTo(laptop.socket, '/agents/open', { session: SESSION })).status).toBe(200)
  const worker = await machineFor(relay, WORKER)
  const served = await serveOn({ ...worker.env, ANYHOST_WATCHER_DROPS: '1', ANYHOST_BACKUP_MS: PASS_MS })
  await until(() => relay.isConnected(WORKER.id), 'the worker connecting')
  const started = await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: tripOn(laptop), prompt: 'Book the train', parent: SESSION })
  const child = String(started.body['session'])
  await until(() => sentOn(worker.folder).length > 0, 'the first message going in', 30_000)
  const records = join(worker.env['CLAUDE_CONFIG_DIR'] ?? '', 'sessions')
  const record = readdirSync(records).filter((name) => name.endsWith('.json')).map((name) => join(records, name)).find((path) => readFileSync(path, 'utf8').includes(child)) ?? ''
  await until(() => readFileSync(record, 'utf8').includes('"status":"busy"'), 'the first message starting its turn')

  writeFileSync(record, readFileSync(record, 'utf8').replace(/"status":"[a-z]+"/, '"status":"waiting"'))
  await until(() => sentOn(laptop.folder).length > 0, 'the note reaching the agent that started it', 90_000)

  expect(sentOn(laptop.folder)).toHaveLength(1)
  expect(served.logged()).not.toContain('could not tell')
}, 150_000)

test('a link the program writes for a fork whose caller names no source reads the source from the fork, so the fork lists beside the subagent it copies', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const asker = 'a0a0a0a0-0000-4000-8000-000000000000'
  writeFileSync(join(dirname(laptop.transcript), `${OTHER_SESSION}.jsonl`), `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${OTHER_SESSION}","forkedFrom":{"sessionId":"${SESSION}","messageUuid":"${crypto.randomUUID()}"},"message":{"role":"user","content":"Plan the trip"}}\n`)
  await hookOn(laptop.socket, 'started', laptop.cwd, OTHER_SESSION)

  const organized = await postTo(laptop.socket, '/organize', { changes: [{ op: 'parentSession', session: SESSION, parent: CTO }, { op: 'parentSession', session: OTHER_SESSION, parent: asker }] })
  const { agents } = (await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; parent: string }[] }

  expect(organized.status).toBe(200)
  expect([SESSION, OTHER_SESSION].map((session) => agents.find(({ id }) => id === session)?.parent)).toEqual([CTO, CTO])
}, 60_000)
