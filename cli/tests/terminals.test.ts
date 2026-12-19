import { expect } from 'bun:test'
import { test } from './test.ts'
import type { Subprocess } from 'bun'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { startOf } from '../src/claude.ts'
import { memoryRelay, until, welcomed } from './memory.ts'
import { anyhostOn, cmodServeOf, coreEvent, coreSays, decoder, DESKTOP, hookOn, LAPTOP, logOf, loggedIn, machineFor, OTHER_SESSION, postTo, roots, runningOn, sentOn, serveOn, SESSION, sharedIn, spawnForTest, STANDIN, temporaryFolder, terminalIn, watchList, withCmod, workerOn } from './program.ts'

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

const transcriptIn = (machine: Machine, session = SESSION): string => {
  const cwd = join(machine.env['HOME'] ?? '', 'work')
  const transcript = join(machine.env['CLAUDE_CONFIG_DIR'] ?? '', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${session}","message":{"role":"user","content":"Plan the trip"}}\n`)
  return cwd
}


const runnerIn = (machine: Machine, address: string, session: string, status: string) => {
  const copy = claudeIn(machine, address, session, status)
  return { copy, terminal: { ...terminalIn(address, CLAUDE, {}), pid: copy.pid, foreground: { argv: CLAUDE, pid: copy.pid } } }
}

const cmodOn = (machine: Machine): string => join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')

test("each session running here carries its pinned and resting marks in cmod, which alone decides when it sleeps, a mark changing as its state does, and a deleted session's Claude Code ends", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  for (const session of [OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION]) transcriptIn(laptop, session)
  const runs = [SESSION, OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION].map((session, at) => runnerIn(laptop, `t${at}`, session, 'idle'))
  coreSays(laptop.folder, { seq: 1, terminals: runs.map(({ terminal }) => terminal) })
  await relay.objects.put('shared.json', JSON.stringify({ pinned: { [THIRD_SESSION]: new Date().toISOString() } }))
  await serveOn({ ...laptop.env, ANYHOST_BACKUP_MS: '1000' })
  for (const session of [SESSION, OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION]) await hookOn(laptop.socket, 'started', cwd, session)
  const marksOf = (session: string): string | undefined => logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith(`sessions update ${session} `)).at(-1)?.replace(`sessions update ${session} `, '')

  expect((await postTo(laptop.socket, '/agents/archive', { session: SESSION, archived: true })).status).toBe(200)
  expect((await postTo(laptop.socket, '/agents/delete', { session: FOURTH_SESSION.slice(0, 8) })).status).toBe(200)
  await until(() => runs[3] !== undefined && hasEnded(runs[3].copy), "the deleted session's Claude Code ending", 30_000)
  await until(() => marksOf(SESSION) === '--pinned false --resting true', 'cmod hearing the archived session rest', 30_000)
  const archived = [SESSION, OTHER_SESSION, THIRD_SESSION].map(marksOf)
  expect((await postTo(laptop.socket, '/agents/archive', { session: SESSION, archived: false })).status).toBe(200)
  await until(() => marksOf(SESSION) === '--pinned false --resting false', 'cmod hearing the restored session wake', 30_000)

  expect(archived).toEqual(['--pinned false --resting true', '--pinned false --resting false', '--pinned true --resting false'])
  expect(runs.slice(0, 3).map(({ copy }) => hasEnded(copy))).toEqual([false, false, false])
}, 60_000)

const attachIn = (address: string, session: string) => terminalIn(address, ['cmod', 'sessions', 'attach', session], { 'anyhost.session': session })

const killsOn = (machine: Machine): string[] => logOf(machine.folder, 'calls.log').filter((call) => call.startsWith('kill'))

test("Sleep releases a session through cmod, which ends its Claude Code, and its tab stays, so its pane keeps the session unarchived, while archiving another session closes that session's tab", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  transcriptIn(laptop, OTHER_SESSION)
  const { copy, terminal } = runnerIn(laptop, 't0', SESSION, 'idle')
  coreSays(laptop.folder, { seq: 1, terminals: [terminal, attachIn('t1', SESSION), attachIn('t2', OTHER_SESSION)] })
  await serveOn(laptop.env)
  for (const session of [SESSION, OTHER_SESSION]) await hookOn(laptop.socket, 'started', cwd, session)

  const slept = await postTo(laptop.socket, '/agents/tell', { session: SESSION, sleep: true })
  await copy.exited
  await postTo(laptop.socket, '/agents/archive', { session: OTHER_SESSION, archived: true })
  await loggedIn(laptop.folder, 'calls.log', 'kill t2')

  expect(slept.status).toBe(200)
  expect(logOf(laptop.folder, 'cmod.log')).toContain(`sessions release ${SESSION}`)
  expect(killsOn(laptop)).toEqual(['kill t2'])
  expect((await sharedIn(relay)).archived?.[SESSION]).toBeUndefined()
}, 60_000)

