import type { Agent } from './sessions.ts'

export const NEWEST_SETTLED_KEPT = 25
export const OLDER_SETTLED_PAGE = 25
export const SEARCH_MOST = 200
const LAST_SAID_LENGTH = 160

export const shellRowOf = ({ id, tool, title, cwd, repo, repoFolder, machine, holder, entrypoint, lastSaid, lastActivity, lastPromptAt, status, activity, statusSince, background, terminal, runner, state, stateSince, isAsking, snoozedUntil, visitedAt, deleted, parent, instance, roles, isHeadless, metadata, rule, source, pinned, tags, stage }: Agent) => ({
  id,
  tool,
  title,
  terminal,
  runner,
  cwd,
  repo,
  repoFolder,
  machine,
  holder,
  entrypoint,
  lastSaid: (lastSaid ?? '').slice(0, LAST_SAID_LENGTH),
  lastActivity,
  lastPromptAt: lastPromptAt ?? '',
  status,
  activity,
  statusSince,
  background,
  state,
  stateSince,
  isAsking,
  snoozedUntil,
  visitedAt,
  deleted: deleted === true,
  parent,
  instance: instance ?? '',
  roles: roles ?? [],
  isHeadless,
  metadata,
  rule,
  source: source ?? '',
  pinned,
  tags,
  stage,
})

export type ShellRow = ReturnType<typeof shellRowOf> & { readonly restingChildren: number }
export type OlderSettled = { readonly before: string; readonly counts: readonly { readonly repo: string; readonly count: number }[] }
export type Shell = { readonly rows: readonly ShellRow[]; readonly olderSettled: OlderSettled }

const holderOf = (agent: Agent): string => agent.parent || (agent.instance ?? '')
const isTop = (agent: Agent): boolean => holderOf(agent) === ''
const isSettledTop = (agent: Agent): boolean => isTop(agent) && agent.state === 'settled'
const isBranch = (agent: Agent): boolean => (agent.instance ?? '') !== '' && agent.instance !== agent.id
const isLiveChild = (agent: Agent): boolean => agent.state === 'working' || agent.status === 'working' || agent.status === 'waiting' || agent.background
const isGone = (agent: Agent): boolean => agent.state === 'archived' || agent.state === 'purged'
const isCounted = (agent: Agent): boolean => agent.state !== 'purged' && agent.state !== 'deleted'

const settledCutOf = (agents: readonly Agent[]): string => {
  const times = agents.filter(isSettledTop).map((agent) => agent.stateSince).sort((a, b) => b.localeCompare(a))
  return times[NEWEST_SETTLED_KEPT - 1] ?? times.at(-1) ?? ''
}

export function shellOf(agents: readonly Agent[], held: ReadonlySet<string>): Shell {
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const before = settledCutOf(agents)
  const isOlder = (agent: Agent): boolean => isSettledTop(agent) && before !== '' && agent.stateSince < before
  const kept = new Set<string>()
  const keepUp = (agent: Agent): void => {
    for (let at: Agent | undefined = agent; at !== undefined && !kept.has(at.id); at = byId.get(holderOf(at))) kept.add(at.id)
  }
  for (const agent of agents) {
    if (held.has(agent.id)) keepUp(agent)
    else if (!isTop(agent)) {
      if (isLiveChild(agent)) keepUp(agent)
    } else if (!isGone(agent) && (!isOlder(agent) || agent.pinned !== '')) kept.add(agent.id)
  }
  const resting = new Map<string, number>()
  const counts = new Map<string, number>()
  for (const agent of agents) {
    if (kept.has(agent.id)) continue
    if (!isTop(agent) && !isBranch(agent) && isCounted(agent)) resting.set(holderOf(agent), (resting.get(holderOf(agent)) ?? 0) + 1)
    if (isOlder(agent)) counts.set(agent.repo, (counts.get(agent.repo) ?? 0) + 1)
  }
  return {
    rows: agents.filter((agent) => kept.has(agent.id)).map((agent) => ({ ...shellRowOf(agent), restingChildren: resting.get(agent.id) ?? 0 })),
    olderSettled: { before, counts: [...counts].map(([repo, count]) => ({ repo, count })) },
  }
}

export const olderSettledOf = (agents: readonly Agent[], repos: readonly string[] | null, before: string): readonly Agent[] =>
  agents
    .filter((agent) => isSettledTop(agent) && agent.stateSince < before && (repos === null || repos.includes(agent.repo)))
    .sort((a, b) => b.stateSince.localeCompare(a.stateSince))
    .slice(0, OLDER_SETTLED_PAGE)

export const familyOf = (agents: readonly Agent[], session: string): readonly Agent[] => agents.filter((agent) => holderOf(agent) === session)

export function searchOf(agents: readonly Agent[], query: string): readonly Agent[] {
  const words = query.trim().toLowerCase()
  if (words === '') return []
  return agents.filter((agent) => `${agent.title} ${agent.repo} ${agent.cwd} ${agent.machine} ${agent.tool} ${agent.lastSaid}`.toLowerCase().includes(words)).slice(0, SEARCH_MOST)
}

