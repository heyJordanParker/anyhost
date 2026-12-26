import { closeSync, ftruncateSync, mkdirSync, openSync, rmSync, truncateSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Metadata } from '@cmodjs/core/records.js'
import type * as Protocol from '../../relay/protocol.ts'
import { NOTHING_SHOWN, type Shown } from './activity.ts'
import { bytesOfChunks, chainEndIn, indexedIn, chainOf, chunkReader, chunksIn, decompressDelta, downloadBase, journalIn, linesOf, ownIndex, RESYNC_MS, type JournalRead, type Capture, type ChunkList, type ChunkReader, type IndexedSession, type RecordHeader } from './capture.ts'
import { devicesOf } from './device.ts'
import { codeIn, codePathsOf, keptOfManifest, type Manifest } from './kept.ts'
import type { BackupMark } from './letgo.ts'
import { partPath } from './code.ts'
import { isTemporary, linesFiles } from './transcript.ts'
import type { Read, Relay } from './relay.ts'
import { pinsInOrder, ruleOf, stateOf, tagsOf, windowsIn, windowsKeyOf, type AgentState, type Rule, type Shared, type Stage, type Tag, type Windows, type Worktree } from './shared.ts'

export type ListedSession = IndexedSession & { readonly machine: string; readonly device: string; readonly holder: string }
export type Segment = Pick<RecordHeader, 'device' | 'checkout' | 'path'> & { readonly offset: number; readonly size: number }
type Written = RecordHeader & { readonly after: NonNullable<RecordHeader['after']> }
export type ReplayedFile = { readonly staged: string; readonly size: number; readonly segments: readonly Segment[]; readonly last: Written }
export type Replayed = {
  readonly files: ReadonlyMap<string, ReplayedFile>
  readonly deleted: ReadonlySet<string>
  readonly code: ReadonlyMap<string, { readonly header: RecordHeader; readonly bytes: Uint8Array }>
  readonly end: number
  readonly sealedEnd: number
  readonly fill: (path: string) => Promise<void>
  readonly isFromBackup: boolean
}
type Deferred = { readonly at: number; readonly to: number; readonly chunks: ChunkList }

const CUT_READ_BYTES = 2 ** 20

export const indexKeyOf = (device: string): string => `sessions/${device}/index.json`

export const indexesIn = (ids: readonly string[], read: readonly (Read | undefined)[]): Map<string, IndexedSession[]> =>
  new Map(ids.flatMap((device, at) => {
    const index = read[at]
    return index === undefined || !('bytes' in index) ? [] : [[device, indexedIn(index)] as const]
  }))

export async function indexesOf(relay: Relay, devices: Iterable<string>): Promise<Map<string, IndexedSession[]>> {
  const ids = [...devices]
  return indexesIn(ids, await relay.read(ids.map(indexKeyOf)))
}

export async function listSessions(
  capture: Pick<Capture, 'relay' | 'holders'>,
  read?: {
    readonly devices: ReadonlyMap<string, Protocol.Device>
    readonly indexes: ReadonlyMap<string, readonly IndexedSession[]>
    readonly holders: ReadonlyMap<string, string>
  },
): Promise<readonly ListedSession[]> {
  const { relay } = capture
  const known = read?.devices ?? (await devicesOf(relay))
  const [indexes, holders] = await Promise.all([read?.indexes ?? indexesOf(relay, known.keys()), read?.holders ?? capture.holders.current()])
  return latestSessions(known, indexes, holders)
}

type Latest = { readonly names: string; readonly indexes: readonly (readonly [string, readonly IndexedSession[]])[]; readonly holders: ReadonlyMap<string, string>; readonly sessions: readonly ListedSession[] }

let latestRead: Latest | undefined
const listedOnce = new WeakMap<IndexedSession, ListedSession>()

const isSameHolders = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => a === b || (a.size === b.size && [...a].every(([session, device]) => b.get(session) === device))

const byActivity = (a: { readonly lastActivity: string }, b: { readonly lastActivity: string }): number => (a.lastActivity < b.lastActivity ? 1 : a.lastActivity > b.lastActivity ? -1 : 0)

