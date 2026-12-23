import { expect, test } from 'bun:test'
import { slashCommand } from '../node_modules/@cmodjs/core/jobs/slash-command.js'
import { Prompt, Reply, SessionId, sessions, type Mod, type ProcessSpawnOptions, type Subprocess } from '../node_modules/@cmodjs/core/mod.js'
import { testMod } from '../node_modules/@cmodjs/core/testing.js'
import { anyhost } from '../src/mod.js'
import { connectStep } from '../src/connect.js'
import type { AnyhostState } from '../src/state.js'

type Spawned = ProcessSpawnOptions & { readonly argv: readonly string[] }
type Ended = Awaited<Subprocess['result']>

function held(): Subprocess {
  async function* read(): AsyncGenerator<{ readonly stream: 'stdout'; readonly text: string }, Ended> {
    yield { stream: 'stdout', text: 'held\n' }
    return { code: 0, signal: null }
  }
  return Object.assign(read(), { result: Promise.resolve<Ended>({ code: 0, signal: null }) }) as Subprocess
}

const SOCKET = '/test/home/.local/state/anyhost/serve.sock'
const instance = { '/test/home/.local/share/cmod/instances/anyhost/anyhost.json': JSON.stringify({ address: `unix:${SOCKET}` }) }

function withHolder(holder: { machine?: string; problem?: string }, status = 200) {
  const tested = testMod(anyhost, { files: instance })
  const spawned: Spawned[] = []
  const fetched: string[] = []
  tested.fakes.process.spawn = (request) => {
    spawned.push(request)
    return held()
  }
  tested.fakes.http.fetch = async (url, init) => {
    fetched.push(`${init?.socketPath ?? ''} ${url}`)
    return { status, ok: status === 200, headers: {}, text: status === 200 ? JSON.stringify(holder) : 'The relay refused the request.' }
  }
  return { tested, spawned, fetched }
}

test('the mod runs the anyhost program as a service of the computer at the priority of an app, with the machine in its environment', async () => {
  const { tested, spawned } = withHolder({})
  await tested.start()

  expect(spawned).toEqual([
    {
      argv: [
        '/test/home/.local/share/cmod/programs/cmod', 'program', 'anyhost', '--service', '--process-type', 'Interactive',
        '--env', 'ANYHOST_DEVICE_ID', '--env', 'ANYHOST_DEVICE_NAME', '--env', 'ANYHOST_DEVICE_OS', '--env', 'ANYHOST_DEVICE_ARCH',
        '--', 'anyhost', 'serve',
      ],
      env: { ANYHOST_DEVICE_ID: '5f0e8c2a9b7d4e31a6c4d2b0e8f71a93', ANYHOST_DEVICE_NAME: 'test-computer', ANYHOST_DEVICE_OS: 'linux', ANYHOST_DEVICE_ARCH: 'x64', CLAUDE_CODE_SESSION_ID: 'test-session' },
    },
  ])
})

test('a prompt never waits on the program, even in a session another machine holds, as the program ends such a copy itself', async () => {
  const { tested, fetched } = withHolder({ machine: 'anyhost-b' })

  expect(await tested.raise.beforePrompt({ text: 'Keep going' })).toBeUndefined()
  expect(fetched).toEqual([])
})

test('a program that fails to answer which machine holds the session says why as the session starts, once a session', async () => {
  const { tested } = withHolder({}, 500)

  await tested.raise.onSessionStart({ source: 'resume' })
  await tested.raise.onSessionStart({ source: 'resume' })
  expect(tested.shown.toasts.filter(({ type }) => type === 'error')).toEqual([
    { type: 'error', message: 'anyhost could not check which machine holds this session', description: 'The anyhost program answered 500: The relay refused the request.' },
  ])
})

