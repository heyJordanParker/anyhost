import { expect, spyOn } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import type { Subprocess } from 'bun'
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { commandOf, currentFolderOf, openFilesOf, processes, startOf } from '../src/claude.ts'
import type { Status } from '../src/serve.ts'
import { shellsOf } from '../src/hc.ts'
import { familyOf } from '../src/transcript.ts'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, cmodServeOf, coreEvent, coreSays, decoder, hookOn, LAPTOP, logOf, machineFor, metadataLine, OTHER_SESSION, postTo, runningOn, runsOn, tabsOn, sentOn, serveOn, SESSION, sharedIn, spawnForTest, temporaryFolder, terminalIn, watchList, withCmod } from './program.ts'

const SHELL = ['/bin/zsh', '-l']
const CLAUDE = ['claude']
const THIRD_SESSION = '33333333-4444-5555-6666-777777777777'
const FOURTH_SESSION = '44444444-5555-6666-7777-888888888888'

type Machine = Awaited<ReturnType<typeof machineFor>>

const claudeIn = (machine: Machine, address: string, session: string, status: string, statusUpdatedAt = Date.now() - 10_000): Subprocess => {
  const copy = spawnForTest(['sleep', '600'])
  writeFileSync(join(machine.env['CLAUDE_CONFIG_DIR'] ?? '', 'sessions', `${copy.pid}.json`), JSON.stringify({ pid: copy.pid, sessionId: session, procStart: startOf(copy.pid), kind: 'interactive', status, statusUpdatedAt }))
  mkdirSync(join(machine.folder, 'terminals'), { recursive: true })
  writeFileSync(join(machine.folder, 'terminals', address), `${session} ${copy.pid}\n`)
  return copy
}

const hasEnded = (copy: Subprocess): boolean => copy.exitCode !== null || copy.signalCode !== null

test("a program started from inside a Claude Code session runs herdr-core without that session's markers, so no terminal it reaches saves no transcript", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)

  await serveOn({ ...laptop.env, CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: OTHER_SESSION })
  await until(() => ['events', 'machine'].every((command) => logOf(laptop.folder, 'calls.log').some((line) => line.startsWith(command))), 'the program following herdr-core and reading its machines', 15_000)

  expect(logOf(laptop.folder, 'marked.log')).toEqual([])
}, 60_000)

test("a program started with a Claude Code session's markers keeps the Claude Code path cmod gives it, so it reads the person's options", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 0 })

  await serveOn({ ...laptop.env, CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: OTHER_SESSION })
  await until(async () => ((await (await fetch('http://localhost/status', { unix: laptop.socket })).json()) as Status).uploadEvery === 0, "the person's uploadEvery in /status", 15_000)
}, 60_000)

test("a herdr-core that gives its terminals a Claude Code session's markers shows in /status, and the line goes once a core without them follows", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const coreEnvironment = join(laptop.folder, 'core.env')
  const status = async (): Promise<Status> => (await (await fetch('http://localhost/status', { unix: laptop.socket })).json()) as Status
  writeFileSync(coreEnvironment, 'HOME=/home/laptop\0CLAUDE_CODE_CHILD_SESSION=1\0CLAUDECODE=1\0PATH=/usr/bin\0')

  await serveOn(laptop.env)
  coreSays(laptop.folder, { terminals: [] })
  await until(async () => (await status()).coreProblem !== undefined, 'the marked core in /status', 15_000)
  const marked = (await status()).coreProblem
  writeFileSync(coreEnvironment, 'HOME=/home/laptop\0PATH=/usr/bin\0')
  coreSays(laptop.folder, { terminals: [] })
  await until(async () => (await status()).coreProblem === undefined, 'the clean core in /status', 15_000)

  expect(marked).toContain('CLAUDECODE, CLAUDE_CODE_CHILD_SESSION')
}, 60_000)

