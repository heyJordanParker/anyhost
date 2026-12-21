import { appendFileSync, existsSync, openSync, readdirSync, readFileSync, statSync, watch, writeSync } from 'node:fs'
import { join } from 'node:path'

const STATUS_OF: Readonly<Record<string, string>> = { busy: 'running', idle: 'ready', shell: 'ready', waiting: 'waiting' }

const linesOf = (path: string): string[] => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((line) => line !== '') : [])
const pairsOf = (path: string): Map<string, string> => new Map(linesOf(path).map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]))
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const recordOf = (path: string): { readonly sessionId?: string; readonly status?: string; readonly statusUpdatedAt?: number; readonly parkedJobId?: string; readonly activity?: string } | undefined => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}
const recordsFolder = (): string => join(process.env['CLAUDE_CONFIG_DIR'] ?? '', 'sessions')

type Listed = { readonly id: string; readonly process: { readonly status: string } }

function running(faked: string): Listed[] {
  const unowned = new Set(linesOf(join(faked, 'cmod.unowned')))
  const parents = pairsOf(join(faked, 'cmod.parents'))
  const instances = [...pairsOf(join(faked, 'cmod.instances'))]
  const runners = pairsOf(join(faked, 'cmod.runners'))
  const terminals = join(faked, 'terminals')
  const terminalOfPid = new Map((existsSync(terminals) ? readdirSync(terminals) : []).map((address) => [Number(readFileSync(join(terminals, address), 'utf8').split(' ')[1]), address]))
  const records = recordsFolder()
  return (existsSync(records) ? readdirSync(records) : []).flatMap((name) => {
    const pid = Number(/^(\d+)\.json$/.exec(name)?.[1])
    const path = join(records, name)
    const record = Number.isInteger(pid) && isAlive(pid) ? recordOf(path) : undefined
    const id = record?.sessionId
    if (record === undefined || id === undefined) return []
    const state = record.parkedJobId === undefined ? (record.status ?? 'idle') : 'idle'
    const since = new Date(record.statusUpdatedAt ?? statSync(path).mtimeMs).toISOString()
    const parent = parents.get(id)
    const runner = runners.get(id) ?? terminalOfPid.get(pid)
    const branches = instances.filter(([, instance]) => instance === id).map(([branch]) => branch)
    return [
      {
        id,
        device: { id: process.env['ANYHOST_DEVICE_ID'] },
        ...(parent === undefined ? {} : { parent }),
        ...(branches.length === 0 ? {} : { branches }),
        ...(record.activity === undefined ? {} : { activity: record.activity }),
        release: { idleAfterMs: 86400000 },
        process: {
          id: `process-${pid}`,
          pid,
          startedAt: since,
          status: STATUS_OF[state] ?? 'running',
          statusSince: since,
          hasBackgroundWork: state === 'shell',
          runner: runner === undefined ? { kind: 'detached' } : { kind: 'terminal', terminal: runner },
          isOwned: !unowned.has(id),
        },
      },
    ]
  })
}

function wait(faked: string, session: string, options: readonly string[]): Promise<number> {
  const option = new Map(options.flatMap((value, at) => (at % 2 === 0 ? [[value, options[at + 1] ?? '']] : [])))
  const msOf = (text: string | undefined): number | undefined => {
    if (text === undefined) return undefined
    const seconds = /^(\d+)s$/.exec(text)?.[1]
    if (seconds === undefined) throw new Error(`cmod sessions wait: ${text} is no duration.`)
    return Number(seconds) * 1000
  }
  const wanted = new Set((option.get('--condition') ?? 'ended').split(','))
  const heldMs = msOf(option.get('--held')) ?? 0
  const timeoutMs = msOf(option.get('--timeout'))
  return new Promise((resolve) => {
    let held: Timer | undefined
    const watcher = watch(recordsFolder(), () => check())
    const end = (code: number, why = ''): void => {
      if (code === 0) console.log(JSON.stringify(running(faked).find((found) => found.id === session) ?? { id: session }))
      else console.error(`cmod sessions: session ${session} ${why}`)
      watcher.close()
      clearTimeout(held)
      clearTimeout(deadline)
      resolve(code)
    }
    const conditions = [...wanted].join(' or ')
    const deadline = timeoutMs === undefined ? undefined : setTimeout(() => end(1, `did not reach ${conditions} within ${option.get('--timeout')}.`), timeoutMs)
    const check = (): void => {
      const state = running(faked).find((found) => found.id === session)?.process.status ?? 'ended'
      if (!wanted.has(state)) {
        clearTimeout(held)
        held = undefined
        if (state === 'ended') end(1, `ended before it reached ${conditions}.`)
        return
      }
      if (state === 'ended' || heldMs === 0) end(0)
      else held ??= setTimeout(() => end(0), heldMs)
    }
    check()
  })
}

const entryOf = (type: string, session: string, text: string, cwd: string): object => {
  const timestamp = new Date().toISOString()
  if (type === 'codex') return { timestamp, type: 'event_msg', payload: { type: 'user_message', message: text } }
  if (type === 'enqueue') return { type: 'queue-operation', operation: 'enqueue', timestamp, sessionId: session, content: text }
  return { type: 'user', isSidechain: false, sessionId: session, ...(cwd === '' ? {} : { cwd }), timestamp, message: { role: 'user', content: text } }
}

const metadataOf = (value: string): object => {
  const parsed: unknown = JSON.parse(value.replace(/^anyhost=/, ''))
  const metadata = parsed === null ? {} : { anyhost: parsed }
  return { type: 'system', subtype: 'informational', content: `<cmod_session_metadata>${JSON.stringify({ harness: 'claude-code', isHeadless: false, metadata })}</cmod_session_metadata>` }
}

const [verb = '', ...rest] = process.argv.slice(2)
if (verb === 'list') console.log(JSON.stringify(running(rest[0] ?? '')))
else if (verb === 'wait') process.exitCode = await wait(rest[0] ?? '', rest[1] ?? '', rest.slice(2))
else if (verb === 'entry') console.log(JSON.stringify(entryOf(rest[0] ?? '', rest[1] ?? '', rest[2] ?? '', rest[3] ?? '')))
else if (verb === 'metadata') console.log(JSON.stringify(metadataOf(rest[0] ?? 'null')))
else if (verb === 'hold') {
  writeSync(openSync(rest[0] ?? '', 'a'), '{}\n')
  setInterval(() => undefined, 600_000)
} else {
  appendFileSync('/dev/stderr', `standin: ${verb} is not a verb.\n`)
  process.exitCode = 2
}