test("a session's start, end, exit, turn start and end, permission prompt, folder change and /rename each tell the program the event, the session and its folder, at once", async () => {
  const tested = testMod(anyhost, { files: instance })
  const posted: string[] = []
  tested.fakes.process.spawn = () => held()
  tested.fakes.http.fetch = async (url, init) => {
    if (url.endsWith('/sessions/changed')) posted.push(textOf(init?.body ?? ''))
    return { status: 200, ok: true, headers: {}, text: '{}' }
  }

  await tested.raise.onSessionStart({ source: 'startup' })
  await tested.add({ type: Prompt, text: 'Plan the trip' })
  await tested.endTurn({ answer: 'Planned.' })
  await tested.raise.onCwdChange({ previous: '/work/old' })
  await tested.raise.onNotification({ text: 'Claude needs your permission to use Bash', type: 'permission_prompt' })
  await tested.raise.onNotification({ text: 'Claude is waiting for your input', type: 'idle_prompt' })
  await tested.raise.onRun({ name: 'rename', args: 'Trip to Lisbon', from: { type: 'person' } })
  await tested.raise.onSessionEnd({ reason: 'clear' })
  await tested.raise.onSessionEnd({ reason: 'exit' })
  await tested.settle()

  const bodies = posted.map((body) => JSON.parse(body) as { session: string; folder: string; event: string; at: string })
  expect(bodies.map(({ event }) => event)).toEqual(['started', 'turnStart', 'turnEnd', 'moved', 'asked', 'renamed', 'ended', 'ended'])
  expect(bodies.every(({ session, folder, at }) => session === 'test-session' && folder === '/test/plugins/anyhost' && !Number.isNaN(Date.parse(at)))).toBe(true)
})

test("a role whose color changes tells the program once, and a role whose instructions change tells it nothing", async () => {
  const role = (color: string, text: string): string => `---\ndescription: Runs a project\ncolor: ${color}\n---\n${text}\n`
  const path = '/test/home/.agents/roles/orchestrator.md'
  const tested = testMod(anyhost, { files: { ...instance, [path]: role('yellow', 'Own the work.') } })
  const ticks: (() => void)[] = []
  const told: string[] = []
  tested.fakes.clock.every = (_ms, run) => (ticks.push(run), { cancel: () => undefined })
  tested.fakes.process.spawn = () => held()
  tested.fakes.http.fetch = async (url) => {
    if (url.endsWith('/roles/changed')) told.push(url)
    return { status: 200, ok: true, headers: {}, text: '{}' }
  }
  const edit = async (text: string): Promise<void> => {
    await tested.fakes.fs.write?.(path, text)
    for (const run of ticks) run()
    await tested.settle()
  }
  await tested.start()
  await tested.settle()

  await edit(role('yellow', 'Own the work and its releases.'))
  expect(told).toEqual([])
  await edit(role('green', 'Own the work and its releases.'))
  expect(told).toHaveLength(1)
})

test("a slash command's turn tells the program it started once Claude answers in it, so a local command such as /model never reads as working", async () => {
  const tested = testMod(anyhost, { files: instance })
  const posted: string[] = []
  tested.fakes.process.spawn = () => held()
  tested.fakes.http.fetch = async (url, init) => {
    if (url.endsWith('/sessions/changed')) posted.push(textOf(init?.body ?? ''))
    return { status: 200, ok: true, headers: {}, text: '{}' }
  }

  await tested.add({ type: Prompt, text: '/model opus' })
  await tested.settle()
  const afterModel = posted.map((body) => (JSON.parse(body) as { event: string }).event)
  const [review] = await tested.add({ type: Prompt, text: '/review 12' })
  await tested.settle()
  const beforeReply = posted.length
  await tested.add({ type: Reply, text: 'Reviewing the pull request.' })
  await tested.settle()

  const started = posted.map((body) => JSON.parse(body) as { event: string; at: string }).filter(({ event }) => event === 'turnStart')
  expect([afterModel, posted.slice(0, beforeReply).some((body) => body.includes('"turnStart"')), started]).toEqual([[], false, [expect.objectContaining({ event: 'turnStart', at: review?.at })]])
})

const textOf = (body: string | Readonly<Record<string, unknown>> | Uint8Array): string => (typeof body === 'string' ? body : body instanceof Uint8Array ? new TextDecoder().decode(body) : JSON.stringify(body))

type Answer = { readonly status?: number; readonly body?: unknown; readonly delayMs?: number; readonly fails?: string }
type Asked = { readonly method: string; readonly path: string; readonly body?: unknown }

