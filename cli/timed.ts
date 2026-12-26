const LOOK_EVERY = 500

export async function timed(run: Pick<Bun.Subprocess, 'pid' | 'exited' | 'resourceUsage'>): Promise<string> {
  const used = new Map<number, number>()
  let started = new Set([run.pid])

  async function idle(): Promise<boolean> {
    const ps = Bun.spawn(['ps', '-A', '-o', 'pid=,ppid=,state=,time='], { stdout: 'pipe' })
    const running = (await new Response(ps.stdout).text()).split('\n').flatMap((row) => {
      const [pid, parent, state, time] = row.trim().split(/\s+/)
      return time === undefined || state!.startsWith('Z') ? [] : [{ pid: Number(pid), parent: Number(parent), state: state!, seconds: time.split(':').reduce((total, part) => total * 60 + Number(part), 0) }]
    })
    const found = new Set(running.filter(({ pid }) => started.has(pid)).map(({ pid }) => pid))
    for (let size = -1; size < found.size; ) {
      size = found.size
      for (const { pid, parent } of running) if (found.has(parent)) found.add(pid)
    }
    started = found
    const mine = running.filter(({ pid }) => found.has(pid))
    for (const { pid, seconds } of mine) used.set(pid, Math.max(seconds, used.get(pid) ?? 0))
    return mine.length > 0 && !mine.some(({ state }) => /^[RUD]/.test(state))
  }

  let waits = 0
  let waiting = false
  let looked = performance.now()
  const count = () => {
    const now = performance.now()
    if (waiting) waits += (now - looked) / 1000
    looked = now
  }
  const ended = run.exited.then(() => true)
  while (!(await Promise.race([ended, Bun.sleep(LOOK_EVERY).then(() => false)]))) {
    waiting = await idle()
    count()
  }
  count()
  const reaped = Number(run.resourceUsage()!.cpuTime.total) / 1e6
  const work = Math.max(reaped, [...used.values()].reduce((total, seconds) => total + seconds, 0))
  return `${(work + waits).toFixed(1)} seconds: ${work.toFixed(1)} of work, ${waits.toFixed(1)} of waits`
}

if (import.meta.main) {
  const run = Bun.spawn(process.argv.slice(2), { stdio: ['inherit', 'inherit', 'inherit'] })
  console.error(await timed(run))
  process.exit(await run.exited)
}
