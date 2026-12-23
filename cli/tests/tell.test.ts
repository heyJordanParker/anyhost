import { expect } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, copiesOn, LAPTOP, logOf, machineFor, postTo, runningOn, runsOn, tabsOn, script, sentOn, serveOn, SESSION, startedOn, stepsOf, stopsOf, tripOn, WORKER, workerOn } from './program.ts'
import { TELL_MS } from './times.ts'

test('anyhost tell types into a session another machine runs and prints its screen, and with no text only reads it', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const worker = await workerOn(relay)
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const checkout = tripOn(laptop)
  await anyhostOn(laptop.env, ['new', WORKER.name, checkout])
  const session = startedOn(worker)

  const told = await anyhostOn(laptop.env, ['tell', session, 'Book the train'])
  const read = await anyhostOn(laptop.env, ['tell', session])

  expect(told).toMatchObject({ code: 0, out: `screen of ${session}\nBook the train\n` })
  expect(read).toMatchObject({ code: 0, out: `screen of ${session}\nBook the train\n` })
  expect(sentOn(worker.folder)).toEqual(['t0 Book the train'])
  expect(sentOn(laptop.folder)).toEqual([])
}, 60_000)

test("anyhost show puts a session's terminal on this machine's Herdr app with Herdr's own commands, as a multiplexer places a pane, and a start alone puts it on no screen", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  script(join(laptop.folder, 'bin', 'herdr-app'), `#!/bin/sh\ncase "$1" in\n  ls) cat '${join(laptop.folder, 'shown.json')}' ;;\n  do) shift; echo "$*" >> '${join(laptop.folder, 'herdr.log')}' ;;\nesac\n`)
  const shown = (pane: string | null): void => writeFileSync(join(laptop.folder, 'shown.json'), JSON.stringify({ spaces: [{ tabs: [{ terminals: [{ terminal: 't1', pane }] }] }] }))
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const folder = join(laptop.env['HOME'] ?? '', 'trip')
  mkdirSync(folder, { recursive: true })
  await anyhostOn(laptop.env, ['new', LAPTOP.name, folder])
  const session = startedOn(laptop)

  shown(null)
  const kept = await anyhostOn(laptop.env, ['show', session])
  const peeked = await anyhostOn(laptop.env, ['show', session, 'peek'])
  shown('p1')
  const focused = await anyhostOn(laptop.env, ['show', session])
  const beside = await anyhostOn(laptop.env, ['show', session, 'right'])
  const hidden = await anyhostOn(laptop.env, ['show', session, 'hide'])
  const refused = await anyhostOn(laptop.env, ['show', session, 'sideways'])

  expect([kept, peeked, focused, beside, hidden].map(({ code, out }) => ({ code, out }))).toEqual(Array.from({ length: 5 }, () => ({ code: 0, out: `${session.slice(0, 8)} of ${LAPTOP.name} shows in terminal t1.\n` })))
  expect(refused).toMatchObject({ code: 1, err: '/agents/show takes place, one of focus, peek, tab, right, down, hide, not sideways.\n' })
  expect(logOf(laptop.folder, 'herdr.log').map((line) => [line.slice(0, line.indexOf(' ')), JSON.parse(line.slice(line.indexOf(' ') + 1)) as unknown])).toEqual([
    ['terminal.keep', { terminal: 't1', place: 'tab' }],
    ['terminal.peek', { terminal: 't1' }],
    ['agent.focus', { terminal: 't1' }],
    ['pane.split', { direction: 'right', argv: ['sh', '-c', expect.stringContaining('exec hc attach'), 'view', session, 't1'] }],
    ['terminal.park', { terminal: 't1' }],
  ])
  expect(runsOn(laptop.folder).map(({ session: started }) => started)).toEqual([session])
  expect(tabsOn(laptop.folder).map(({ session: tab }) => tab)).toEqual([session])
  expect(logOf(laptop.folder, 'labels.log').filter((line) => line.includes('herdr.space'))).toEqual([`t1 herdr.space=anyhost-none herdr.tab=${session.slice(0, 8)}`])
}, 60_000)