function withProgram(answers: Record<string, Answer[]>, known: readonly { readonly id: string; readonly title?: string; readonly isRunning?: boolean }[] = []) {
  let started: Mod<AnyhostState> | undefined
  const definition = {
    ...anyhost,
    setup: async (mod: Parameters<typeof anyhost.setup>[0]) => {
      started = mod
      await anyhost.setup(mod)
      const step = mod.views.add({ id: 'step', title: connectStep.title, render: (current, props) => connectStep.render(current, props) })
      mod.use(slashCommand({ name: 'step', description: 'Show the Step', reply: () => step.open({ focus: true }) }))
      mod.use(slashCommand({ name: 'agent-of', description: "Read a session's agent", reply: async ({ args }) => (await sessions.get(SessionId.parse(args))).agentType ?? 'none' }))
    },
  }
  const tested = testMod(definition, { files: instance, sessions: known })
  const asked: Asked[] = []
  const ticks: (() => unknown)[] = []
  const every = new Map<number, () => unknown>()
  const copied: string[] = []
  tested.fakes.process.spawn = () => held()
  tested.fakes.clock.every = (ms, tick) => {
    ticks.push(tick)
    every.set(ms, tick)
    return { cancel: () => undefined }
  }
  tested.fakes.ui.copy = async ({ text }) => {
    copied.push(text)
    return { isCopied: true }
  }
  tested.fakes.http.fetch = async (url, init) => {
    if (init?.socketPath !== SOCKET) throw new Error(`The mod asked ${url} at ${init?.socketPath}, not at the service's socket.`)
    const path = url.replace('http://localhost', '')
    const method = init?.method ?? 'GET'
    asked.push({ method, path, ...(init?.body === undefined ? {} : { body: JSON.parse(textOf(init.body)) }) })
    const queue = answers[`${method} ${path}`] ?? []
    const answer = (queue.length > 1 ? queue.shift() : queue[0]) ?? { status: 404, body: { message: `No answer for ${method} ${path}.` } }
    const status = answer.status ?? 200
    await Bun.sleep(answer.delayMs ?? 0)
    if (answer.fails !== undefined) throw new Error(`anyhost: $.http.fetch(${url}) over ${SOCKET} failed: ${answer.fails}`)
    return { status, ok: status === 200, headers: {}, text: JSON.stringify(answer.body) }
  }
  const mod = async (): Promise<Mod<AnyhostState>> => {
    await tested.start()
    if (started === undefined) throw new Error('The mod did not start.')
    return started
  }
  return { tested, asked, ticks, every, copied, mod }
}

const relayIs = (state: string): Answer => ({ body: { relay: { state, message: '' } } })

test('a program restarting as the Step checks is waited for, and the Step stays done once it answers joined', async () => {
  const restarting = { fails: 'ECONNREFUSED: connect ECONNREFUSED' }
  const { mod, asked } = withProgram({ 'GET /status': [restarting, { fails: 'ECONNRESET: socket hang up' }, relayIs('connected')] })

  expect(await connectStep.isDone(await mod())).toBe(true)
  expect(asked.filter(({ path }) => path === '/status')).toHaveLength(3)
})

test('the Step waits while the program joins with the link of the install command, and is done once the join lands', async () => {
  const joining: Answer = { body: { relay: { state: 'unjoined', message: '' }, joining: { is: 'running' } } }
  const { mod, asked } = withProgram({ 'GET /status': [joining, joining, joining, relayIs('connecting'), relayIs('connected')] })
  expect(await connectStep.isDone(await mod())).toBe(true)
  expect(asked.filter(({ path }) => path === '/status')).toHaveLength(5)
})

test('the Step on a program whose install command\'s link joined no relay shows why, and how to join', async () => {
  const error = 'https://anyhost.parker-labs.workers.dev refused to join test-computer: The invite expired at 2026-11-07T09:10:00.000Z, 10 minutes after it was made. Make a new one with Add a machine.'
  const { tested, mod } = withProgram({ 'GET /status': [{ body: { relay: { state: 'unjoined', message: '' }, joining: { is: 'failed', error } } }] })
  expect(await connectStep.isDone(await mod())).toBe(false)
  await tested.type('/step')
  const drawn = (await tested.shown.view.lines({ columns: 400 })).join('\n')
  expect(drawn).toContain(`The invite link of the install command joined no relay: ${error}`)
  expect(drawn).toContain('anyhost tries a link once. Add this machine again from /machines on a joined machine.')
})

test('a machine removed after a link pasted on the Step joined it gets the Step afresh', async () => {
  const command = "cmod install heyJordanParker/anyhost --option 'join=https://anyhost.parker-labs.workers.dev/v1/join#K7QX2M4W9TPR6ZC3HN8JD5VB'"
  const removed = 'This machine was removed from your machines. Join it again with a link from Add a machine.'
  const { tested, mod } = withProgram({ 'POST /join': [{ body: { url: 'https://anyhost.parker-labs.workers.dev' } }], 'GET /status': [{ body: { relay: { state: 'unjoined', message: removed } } }] })
  const started = await mod()
  await tested.type('/step')
  await tested.shown.view.input('invite', command)
  expect((await tested.shown.view.lines()).join('\n')).toContain('✔ Joined https://anyhost.parker-labs.workers.dev')

  expect(await connectStep.isDone(started)).toBe(false)
  expect((await tested.shown.view.lines()).join('\n')).not.toContain('✔ Joined')
})

