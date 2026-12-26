import { expect } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { watch } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { WAIT_HOLD_MS } from './times.ts'
import { CTO, hookOn, isIndexed, isUploaded, LAPTOP, logOf, machineFor, metadataLine, OTHER_SESSION, postTo, runningOn, runsOn, sentOn, serveOn, SESSION, tripOn, watchList, WORKER, workerOn } from './program.ts'

test("an agent started on another machine for an agent gets its title, that agent as its parent and its first message through cmod's start, answers its last messages from there, and is purged once deleted", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)

  const started = await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: checkout, title: 'Train', prompt: 'Book the train', parent: CTO })
  const session = String(started.body['session'])
  await until(() => runsOn(worker.folder).length > 0, 'the worker starting the session')
  const command = runsOn(worker.folder)[0]?.command ?? ''
  const cwd = runsOn(worker.folder)[0]?.cwd ?? ''
  const transcript = join(worker.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
  const line = (value: object): string => `${JSON.stringify({ sessionId: session, cwd, ...value })}\n`
  mkdirSync(join(transcript, '..'), { recursive: true })
  appendFileSync(
    transcript,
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

  expect(sentOn(worker.folder)).toEqual([])
  expect(command).toBe(`claude --title Train --session-id ${session} Book the train`)
  expect(logOf(worker.folder, 'cmod.log').filter((line) => line.startsWith('sessions start'))).toEqual([`sessions start Book the train --title Train --parent ${CTO} --cwd ${cwd} --id ${session}`])
  expect(read).toMatchObject({ status: 200, body: { machine: WORKER.name, messages: [{ role: 'assistant', at: '2026-11-12T10:00:01.000Z', text: 'Looking at the trains.' }, { role: 'assistant', at: '2026-11-12T10:00:04.000Z', text: 'Booked the 9:15 train.' }] } })
  expect(earlier).toMatchObject({ status: 200, body: { messages: [{ role: 'assistant', at: '2026-11-12T10:00:01.000Z', text: 'Looking at the trains.' }] } })
  expect(parent).toBe(CTO)
  expect(deleted).toEqual({ status: 200, body: { session } })
  expect(state).toBe('purged')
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
    const started = await postTo(laptop.socket, '/new', { machine: WORKER.name, folder: checkout, title: prompt, prompt, parent: SESSION })
    const child = String(started.body['session'])
    const busyRecord = (): string => readdirSync(records).filter((name) => name.endsWith('.json')).map((name) => join(records, name)).find((path) => readFileSync(path, 'utf8').includes(child) && readFileSync(path, 'utf8').includes('"status":"busy"')) ?? ''
    if (busyRecord() === '') for await (const { filename } of changes) if (filename !== null && busyRecord() !== '') break
    stop.abort()
    const record = busyRecord()
    const turn = async (status: string, more: object = {}): Promise<number> => {
      const at = Date.now()
      writeFileSync(record, JSON.stringify({ ...(JSON.parse(readFileSync(record, 'utf8')) as object), status, statusUpdatedAt: at, ...more }))
      await hookOn(worker.socket, 'asked', checkout, child)
      return at
    }
    const id = child.slice(0, 8)
    const note = `t0 <anyhost from="${id} on ${WORKER.name}" reach="tell_agent ${id} when done or stuck">${id} waits for an answer on ${WORKER.name}. read_agent ${id} shows its question, and press_keys ${id} answers it.</anyhost>`
    return { turn, note }
  }
  return { laptop, subagent }
}

test('an agent that waits past the hold for input an MCP server asked for tells the agent that started it too', async () => {
  const { laptop, subagent } = await agentStartingSubagents()
  const { turn, note } = await subagent('Book the train')

  const waitingAt = await turn('waiting', { waitingFor: 'input needed' })
  await workingAgain(laptop.socket)

  expect(Date.now() - waitingAt).toBeGreaterThanOrEqual(WAIT_HOLD_MS)
  expect(sentOn(laptop.folder)).toEqual([note])
}, 120_000)

test("a fork lists beside the subagent it copies, under the parent cmod recorded for that subagent", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  appendFileSync(laptop.transcript, metadataLine({ parent: CTO }))
  await hookOn(laptop.socket, 'started', laptop.cwd, SESSION)
  writeFileSync(join(dirname(laptop.transcript), `${OTHER_SESSION}.jsonl`), `{"type":"user","cwd":"${laptop.cwd}","sessionId":"${OTHER_SESSION}","forkedFrom":{"sessionId":"${SESSION}","messageUuid":"${crypto.randomUUID()}"},"message":{"role":"user","content":"Plan the trip"}}\n`)
  await hookOn(laptop.socket, 'started', laptop.cwd, OTHER_SESSION)

  await watchList(laptop.socket, (agents) => [SESSION, OTHER_SESSION].every((session) => agents.some(({ id, parent }) => id === session && parent === CTO)))
}, 60_000)

test('an agent asks for a few agents, or for one by the start of its id, and gets those alone, each with the agent that started it and the one it was forked from', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const write = async (session: string, line: object): Promise<void> => {
    writeFileSync(join(dirname(laptop.transcript), `${session}.jsonl`), `${JSON.stringify({ type: 'user', cwd: laptop.cwd, sessionId: session, message: { role: 'user', content: 'Book the train. '.repeat(100) }, ...line })}\n`)
    await hookOn(laptop.socket, 'started', laptop.cwd, session)
  }
  await write(CTO, { timestamp: '2026-11-12T10:00:00.000Z' })
  appendFileSync(laptop.transcript, metadataLine({ parent: CTO }))
  await hookOn(laptop.socket, 'started', laptop.cwd, SESSION)
  await write(OTHER_SESSION, { timestamp: '2026-11-12T10:00:01.000Z', forkedFrom: { sessionId: SESSION, messageUuid: crypto.randomUUID() } })
  await watchList(laptop.socket, (agents) => [SESSION, OTHER_SESSION].every((session) => agents.some(({ id, parent }) => id === session && parent === CTO)))
  const get = async (path: string) => (await (await fetch(`http://localhost${path}`, { unix: laptop.socket })).json()) as { agents: { id: string; firstPrompt: string; parent: object | null; source: object | null }[]; agent: { id: string }; message: string }

  const one = await get('/agents?limit=1')
  const children = await get(`/agents?limit=30&parent=${CTO.slice(0, 8)}`)
  const fork = children.agents.find(({ id }) => id === OTHER_SESSION)

  expect(one.agents).toHaveLength(1)
  expect(children.agents.map(({ id }) => id).toSorted()).toEqual([SESSION, OTHER_SESSION].toSorted())
  expect(fork).toMatchObject({ parent: { id: CTO, machine: LAPTOP.name }, source: { id: SESSION, machine: LAPTOP.name } })
  expect(fork?.firstPrompt).toHaveLength(200)
  expect((await get(`/agents/${OTHER_SESSION.slice(0, 8)}`)).agent.id).toBe(OTHER_SESSION)
  expect((await get('/agents/ffffffff')).message).toBe("No session's id begins with ffffffff. anyhost list shows every session.")
}, 60_000)