const transcriptIn = (machine: Machine, session = SESSION): string => {
  const cwd = join(machine.env['HOME'] ?? '', 'work')
  const transcript = join(machine.env['CLAUDE_CONFIG_DIR'] ?? '', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${session}","message":{"role":"user","content":"Plan the trip"}}\n`)
  return cwd
}

const sendsOn = (machine: Machine): AsyncIterator<string> => {
  const fifo = join(machine.folder, 'sent.fifo')
  Bun.spawnSync(['mkfifo', fifo])
  const reader = spawnForTest(['perl', '-e', 'open(my $fifo, "+<", $ARGV[0]) or die "$ARGV[0]: $!"; $| = 1; print while <$fifo>', fifo])
  const lines = createInterface({ input: Readable.fromWeb(reader.stdout) })
  whenTestEnds(() => lines.close())
  return lines[Symbol.asyncIterator]()
}

const runnerIn = (machine: Machine, address: string, session: string, status: string) => {
  const copy = claudeIn(machine, address, session, status)
  return { copy, terminal: { ...terminalIn(address, CLAUDE, {}), pid: copy.pid, foreground: { argv: CLAUDE, pid: copy.pid } } }
}

const transcriptOf = (machine: Machine, cwd: string, session: string): string => join(machine.env['CLAUDE_CONFIG_DIR'] ?? '', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)

const cmodOn = (machine: Machine): string => join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')

test("each session running here tells cmod when to release it: a pinned one never, an archived one once no screen shows it, any other after anyhost's stop time, and an archived parent's subagent keeps its own, even when cmod refuses another session's policy, and again once cmod forgets it", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const refuses = join(laptop.folder, 'cmod.refuses')
  writeFileSync(refuses, '')
  const cwd = transcriptIn(laptop)
  for (const session of [OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION]) transcriptIn(laptop, session)
  appendFileSync(transcriptOf(laptop, cwd, OTHER_SESSION), metadataLine({ parent: SESSION }))
  const runs = [SESSION, OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION].map((session, at) => runnerIn(laptop, `t${at}`, session, 'idle'))
  coreSays(laptop.folder, { seq: 1, terminals: runs.map(({ terminal }) => terminal) })
  await relay.objects.put('shared.json', JSON.stringify({ pinned: { [THIRD_SESSION]: new Date().toISOString() } }))
  await serveOn({ ...laptop.env, ANYHOST_BACKUP_MS: '1000', ANYHOST_LEFT_SCREEN_MS: '5000', ANYHOST_STOP_MS: '60000' })
  for (const session of [SESSION, OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION]) await hookOn(laptop.socket, 'started', cwd, session)

  expect((await postTo(laptop.socket, '/agents/archive', { session: SESSION, archived: true })).status).toBe(200)
  const policies = { [SESSION]: '5000', [OTHER_SESSION]: '60000', [THIRD_SESSION]: '"never"', [FOURTH_SESSION]: '60000' }
  const wanted = (): string[] =>
    Object.entries(policies)
      .filter(([session]) => session !== readFileSync(refuses, 'utf8'))
      .map(([session, idleAfterMs]) => `sessions update ${session} --release {"idleAfterMs":${idleAfterMs}}`)
  const told = (times: number): boolean => readFileSync(refuses, 'utf8') !== '' && wanted().every((line) => logOf(laptop.folder, 'cmod.log').filter((each) => each === line).length >= times)
  await until(() => told(1), 'cmod hearing every release policy but the refused one', 30_000)
  writeFileSync(join(laptop.folder, 'cmod.releases'), '')
  await until(() => told(2), 'cmod hearing each forgotten release policy again', 30_000)

  expect(runs.map(({ copy }) => hasEnded(copy))).toEqual([false, false, false, false])
  expect((await sharedIn(relay)).archived?.[OTHER_SESSION]).toBeUndefined()
}, 60_000)

test('Sleep releases a session through cmod, which ends its Claude Code and leaves its tab', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const { copy, terminal } = runnerIn(laptop, 't0', SESSION, 'idle')
  coreSays(laptop.folder, { seq: 1, terminals: [terminal, terminalIn('t1', ['cmod', 'sessions', 'attach', SESSION], { 'anyhost.session': SESSION })] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)

  const slept = await postTo(laptop.socket, '/agents/tell', { session: SESSION, sleep: true })
  await copy.exited

  expect(slept.status).toBe(200)
  expect(logOf(laptop.folder, 'cmod.log')).toContain(`sessions release ${SESSION}`)
  expect(logOf(laptop.folder, 'calls.log').filter((call) => call.startsWith('kill'))).toEqual([])
}, 60_000)