export function latestSessions(known: ReadonlyMap<string, Protocol.Device>, indexes: ReadonlyMap<string, readonly IndexedSession[]>, holders: ReadonlyMap<string, string>): readonly ListedSession[] {
  const names = [...known].map(([id, { name }]) => `${id}\0${name}`).join('\0')
  const pairs = [...indexes]
  const read = latestRead
  if (read !== undefined && read.names === names && read.indexes.length === pairs.length && read.indexes.every(([device, index], at) => pairs[at]?.[0] === device && pairs[at]?.[1] === index) && isSameHolders(read.holders, holders)) return read.sessions
  const latest = new Map<string, ListedSession>()
  for (const [device, index] of pairs) {
    for (const session of index) {
      if (session.cwd === '') continue
      const earlier = latest.get(session.id)
      const holder = holders.get(session.id)
      if (earlier !== undefined && (earlier.device === holder || (device !== holder && earlier.lastActivity >= session.lastActivity))) continue
      const [machine, held] = [known.get(device)?.name ?? device, holder === undefined ? '' : (known.get(holder)?.name ?? holder)]
      const once = listedOnce.get(session)
      const listed = once !== undefined && once.device === device && once.machine === machine && once.holder === held ? once : { ...session, device, machine, holder: held }
      listedOnce.set(session, listed)
      latest.set(session.id, listed)
    }
  }
  const sessions = [...latest.values()].sort(byActivity)
  latestRead = { names, indexes: pairs, holders, sessions }
  return sessions
}

export type Agent = ListedSession & {
  readonly terminal: string
  readonly runner: string
  readonly status: Protocol.AgentStatus | ''
  readonly activity: string
  readonly statusSince: string
  readonly background: boolean
  readonly state: AgentState
  readonly stateSince: string
  readonly isAsking: boolean
  readonly snoozedUntil: string
  readonly visitedAt: string
  readonly parent: string
  readonly pinned: string
  readonly tags: readonly string[]
  readonly stage: string
  readonly rule: Rule
}
export type Agents = {
  readonly agents: readonly Agent[]
  readonly listing: Listing
  readonly changesAt: string
  readonly settleAfterDays: number | null
  readonly purgeAfterDays: number | null
  readonly projectNames: Readonly<Record<string, string>>
  readonly projectOrder: readonly string[]
  readonly pinOrder: readonly string[]
  readonly lastMachine: string
  readonly tags: Readonly<Record<string, Tag>>
  readonly stages: readonly Stage[]
  readonly worktreeOrder: Readonly<Record<string, readonly Worktree[]>>
  readonly preferences: Readonly<Record<string, unknown>>
  readonly windows: Windows
}
export type Listing = { readonly generation: number; readonly ids: ReadonlySet<string> }

type Built = { readonly agent: Agent; readonly inputs: readonly unknown[]; readonly changesAt: string }
type Shape = {
  readonly found: readonly ListedSession[]
  readonly key: string
  readonly parents: ReadonlyMap<string, string>
  readonly listed: readonly ListedSession[]
  readonly byId: ReadonlyMap<string, ListedSession>
  readonly childrenOf: ReadonlyMap<string, readonly string[]>
  readonly base: ReadonlyMap<string, ListedSession>
}
type AgentStore = { shared: Shared | undefined; syncedAt: number; built: Map<string, Built>; generation: number; ids: ReadonlySet<string>; shape: Shape | undefined }

function shapeOf(capture: Capture, found: readonly ListedSession[], shown: Shown, key: string): Shape {
  const sessions = found.map((session) => (session.parent === '' && shown.parents[session.id] !== undefined ? { ...session, parent: shown.parents[session.id] ?? '' } : session))
  const parents = parentsOf(sessions)
  const isProbe = (session: IndexedSession): boolean => (parents.get(session.id) ?? '') === '' && isTemporary(session.cwd, capture.roots)
  const listed = sessions.filter((session) => (session.firstPrompt !== '' || session.named === true || (shown.statuses[session.id] ?? '') !== '') && !isProbe(session))
  const childrenOf = new Map<string, string[]>()
  for (const { id, parent } of listed) if (parent !== '' && parent !== id) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), id])
  return { found, key, parents, listed, byId: new Map(listed.map((session) => [session.id, session])), childrenOf, base: new Map(found.map((session) => [session.id, session])) }
}

