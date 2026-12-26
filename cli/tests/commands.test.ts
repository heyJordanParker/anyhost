import { expect } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { askProgram, serveSocket, type Status } from '../src/serve.ts'
import { memoryRelay, statusOn, until } from './memory.ts'
import { anyhostOn, DAILY_LIMIT, HOST, REQUESTS_LIMIT, ROWS_LIMIT, machineFor, script, serveOn, SESSION, temporaryFolder } from './program.ts'
import { resultOf, test, whenTestEnds } from './test.ts'

test.serial('the program counts as absent only while no socket file exists or nothing listens on it, and an answer lost on the way is an error', async () => {
  const state = temporaryFolder()
  const before = process.env['XDG_STATE_HOME']
  process.env['XDG_STATE_HOME'] = state
  whenTestEnds(() => {
    if (before === undefined) delete process.env['XDG_STATE_HOME']
    else process.env['XDG_STATE_HOME'] = before
  })
  mkdirSync(join(state, 'anyhost'))

  const absent = await askProgram('/agents/open', { session: SESSION })
  const dropping = createServer((socket) => socket.destroy())
  await new Promise<void>((resolve) => dropping.listen(serveSocket(), resolve))
  whenTestEnds(() => void dropping.close())

  expect(absent).toBeUndefined()
  expect(await resultOf(askProgram('/agents/open', { session: SESSION }))).toThrow(`The anyhost program at ${serveSocket()} gave no answer to /agents/open: ECONNRESET`)
})

async function unjoinedWithOption(link: string): Promise<{ readonly env: Record<string, string>; readonly socket: string; readonly folder: string }> {
  const machine = await machineFor(await memoryRelay(), HOST)
  const programs = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs')
  const settings = join(machine.env['CLAUDE_CONFIG_DIR'] ?? '', 'settings.json')
  writeFileSync(settings, JSON.stringify({ join: link }))
  script(
    join(programs, 'cmod'),
    `#!/bin/sh\ncase "$1 $2" in\n  "secrets get") cat '${programs}/token' ;;\n  "secrets store") cat > '${programs}/token' ;;\n  "options get") printf '{"person":%s}' "$(cat '${settings}')" ;;\n  "options set") echo "$3 $4=$5" >> '${programs}/options-set'; printf '{}' > '${settings}' ;;\n  "device --json") printf '%s' '${JSON.stringify(HOST)}' ;;\n  *) exit 1 ;;\nesac\n`,
  )
  rmSync(join(machine.env['XDG_STATE_HOME'] ?? '', 'anyhost', 'relay.json'))
  return machine
}

test('the option join joins at the program\'s start, running in /status, and one the relay refused empties the option too and stays failed in /status until the machine joins', async () => {
  const joins: string[] = []
  const answer = Promise.withResolvers<void>()
  const relay = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/join') return Response.json({ error: 'missing', message: 'The stand-in serves only POST /v1/join.' }, { status: 404 })
      const { invite } = (await request.json()) as { invite: string }
      joins.push(invite)
      if (invite !== 'USED') return Response.json({ relay: 1, protocol: 1, bucket: 'anyhost-test', token: 'token-of-anyhost-a', device: { id: HOST.id, name: HOST.name } })
      await answer.promise
      return Response.json({ error: 'invite_used', message: 'The invite already joined anyhost-c at 2026-11-07T09:00:00.000Z. Make a new one with Add a machine.' }, { status: 403 })
    },
  })
  try {
    const origin = `http://127.0.0.1:${relay.port}`
    const machine = await unjoinedWithOption(`cmod install heyJordanParker/anyhost --option 'join=${origin}/v1/join#USED'`)
    const programs = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs')
    await serveOn(machine.env)
    await until(() => joins.length === 1, 'the join asking the relay')
    expect((await statusOn(machine.socket)).joining).toEqual({ is: 'running' })

    answer.resolve()
    await until(async () => (await statusOn(machine.socket)).joining?.is === 'failed', 'the refused join in /status')
    const refused = await statusOn(machine.socket)
    expect(refused.joining).toEqual({ is: 'failed', error: `${origin} refused to join anyhost-a: The invite already joined anyhost-c at 2026-11-07T09:00:00.000Z. Make a new one with Add a machine.` })
    expect(refused.problems.filter((problem) => problem.includes('refused to join'))).toEqual([])
    expect(readFileSync(join(programs, 'options-set'), 'utf8')).toBe('anyhost join=\n')
    expect(existsSync(join(programs, 'token'))).toBe(false)

    const joined = await fetch('http://localhost/join', { unix: machine.socket, method: 'POST', body: JSON.stringify({ link: `${origin}/v1/join#FRESH` }) })
    expect(await joined.json()).toEqual({ url: origin })
    expect((await statusOn(machine.socket)).joining).toBeUndefined()
    expect(readFileSync(join(programs, 'token'), 'utf8')).toBe('token-of-anyhost-a')
    expect(joins).toEqual(['USED', 'FRESH'])
  } finally {
    await relay.stop(true)
  }
}, 30_000)

