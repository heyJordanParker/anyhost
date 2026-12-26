import { expect } from 'bun:test'
import { test } from './test.ts'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { commandOf, isAlive } from '../src/claude.ts'
import { WATCHER } from '../src/serve.ts'
import { memoryRelay, until } from './memory.ts'
import { childrenOf, HOST, isUploaded, isWatcherProblem, machineFor, OTHER_SESSION, PASS_MS, problemsOn, ranAnHourAgo, serveOn, SESSION, spawnForTest, temporaryFolder } from './program.ts'

test("a program whose watcher hangs at its start names the stall in /status, backs up a captured session's line and a new session within one backup pass, and ends at SIGTERM", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const transcriptOf = (session: string): string => join(host.env['HOME'] ?? '', '.claude', 'projects', '-work', `${session}.jsonl`)
  const line = (session: string, text: string): string => `{"type":"user","message":{"role":"user","content":"${text}"},"sessionId":"${session}"}\n`
  ranAnHourAgo(host)
  mkdirSync(dirname(transcriptOf(SESSION)), { recursive: true })
  writeFileSync(transcriptOf(SESSION), line(SESSION, 'Plan the trip'))

  const served = await serveOn({ ...host.env, ANYHOST_WATCHER_HANGS: '1', ANYHOST_BACKUP_MS: PASS_MS })
  await until(async () => (await problemsOn(host.socket)).some((problem) => problem.includes(" watcher: Error: anyhost's watcher heard none of its watches 10 s after its start, as while macOS's fseventsd takes no new watcher")), 'the stall in /status', 30_000)
  await until(() => isUploaded(relay, SESSION, 'Plan the trip'), 'the session the start captured uploaded', 30_000)
  appendFileSync(transcriptOf(SESSION), line(SESSION, 'Book the train'))
  writeFileSync(transcriptOf(OTHER_SESSION), line(OTHER_SESSION, 'Pack the bags'))
  await until(() => isUploaded(relay, SESSION, 'Book the train') && isUploaded(relay, OTHER_SESSION, 'Pack the bags'), 'the line and the new session uploaded', 75_000)

  const watchersOf = (pid: number): number[] => childrenOf(pid).filter((child) => commandOf(child).includes('ANYHOST_WATCHER_HANGS'))
  await until(() => watchersOf(served.child.pid).length > 0, 'a hung watcher')
  const [watcher = 0] = watchersOf(served.child.pid)
  served.child.kill('SIGTERM')
  await served.child.exited
  expect(served.child.signalCode).toBe('SIGTERM')
  await until(() => !isAlive(watcher), 'the hung watcher ending with the program', 5000)
}, 150_000)

test('a watcher that exits is a problem in /status until the one started after it is ready, which hears a new session', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const transcript = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work', `${SESSION}.jsonl`)
  const probe = join(host.env['XDG_STATE_HOME'] ?? '', 'anyhost', 'watcher')
  const watcherPid = (): number => (existsSync(probe) ? Number(readFileSync(probe, 'utf8')) || 0 : 0)
  const served = await serveOn(host.env)
  await until(() => watcherPid() > 0, 'the watcher')
  const first = watcherPid()
  expect(childrenOf(served.child.pid)).toContain(first)

  process.kill(first, 'SIGKILL')
  await until(async () => (await problemsOn(host.socket)).some((problem) => problem.includes(" watcher: Error: anyhost's watcher exited with SIGKILL, so each backup pass lists the watched folders")), 'the exit in /status')
  await until(async () => !(await problemsOn(host.socket)).some((problem) => problem.includes(' watcher: ')), 'the problem leaving')
  expect(watcherPid()).not.toBe(first)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Plan the trip"},"sessionId":"${SESSION}"}\n`)
  await until(() => isUploaded(relay, SESSION, 'Plan the trip'), 'the new session uploaded', 30_000)
}, 60_000)


test('a watched folder removed and made again while the program runs is watched again: a file written in the new one uploads within one backup pass, and /status names no watcher problem', async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST)
  const history = join(host.env['HOME'] ?? '', '.claude', 'file-history')
  mkdirSync(history, { recursive: true })
  await serveOn({ ...host.env, ANYHOST_BACKUP_MS: PASS_MS })
  const transcript = join(host.env['HOME'] ?? '', '.claude', 'projects', '-work', `${OTHER_SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Plan the trip"},"sessionId":"${OTHER_SESSION}"}\n`)
  await until(() => isUploaded(relay, OTHER_SESSION, 'Plan the trip'), 'the session the watcher heard uploaded', 30_000)

  writeFileSync(join(dirname(transcript), `${SESSION}.jsonl`), `{"type":"user","message":{"role":"user","content":"Book the train"},"sessionId":"${SESSION}"}\n`)
  await until(() => isUploaded(relay, SESSION, 'Book the train'), 'the session that runs the command uploaded', 30_000)
  rmSync(history, { recursive: true })
  await Bun.sleep(1000)
  const output = join(history, SESSION, 'trip@v1')
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, 'Booked the train\n')
  const watcherProblems = new Set<string>()
  await until(
    async () => {
      for (const problem of (await problemsOn(host.socket)).filter(isWatcherProblem)) watcherProblems.add(problem)
      return isUploaded(relay, SESSION, 'Booked the train')
    },
    'the backup in the new folder uploaded',
    75_000,
  )
  expect([...watcherProblems]).toEqual([])
}, 120_000)

test('a line written a millisecond after another one is heard', async () => {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'projects'))
  const watcher = spawnForTest([process.execPath, '-e', WATCHER, JSON.stringify({ probe: join(folder, 'probe'), folders: [{ folder: join(folder, 'projects'), depth: null }] })], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
  const read = new Map<string, string>()
  let isReady = false
  void (async () => {
    const decoder = new TextDecoder()
    let left = ''
    for await (const chunk of watcher.stdout) {
      const lines = (left + decoder.decode(chunk, { stream: true })).split('\n')
      left = lines.pop() ?? ''
      for (const line of lines) {
        if (line === 'ready') isReady = true
        else if (line.endsWith('.jsonl"')) read.set(JSON.parse(line) as string, readFileSync(JSON.parse(line) as string, 'utf8'))
      }
    }
  })()
  await until(() => isReady, 'the watcher')
  const transcripts = Array.from({ length: 40 }, (_, at) => join(folder, 'projects', `-work-${at}`, `${SESSION}.jsonl`))
  for (const transcript of transcripts) {
    mkdirSync(dirname(transcript))
    writeFileSync(transcript, 'Plan the trip\n')
    await Bun.sleep(1)
    appendFileSync(transcript, 'Book the train\n')
  }

  await until(() => transcripts.every((transcript) => read.get(transcript) === 'Plan the trip\nBook the train\n'), 'every second line heard')
}, 30_000)