const justStarted = async (env: Record<string, string> = {}) => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  script(join(laptop.folder, 'bin', 'herdr-app'), `#!/bin/sh\nif [ "$1" = ls ]; then echo '{"spaces":[{"tabs":[{"terminals":[{"terminal":"t1","pane":null}]}]}]}'; fi\n`)
  await serveOn({ ...laptop.env, ...env })
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const folder = join(laptop.env['HOME'] ?? '', 'trip')
  mkdirSync(folder, { recursive: true })
  const untold = join(laptop.folder, 'untold')
  writeFileSync(untold, '')
  await anyhostOn(laptop.env, ['new', LAPTOP.name, folder])
  return { relay, laptop, untold, session: startedOn(laptop) }
}

test("anyhost show of a session cmod just started waits until herdr-core tells of its terminal, and leaves the session running in it", async () => {
  const { relay, laptop, untold, session } = await justStarted()

  const showing = anyhostOn(laptop.env, ['show', session])
  await until(() => relay.requests.flat().some((op) => op.op === 'claims' && op.prefix === session), 'the show asking who holds the session')
  await Bun.sleep(1000)
  appendFileSync(join(laptop.folder, 'events.jsonl'), readFileSync(untold, 'utf8'))
  rmSync(untold)

  expect(await showing).toMatchObject({ code: 0, err: '' })
  expect(stopsOf(laptop.folder, session)).toBe(0)
  expect(copiesOn(laptop.folder).map(({ isRunning }) => isRunning)).toEqual([true])
}, 60_000)

test("anyhost show of a session whose terminal herdr-core never tells of fails with the reason, and leaves the session running", async () => {
  const { laptop, session } = await justStarted({ ANYHOST_RUNNING_MS: '5000' })

  const shown = await anyhostOn(laptop.env, ['show', session])

  expect(shown.code).toBe(1)
  expect(shown.err).toContain(`herdr-core did not tell anyhost of that terminal within 5 s, so anyhost leaves ${session.slice(0, 8)} running there.`)
  expect(stopsOf(laptop.folder, session)).toBe(0)
  expect(copiesOn(laptop.folder).map(({ isRunning }) => isRunning)).toEqual([true])
}, 60_000)