test('archiving a session closes its tab where herdr-core kept it as a shell that runs cmod sessions attach, and leaves the kept shell of a session that is not archived', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  transcriptIn(laptop, OTHER_SESSION)
  const keptOf = (address: string, session: string) => terminalIn(address, SHELL, { 'anyhost.session': session }, ['cmod', 'sessions', 'attach', session])
  coreSays(laptop.folder, { seq: 1, terminals: [keptOf('t1', SESSION), keptOf('t2', OTHER_SESSION)] })
  await serveOn(laptop.env)
  for (const session of [SESSION, OTHER_SESSION]) await hookOn(laptop.socket, 'started', cwd, session)

  await postTo(laptop.socket, '/agents/archive', { session: OTHER_SESSION, archived: true })
  await loggedIn(laptop.folder, 'calls.log', 'kill t2')

  expect(killsOn(laptop)).toEqual(['kill t2'])
}, 60_000)

test("an archive or a delete on another machine closes the session's tab here, a move closes it here once the other machine holds the session, and a released session's tab stays, with no session opened", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const sessions = [SESSION, OTHER_SESSION, THIRD_SESSION, FOURTH_SESSION]
  for (const session of sessions) transcriptIn(laptop, session)
  coreSays(laptop.folder, { seq: 1, terminals: sessions.map((session, at) => attachIn(`t${at + 1}`, session)) })
  await serveOn(laptop.env)
  for (const session of sessions) await hookOn(laptop.socket, 'started', cwd, session)
  await until(async () => {
    const claims = await relay.claims()
    return sessions.every((session) => claims.get(session) === LAPTOP.id)
  }, 'the laptop holding every session', 15_000)
  const worker = await workerOn(relay)

  await postTo(worker.socket, '/agents/archive', { session: OTHER_SESSION, archived: true })
  await loggedIn(laptop.folder, 'calls.log', 'kill t2')
  await postTo(worker.socket, '/agents/delete', { session: THIRD_SESSION })
  await loggedIn(laptop.folder, 'calls.log', 'kill t3')
  const desktop = relay.connect(DESKTOP, roots('/home/desktop'))
  await welcomed(desktop)
  await desktop.run([{ op: 'claim', session: FOURTH_SESSION, take: true }])[0]
  await loggedIn(laptop.folder, 'calls.log', 'kill t4')

  expect(killsOn(laptop)).toEqual(['kill t2', 'kill t3', 'kill t4'])
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions open'))).toEqual([])
  expect((await sharedIn(relay)).archived?.[SESSION]).toBeUndefined()
}, 60_000)

test('a tab the program closes itself archives nothing, even when herdr-core reports it finished with its session label still on, while a tab the person closes archives its session', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  transcriptIn(laptop, OTHER_SESSION)
  coreSays(laptop.folder, { seq: 1, terminals: [attachIn('t2', OTHER_SESSION), terminalIn('t3', SHELL, { 'anyhost.session': THIRD_SESSION }, CLAUDE)] })

  await serveOn(laptop.env)
  for (const session of [SESSION, OTHER_SESSION]) await hookOn(laptop.socket, 'started', cwd, session)
  await postTo(laptop.socket, '/agents/delete', { session: OTHER_SESSION })
  await loggedIn(laptop.folder, 'calls.log', 'kill t2')
  coreSays(laptop.folder, coreEvent('finished', 't2', { exit_code: null, finished_ms: Date.now(), reason: 'killed', signal: 1 }), coreEvent('finished', 't3', { exit_code: null, finished_ms: Date.now(), reason: 'killed', signal: 1 }))
  await watchList(laptop.socket, async () => (await sharedIn(relay)).archived?.[THIRD_SESSION]?.archived === true)

  expect((await sharedIn(relay)).archived?.[OTHER_SESSION]).toBeUndefined()
}, 60_000)