const agentStores = new WeakMap<Capture, Map<string, AgentStore>>()
const generations = new WeakMap<Agent, number>()

function storeOf(capture: Capture, view: string): AgentStore {
  const views = agentStores.get(capture) ?? new Map<string, AgentStore>()
  agentStores.set(capture, views)
  const store = views.get(view) ?? { shared: undefined, syncedAt: 0, built: new Map(), generation: 0, ids: new Set(), shape: undefined }
  views.set(view, store)
  return store
}

const isSameValue = (a: unknown, b: unknown): boolean => Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((each, at) => Object.is(each, b[at])))

const isSameAgent = (a: Agent, b: Agent): boolean => {
  const keys = Object.keys(b) as (keyof Agent)[]
  return Object.keys(a).length === keys.length && keys.every((key) => isSameValue(a[key], b[key]))
}

const PUT_AWAY: ReadonlySet<AgentState> = new Set(['archived', 'deleted', 'purged'])
const ROW_PROMPT = 200

export function rowsOf(agents: readonly Agent[], { limit, archived, parent }: { readonly limit: number; readonly archived: boolean; readonly parent: string | undefined }): readonly object[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const named = (id: string): { readonly id: string; readonly title: string; readonly machine: string } | null => {
    const known = byId.get(id)
    return id === '' ? null : { id, title: known?.title ?? '', machine: known === undefined ? '' : known.holder || known.machine }
  }
  return agents
    .filter((agent) => (archived || !PUT_AWAY.has(agent.state)) && (parent === undefined || agent.parent === parent))
    .slice(0, limit)
    .map(({ id, tool, title, firstPrompt, machine, holder, status, lastActivity, repo, cwd, state, parent: startedBy, source }) => ({
      id,
      tool,
      title,
      firstPrompt: firstPrompt.slice(0, ROW_PROMPT),
      machine,
      holder,
      status,
      lastActivity,
      repo,
      cwd,
      state,
      parent: named(startedBy),
      source: named(source),
    }))
}

export const isCopy = ({ instance = '' }: Pick<IndexedSession, 'instance'>): boolean => instance !== ''

export const isSameListing = (a: Listing, b: Listing): boolean => a.generation === b.generation && a.ids === b.ids

export const changesSince = (agents: readonly Agent[], listing: Listing, before: Listing): { readonly agents: Agent[]; readonly removed: string[] } => ({
  agents: agents.filter((agent) => (generations.get(agent) ?? Infinity) > before.generation),
  removed: listing.ids === before.ids ? [] : [...before.ids].filter((id) => !listing.ids.has(id)),
})

const NEW_SESSION = 'New session'

export const titleOfPrompt =(prompt: string): string => (prompt.split('\n')[0] ?? '').replace(/(?:~|\/)\S*\/([^/\s]+)/g, '$1').slice(0, 120)

export type Terminals = { readonly tabs: ReadonlyMap<string, string>; readonly runners: ReadonlyMap<string, string> }

export const NO_TERMINALS: Terminals = { tabs: new Map(), runners: new Map() }

export type ListRead = { readonly devices: ReadonlyMap<string, Protocol.Device>; readonly indexes: ReadonlyMap<string, readonly IndexedSession[]>; readonly shared: Shared; readonly windows: Windows; readonly holders: ReadonlyMap<string, string> }

export function parentsOf(sessions: readonly Pick<IndexedSession, 'id' | 'parent' | 'source' | 'instance'>[]): ReadonlyMap<string, string> {
  const started = new Map(sessions.map(({ id, parent }) => [id, parent]))
  const above = new Map(sessions.map(({ id, parent, instance = '' }) => [id, parent || instance]))
  const topOf = (id: string): string => {
    const seen = new Set([id])
    let top = id
    for (let next = above.get(top) ?? ''; next !== '' && !seen.has(next); next = above.get(top) ?? '') {
      seen.add(next)
      top = next
    }
    return top
  }
  return new Map(
    sessions.map(({ id, parent, source, instance = '' }) => {
      const asked = parent !== '' || source === '' || source === id || instance !== '' ? parent : (started.get(source) ?? '')
      const top = asked === '' ? '' : topOf(asked)
      return [id, top === id ? '' : top]
    }),
  )
}