test('Connect Cloudflare on the Step shows each line, asks for the account, and says when this machine joined', async () => {
  const accounts = [{ id: 'a1', name: 'Parker Labs' }, { id: 'a2', name: 'Side Project' }]
  const asking = { is: 'running', lines: ['Checking your Cloudflare login'], accounts }
  const running = { is: 'running', lines: ['Checking your Cloudflare login', 'Found the bucket anyhost in the eu jurisdiction'] }
  const joined = { is: 'joined', lines: [...running.lines, 'Joined this machine to https://anyhost.parker-labs.workers.dev'] }
  const { tested, asked, ticks } = withProgram({
    'POST /connect': [{ body: asking }],
    'POST /connect/account': [{ body: running }],
    'GET /status': [{ body: { relay: { state: 'connected', message: '' }, connecting: joined } }],
  })
  await tested.type('/step')
  await tested.shown.view.press('connect')
  const lines = (await tested.shown.view.lines()).join('\n')
  expect(lines).toContain('Checking your Cloudflare login')
  expect(lines).toContain('Pick the one your relay goes in')
  expect(lines).not.toContain('[Connect Cloudflare]')

  await tested.shown.view.press('account-a1')
  expect(asked.at(-1)).toEqual({ method: 'POST', path: '/connect/account', body: { id: 'a1' } })
  expect((await tested.shown.view.lines()).join('\n')).toContain('Found the bucket anyhost in the eu jurisdiction')
  for (const tick of ticks) await tick()
  await tested.settle()
  const done = (await tested.shown.view.lines()).join('\n')
  expect(done).toContain('Joined this machine to https://anyhost.parker-labs.workers.dev')
  expect(done).toContain('This machine is joined to your relay.')
  expect(done).not.toContain('[Connect Cloudflare]')
})

test('a Step whose Connect Cloudflare joined keeps the run while the relay still reads outdated, and says what Finish waits for', async () => {
  const joined = { is: 'joined', lines: ['Uploading the relay as the Worker anyhost', 'Joined this machine to https://anyhost.parker-labs.workers.dev'] }
  const outdated = 'The relay at https://anyhost.parker-labs.workers.dev answers protocol 1, and anyhost 0.3.0 needs 2. Connect Cloudflare again to update the relay.'
  const { tested, mod } = withProgram({ 'GET /status': [{ body: { relay: { state: 'outdated', message: outdated }, connecting: joined } }] })
  expect(await connectStep.isDone(await mod())).toBe(false)
  await tested.type('/step')
  const drawn = (await tested.shown.view.lines({ columns: 400 })).join('\n')
  expect(drawn).toContain('Joined this machine to https://anyhost.parker-labs.workers.dev')
  expect(drawn).toContain('✔ This machine is joined to your relay.')
  expect(drawn).toContain("Cloudflare still runs your relay's older version, for up to 5 minutes after the upload. Press Finish once it runs the new one.")
  expect(drawn).not.toContain('[Connect Cloudflare]')
})

test('the Step shows the R2 page while R2 is off, and Next tells the program it is on', async () => {
  const off = { is: 'running', lines: ['R2 is off in Parker Labs. Turn it on at https://dash.cloudflare.com/?to=/:account/r2/overview, then go on.'], r2Page: 'https://dash.cloudflare.com/?to=/:account/r2/overview' }
  const { tested, asked } = withProgram({ 'POST /connect': [{ body: off }], 'POST /connect/r2': [{ body: { is: 'running', lines: off.lines } }] })
  await tested.type('/step')
  await tested.shown.view.press('connect')
  expect((await tested.shown.view.lines()).join('\n')).toContain("[Open Cloudflare's R2 page]  Turn R2 on there, then press Next.  [Next]")

  await tested.shown.view.press('r2-next')
  expect(asked.at(-1)).toEqual({ method: 'POST', path: '/connect/r2', body: {} })
  expect((await tested.shown.view.lines()).join('\n')).not.toContain('press Next')
})

const machines = {
  here: 'mac-id',
  machines: [
    { id: 'b-id', name: 'anyhost-b', os: 'linux', arch: 'arm64', connected: false, seenAt: '2026-11-05T08:00:00.000Z' },
    { id: 'mac-id', name: 'macbook', os: 'darwin', arch: 'arm64', connected: true, seenAt: '2026-11-06T09:00:00.000Z' },
  ],
  candidates: [{ target: 'mac-studio', os: 'macOS', online: true }],
  adding: [],
}