test("a session's own tab that cmod kills as it ends the session for idleness archives nothing, while a tab the person closes still archives its session", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const copy = claudeIn(laptop, 't0', SESSION, 'idle')
  const own = { ...terminalIn('t0', SHELL, { 'anyhost.session': SESSION }, CLAUDE), pid: copy.pid, foreground: { argv: CLAUDE, pid: copy.pid } }
  coreSays(laptop.folder, { seq: 1, terminals: [own, terminalIn('t2', SHELL, { 'anyhost.session': OTHER_SESSION }, CLAUDE)] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)

  writeFileSync(join(laptop.folder, 'cmod.ended'), JSON.stringify([{ id: SESSION, end: { reason: 'idle', at: new Date().toISOString(), exitCode: null, signal: null } }]))
  coreSays(laptop.folder, coreEvent('finished', 't0', { exit_code: 1, finished_ms: Date.now(), reason: 'killed', signal: null }), coreEvent('finished', 't2', { exit_code: null, finished_ms: Date.now(), reason: 'killed', signal: 1 }))
  await watchList(laptop.socket, async () => (await sharedIn(relay)).archived?.[OTHER_SESSION]?.archived === true)

  expect((await sharedIn(relay)).archived?.[SESSION]).toBeUndefined()
}, 60_000)

test('Restart of a session that runs in a tab of its own, as an older anyhost started them, archives nothing when cmod kills the tab, while a tab the person closes still archives its session', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const copy = claudeIn(laptop, 't0', SESSION, 'idle')
  writeFileSync(join(laptop.folder, 'cmod.unowned'), `${SESSION}\n`)
  writeFileSync(join(laptop.folder, 'cmod.runners'), `${SESSION} t0\n`)
  const own = { ...terminalIn('t0', SHELL, { 'anyhost.session': SESSION }, CLAUDE), pid: copy.pid, foreground: { argv: CLAUDE, pid: copy.pid } }
  coreSays(laptop.folder, { seq: 1, terminals: [own, terminalIn('t2', SHELL, { 'anyhost.session': OTHER_SESSION }, CLAUDE)] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)

  const restarted = await postTo(laptop.socket, '/agents/tell', { session: SESSION, restart: true })
  await copy.exited
  coreSays(laptop.folder, coreEvent('labels', 't0', { labels: { 'anyhost.session': SESSION } }), coreEvent('finished', 't0', { exit_code: null, finished_ms: Date.now(), reason: 'killed', signal: 1 }), coreEvent('finished', 't2', { exit_code: null, finished_ms: Date.now(), reason: 'killed', signal: 1 }))
  await watchList(laptop.socket, async () => (await sharedIn(relay)).archived?.[OTHER_SESSION]?.archived === true)
  await watchList(laptop.socket, () => logOf(laptop.folder, 'cmod.log').includes(`sessions open ${SESSION}`))

  expect(restarted.status).toBe(200)
  expect((await sharedIn(relay)).archived?.[SESSION]).toBeUndefined()
  expect(logOf(laptop.folder, 'cmod.log').filter((call) => call.endsWith(` ${SESSION}`))).toEqual([`sessions end ${SESSION}`, `sessions open ${SESSION}`])
}, 60_000)

test('Restart opens a session again when cmod ended its Claude Code but reports a task of it it could not end', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const copy = claudeIn(laptop, 't0', SESSION, 'idle')
  writeFileSync(join(laptop.folder, 'cmod.unowned'), `${SESSION}\n`)
  writeFileSync(join(laptop.folder, 'cmod.tasks'), `${SESSION}\n`)
  coreSays(laptop.folder, { seq: 1, terminals: [{ ...terminalIn('t0', CLAUDE, {}), pid: copy.pid, foreground: { argv: CLAUDE, pid: copy.pid } }] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)

  const restarted = await postTo(laptop.socket, '/agents/tell', { session: SESSION, restart: true })
  await copy.exited
  await watchList(laptop.socket, () => logOf(laptop.folder, 'cmod.log').includes(`sessions open ${SESSION}`))

  expect(restarted.status).toBe(200)
  expect(logOf(laptop.folder, 'cmod.log').filter((call) => call.endsWith(` ${SESSION}`))).toEqual([`sessions end ${SESSION}`, `sessions open ${SESSION}`])
}, 60_000)