export async function agentsOf(
  capture: Capture,
  shown: Shown = NOTHING_SHOWN,
  terminals: Terminals = NO_TERMINALS,
  shownAt: ReadonlyMap<string, number> = new Map(),
  known?: ListRead,
  now = Date.now(),
): Promise<Agents> {
  const devices = known?.devices ?? (await devicesOf(capture.relay))
  const [indexes, own, holders, shared, windows] = await Promise.all([
    known?.indexes ?? indexesOf(capture.relay, devices.keys()),
    ownIndex(capture),
    known?.holders ?? capture.holders.current(),
    known?.shared ?? capture.marks.shared(),
    known?.windows ?? capture.relay.read([windowsKeyOf(capture.device.id)]).then(([answer]) => windowsIn(answer)),
  ])
  const found = await listSessions(capture, { devices, indexes: new Map([...indexes, [capture.device.id, own]]), holders })
  const store = storeOf(capture, shown === NOTHING_SHOWN ? 'plain' : 'shown')
  const shapeKey = JSON.stringify([shown.parents, Object.keys(shown.statuses).filter((id) => (shown.statuses[id] ?? '') !== '')])
  const shape = store.shape?.found === found && store.shape.key === shapeKey ? store.shape : shapeOf(capture, found, shown, shapeKey)
  store.shape = shape
  const { parents, listed, byId, childrenOf, base } = shape
  const background = new Set(shown.background)
  const parentOf = (id: string): string => parents.get(id) ?? ''
  const familyOf = (id: string, seen: Set<string> = new Set()): IndexedSession[] => {
    const session = byId.get(id)
    if (session === undefined || seen.has(id)) return []
    seen.add(id)
    return [session, ...(childrenOf.get(id) ?? []).flatMap((child) => familyOf(child, seen))]
  }
  const statusOf = (id: string): Agent['status'] => shown.statuses[id] ?? ''
  const sinceOf = (id: string): string => (shown.since[id] === undefined ? '' : new Date(shown.since[id] ?? now).toISOString())
  const latest = (times: readonly string[]): string => times.reduce((most, each) => (each > most ? each : most), '')
  const metadataOf = (session: IndexedSession): Metadata => session.metadata
  const built = (session: ListedSession): Built => {
    const status = statusOf(session.id)
    const family = familyOf(session.id)
    const placed = stateOf(
      shared,
      {
        id: session.id,
        agent: session.instance || session.id,
        lastActivity: session.lastActivity,
        parent: parentOf(session.id),
        status,
        statusSince: sinceOf(session.id),
        turnStartedAt: latest(family.map(({ lastPromptAt }) => lastPromptAt)),
        askedAt: latest(family.filter(({ id }) => statusOf(id) === 'waiting').map(({ id }) => sinceOf(id) || new Date(now).toISOString())),
        isFamilyBusy: family.some(({ id }) => statusOf(id) === 'working' || statusOf(id) === 'waiting'),
        shownAt: shownAt.get(session.id) ?? 0,
      },
      now,
    )
    const agent: Agent = {
      ...session,
      title: session.title || titleOfPrompt(session.firstPrompt) || NEW_SESSION,
      terminal: terminals.tabs.get(session.id) ?? '',
      runner: terminals.runners.get(session.id) ?? '',
      status,
      activity: shown.activity[session.id] ?? '',
      statusSince: sinceOf(session.id),
      background: background.has(session.id),
      deleted: placed.state === 'deleted',
      state: placed.state,
      stateSince: placed.since,
      isAsking: placed.isAsking,
      snoozedUntil: placed.state === 'snoozed' ? (shared.snoozed[session.instance || session.id]?.until ?? '') : '',
      visitedAt: shared.visited[session.id] ?? '',
      parent: parentOf(session.id),
      source: session.source ?? '',
      pinned: shared.pinned[session.id] ?? '',
      metadata: metadataOf(session),
      tags: tagsOf(metadataOf(session)).filter((tag) => shared.tags[tag] !== undefined),
      stage: shared.staged[session.id] ?? '',
      rule: ruleOf(shared, { parent: parentOf(session.id), isHeadless: session.isHeadless, metadata: metadataOf(session), harness: 'claude-code' }),
    }
    return { agent, inputs: inputsOf(session), changesAt: placed.changesAt }
  }
  const inputsOf = (session: ListedSession): readonly unknown[] => [
    base.get(session.id), session.parent, parentOf(session.id), statusOf(session.id), shown.activity[session.id], shown.since[session.id], terminals.tabs.get(session.id), terminals.runners.get(session.id), background.has(session.id), shownAt.get(session.id),
  ]
  const isEveryStale = store.shared !== shared || now - store.syncedAt >= RESYNC_MS
  const stale = new Set<string>()
  const staleWithAncestors = (id: string): void => {
    for (let at = id; at !== '' && !stale.has(at); at = byId.get(at)?.parent ?? '') stale.add(at)
  }
  for (const session of listed) {
    const kept = store.built.get(session.id)
    const inputs = inputsOf(session)
    const isStale = isEveryStale || kept === undefined || (kept.changesAt !== '' && Date.parse(kept.changesAt) <= now) || kept.inputs.some((input, at) => !Object.is(input, inputs[at]))
    if (!isStale) continue
    staleWithAncestors(session.id)
    const before = kept?.inputs[1]
    if (typeof before === 'string' && before !== '') staleWithAncestors(before)
  }
  for (const [id, kept] of store.built) {
    if (byId.has(id)) continue
    store.built.delete(id)
    const before = kept.inputs[1]
    if (typeof before === 'string' && before !== '') staleWithAncestors(before)
  }
  for (const id of stale) {
    const session = byId.get(id)
    if (session === undefined) continue
    const next = built(session)
    const kept = store.built.get(id)
    if (kept !== undefined && isSameAgent(kept.agent, next.agent)) store.built.set(id, { ...next, agent: kept.agent })
    else {
      generations.set(next.agent, ++store.generation)
      store.built.set(id, next)
    }
  }
  if (isEveryStale) Object.assign(store, { shared, syncedAt: now })
  const ids = listed.flatMap((session) => (isCopy(session) ? [] : [session.id]))
  if (store.ids.size !== ids.length || ids.some((id) => !store.ids.has(id))) store.ids = new Set(ids)
  let changesAt = ''
  const agents = listed.map((session) => {
    const kept = store.built.get(session.id) as Built
    if (kept.changesAt !== '' && (changesAt === '' || kept.changesAt < changesAt)) changesAt = kept.changesAt
    return kept.agent
  })
  const listing: Listing = { generation: store.generation, ids: store.ids }
  return { agents, listing, changesAt, settleAfterDays: shared.settleAfterDays, purgeAfterDays: shared.purgeAfterDays, projectNames: shared.projectNames, projectOrder: shared.projectOrder, pinOrder: pinsInOrder(shared), lastMachine: shared.lastMachine, tags: shared.tags, stages: shared.stages, worktreeOrder: shared.worktreeOrder, preferences: shared.preferences, windows }
}