test('/machines lists every machine, adds one over ssh from your Tailscale network, and removes another machine', async () => {
  const adding = { ...machines, candidates: [], adding: [{ target: 'mac-studio' }] }
  const { tested, asked } = withProgram({
    'GET /machines': [{ body: machines }, { body: adding }, { body: { ...adding, machines: machines.machines.slice(1) } }],
    'POST /machines/add': [{ body: { target: 'mac-studio' } }],
    'POST /machines/remove': [{ body: {} }],
  })
  await tested.type('/machines')
  await tested.settle()
  const listed = (await tested.shown.view.lines()).map((line) => line.trim())
  expect(listed.find((line) => line.startsWith('anyhost-b'))).toMatch(/^anyhost-b {2}linux-arm64 {3}last seen .+ {2}\[Remove\]$/)
  expect(listed.find((line) => line.startsWith('macbook'))).toBe('macbook    darwin-arm64  connected  this machine')

  await tested.shown.view.press('add')
  expect((await tested.shown.view.lines({ columns: 160 })).join('\n')).toContain('On your Tailscale network:  [mac-studio]')
  await tested.shown.view.press('candidate-mac-studio')
  expect(asked.filter(({ method }) => method === 'POST').at(-1)).toEqual({ method: 'POST', path: '/machines/add', body: { target: 'mac-studio' } })
  expect((await tested.shown.view.lines({ columns: 160 })).join('\n')).toContain('Adding mac-studio: anyhost installs there and joins it')

  await tested.shown.view.press('remove-b-id')
  expect((await tested.shown.view.lines()).join('\n')).toContain('Remove anyhost-b? It stops uploading at once')
  await tested.shown.view.press('remove-yes-b-id')
  expect(asked.filter(({ method }) => method === 'POST').at(-1)).toEqual({ method: 'POST', path: '/machines/remove', body: { id: 'b-id' } })
  expect((await tested.shown.view.lines()).some((line) => line.startsWith('anyhost-b'))).toBe(false)
})

const moveIs = (step: string, line: string, machine?: string): Answer => ({ body: { ...(machine === undefined ? {} : { machine }), move: { to: 'anyhost-a', step, line } } })
const moveToasts = (tested: ReturnType<typeof withProgram>['tested']) => tested.shown.toasts.filter(({ message }) => message !== 'Installed')

test('a move the program forgot, as it restarted, says so and stops following it', async () => {
  const { tested, every } = withProgram({
    'POST /move': [{ body: { session: 'test-session', to: 'anyhost-a', step: 'uploading', line: 'Uploading test-ses.' } }],
    'GET /claims/test-session': [{ body: {} }],
  })
  await tested.type('/move anyhost-a')
  await every.get(1000)?.()
  await tested.settle()

  expect(moveToasts(tested)).toEqual([{ type: 'error', message: 'anyhost lost track of the move, as its program restarted', description: 'anyhost list shows which machine holds the session now.' }])
})

test('a move anyhost move asked for, which the session finds running as it starts, gets the toast that follows it and offers Keep it here', async () => {
  const waiting = 'anyhost-a took test-ses and does not answer. Keep it here takes the session back.'
  const { tested, every } = withProgram({ 'GET /claims/test-session': [moveIs('moving', waiting, 'anyhost-a')] })
  await tested.start()

  await tested.raise.onSessionStart({ source: 'resume' })
  await every.get(1000)?.()
  await tested.settle()

  expect(moveToasts(tested)).toEqual([{ type: 'loading', message: 'Moving to anyhost-a…', description: waiting }])
})

const AGENT = { id: '3f9c2b1e-7a4d-4c55-9b0e-2d8f61a0c7e4', tool: 'claude', title: 'Checkout retry', firstPrompt: 'Make the checkout retry a declined card once', machine: 'devbox', holder: 'devbox', status: 'idle', lastActivity: '2026-11-10T14:02:00.000Z', repo: 'git@github.com:acme/shop.git', cwd: '/home/jordan/shop', entrypoint: 'cli', device: 'd1', state: 'inbox', parent: '', source: '' }
const MACHINES = { here: 'd0', machines: [{ id: 'd0', name: 'test-computer', connected: true, seenAt: '' }, { id: 'd1', name: 'devbox', connected: true, seenAt: '' }] }