test('Sleep ends a session whose Claude Code cmod did not open, as cmod releases only what it opened', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  writeFileSync(join(laptop.folder, 'cmod.unowned'), `${SESSION}\n`)
  const cwd = transcriptIn(laptop)
  const { copy, terminal } = runnerIn(laptop, 't0', SESSION, 'idle')
  coreSays(laptop.folder, { seq: 1, terminals: [terminal] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)

  const slept = await postTo(laptop.socket, '/agents/tell', { session: SESSION, sleep: true })
  await copy.exited

  expect(slept.status).toBe(200)
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions end') || line.startsWith('sessions release'))).toEqual([`sessions end ${SESSION}`])
}, 60_000)

test('an open of a session that runs nowhere opens it through cmod and shows it in a tab that attaches to it, labelled with the session, so the tab stays as cmod releases and opens it again', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  transcriptIn(laptop)
  coreSays(laptop.folder, { seq: 1, terminals: [] })
  await serveOn(laptop.env)

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })

  expect(opened.status).toBe(200)
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions open'))).toEqual([`sessions open ${SESSION}`])
  expect(runsOn(laptop.folder).map(({ session, command }) => [session, command])).toEqual([[SESSION, `claude --resume ${SESSION}`]])
  expect(tabsOn(laptop.folder).map(({ session, command }) => [session, command])).toEqual([[SESSION, `${cmodOn(laptop)} sessions attach ${SESSION}`]])
}, 60_000)

test('an open of a session whose tab is here opens it through cmod in that tab, so no second tab opens', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  transcriptIn(laptop)
  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t9', ['cmod', 'sessions', 'attach', SESSION], { 'anyhost.session': SESSION })] })
  await serveOn(laptop.env)

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })

  expect(opened.status).toBe(200)
  expect(runsOn(laptop.folder).map(({ command }) => command)).toEqual([`claude --resume ${SESSION}`])
  expect(tabsOn(laptop.folder)).toEqual([])
}, 60_000)

test("after a herdr-core restart gives a session's kept terminal a shell, the shell attaches to the session through cmod, so its tab and split stay, once", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  laptop.claude.kill('SIGKILL')
  await laptop.claude.exited

  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t0', SHELL, { 'anyhost.session': SESSION }), terminalIn('t2', SHELL, {})] })
  await until(() => sentOn(laptop.folder).length > 0, 'the program attaching t0', 15_000)
  await Bun.sleep(2000)

  expect(sentOn(laptop.folder)).toEqual([`t0 exec '${cmodOn(laptop)}' sessions attach ${SESSION}`])
  expect(logOf(laptop.folder, 'calls.log').filter((line) => line.startsWith('kill'))).toEqual([])
  expect(Object.keys((await sharedIn(relay)).archived ?? {})).toEqual([])
}, 60_000)

test("after a herdr-core restart gives a Codex session's kept terminal a shell, Codex resumes in that same terminal, so a restart closes no Codex pane", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = join(laptop.env['HOME'] ?? '', 'work')
  mkdirSync(cwd, { recursive: true })
  const rollout = join(laptop.env['HOME'] ?? '', '.codex', 'sessions', '2026', '12', '06', `rollout-2026-12-06T10-00-00-${THIRD_SESSION}.jsonl`)
  mkdirSync(dirname(rollout), { recursive: true })
  const sent = sendsOn(laptop)
  await serveOn(laptop.env)
  writeFileSync(rollout, `${JSON.stringify({ timestamp: '2026-12-06T10:00:00.000Z', type: 'session_meta', payload: { id: THIRD_SESSION, cwd, originator: 'codex-tui' } })}\n${JSON.stringify({ timestamp: '2026-12-06T10:00:00.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'Plan the trip' } })}\n`)
  await watchList(laptop.socket, (agents) => agents.some(({ id }) => id === THIRD_SESSION))

  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t0', SHELL, { 'anyhost.session': THIRD_SESSION })] })

  expect((await sent.next()).value).toBe(`t0 exec codex resume ${THIRD_SESSION}`)
  expect(logOf(laptop.folder, 'calls.log').filter((line) => line.startsWith('kill'))).toEqual([])
}, 60_000)