export class Replay {
  readonly files = new Map<string, { staged: string; size: number; segments: Segment[]; last: Written }>()
  readonly deleted = new Set<string>()
  readonly removed = new Map<string, { staged: string; size: number; segments: Segment[]; last: Written }>()
  readonly code = new Map<string, { header: RecordHeader; bytes: Uint8Array }>()
  readonly torn = new Map<string, RecordHeader>()
  private stagedCount = 0
  private pending = new Uint8Array()
  private current: { readonly header: RecordHeader; readonly file: string; left: number; position: number; readonly parts: Uint8Array[]; isTorn: boolean } | undefined
  private readonly bases = new Map<string, Promise<Uint8Array>>()
  private readonly deferred = new Map<string, Deferred[]>()
  private readonly into: string
  private readonly identify: (header: RecordHeader) => string
  private readonly download: (base: string) => Promise<Uint8Array>
  private readonly readChunk: ChunkReader

  constructor(into: string, identify: (header: RecordHeader) => string, download: (base: string) => Promise<Uint8Array>, readChunk: ChunkReader) {
    this.into = into
    this.identify = identify
    this.download = download
    this.readChunk = readChunk
  }

  async push(chunk: Uint8Array): Promise<void> {
    const data = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    let at = 0
    while (at < data.length) {
      if (this.current === undefined) {
        const newline = data.indexOf(10, at)
        if (newline < 0) break
        await this.start(JSON.parse(new TextDecoder().decode(data.subarray(at, newline))) as RecordHeader)
        at = newline + 1
        continue
      }
      const take = Math.min(this.current.left, data.length - at)
      await this.write(data.subarray(at, at + take))
      at += take
    }
    this.pending = data.slice(at)
  }