const OUTDATED = 'The relay at https://anyhost.parker-labs.workers.dev answers protocol 0, and anyhost 0.9.0 needs 1. Connect Cloudflare again to update the relay.'
const FAILED_UPDATE = '2026-11-07T09:20:00.000Z relay update: Error: cf is logged in to no Cloudflare account on this machine. Connect Cloudflare logs it in.'

test.each([
  {
    updateProblem: FAILED_UPDATE,
    problem: `${OUTDATED} Its own update of the relay failed: ${FAILED_UPDATE}`,
    fix: '  The program tries the update once a run. Connect Cloudflare in the anyhost mod, or run anyhost connect, which updates the relay with your Cloudflare login.',
  },
  {
    updateProblem: undefined,
    problem: OUTDATED,
    fix: '  Wait 5 minutes first: after an upload of the relay, from this machine or another, Cloudflare runs its older version for up to 5 minutes, and the program connects again within a minute. If this line is still here then, Connect Cloudflare again in the anyhost mod, or run anyhost connect, which updates the relay.',
  },
])('anyhost doctor beside a program whose relay is outdated prints one ✘ line, with the fix for its update problem $updateProblem', async ({ updateProblem, problem, fix }) => {
  const { env, socket } = await machineFor(await memoryRelay(), HOST)
  const status: Status = {
    device: HOST,
    relay: { url: 'https://anyhost.parker-labs.workers.dev', state: 'outdated', message: OUTDATED, bucket: 'anyhost' },
    pending: 3,
    uploadEvery: 5,
    capturedAt: '',
    problems: [],
    journalGaps: [],
    purges: [],
    ...(updateProblem === undefined ? {} : { updateProblem }),
  }
  const program = Bun.serve({ unix: socket, fetch: () => Response.json(status) })
  try {
    const { code, out } = await anyhostOn(env, ['doctor'])
    const lines = out.split('\n')
    const line = `✘ The anyhost program at ${socket} captures nothing: ${problem}`
    expect(code).toBe(1)
    expect(lines.filter((printed) => printed.startsWith('✘'))).toEqual([line])
    expect(lines[lines.indexOf(line) + 1]).toBe(fix)
  } finally {
    await program.stop(true)
  }
})

test.each([
  ['Worker', 'dailyLimited', DAILY_LIMIT],
  ['Durable Object', 'poolLimited', REQUESTS_LIMIT],
  ['Durable Object rows read', 'rowsLimited', ROWS_LIMIT],
] as const)("a program whose relay Cloudflare refuses for the daily limit of its %s names the limit and its reset at 00:00 UTC in /status", async (_limited, limit, message) => {
  const relay = await memoryRelay()
  relay[limit] = Infinity
  const host = await machineFor(relay, HOST)
  await serveOn(host.env)
  await until(async () => (await statusOn(host.socket)).relay.state === 'offline', 'the refused connect')

  expect((await statusOn(host.socket)).relay).toMatchObject({ state: 'offline', message })
})

test('GET /debug/memory says what the program holds, before and after a collection', async () => {
  const relay = await memoryRelay()
  const machine = await machineFor(relay, HOST)
  await serveOn(machine.env)

  const memory = (await (await fetch('http://localhost/debug/memory', { unix: machine.socket })).json()) as { before: { rss: number }; afterCollection: { rss: number }; objects: Record<string, number>; held: Record<string, number> }

  expect(memory.before.rss).toBeGreaterThan(0)
  expect(memory.afterCollection.rss).toBeGreaterThan(0)
  expect(memory.objects['string']).toBeGreaterThan(0)
  expect(memory.held).toMatchObject({ codeWaiting: 0, codeWaitingBytes: 0 })
}, 60_000)

test('GET /debug/profile samples the program for the seconds it names, as pprof profiles a Go server, and refuses a length out of range', async () => {
  const relay = await memoryRelay()
  const machine = await machineFor(relay, HOST)
  await serveOn(machine.env)
  const profiled = (seconds: string): Promise<Response> => fetch(`http://localhost/debug/profile?seconds=${seconds}`, { unix: machine.socket })

  const [answer, refused] = await Promise.all([profiled('1'), profiled('0')])
  const profile = (await answer.json()) as { seconds: number; samples: number; self: unknown[]; total: unknown[]; stacks: unknown[]; functions: string }

  expect(answer.status).toBe(200)
  expect(profile.seconds).toBe(1)
  expect(profile.functions).toContain('Total samples')
  expect(profile.total.length).toBeGreaterThanOrEqual(profile.self.length)
  expect(refused.status).toBe(400)
  expect(await refused.text()).toContain('/debug/profile takes seconds, a whole number from 1 to 300, not 0.')
}, 60_000)