test("a show cmod makes to a place other than peek or hide brings back an archived session, also after cmod serve starts again, and anyhost listens to cmod's terminals once", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop, FOURTH_SESSION)
  coreSays(laptop.folder, { seq: 1, terminals: [] })
  const cmod = cmodServeOf(laptop)
  await serveOn(withCmod(laptop.env))
  await hookOn(laptop.socket, 'started', cwd, FOURTH_SESSION)
  expect((await postTo(laptop.socket, '/agents/archive', { session: FOURTH_SESSION, archived: true })).status).toBe(200)

  await cmod.listens('cmod/Terminal', 'Shown')
  cmod.restart()
  await cmod.listens('cmod/Terminal', 'Shown')
  await cmod.tell('cmod/Terminal', 'Shown', { session: FOURTH_SESSION, place: 'peek' })
  const peeked = (await sharedIn(relay)).archived?.[FOURTH_SESSION]?.archived
  await cmod.tell('cmod/Terminal', 'Shown', { session: FOURTH_SESSION, place: 'focus' })
  await until(async () => (await sharedIn(relay)).archived?.[FOURTH_SESSION]?.archived === false, 'the show bringing the session back', 15_000)

  expect(peeked).toBe(true)
  expect(cmod.listenerCount('cmod/Terminal', 'Shown')).toBe(1)
}, 60_000)

test('a session a window shows is shown to cmod, so cmod keeps it running while it shows, and a session no window shows is not', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t0', CLAUDE, { 'anyhost.session': SESSION }), terminalIn('t1', CLAUDE, { 'anyhost.session': OTHER_SESSION })] })
  const cmod = cmodServeOf(laptop)
  await serveOn(withCmod(laptop.env))

  expect((await postTo(laptop.socket, '/shown', { window: 'w1', terminals: ['t0'] })).status).toBe(200)
  await cmod.once(() => cmod.shown.includes(SESSION))

  expect(cmod.shown).not.toContain(OTHER_SESSION)
}, 60_000)

test("a Claude Code its terminal runs, as the Herdr app's own program or typed into a shell, gets its session's label, and a /clear moves the label to the new session", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const recorded = (copy: Subprocess, session: string): void =>
    writeFileSync(join(laptop.env['CLAUDE_CONFIG_DIR'] ?? '', 'sessions', `${copy.pid}.json`), JSON.stringify({ pid: copy.pid, sessionId: session, procStart: startOf(copy.pid), kind: 'interactive', status: 'idle', statusUpdatedAt: Date.now() }))
  const own = spawnForTest(['sleep', '600'])
  const typed = spawnForTest(['sleep', '600'])
  recorded(own, SESSION)
  recorded(typed, THIRD_SESSION)
  coreSays(laptop.folder, { seq: 1, terminals: [{ ...terminalIn('t0', CLAUDE, { 'herdr.space': 'anyhost-none' }), pid: own.pid, foreground: { argv: CLAUDE, pid: own.pid } }, { ...terminalIn('t1', SHELL, { 'herdr.space': 'anyhost-none' }), foreground: { argv: CLAUDE, pid: typed.pid } }] })

  await serveOn(laptop.env)
  await until(() => logOf(laptop.folder, 'labels.log').length > 0, 'the program labelling the Claude Code terminal', 15_000)
  coreSays(laptop.folder, coreEvent('labels', 't0', { labels: { 'herdr.space': 'anyhost-none', 'anyhost.session': SESSION } }))
  recorded(own, OTHER_SESSION)
  await until(() => logOf(laptop.folder, 'labels.log').length > 1, 'the program moving the label at a /clear', 15_000)
  await Bun.sleep(1000)

  expect(logOf(laptop.folder, 'labels.log').toSorted()).toEqual([`t0 anyhost.session=${SESSION}`, `t0 anyhost.session=${OTHER_SESSION}`, `t1 anyhost.session=${THIRD_SESSION}`])
}, 60_000)

test("quitting a Claude Code typed into a shell gives back only that shell, and never a terminal that runs Claude Code as its own program", () => {
  const running = new Map(
    [terminalIn('t0', CLAUDE, { 'anyhost.session': SESSION }), terminalIn('t1', SHELL, { 'anyhost.session': SESSION }, CLAUDE), terminalIn('t2', SHELL, { 'anyhost.session': OTHER_SESSION }, CLAUDE), terminalIn('mac/t3', SHELL, { 'anyhost.session': SESSION }, CLAUDE)].map((terminal) => [terminal.address, { ...terminal, reason: null, exitCode: null }]),
  )

  expect(shellsOf(running, SESSION)).toEqual(['t1'])
})