  private isCollected(header: RecordHeader): boolean {
    return header.path.endsWith('/') || header.base !== undefined || header.chunks !== undefined
  }

  private async start(header: RecordHeader): Promise<void> {
    const file = this.identify(header)
    this.current = { header, file, left: header.size, position: header.at, parts: [], isTorn: false }
    if (this.isCollected(header)) {
      if (header.size === 0) await this.finish()
      return
    }
    if (header.after === null) {
      const gone = this.files.get(file)
      if (gone !== undefined) this.removed.set(file, gone)
      this.files.delete(file)
      this.torn.delete(file)
      this.deleted.add(file)
      await this.finish()
      return
    }
    this.current.isTorn = this.tears(file, header)
    if (!this.current.isTorn) this.place(file, header, header.after, header.size)
    if (header.size === 0) await this.finish()
  }

  private tears(file: string, header: RecordHeader): boolean {
    const isTorn = header.at > (this.files.get(file)?.size ?? 0) || (header.at > 0 && this.torn.has(file))
    if (isTorn) this.torn.set(file, header)
    else this.torn.delete(file)
    return isTorn
  }

  private place(file: string, header: RecordHeader, after: Written['after'], size: number): string {
    this.deleted.delete(file)
    const replaced = this.removed.get(file)
    if (replaced !== undefined) {
      rmSync(replaced.staged, { force: true })
      this.deferred.delete(replaced.staged)
    }
    this.removed.delete(file)
    const last: Written = { ...header, after }
    const known = this.files.get(file) ?? { staged: join(this.into, String((this.stagedCount += 1))), size: 0, segments: [], last }
    const fd = openSync(known.staged, known.size === 0 && header.at === 0 ? 'w' : 'r+')
    ftruncateSync(fd, header.at)
    closeSync(fd)
    const kept = (this.deferred.get(known.staged) ?? []).flatMap((each) => (each.at < header.at ? [{ ...each, to: Math.min(each.to, header.at) }] : []))
    if (kept.length > 0) this.deferred.set(known.staged, kept)
    else this.deferred.delete(known.staged)
    const segments = known.segments.flatMap((segment) => (segment.offset >= header.at ? [] : [{ ...segment, size: Math.min(segment.size, header.at - segment.offset) }]))
    this.files.set(file, { staged: known.staged, size: header.at + size, segments: [...segments, { device: header.device, ...(header.checkout === undefined ? {} : { checkout: header.checkout }), path: header.path, offset: header.at, size }], last })
    return known.staged
  }

  private async write(bytes: Uint8Array): Promise<void> {
    const current = this.current
    if (current === undefined) return
    if (this.isCollected(current.header)) current.parts.push(bytes.slice())
    else if (!current.isTorn) {
      const fd = openSync(this.files.get(current.file)?.staged ?? '', 'r+')
      writeSync(fd, bytes, 0, bytes.length, current.position)
      closeSync(fd)
    }
    current.position += bytes.length
    current.left -= bytes.length
    if (current.left === 0) await this.finish()
  }

  private async finish(): Promise<void> {
    const current = this.current
    this.current = undefined
    if (current === undefined) return
    const { header, file, parts } = current
    if (header.path.endsWith('/')) {
      this.code.delete(file)
      this.code.set(file, { header, bytes: Buffer.concat(parts) })
    } else if (!this.isCollected(header) || header.after === null || this.tears(file, header)) {
      return
    } else if (header.base !== undefined) {
      const name = header.base
      const base = this.bases.get(name) ?? this.download(name)
      this.bases.set(name, base)
      const bytes = await decompressDelta(Buffer.concat(parts), await base)
      const fd = openSync(this.place(file, header, header.after, bytes.length), 'r+')
      writeSync(fd, bytes, 0, bytes.length, header.at)
      closeSync(fd)
    } else if (header.chunks !== undefined && header.fork === undefined) {
      const size = header.chunks.reduce((total, [, each]) => total + each, 0)
      const staged = this.place(file, header, header.after, size)
      this.deferred.set(staged, [...(this.deferred.get(staged) ?? []), { at: header.at, to: header.at + size, chunks: header.chunks }])
    } else if (header.chunks !== undefined) {
      const derived = await bytesOfChunks(this.readChunk, header)
      const fd = openSync(this.place(file, header, header.after, derived.length), 'r+')
      writeSync(fd, derived, 0, derived.length, header.at)
      closeSync(fd)
    }
  }

