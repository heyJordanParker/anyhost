import { test } from './test.ts'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, until as untilTrue } from './memory.ts'
import { cmodServeOf, LAPTOP, machineFor, programRun, spawnForTest, withCmod } from './program.ts'

const SESSIONS = Number(process.env['BENCH_SESSIONS'] ?? 1800)
const RUNNING = 20
const CHANGES = Number(process.env['BENCH_CHANGES'] ?? 150)
const idOf = (n: number): string => `${String(SESSIONS - 1 - n).padStart(8, '0')}-2222-3333-4444-555555555555`
const cpuOf = (pid: number): number => {
  const [m = '0', s = '0'] = Bun.spawnSync(['ps', '-o', 'time=', '-p', String(pid)]).stdout.toString().trim().split(':')
  return Number(m) * 60 + Number(s)
}

test('bench: serve CPU per status Change with many sessions', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const home = laptop.env['HOME'] ?? ''
  for (let n = 0; n < SESSIONS; n++) {
    const cwd = join(home, `work${n % 40}`)
    mkdirSync(cwd, { recursive: true })
    const folder = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(folder, { recursive: true })
    const at = new Date(Date.now() - n * 60_000).toISOString()
    writeFileSync(join(folder, `${idOf(n)}.jsonl`), `{"type":"user","cwd":"${cwd}","sessionId":"${idOf(n)}","timestamp":"${at}","message":{"role":"user","content":"Task ${n}"}}\n{"type":"assistant","cwd":"${cwd}","sessionId":"${idOf(n)}","timestamp":"${at}","message":{"role":"assistant","content":[{"type":"text","text":"Done ${n}"}]}}\n`)
  }
  const cmod = cmodServeOf(laptop)
  const run = programRun(withCmod({ ...laptop.env, ANYHOST_BACKUP_MS: '3600000' }), 'serve')
  const inspect = process.env['BENCH_INSPECT']
  const served = { child: spawnForTest(inspect ? [run.argv[0] ?? 'bun', `--inspect=${inspect}`, ...run.argv.slice(1)] : run.argv, { env: run.env, stdout: 'pipe', stderr: 'inherit' }) }
  const reader = served.child.stdout.getReader()
  for (let printed = ''; !/(^|\n)unix:/.test(printed); ) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`serve exited, having printed ${printed}`)
    printed += new TextDecoder().decode(value)
  }
  reader.releaseLock()
  await cmod.listens('cmod/Sessions', 'Change')
  const claudes = Array.from({ length: RUNNING }, () => spawnForTest(['sleep', '600']))
  const record = (n: number, status: string): void => {
    const cwd = join(home, `work${n % 40}`)
    writeFileSync(join(home, '.claude', 'sessions', `${claudes[n]?.pid}.json`), JSON.stringify({ pid: claudes[n]?.pid, sessionId: idOf(n), kind: 'interactive', cwd, status, statusUpdatedAt: Date.now() }))
  }
  const change = async (round: number): Promise<void> => {
    const n = round % RUNNING
    const isBusy = Math.floor(round / RUNNING) % 2 === 0
    record(n, isBusy ? 'busy' : 'idle')
    const reads = cmod.reads.length
    await cmod.tell('cmod/Sessions', 'Change', { session: idOf(n), part: 'status' })
    await cmod.once(() => cmod.reads.length > reads)
  }
  const listed = async (): Promise<{ readonly id: string; readonly status: string }[]> => ((await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { agents: { id: string; status: string }[] }).agents
  for (let n = 0; n < RUNNING; n++) record(n, 'idle')
  for (let n = 0; n < RUNNING; n++) await cmod.tell('cmod/Sessions', 'Change', { session: idOf(n), part: 'running' })
  await untilTrue(async () => {
    const agents = await listed()
    return agents.length >= SESSIONS && agents.filter(({ status }) => status === 'idle').length >= RUNNING
  }, 'the bench sessions listing', 1_200_000)
  for (let round = 0; round < 40; round++) await change(round)
  if (process.env['BENCH_SHELL']) {
    const { url, token } = (await (await fetch('http://localhost/shell', { unix: laptop.socket })).json()) as { url: string; token: string }
    const ws = new WebSocket(`${url}?token=${token}`)
    ws.onmessage = () => ws.send(JSON.stringify({ t: 'ready' }))
  }
  const pid = served.child.pid
  console.error(`BENCH ready ${new Date().toISOString()} pid ${pid}`)

  const pace = Number(process.env['BENCH_PACE_MS'] ?? 0)
  const seconds = Number(process.env['BENCH_SECONDS'] ?? 60)
  const until = (at: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, at - Date.now())))
  const transcriptOf = (n: number): string => { const cwd = join(home, `work${n % 40}`); return join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${idOf(n)}.jsonl`) }
  const writeEvery = Number(process.env['BENCH_WRITE_MS'] ?? 0)
  if (pace > 0) {
    await until(Date.now() + Number(process.env['BENCH_WARM_S'] ?? 0) * 1000)
    const idleStart = cpuOf(pid)
    const idleAt = Date.now()
    await until(idleAt + seconds * 1000)
    const idle = cpuOf(pid) - idleStart
    console.error(`BENCH idle ${JSON.stringify({ secs: seconds, cpuSecs: +idle.toFixed(2), percent: +((100 * idle) / seconds).toFixed(1) })}`)
    const liveStart = cpuOf(pid)
    const liveAt = Date.now()
    let writes = 0
    const writer = writeEvery > 0 ? setInterval(() => { const n = writes % 7; writes += 1; appendFileSync(transcriptOf(n), `{"type":"assistant","cwd":"${join(home, `work${n % 40}`)}","sessionId":"${idOf(n)}","timestamp":"${new Date().toISOString()}","message":{"role":"assistant","content":[{"type":"text","text":"Step ${writes}"}]}}\n`) }, writeEvery) : undefined
    let round = 40
    while (Date.now() < liveAt + seconds * 1000) {
      await change(round)
      round += 1
      await until(liveAt + (round - 40) * pace)
    }
    clearInterval(writer)
    const live = cpuOf(pid) - liveStart
    const secs = (Date.now() - liveAt) / 1000
    console.error(`BENCH live ${JSON.stringify({ sessions: SESSIONS, changes: round - 40, writes, secs: +secs.toFixed(1), cpuSecs: +live.toFixed(2), percent: +((100 * live) / secs).toFixed(1) })}`)
    return
  }
  const start = cpuOf(pid)
  const startedAt = Date.now()
  for (let round = 40; round < 40 + CHANGES; round++) await change(round)
  const cpu = cpuOf(pid) - start
  const secs = (Date.now() - startedAt) / 1000
  console.error(`BENCH result ${JSON.stringify({ sessions: SESSIONS, changes: CHANGES, secs: +secs.toFixed(1), cpuSecs: +cpu.toFixed(2), percent: +((100 * cpu) / secs).toFixed(1), cpuMsPerChange: +((cpu * 1000) / CHANGES).toFixed(1), reads: cmod.reads.length })}`)
}, 1_800_000)