test("anyhost show of a sleeping session with no pane starts its terminal and focuses it once the Herdr app lists it, so the open never fails", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const asked = join(laptop.folder, 'asked.log')
  script(
    join(laptop.folder, 'bin', 'herdr-app'),
    `#!/bin/sh\ncase "$1" in\n  ls) echo ls >> '${asked}'; if [ "$(wc -l < '${asked}')" -gt 2 ]; then printf '{"spaces":[{"tabs":[{"terminals":[{"terminal":"t1","pane":"p1"}]}]}]}'; else printf '{"spaces":[]}'; fi ;;\n  do) shift; echo "$*" >> '${join(laptop.folder, 'herdr.log')}' ;;\nesac\n`,
  )
  mkdirSync(join(laptop.folder, 'placed'), { recursive: true })
  writeFileSync(join(laptop.folder, 'placed', 't1'), 'sp1')
  const cwd = join(laptop.env['HOME'] ?? '', 'trip')
  const transcript = join(laptop.env['CLAUDE_CONFIG_DIR'] ?? '', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`)
  await serveOn(laptop.env)

  const shown = await anyhostOn(laptop.env, ['show', SESSION])

  expect({ code: shown.code, out: shown.out }).toEqual({ code: 0, out: `${SESSION.slice(0, 8)} of ${LAPTOP.name} shows in terminal t1.\n` })
  expect(logOf(laptop.folder, 'asked.log')).toEqual(['ls', 'ls', 'ls'])
  expect(logOf(laptop.folder, 'herdr.log')).toEqual(['agent.focus {"terminal":"t1"}'])
}, 60_000)

test('anyhost tell to a session its machine holds in no live terminal opens one there that resumes it with its command, and types into it', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  expect((await stepsOf(laptop.socket)).last.step).toBe('moved')
  for (const { pid } of copiesOn(worker.folder)) process.kill(pid, 'SIGKILL')
  await until(() => copiesOn(worker.folder).every(({ isRunning }) => !isRunning), "the worker's copy ending")

  const read = await anyhostOn(laptop.env, ['tell', SESSION.slice(0, 8)])
  const told = await anyhostOn(laptop.env, ['tell', SESSION.slice(0, 8), 'And the hotel'])

  expect(read).toMatchObject({ code: 1, err: `${WORKER.name}: ${SESSION.slice(0, 8)} runs in no terminal of herdr-core on ${WORKER.name}. Tell it something to start it again.\n` })
  expect(told).toMatchObject({ code: 0, out: `screen of ${SESSION}\nAnd the hotel\n` })
  expect(runsOn(worker.folder).map(({ session, command }) => ({ session, command: command.split(' ').slice(-3).join(' ') }))).toEqual([
    { session: SESSION, command: `claude --resume ${SESSION}` },
    { session: SESSION, command: `claude --resume ${SESSION}` },
  ])
  expect(sentOn(worker.folder)).toEqual(['t1 And the hotel'])
}, 90_000)

test("the machine that moved a session or told it something lists the status that answer gave at once, before the other machine's next statuses arrive", async () => {
  const relay = await memoryRelay()
  const dropsStatuses = async (): Promise<void> => {
    for (;;) await relay.dropNext(LAPTOP.id, 'statuses')
  }
  void dropsStatuses()
  const laptop = await runningOn(relay)
  await workerOn(relay)
  const statusOf = async (): Promise<string | undefined> => ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; status: string }[] }).agents.find(({ id }) => id === SESSION)?.status

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  expect((await stepsOf(laptop.socket)).last.step).toBe('moved')
  const moved = await statusOf()
  await postTo(laptop.socket, '/agents/tell', { session: SESSION, text: 'Book the train' })
  const told = await statusOf()

  expect([moved, told]).toEqual(['idle', 'working'])
}, 90_000)

test('a tell to a session the person runs here outside herdr-core, as in tmux, says so and leaves the session running where it is', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.status('idle')

  const told = await postTo(laptop.socket, '/agents/tell', { session: SESSION, text: 'Book the train' })

  expect(told.status).toBe(400)
  expect(told.body['message']).toBe(`${SESSION.slice(0, 8)} runs on ${LAPTOP.name} outside herdr-core, as in tmux, so anyhost cannot type into it or read it, and leaves it where the person runs it. Opening it in the Herdr app moves it into herdr-core.`)
  expect(stopsOf(laptop.folder, SESSION)).toBe(0)
  expect(runsOn(laptop.folder)).toEqual([])
  expect(sentOn(laptop.folder)).toEqual([])
}, 60_000)


const recordedIn = (file: string, text: string): string[] =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.includes(text))
    .map((line) => {
      const value = JSON.parse(line) as { type: string; operation?: string; payload?: { type?: string } }
      return value.operation ?? value.payload?.type ?? value.type
    })

const claudeResting = async () => {
  const laptop = await runningOn(await memoryRelay())
  laptop.claude.kill('SIGKILL')
  await laptop.claude.exited
  return laptop
}

test('a message whose Enter an idle Claude Code swallows is typed once and submitted with one more Enter, so the agent records it once', async () => {
  const laptop = await claudeResting()
  writeFileSync(join(laptop.folder, 'swallows'), '')

  const told = await postTo(laptop.socket, '/agents/tell', { session: SESSION, text: 'Book the train' })

  expect(told.status).toBe(200)
  expect(sentOn(laptop.folder)).toEqual(['t0 Book the train'])
  expect(logOf(laptop.folder, 'keys.log')).toEqual(['t0 enter'])
  expect(recordedIn(laptop.transcript, 'Book the train')).toEqual(['user'])
}, 60_000)

test('a tell to a machine that holds the session and does not answer gets its answer after TELL_MS over the socket, which keeps a request open past 10 s', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  laptop.child.kill('SIGSTOP')
  const told = await postTo(worker.socket, '/agents/tell', { session: SESSION, text: 'Book the train' }).finally(() => laptop.child.kill('SIGCONT'))

  expect(told).toEqual({ status: 400, body: { message: `${LAPTOP.name}, which holds 11111111, did not answer within ${TELL_MS / 1000} s. An anyhost older than 0.4.0 there does not answer at all.` } })
}, 60_000)