  async fill(staged: string): Promise<void> {
    const deferred = this.deferred.get(staged) ?? []
    this.deferred.delete(staged)
    if (deferred.length === 0) return
    const fd = openSync(staged, 'r+')
    try {
      for (const { at, to, chunks } of deferred) {
        let position = at
        const needed = chunks.filter(([, size]) => {
          const starts = position
          position += size
          return starts < to
        })
        position = at
        for await (const bytes of chunksIn(this.readChunk, needed)) {
          const kept = bytes.subarray(0, Math.max(0, to - position))
          writeSync(fd, kept, 0, kept.length, position)
          position += bytes.length
        }
      }
    } finally {
      closeSync(fd)
    }
  }

  async fillAll(isLater: (path: string) => boolean = () => false): Promise<void> {
    for (const [path, { staged }] of [...this.files, ...this.removed]) if (!isLater(path)) await this.fill(staged)
  }

  close(): void {
    if (this.current !== undefined || this.pending.length > 0) throw new Error(`The journal ends inside a record of ${this.current?.header.path ?? 'a header'}.`)
  }
}

export async function downloadJournal(relay: Relay, session: string, into: string, identify: (header: RecordHeader) => string, bases = join(into, 'bases'), isLater: (path: string) => boolean = () => false): Promise<Replayed> {
  return await replayJournal(relay, session, await journalIn(relay, session), into, identify, bases, isLater)
}

async function replayJournal(relay: Relay, session: string, { frames, sealedEnd, origin }: JournalRead, into: string, identify: (header: RecordHeader) => string, bases: string, isLater: (path: string) => boolean): Promise<Replayed> {
  if (frames[0]?.start !== origin) throw new Error(`The bucket holds no journal of ${session} from byte ${origin}.`)
  mkdirSync(into, { recursive: true })
  const replay = new Replay(into, identify, (base) => downloadBase(relay, bases, base), chunkReader(relay, session))
  let end = origin
  for await (const { bytes, end: reached } of chainOf(relay, frames, origin)) {
    await replay.push(bytes)
    end = reached
  }
  replay.close()
  await replay.fillAll(isLater)
  const fill = async (path: string): Promise<void> => {
    const file = replay.files.get(path) ?? replay.removed.get(path)
    if (file !== undefined) await replay.fill(file.staged)
  }
  const torn = [...replay.torn.values()].map(({ path }) => path)
  if (torn.length > 0) throw new Error(`The journal of ${session} lost the start of ${torn.join(', ')}, so anyhost restores none of it. The machine that wrote it uploads it again from its start once it runs anyhost 0.11.17.`)
  const isDeleted = [...replay.deleted].some((path) => path.endsWith(`${session}.jsonl`) && !path.includes('/subagents/') && !replay.files.has(`${path}.zst`))
  if (!isDeleted) return { files: replay.files, deleted: replay.deleted, code: replay.code, end, sealedEnd, fill, isFromBackup: false }
  return { files: new Map([...replay.files, ...replay.removed]), deleted: new Set(), code: replay.code, end, sealedEnd, fill, isFromBackup: false }
}

export async function backupMarkIn(relay: Relay, key: string): Promise<BackupMark> {
  const got = await relay.runOne({ op: 'get', key })
  if (got.status !== 200) throw new Error(`${key} left the bucket while anyhost read it.`)
  return JSON.parse(new TextDecoder().decode(got.bytes)) as BackupMark
}

export async function manifestsFrom(capture: Pick<Capture, 'backup'>, device: string, manifests: readonly string[], into: string): Promise<Manifest[]> {
  const missing = await capture.backup().restorePaths('sessions', device, into, manifests)
  if (missing.length > 0) throw new Error(`No snapshot of the machine ${device} holds ${missing.join(', ')}.`)
  return await Promise.all(manifests.map(async (path) => (await Bun.file(join(into, path)).json()) as Manifest))
}