test("closing a session's tab archives the session once, and an agent that crashes or ends in a tab it runs in, a terminal the program closes, a herdr-core stop and a computer shutdown archive nothing", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const STOPPED = '55555555-6666-7777-8888-999999999999'
  const SHUT_DOWN = '66666666-7777-8888-9999-000000000000'
  const ENDED = '77777777-8888-9999-0000-111111111111'
  coreSays(laptop.folder, {
    seq: 1,
    terminals: [
      terminalIn('t0', ['cmod', 'sessions', 'attach', SESSION], { 'anyhost.session': SESSION }),
      terminalIn('t1', SHELL, { 'anyhost.session': OTHER_SESSION }, CLAUDE),
      terminalIn('t6', CLAUDE, { 'anyhost.session': ENDED }),
      terminalIn('t2', CLAUDE, { 'anyhost.session': THIRD_SESSION }),
      terminalIn('t3', CLAUDE, { 'anyhost.session': FOURTH_SESSION }),
      terminalIn('t4', CLAUDE, { 'anyhost.session': STOPPED }),
      terminalIn('t5', CLAUDE, { 'anyhost.session': SHUT_DOWN }),
    ],
  })
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')

  coreSays(
    laptop.folder,
    coreEvent('finished', 't3', { exit_code: 1, finished_ms: Date.now(), reason: 'exited', signal: null }),
    coreEvent('finished', 't4', { exit_code: 0, finished_ms: Date.now(), reason: 'server_stop', signal: null }),
    coreEvent('finished', 't5', { exit_code: 0, finished_ms: Date.now(), reason: 'host_shutdown', signal: null }),
    coreEvent('labels', 't2', { labels: { 'anyhost.session': '' } }),
    coreEvent('finished', 't2', { exit_code: 0, finished_ms: Date.now(), reason: 'killed', signal: null }),
    coreEvent('finished', 't1', { exit_code: 0, finished_ms: Date.now(), reason: 'exited', signal: null }),
    coreEvent('finished', 't6', { exit_code: 0, finished_ms: Date.now(), reason: 'killed', signal: null }),
    coreEvent('finished', 't0', { exit_code: 0, finished_ms: Date.now(), reason: 'killed', signal: null }),
  )
  await until(async () => (await sharedIn(relay)).archived?.[SESSION]?.archived === true && (await sharedIn(relay)).archived?.[OTHER_SESSION]?.archived === true, 'the closed and quit sessions archiving', 15_000)
  await Bun.sleep(2000)

  const archives = relay.puts.filter(({ key }) => key === 'shared.json').map(({ body }) => (JSON.parse(decoder.decode(body)) as { archived?: Record<string, { at: string }> }).archived?.[SESSION]?.at)
  expect(new Set(archives.filter((at) => at !== undefined)).size).toBe(1)
  expect((await sharedIn(relay)).archived?.[THIRD_SESSION]).toBeUndefined()
  expect((await sharedIn(relay)).archived?.[FOURTH_SESSION]).toBeUndefined()
  expect((await sharedIn(relay)).archived?.[STOPPED]).toBeUndefined()
  expect((await sharedIn(relay)).archived?.[SHUT_DOWN]).toBeUndefined()
  expect((await sharedIn(relay)).archived?.[ENDED]).toBeUndefined()
}, 60_000)

test("a session cmod says the person quit archives, as closing its tab does, and a session cmod ended, released or put to sleep archives nothing", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const at = new Date().toISOString()
  const endOf = (reason: string) => ({ reason, at, exitCode: 0, signal: null })
  writeFileSync(
    join(laptop.folder, 'cmod.ended'),
    JSON.stringify([
      { id: SESSION, end: endOf('quit') },
      { id: OTHER_SESSION, end: endOf('end') },
      { id: THIRD_SESSION, end: endOf('release') },
      { id: FOURTH_SESSION, end: endOf('idle') },
    ]),
  )

  for (const session of [OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION, SESSION]) await hookOn(laptop.socket, 'ended', laptop.cwd, session)
  await until(async () => (await sharedIn(relay)).archived?.[SESSION]?.archived === true, 'the quit session archiving', 15_000)

  const archived = (await sharedIn(relay)).archived ?? {}
  expect([OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION].map((session) => archived[session])).toEqual([undefined, undefined, undefined])
}, 60_000)