test("tell_agent answers whom it reached, by title, project, machine and state, and whether the message starts a turn there", async () => {
  const resting = { ...AGENT, id: 'a1000000-0000-0000-0000-000000000000', status: '', repo: 'https://github.com/acme/cart.git', state: 'settled' }
  const working = { ...AGENT, id: 'a2000000-0000-0000-0000-000000000000', status: 'working', repo: '', machine: 'laptop', holder: '' }
  const waiting = { ...AGENT, id: 'a3000000-0000-0000-0000-000000000000', status: 'waiting' }
  const listed = { body: { agents: [AGENT, resting, working, waiting], projectNames: { 'acme/shop': 'Shop front' } } }
  const { tested } = withProgram({ 'GET /agents': [listed, listed, listed, listed] }, [AGENT, resting, working, waiting].map(({ id, title }) => ({ id, title, isRunning: true })))
  const reached = async (agent: string) => {
    const { mail, ...answer }: Record<string, unknown> = JSON.parse(((await tested.callTool('tell_agent', { agent, text: 'Book the train' })) as { readonly result: string }).result)
    return { ...answer, hasMail: typeof mail === 'number' } as Record<string, unknown>
  }

  expect(await reached('3f9c2b1e')).toEqual({ agent: AGENT.id, title: 'Checkout retry', project: 'Shop front', machine: 'devbox', state: 'inbox', status: 'idle', startsTurn: true, hasMail: true })
  expect(await reached('a1000000')).toMatchObject({ project: 'cart', state: 'settled', status: '', startsTurn: true })
  expect(await reached('a2000000')).toMatchObject({ project: null, machine: 'laptop', status: 'working', startsTurn: false })
  expect(await reached('a3000000')).toMatchObject({ status: 'waiting', startsTurn: false })
})

test("Claude puts an agent to sleep and shows its terminal on this machine's screen, each through the program", async () => {
  const { tested, asked } = withProgram({
    'POST /agents/tell': [{ body: { machine: 'devbox', session: AGENT.id, status: 'working', screen: '' } }],
    'POST /agents/show': [{ body: { session: AGENT.id, machine: 'devbox', terminal: 'devbox/t4' } }],
  })

  expect(await tested.callTool('sleep_agent', { agent: '3f9c2b1e' })).toEqual({ result: '3f9c2b1e on devbox goes to sleep once its turn ends. It is working now.' })
  expect(await tested.callTool('show_agent', { agent: '3f9c2b1e', place: 'right' })).toEqual({ result: JSON.stringify({ session: AGENT.id, machine: 'devbox', terminal: 'devbox/t4' }) })
  expect(asked.filter(({ method }) => method === 'POST')).toEqual([
    { method: 'POST', path: '/agents/tell', body: { session: '3f9c2b1e', sleep: true } },
    { method: 'POST', path: '/agents/show', body: { session: '3f9c2b1e', place: 'right' } },
  ])
})

test('Claude settles and snoozes an agent through the program, and takes each back', async () => {
  const { tested, asked } = withProgram({ 'POST /agents/settle': [{ body: {} }, { body: {} }], 'POST /agents/snooze': [{ body: {} }, { body: {} }] })

  const answers = [
    await tested.callTool('settle_agent', { agent: '3f9c2b1e' }),
    await tested.callTool('settle_agent', { agent: '3f9c2b1e', settled: false }),
    await tested.callTool('snooze_agent', { agent: '3f9c2b1e', until: '2026-11-16T09:00:00.000Z' }),
    await tested.callTool('snooze_agent', { agent: '3f9c2b1e', until: null }),
  ]

  expect(answers).toEqual([{ result: 'Settled 3f9c2b1e.' }, { result: 'Unsettled 3f9c2b1e.' }, { result: 'Snoozed 3f9c2b1e until 2026-11-16T09:00:00.000Z.' }, { result: 'Woke 3f9c2b1e.' }])
  expect(asked.filter(({ method }) => method === 'POST')).toEqual([
    { method: 'POST', path: '/agents/settle', body: { session: '3f9c2b1e', settled: true } },
    { method: 'POST', path: '/agents/settle', body: { session: '3f9c2b1e', settled: false } },
    { method: 'POST', path: '/agents/snooze', body: { session: '3f9c2b1e', until: '2026-11-16T09:00:00.000Z' } },
    { method: 'POST', path: '/agents/snooze', body: { session: '3f9c2b1e', until: null } },
  ])
})