export async function downloadSession(capture: Pick<Capture, 'relay' | 'backup'>, session: string, into: string, identify: (header: RecordHeader) => string, rootsOf: (device: string) => Protocol.Device['roots'], bases = join(into, 'bases'), isLater: (path: string) => boolean = () => false): Promise<Replayed> {
  const { relay } = capture
  const journal = await journalIn(relay, session)
  if (journal.backup === undefined) return await replayJournal(relay, session, journal, into, identify, bases, isLater)
  const { device, manifest: path, files: marked } = await backupMarkIn(relay, journal.backup)
  const restored = join(into, 'backup')
  const keptIn = keptOfManifest(path)
  const isNeeded = (each: string): boolean => each === path || each.endsWith(`/${session}.jsonl`) || dirname(each) === dirname(codeIn(keptIn, 'any'))
  const unread = await capture.backup().restorePaths('sessions', device, restored, [path, ...marked], isNeeded)
  if (unread.includes(path)) throw new Error(`No snapshot of the machine ${device} holds ${path}.`)
  const manifest = (await Bun.file(join(restored, path)).json()) as Manifest
  const { files: paths, code: kept } = manifest
  const codePaths = codePathsOf(path, manifest)
  const tried = new Set(marked)
  const added = [...paths, ...codePaths].filter((each) => !tried.has(each))
  const missing = [...unread, ...(added.length === 0 ? [] : await capture.backup().restorePaths('sessions', device, restored, added, isNeeded))]
  const lost = missing.filter((each) => each.endsWith(`/${session}.jsonl`) || codePaths.includes(each))
  if (lost.length > 0) throw new Error(`No snapshot of the machine ${device} holds ${lost.join(', ')}, so anyhost restores none of ${session}.`)
  const files = new Map<string, ReplayedFile>()
  const place = async (header: Pick<RecordHeader, 'path' | 'device' | 'checkout'>, staged: string): Promise<void> => {
    const { size } = Bun.file(staged)
    const hasher = new Bun.CryptoHasher('sha256')
    for await (const piece of Bun.file(staged).stream()) hasher.update(piece)
    const last = { ...header, at: 0, size, after: { size, sha256: hasher.digest('hex') } }
    files.set(identify(last), { staged, size, segments: [{ ...header, offset: 0, size }], last })
  }
  const lines = linesFiles(rootsOf(device))
  for (const file of paths) {
    const staged = join(restored, file)
    if (missing.includes(file)) continue
    const shared = lines.get(file)
    if (shared !== undefined) await Bun.write(staged, await linesOf(staged, shared.lines, session))
    else if (file.endsWith('.jsonl')) await cutToLines(staged)
    await place({ path: file, device }, staged)
  }
  const code = new Map<string, { readonly header: RecordHeader; readonly bytes: Uint8Array }>()
  if (kept !== undefined) {
    const writer = { device: kept.device, ...(kept.checkout === undefined ? {} : { checkout: kept.checkout }) }
    for (const hash of kept.parts) await place({ ...writer, path: partPath(session, hash) }, join(restored, codeIn(keptIn, hash)))
    const bytes = await Bun.file(join(restored, codeIn(keptIn, kept.record))).bytes()
    const header = { ...writer, path: `${kept.folder}/`, at: 0, size: bytes.length, after: { size: bytes.length, sha256: kept.record } }
    code.set(identify(header), { header, bytes })
  }
  const { end, sealedEnd } = await chainEndIn(relay, session, Promise.resolve(journal))
  return { files, deleted: new Set(), code, end, sealedEnd, fill: async () => undefined, isFromBackup: true }
}

async function cutToLines(path: string): Promise<void> {
  const file = Bun.file(path)
  for (let to = file.size; to > 0; to -= CUT_READ_BYTES) {
    const from = Math.max(0, to - CUT_READ_BYTES)
    const newline = (await file.slice(from, to).bytes()).lastIndexOf(10)
    if (newline < 0) continue
    if (from + newline + 1 < file.size) truncateSync(path, from + newline + 1)
    return
  }
}