test('a Restart that waits for a turn survives the program restarting, and restarts the session once its turn ends', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const { copy, terminal } = runnerIn(laptop, 't0', SESSION, 'busy')
  coreSays(laptop.folder, { seq: 1, terminals: [terminal] })
  const first = await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)
  const sessionCalls = (): string[] => logOf(laptop.folder, 'cmod.log').filter((call) => call.endsWith(` ${SESSION}`))
  const stopping = join(laptop.env['XDG_STATE_HOME'] ?? '', 'anyhost', 'stopping', `${SESSION}.json`)

  const restarted = await postTo(laptop.socket, '/agents/tell', { session: SESSION, restart: true })
  const waited = existsSync(stopping)
  first.child.kill('SIGTERM')
  await first.child.exited
  writeFileSync(join(laptop.env['CLAUDE_CONFIG_DIR'] ?? '', 'sessions', `${copy.pid}.json`), JSON.stringify({ pid: copy.pid, sessionId: SESSION, procStart: startOf(copy.pid), kind: 'interactive', status: 'idle', statusUpdatedAt: Date.now() }))
  await serveOn(laptop.env)
  await copy.exited
  await watchList(laptop.socket, () => sessionCalls().includes(`sessions open ${SESSION}`) && !existsSync(stopping))

  expect({ status: restarted.status, waited }).toEqual({ status: 200, waited: true })
  expect(sessionCalls()).toEqual([`sessions release ${SESSION}`, `sessions open ${SESSION}`])
}, 60_000)

test('Restart releases a session through cmod and opens it again in a fresh Claude Code', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const { copy, terminal } = runnerIn(laptop, 't0', SESSION, 'idle')
  coreSays(laptop.folder, { seq: 1, terminals: [terminal] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)
  const sessionCalls = (): string[] => logOf(laptop.folder, 'cmod.log').filter((call) => call.endsWith(` ${SESSION}`))

  const restarted = await postTo(laptop.socket, '/agents/tell', { session: SESSION, restart: true })
  await copy.exited
  await watchList(laptop.socket, () => sessionCalls().includes(`sessions open ${SESSION}`))

  expect(restarted.status).toBe(200)
  expect(sessionCalls()).toEqual([`sessions release ${SESSION}`, `sessions open ${SESSION}`])
}, 60_000)

test("an open of a session cmod runs under its supervisor in a terminal finds that terminal by cmod's runner, and neither stops nor reopens the session", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const cwd = transcriptIn(laptop)
  const copy = claudeIn(laptop, 't0', SESSION, 'idle')
  const supervisor = spawnForTest(['sleep', '600'])
  coreSays(laptop.folder, { seq: 1, terminals: [{ ...terminalIn('t0', ['cmod', 'sessions', 'run', SESSION], {}), pid: supervisor.pid, foreground: { argv: ['cmod', 'sessions', 'run', SESSION], pid: supervisor.pid } }] })
  await serveOn(laptop.env)
  await hookOn(laptop.socket, 'started', cwd)

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION })

  expect(opened.status).toBe(200)
  expect(hasEnded(copy)).toBe(false)
  expect(logOf(laptop.folder, 'cmod.log').filter((call) => call.endsWith(` ${SESSION}`))).toEqual([])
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
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions open'))).toEqual([])
  expect(Object.keys((await sharedIn(relay)).archived ?? {})).toEqual([])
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
  const codex = spawnForTest([...STANDIN, 'hold', rollout])
  coreSays(laptop.folder, { seq: 1, terminals: [terminalIn('t0', SHELL, {})] })
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')
  await until(() => Bun.file(rollout).size > 0, 'the stand-in holding its rollout open', 15_000)

  coreSays(laptop.folder, coreEvent('foreground', 't0', { pid: codex.pid, name: 'codex', argv: ['/opt/homebrew/bin/codex'], cwd: '/' }))
  await until(() => logOf(laptop.folder, 'labels.log').includes(`t0 anyhost.session=${THIRD_SESSION}`), 'the program labelling the Codex terminal', 15_000)
  coreSays(laptop.folder, coreEvent('labels', 't0', { labels: { 'anyhost.session': THIRD_SESSION } }), coreEvent('finished', 't0', { exit_code: 0, finished_ms: Date.now(), reason: 'killed', signal: null }))
  await until(async () => (await sharedIn(relay)).archived?.[THIRD_SESSION]?.archived === true, 'the closed Codex session archiving', 15_000)
}, 60_000)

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