test('a Codex started in a terminal is labelled with the session of the rollout it writes, so closing its tab archives it', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const rollout = join(temporaryFolder(), `rollout-2026-11-16T12-00-00-${THIRD_SESSION}.jsonl`)
  writeFileSync(rollout, '')
  const codex = spawnForTest(['perl', '-e', 'open(my $f, ">>", $ARGV[0]) or die; $f->autoflush(1); print $f "{}\\n"; sleep 600', rollout])
  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t0', SHELL, {})] })
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  await until(() => Bun.file(rollout).size > 0, 'the stand-in holding its rollout open', 15_000)

  coreSays(laptop.folder, coreEvent('foreground', 't0', { pid: codex.pid, name: 'codex', argv: ['/opt/homebrew/bin/codex'], cwd: '/' }))
  await until(() => logOf(laptop.folder, 'labels.log').includes(`t0 anyhost.session=${THIRD_SESSION}`), 'the program labelling the Codex terminal', 15_000)
  coreSays(laptop.folder, coreEvent('labels', 't0', { labels: { 'anyhost.session': THIRD_SESSION } }), coreEvent('finished', 't0', { exit_code: 0, finished_ms: Date.now(), reason: 'killed', signal: null }))
  await until(async () => (await sharedIn(relay)).archived?.[THIRD_SESSION]?.archived === true, 'the closed Codex session archiving', 15_000)
}, 60_000)

test.serial("a process's parent, the files it holds open, its command line and its current folder read from the system with no process started", async () => {
  const folder = realpathSync(temporaryFolder())
  const held = join(folder, 'held.jsonl')
  writeFileSync(held, '')
  const argv = ['perl', '-e', 'open(my $f, ">>", $ARGV[0]) or die; $f->autoflush(1); print $f "{}\\n"; sleep 600', held]
  const child = spawnForTest(argv, { cwd: folder })
  await until(() => Bun.file(held).size > 0, 'the child holding its file open')
  const spawns = [spyOn(Bun, 'spawn'), spyOn(Bun, 'spawnSync')]
  whenTestEnds(() => {
    for (const spawn of spawns) spawn.mockRestore()
  })

  expect(processes()).toContainEqual({ pid: child.pid, parent: process.pid })
  expect(familyOf(process.pid)).toContain(child.pid)
  expect(openFilesOf(child.pid)).toContain(held)
  expect(commandOf(child.pid)).toBe(argv.join(' '))
  expect(currentFolderOf(child.pid)).toBe(folder)
  expect(spawns.map((spawn) => spawn.mock.calls.length)).toEqual([0, 0])
})

test('a terminal two windows show stays shown while either shows it, keeps the time a screen last showed it, and a session is marked read once', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t0', CLAUDE, { 'anyhost.session': SESSION })] })
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  const shownLabels = (): string[] => logOf(laptop.folder, 'labels.log').filter((line) => line.includes(`anyhost.shown.${LAPTOP.id}=`))

  const first = await anyhostOn(laptop.env, ['shown', 'window-a', 't0'])
  const second = await anyhostOn(laptop.env, ['shown', 'window-b', 't0'])
  await until(async () => (await sharedIn(relay)).visited?.[SESSION] !== undefined, 'the shown session marked read', 15_000)
  await anyhostOn(laptop.env, ['shown', 'window-a'])
  await Bun.sleep(1000)
  const whileOneShows = shownLabels()
  await anyhostOn(laptop.env, ['shown', 'window-b'])
  await Bun.sleep(1000)

  expect([first.code, second.code]).toEqual([0, 0])
  expect(whileOneShows).toEqual([expect.stringMatching(new RegExp(`^t0 anyhost\\.shown\\.${LAPTOP.id}=\\d+$`))])
  expect(shownLabels()).toEqual(whileOneShows)
  const visits = relay.puts.filter(({ key }) => key === 'shared.json').map(({ body }) => (JSON.parse(decoder.decode(body)) as { visited?: Record<string, string> }).visited?.[SESSION])
  expect(new Set(visits.filter((at) => at !== undefined)).size).toBe(1)
}, 60_000)