export type Listed = { readonly agents: readonly Agent[]; readonly rest: object }
type Asked = { readonly t: 'ready' } | { readonly t: 'older'; readonly id: number; readonly repos: readonly string[] | null; readonly before: string } | { readonly t: 'family'; readonly id: number; readonly session: string } | { readonly t: 'search'; readonly id: number; readonly query: string } | { readonly t: 'rows'; readonly id: number; readonly ids: readonly string[] }
type Subscriber = { readonly held: Set<string>; sent: Map<string, number | bigint> | undefined; rest: string; older: string; isReady: boolean; isDirty: boolean; send: (message: object) => void }
type ShellReads = { readonly list: () => Promise<Listed>; readonly version: () => string; readonly changedAfter: (version: string, waitMs: number) => Promise<void>; readonly failed: (error: unknown) => void }

const CHANGE_WAIT_MS = 25_000
const hashOf = (row: ShellRow): number | bigint => Bun.hash(JSON.stringify(row))

export function serveShell(reads: ShellReads): { readonly url: string; readonly token: string; readonly stop: () => void } {
  const token = crypto.randomUUID()
  const subscribers = new Set<Subscriber>()
  let latest: { readonly version: string; readonly read: Promise<Listed & { readonly askedAt: number }> } | undefined
  const listed = (): Promise<Listed & { readonly askedAt: number }> => {
    const version = reads.version()
    if (latest?.version !== version) {
      const askedAt = Date.now()
      latest = { version, read: reads.list().then((read) => ({ ...read, askedAt })) }
      latest.read.catch(() => (latest = undefined))
    }
    return latest.read
  }
  const deliver = async (subscriber: Subscriber): Promise<void> => {
    if (!subscriber.isReady) return void (subscriber.isDirty = true)
    subscriber.isReady = false
    subscriber.isDirty = false
    const { agents, rest, askedAt } = await listed().catch((error: unknown) => {
      subscriber.isReady = true
      throw error
    })
    const { rows, olderSettled } = shellOf(agents, subscriber.held)
    const hashes = new Map(rows.map((row) => [row.id, hashOf(row)]))
    const [restText, olderText] = [JSON.stringify(rest), JSON.stringify(olderSettled)]
    const before = subscriber.sent
    if (before === undefined) subscriber.send({ t: 'snapshot', askedAt, rows, olderSettled, rest })
    else
      subscriber.send({
        t: 'patch',
        askedAt,
        rows: rows.filter((row) => before.get(row.id) !== hashes.get(row.id)),
        removed: [...before.keys()].filter((id) => !hashes.has(id)),
        ...(olderText === subscriber.older ? {} : { olderSettled }),
        ...(restText === subscriber.rest ? {} : { rest }),
      })
    Object.assign(subscriber, { sent: hashes, rest: restText, older: olderText })
  }
  const answer = async (subscriber: Subscriber, id: number, found: readonly Agent[]): Promise<void> => {
    for (const { id: each } of found) subscriber.held.add(each)
    const { agents } = await listed()
    const ids = new Set(found.map((each) => each.id))
    const rows = shellOf(agents, subscriber.held).rows.filter((row) => ids.has(row.id))
    for (const row of rows) subscriber.sent?.set(row.id, hashOf(row))
    subscriber.send({ t: 'answer', id, rows })
  }
  const asked = async (subscriber: Subscriber, message: Asked): Promise<void> => {
    if (message.t === 'ready') {
      subscriber.isReady = true
      if (subscriber.isDirty) await deliver(subscriber)
      return
    }
    const { agents } = await listed()
    if (message.t === 'older') return answer(subscriber, message.id, olderSettledOf(agents, message.repos, message.before))
    if (message.t === 'family') return answer(subscriber, message.id, familyOf(agents, message.session))
    if (message.t === 'search') return answer(subscriber, message.id, searchOf(agents, message.query))
    const ids = new Set(message.ids)
    return answer(subscriber, message.id, agents.filter((each) => ids.has(each.id)))
  }
  let isFollowing = false
  const follow = async (): Promise<void> => {
    if (isFollowing) return
    isFollowing = true
    try {
      while (subscribers.size > 0) {
        const version = reads.version()
        for (const subscriber of subscribers) await deliver(subscriber).catch(reads.failed)
        await reads.changedAfter(version, CHANGE_WAIT_MS)
      }
    } finally {
      isFollowing = false
    }
  }
  const server = Bun.serve<Subscriber, never>({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, server) {
      if (new URL(request.url).searchParams.get('token') !== token) return new Response('anyhost answers the shell only with its token.', { status: 403 })
      const subscriber: Subscriber = { held: new Set(), sent: undefined, rest: '', older: '', isReady: true, isDirty: false, send: () => undefined }
      return server.upgrade(request, { data: subscriber }) ? undefined : new Response('The shell is a WebSocket.', { status: 400 })
    },
    websocket: {
      idleTimeout: 0,
      open(ws) {
        ws.data.send = (message) => void ws.send(JSON.stringify(message))
        subscribers.add(ws.data)
        void follow()
      },
      message(ws, text) {
        void asked(ws.data, JSON.parse(String(text)) as Asked).catch(reads.failed)
      },
      close(ws) {
        subscribers.delete(ws.data)
      },
    },
  })
  return { url: `ws://127.0.0.1:${server.port}/shell`, token, stop: () => void server.stop(true) }
}
