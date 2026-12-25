import { expect } from 'bun:test'
import { test } from './test.ts'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { memoryRelay } from './memory.ts'
import { boardReadOn, cmodServeOf, isUploaded, LAPTOP, logOf, machineFor, OTHER_SESSION, serveOn, SESSION, watchList, whenUploaded, withCmod, WORKER } from './program.ts'

const THREADS = { threads: [{ message: { id: `${LAPTOP.id}-1`, text: 'Who books Porto?' }, replies: 0, last: null }], cursor: 'e30', older: null }
const THREAD = { message: { id: `${SESSION}-1`, text: 'Wake when the fare drops' }, replies: [], cursor: 'e30' }
const TASKS = { tasks: [{ id: `${LAPTOP.id}-2`, text: 'Book the train' }], cursor: null }
const APP = { account: 'app+anyhost' }
const storeOf = (line: string): string => line.split(' ')[line.split(' ').indexOf('--store') + 1] ?? ''

test("cmod/Board reads the Board of a machine that is off from its journals in R2, its own threads and those of each session it holds, through cmod board --store with each query whole, and drops the copy once the machine is back", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 0 })
  const home = laptop.env['HOME'] ?? ''
  const store = join(laptop.env['XDG_DATA_HOME'] ?? '', 'cmod')
  const board = {
    [join('board', 'trips', `${LAPTOP.id}-1.jsonl`)]: '{"text":"Who books Porto?"}\n',
    [join('board', 'schedules.jsonl')]: '{"every":"30m","text":"Check the fares"}\n',
    [join('sessions', SESSION, 'threads', `${SESSION}-1.jsonl`)]: '{"text":"Wake when the fare drops"}\n',
  }
  const files = { [join(home, '.claude', 'projects', '-work', `${SESSION}.jsonl`)]: `{"type":"user","cwd":"${join(home, 'work')}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`, ...Object.fromEntries(Object.entries(board).map(([path, text]) => [join(store, path), text])) }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  await serveOn(laptop.env)
  await whenUploaded(relay, () => isUploaded(relay, `cmod-board@${LAPTOP.id}`, 'Who books Porto?') && isUploaded(relay, SESSION, 'Wake when the fare drops'))
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  const seen = boardReadOn(worker, { read: THREADS, tasks: TASKS })
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Board')
  await watchList(worker.socket, (agents) => agents.some(({ id, holder, board: onBoard }) => id === SESSION && holder === LAPTOP.name && onBoard === true))
  await cmod.listen('cmod/Devices', 'Change')
  const toldOf = (): number => cmod.heard.filter(({ event, payload }) => event === 'Change' && (payload as { readonly device?: string }).device === LAPTOP.id).length
  const reconnect = relay.disconnect(LAPTOP.id)
  await cmod.once(() => toldOf() === 1)

  const threads = await cmod.call('cmod/Board', 'threads', { account: `person+${OTHER_SESSION}` }, { channel: 'trips', label: { topic: 'porto' }, limit: 5 })
  writeFileSync(join(seen, 'read.json'), JSON.stringify(THREAD))
  const thread = await cmod.call('cmod/Board', 'thread', { account: 'person', by: 'press' }, `${SESSION}-1`, {})
  const latest = await cmod.call('cmod/Board', 'tasksList', APP, { latest: true })
  const tasks = await cmod.call('cmod/Board', 'tasksList', APP, { state: 'open', cursor: 'p1' })
  const [readThreads = '', readThread = '', readLatest = '', readTasks = ''] = logOf(seen, 'argv.log')
  reconnect()
  await cmod.once(() => toldOf() === 2)
  const back = await cmod.call('cmod/Board', 'threads', APP, {})

  expect(threads).toEqual({ threads: THREADS.threads, cursor: '', older: null })
  expect(thread).toEqual(THREAD)
  expect(latest).toEqual({ tasks: TASKS.tasks, cursor: null })
  expect(tasks).toEqual({ tasks: TASKS.tasks, cursor: null })
  expect([readThreads, readThread, readLatest, readTasks]).toEqual([
    `board read --cli-input-json {"channel":"trips","label":{"topic":"porto"},"limit":5} --store ${storeOf(readThreads)} --device ${LAPTOP.id} --json`,
    `board read ${SESSION}-1 --cli-input-json {} --store ${storeOf(readThreads)} --device ${LAPTOP.id} --json`,
    `board tasks list --cli-input-json {"latest":true} --store ${storeOf(readThreads)} --device ${LAPTOP.id} --json`,
    `board tasks list --cli-input-json {"state":"open","cursor":"p1"} --store ${storeOf(readThreads)} --device ${LAPTOP.id} --json`,
  ])
  expect(logOf(seen, 'as.log')).toEqual([OTHER_SESSION, APP.account, APP.account, APP.account])
  for (const [path, text] of Object.entries(board)) expect(readFileSync(join(seen, 'store-1', path), 'utf8')).toBe(text)
  expect(back).toEqual({ threads: [], cursor: '', older: null })
  expect(existsSync(storeOf(readThreads))).toBe(false)
}, 120_000)