test("Claude lists the agents it started with their parent and its machine, reads a child's last messages, and deletes a child but never itself", async () => {
  const child = { ...AGENT, id: 'c4000000-0000-4000-8000-000000000000', title: 'Book the train', parent: 'test-session' }
  const messages = [{ role: 'assistant', at: '2026-11-12T10:00:04.000Z', text: 'Booked the 9:15 train.' }]
  const { tested, asked } = withProgram({
    'GET /agents': [{ body: { agents: [child, { ...AGENT, id: 'test-session', title: 'CTO', holder: 'mac-studio' }, AGENT] } }],
    'POST /agents/tell': [{ body: { machine: 'devbox', session: child.id, status: 'idle', screen: '', messages } }],
    'POST /agents/delete': [{ body: { session: child.id } }],
  })

  expect(await tested.callTool('list_agents', { children_of: 'me' })).toEqual({
    result: JSON.stringify([{ id: child.id, tool: 'claude', title: 'Book the train', firstPrompt: AGENT.firstPrompt, machine: 'devbox', holder: 'devbox', status: 'idle', lastActivity: AGENT.lastActivity, repo: AGENT.repo, cwd: AGENT.cwd, state: 'inbox', parent: { id: 'test-session', title: 'CTO', machine: 'mac-studio' }, source: null }]),
  })
  expect(await tested.callTool('read_agent', { agent: 'c4000000', messages: 1 })).toEqual({ result: JSON.stringify({ machine: 'devbox', session: child.id, status: 'idle', screen: '', messages }) })
  expect(await tested.callTool('delete_agent', { agent: 'c4000000' })).toEqual({ result: 'Deleted c4000000.' })
  expect(await tested.callTool('delete_agent', { agent: 'test-session' })).toEqual({ deny: 'The delete_agent tool failed: test-ses is this agent, which cannot delete itself.' })
  expect(asked.filter(({ method }) => method === 'POST')).toEqual([
    { method: 'POST', path: '/agents/tell', body: { session: 'c4000000', messages: 1, skip: 0 } },
    { method: 'POST', path: '/agents/delete', body: { session: child.id } },
  ])
})

test('Claude moves an agent this machine runs through its program, and one another machine runs by typing /move into it there', async () => {
  const { tested, asked } = withProgram({
    'GET /agents': [{ body: { agents: [AGENT, { ...AGENT, id: '7c1d0e9a-0000-4000-8000-000000000000', holder: 'test-computer' }] } }],
    'GET /machines': [{ body: MACHINES }],
    'POST /move': [{ body: { session: '7c1d0e9a-0000-4000-8000-000000000000', line: 'Uploading 7c1d0e9a.' } }],
    'POST /agents/tell': [{ body: { machine: 'devbox', session: AGENT.id, status: 'working', screen: '❯ /move mac-studio' } }],
  })

  expect(await tested.callTool('move_agent', { agent: '7c1d0e9a', machine: 'devbox' })).toEqual({ result: JSON.stringify({ session: '7c1d0e9a-0000-4000-8000-000000000000', line: 'Uploading 7c1d0e9a.' }) })
  expect(await tested.callTool('move_agent', { agent: '3f9c2b1e', machine: 'mac-studio' })).toEqual({ result: 'devbox moves 3f9c2b1e to mac-studio once its turn ends. read_agent shows how it goes.' })
  expect(asked.filter(({ method }) => method === 'POST').map(({ path, body }) => ({ path, body }))).toEqual([
    { path: '/move', body: { session: '7c1d0e9a-0000-4000-8000-000000000000', machine: 'devbox' } },
    { path: '/agents/tell', body: { session: AGENT.id, text: '/move mac-studio' } },
  ])
})

test('start_agent starts an agent on this machine through cmod', async () => {
  const { tested, asked } = withProgram({})

  const started = JSON.parse(((await tested.callTool('start_agent', { folder: '/Users/jordan/trip', title: 'Book the train', prompt: 'Book the 9:00 to Porto.' })) as { readonly result: string }).result) as { readonly session: string; readonly machine: string }

  expect(started).toEqual({ session: expect.any(String), machine: 'test-computer' })
  expect(asked.filter(({ method }) => method === 'POST')).toEqual([])
})

test('start_agent starts the agent it names, on this machine through cmod and on another through the program', async () => {
  const start = { folder: '/Users/jordan/trip', title: 'Book the train', prompt: 'Book the 9:00 to Porto.', agentType: 'planner' }
  const { tested, asked } = withProgram({ 'POST /new': [{ body: { session: AGENT.id, machine: 'devbox' } }] })

  const here = JSON.parse(((await tested.callTool('start_agent', start)) as { readonly result: string }).result) as { readonly session: string }
  await tested.callTool('start_agent', { ...start, machine: 'devbox' })

  expect(await tested.type(`/agent-of ${here.session}`)).toEqual(expect.objectContaining({ text: 'planner' }))
  expect(asked.filter(({ path }) => path === '/new').map(({ body }) => body)).toEqual([{ ...start, machine: 'devbox', parent: 'test-session' }])
})

test('fork_agent forks an agent this machine holds through cmod, and one another machine holds through the program, which types the prompt into the fork', async () => {
  const here = { ...AGENT, id: 'a4000000-0000-4000-8000-000000000000', machine: 'test-computer', holder: '' }
  const fork = { session: 'f0000000-0000-4000-8000-000000000000', machine: 'devbox' }
  const listed = { body: { agents: [AGENT, here] } }
  const { tested, asked } = withProgram({ 'GET /agents': [listed, listed], 'POST /agents/fork': [{ body: fork }] }, [{ id: here.id, title: here.title, isRunning: false }])
  const resultOf = async (input: Record<string, unknown>): Promise<unknown> => JSON.parse(((await tested.callTool('fork_agent', input)) as { readonly result: string }).result)

  const forkedHere = await resultOf({ agent: 'a4000000', title: 'Try SQL instead', prompt: 'Use SQL for the report.' })
  const forkedThere = await resultOf({ agent: '3f9c2b1e', title: 'Retry once more', prompt: 'Retry the checkout.', at: '7f1e0000-0000-4000-8000-000000000000' })

  expect([forkedHere, forkedThere]).toEqual([{ session: expect.any(String), machine: 'test-computer' }, fork])
  expect(asked.filter(({ method }) => method === 'POST')).toEqual([{ method: 'POST', path: '/agents/fork', body: { session: AGENT.id, at: '7f1e0000-0000-4000-8000-000000000000', prompt: 'Retry the checkout.', sender: 'test-session' } }])
})

test('Claude lists a fork with the agent it was forked from as its source, and never as a child of that agent', async () => {
  const fork = { ...AGENT, id: 'f0000000-0000-4000-8000-000000000000', title: 'Checkout retry (fork)', source: AGENT.id }
  const { tested } = withProgram({ 'GET /agents': [{ body: { agents: [fork, AGENT] } }] })

  expect(await tested.callTool('list_agents', { limit: 1 })).toEqual({
    result: JSON.stringify([{ id: fork.id, tool: 'claude', title: 'Checkout retry (fork)', firstPrompt: AGENT.firstPrompt, machine: 'devbox', holder: 'devbox', status: 'idle', lastActivity: AGENT.lastActivity, repo: AGENT.repo, cwd: AGENT.cwd, state: 'inbox', parent: null, source: { id: AGENT.id, title: 'Checkout retry', machine: 'devbox' } }]),
  })
  expect(await tested.callTool('list_agents', { children_of: '3f9c2b1e' })).toEqual({ result: [] })
})

test('Claude adds a machine it reaches over ssh, and removes one by its name', async () => {
  const { tested, asked } = withProgram({
    'POST /machines/add': [{ body: { target: 'mac-studio' } }],
    'GET /machines': [{ body: { here: 'd0', machines: [{ id: 'd2', name: 'mac-studio', connected: true, seenAt: '' }], candidates: [], adding: [] } }],
    'POST /machines/remove': [{ body: {} }],
  })

  expect(await tested.callTool('add_machine', { target: 'mac-studio' })).toEqual({ result: 'Adding mac-studio. list_machines shows it under adding until it joins.' })
  expect(asked.at(-1)).toEqual({ method: 'POST', path: '/machines/add', body: { target: 'mac-studio' } })
  expect(await tested.callTool('remove_machine', { machine: 'mac-studio' })).toEqual({ result: 'Removed mac-studio.' })
  expect(asked.at(-1)).toEqual({ method: 'POST', path: '/machines/remove', body: { id: 'd2' } })
})

test('/machines says why it lists nothing while this machine is not joined', async () => {
  const { tested } = withProgram({ 'GET /machines': [{ status: 503, body: { message: 'This machine is not joined to your relay, so anyhost keeps what its sessions write and uploads nothing.' } }] })
  await tested.type('/machines')
  await tested.settle()
  expect((await tested.shown.view.lines()).join('\n')).toContain('This machine is not joined to your relay')
})
