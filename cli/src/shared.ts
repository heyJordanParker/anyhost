import { labelProblem } from '@cmodjs/core/records.js'
import type { AgentStatus } from '../../relay/protocol.ts'
import type { IndexedSession } from './capture.ts'
import type { Read, Relay } from './relay.ts'

export type Shared = {
  readonly archived: Readonly<Record<string, { readonly archived: boolean; readonly at: string }>>
  readonly settled: Readonly<Record<string, { readonly settled: boolean; readonly at: string }>>
  readonly snoozed: Readonly<Record<string, { readonly until: string; readonly at: string }>>
  readonly deleted: Readonly<Record<string, { readonly deleted: boolean; readonly at: string }>>
  readonly purgeAsked: Readonly<Record<string, string>>
  readonly purged: Readonly<Record<string, string>>
  readonly settleAfterDays: number | null
  readonly purgeAfterDays: number | null
  readonly projectNames: Readonly<Record<string, string>>
  readonly projectOrder: readonly string[]
  readonly visited: Readonly<Record<string, string>>
  readonly lastMachine: string
  readonly reach: Readonly<Record<string, string>>
  readonly parents: Readonly<Record<string, string>>
  readonly pinned: Readonly<Record<string, string>>
  readonly pinOrder: readonly string[]
  readonly tags: Readonly<Record<string, Tag>>
  readonly codexLabels: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly stages: readonly Stage[]
  readonly staged: Readonly<Record<string, string>>
  readonly worktreeOrder: Readonly<Record<string, readonly Worktree[]>>
  readonly preferences: Readonly<Record<string, unknown>>
  readonly rules: readonly Rule[]
}

export type Rule = {
  readonly name: string
  readonly match: { readonly labels?: Readonly<Record<string, string>>; readonly hasParent?: boolean; readonly isHeadless?: boolean; readonly harness?: string }
  readonly list: 'inbox' | 'background' | 'hidden'
  readonly open: 'tab' | 'peek'
  readonly notify: boolean
}
export type RuleFacts = { readonly parent: string; readonly isHeadless: boolean; readonly labels: Readonly<Record<string, string>>; readonly harness: string }

export const DEFAULT_RULES: readonly Rule[] = [
  { name: 'Background', match: { isHeadless: true }, list: 'background', open: 'peek', notify: false },
  { name: 'Agents', match: {}, list: 'inbox', open: 'tab', notify: true },
]

const matches = ({ match }: Rule, facts: RuleFacts): boolean =>
  Object.entries(match.labels ?? {}).every(([key, value]) => facts.labels[key] === value) &&
  (match.hasParent === undefined || match.hasParent === (facts.parent !== '')) &&
  (match.isHeadless === undefined || match.isHeadless === facts.isHeadless) &&
  (match.harness === undefined || match.harness === facts.harness)

export const ruleOf = (shared: Shared, facts: RuleFacts): Rule => [...shared.rules, ...DEFAULT_RULES].find((rule) => matches(rule, facts)) ?? (DEFAULT_RULES.at(-1) as Rule)

export type Worktree = { readonly machine: string; readonly folder: string }
export type Window = { readonly layout?: Readonly<Record<string, unknown>>; readonly zoomed?: string | null }
export type Windows = Readonly<Record<string, Window>>

export type Tag = { readonly name: string; readonly color: string }
export type Stage = { readonly id: string; readonly name: string }
export type Organize =
  | { readonly op: 'defineTag'; readonly id: string; readonly name: string; readonly color: string }
  | { readonly op: 'dropTag'; readonly id: string }
  | { readonly op: 'labelSession'; readonly session: string; readonly labels: Readonly<Record<string, string | null>> }
  | { readonly op: 'defineStages'; readonly stages: readonly Stage[] }
  | { readonly op: 'defineRules'; readonly rules: readonly Rule[] }
  | { readonly op: 'stageSession'; readonly session: string; readonly stage: string }
  | { readonly op: 'parentSession'; readonly session: string; readonly parent: string; readonly source?: string }
  | { readonly op: 'moveProjects'; readonly projects: readonly string[]; readonly before: string | null }
  | { readonly op: 'movePins'; readonly sessions: readonly string[]; readonly before: string | null }
  | { readonly op: 'moveWorktrees'; readonly project: string; readonly worktrees: readonly Worktree[]; readonly before: Worktree | null }
  | { readonly op: 'prefer'; readonly key: string; readonly entry?: string; readonly value: unknown }
  | { readonly op: 'window'; readonly id: string; readonly fields: Window | null }

export const SHARED_KEY = 'shared.json'
export const windowsKeyOf = (device: string): string => `windows/${device}.json`
const DAY_MS = 86_400_000
const SUBAGENT_SETTLE_MS = 3_600_000
export const SETTLE_MOST_DAYS = 90
export const PURGE_AFTER_DAYS = [7, 30, 90]
const EMPTY: Shared = { archived: {}, settled: {}, snoozed: {}, deleted: {}, purgeAsked: {}, purged: {}, settleAfterDays: 7, purgeAfterDays: 30, projectNames: {}, projectOrder: [], visited: {}, lastMachine: '', reach: {}, parents: {}, pinned: {}, pinOrder: [], tags: {}, codexLabels: {}, stages: [], staged: {}, worktreeOrder: {}, preferences: {}, rules: [] }

const decodedOnce = new WeakMap<Read, Shared>()
const LISTED_PREFERENCES = ['shelves', 'unfolded', 'closed']

const withEntries = (preferences: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(preferences).map(([key, value]) => [key, LISTED_PREFERENCES.includes(key) && Array.isArray(value) ? Object.fromEntries(value.map((entry, at) => [String(entry), key === 'closed' ? value.length - at : true])) : value]))


export function sharedIn(answer: Read | undefined): Shared {
  if (answer === undefined || answer.status === 404) return EMPTY
  const kept = decodedOnce.get(answer)
  if (kept !== undefined) return kept
  const stored = without(JSON.parse(new TextDecoder().decode(answer.bytes)) as Record<string, unknown>, 'archiveAfterDays') as Partial<Shared>
  const shared = { ...EMPTY, ...stored, preferences: withEntries(stored.preferences ?? {}) }
  decodedOnce.set(answer, shared)
  return shared
}

export const windowsIn = (answer: Read | undefined): Windows => (answer === undefined || answer.status === 404 ? {} : (JSON.parse(new TextDecoder().decode(answer.bytes)) as Windows))

export const sharedOf = async (relay: Relay): Promise<Shared> => sharedIn((await relay.read([SHARED_KEY]))[0])

export async function updateObject<T>(relay: Relay, key: string, decode: (answer: Read | undefined) => T, change: (value: T) => T): Promise<T> {
  for (;;) {
    const [answer] = await relay.read([key])
    const was = decode(answer)
    const changed = change(was)
    if (JSON.stringify(changed) === JSON.stringify(was)) return changed
    const put = await relay.runOne({ op: 'put', key, bytes: new TextEncoder().encode(JSON.stringify(changed)), if: answer !== undefined && 'etag' in answer ? { match: answer.etag } : { none: '*' } })
    if (put.status === 200) return changed
  }
}

export const updateShared = (relay: Relay, change: (shared: Shared) => Shared): Promise<Shared> => updateObject(relay, SHARED_KEY, sharedIn, change)

export type AgentState = 'working' | 'inbox' | 'snoozed' | 'settled' | 'archived' | 'deleted' | 'purged'
export type AgentFacts = Pick<IndexedSession, 'id' | 'lastActivity'> & {
  readonly status: AgentStatus | ''
  readonly statusSince: string
  readonly turnStartedAt: string
  readonly askedAt: string
  readonly isFamilyBusy: boolean
  readonly shownAt: number
}
export type Placed = { readonly state: AgentState; readonly since: string; readonly isAsking: boolean; readonly changesAt: string }

export const LEFT_SCREEN_MS = Number(process.env['ANYHOST_LEFT_SCREEN_MS'] ?? 5 * 60_000)
const iso = (ms: number): string => new Date(ms).toISOString()

export function stateOf(shared: Shared, agent: AgentFacts, now = Date.now()): Placed {
  const { archived, settled, snoozed, deleted } = { archived: shared.archived[agent.id], settled: shared.settled[agent.id], snoozed: shared.snoozed[agent.id], deleted: shared.deleted[agent.id] }
  const purgedAt = shared.purged[agent.id] ?? shared.purgeAsked[agent.id]
  if (purgedAt !== undefined) return { state: 'purged', since: purgedAt, isAsking: false, changesAt: '' }
  if (deleted?.deleted === true) return { state: 'deleted', since: deleted.at, isAsking: false, changesAt: '' }
  const marks: { readonly state: AgentState; readonly at: string }[] = [
    ...(deleted === undefined ? [] : [{ state: 'inbox' as const, at: deleted.at }]),
    ...(archived === undefined ? [] : [{ state: archived.archived ? ('archived' as const) : ('inbox' as const), at: archived.at }]),
    ...(settled === undefined ? [] : [{ state: settled.settled ? ('settled' as const) : ('inbox' as const), at: settled.at }]),
    ...(snoozed === undefined ? [] : [{ state: 'snoozed' as const, at: snoozed.at }]),
    ...(snoozed === undefined || Date.parse(snoozed.until) > now ? [] : [{ state: 'inbox' as const, at: iso(Math.max(Date.parse(snoozed.until), Date.parse(snoozed.at))) }]),
  ]
  const turnAt = agent.turnStartedAt > agent.askedAt ? agent.turnStartedAt : agent.askedAt
  const mark = marks.filter(({ at }) => at >= turnAt).reduce<(typeof marks)[number] | undefined>((most, each) => (most === undefined || each.at >= most.at ? each : most), undefined)
  if (mark !== undefined && mark.state !== 'inbox') return { state: mark.state, since: mark.at, isAsking: false, changesAt: mark.state === 'snoozed' ? (snoozed?.until ?? '') : '' }
  if (agent.status === 'working') return { state: 'working', since: agent.statusSince || agent.turnStartedAt || agent.lastActivity, isAsking: false, changesAt: '' }
  const isAsking = agent.askedAt !== ''
  const returned = [mark?.at ?? '', isAsking ? agent.askedAt : agent.statusSince || agent.lastActivity].reduce((most, each) => (each > most ? each : most))
  const parent = shared.parents[agent.id] ?? ''
  const settleAfter = parent !== '' && parent !== agent.id ? SUBAGENT_SETTLE_MS : shared.settleAfterDays === null ? null : shared.settleAfterDays * DAY_MS
  if (settleAfter === null || agent.isFamilyBusy || shared.pinned[agent.id] !== undefined) return { state: 'inbox', since: returned, isAsking, changesAt: '' }
  const settlesAt = Math.max(Date.parse(returned) + settleAfter, agent.shownAt + LEFT_SCREEN_MS)
  if (settlesAt <= now) return { state: 'settled', since: iso(settlesAt), isAsking: false, changesAt: '' }
  return { state: 'inbox', since: returned, isAsking, changesAt: iso(settlesAt) }
}

const markedNow = (): string => new Date().toISOString()

export const archive = (relay: Relay, session: string, archived: boolean): Promise<Shared> =>
  updateShared(relay, (shared) => ({ ...shared, archived: { ...shared.archived, [session]: { archived, at: markedNow() } } }))

export const markDeleted = (relay: Relay, session: string, deleted: boolean): Promise<Shared> =>
  updateShared(relay, (shared) => ({ ...shared, deleted: { ...shared.deleted, [session]: { deleted, at: markedNow() } }, ...(deleted ? unpinned(shared, session) : {}) }))

export const askPurge = (relay: Relay, session: string): Promise<Shared> =>
  updateShared(relay, (shared) => (shared.purgeAsked[session] !== undefined || shared.purged[session] !== undefined ? shared : { ...shared, purgeAsked: { ...shared.purgeAsked, [session]: markedNow() } }))

export const settle = (relay: Relay, session: string, settled: boolean): Promise<Shared> =>
  updateShared(relay, (shared) => ({
    ...shared,
    settled: { ...shared.settled, [session]: { settled, at: markedNow() } },
    ...(settled ? unpinned(shared, session) : {}),
    snoozed: settled ? without(shared.snoozed, session) : shared.snoozed,
  }))

export const snooze = (relay: Relay, session: string, until: string | null): Promise<Shared> =>
  updateShared(relay, (shared) => ({ ...shared, snoozed: until === null ? without(shared.snoozed, session) : { ...shared.snoozed, [session]: { until, at: markedNow() } } }))

export function nameProject(relay: Relay, project: string, name: string | null): Promise<Shared> {
  if (name !== null && name.trim() === '') throw new Error('A project name needs a letter. Drop the custom name with null instead.')
  return updateShared(relay, (shared) => ({ ...shared, projectNames: name === null ? without(shared.projectNames, project) : { ...shared.projectNames, [project]: name.trim() } }))
}

export const visit = (relay: Relay, session: string, at: string): Promise<Shared> => updateShared(relay, (shared) => ({ ...shared, visited: { ...shared.visited, [session]: at } }))

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([each]) => each !== key))
const unpinned = (shared: Shared, session: string): Pick<Shared, 'pinned' | 'pinOrder'> => ({ pinned: without(shared.pinned, session), pinOrder: shared.pinOrder.filter((each) => each !== session) })
const worktreeKey = ({ machine, folder }: Worktree): string => `${machine}\0${folder}`

const topOf = (parents: Readonly<Record<string, string>>, session: string): string => {
  const seen = new Set<string>()
  let top = session
  for (let above = parents[top] ?? ''; above !== '' && !seen.has(above); above = parents[top] ?? '') {
    seen.add(top)
    top = above
  }
  return top
}

export function parented(parents: Readonly<Record<string, string>>, { session, parent, source = '' }: Omit<Extract<Organize, { op: 'parentSession' }>, 'op'>): Record<string, string> {
  const rest = without(parents, session)
  const asked = parent === '' ? '' : source === '' || source === session ? parent : (rest[source] ?? '')
  const top = asked === '' ? '' : topOf(rest, asked)
  if (top === '' || top === session) return rest
  return { ...Object.fromEntries(Object.entries(rest).map(([child, above]) => [child, above === session ? top : above])), [session]: top }
}

const PARENTS_BACKUP_KEY = 'shared.before-parents.json'
export type ParentMove = { readonly session: string; readonly from: string; readonly to: string }

export const flattenedParents = (parents: Readonly<Record<string, string>>, sourceOf: (session: string) => string): Record<string, string> =>
  Object.keys(parents).reduce<Record<string, string>>((each, session) => parented(each, { session, parent: each[session] ?? '', source: sourceOf(session) }), { ...parents })

export async function flattenParentsOnce(relay: Relay, sources: () => Promise<ReadonlyMap<string, string>>): Promise<readonly ParentMove[]> {
  const [backup, current] = await relay.read([PARENTS_BACKUP_KEY, SHARED_KEY])
  if (backup !== undefined && backup.status !== 404) return []
  const saved = await relay.runOne({ op: 'put', key: PARENTS_BACKUP_KEY, bytes: current !== undefined && 'bytes' in current ? current.bytes : new TextEncoder().encode(JSON.stringify(sharedIn(current))), if: { none: '*' } })
  if (saved.status !== 200) return []
  const sourceOf = await sources()
  let moves: readonly ParentMove[] = []
  await updateShared(relay, (shared) => {
    const parents = flattenedParents(shared.parents, (session) => sourceOf.get(session) ?? '')
    moves = Object.entries(shared.parents).flatMap(([session, from]) => (parents[session] === from ? [] : [{ session, from, to: parents[session] ?? '' }]))
    return { ...shared, parents }
  })
  return moves
}

function moved<T>(list: readonly T[], items: readonly T[], before: T | null, keyOf: (item: T) => string = String): T[] {
  const keys = new Set(items.map(keyOf))
  if (keys.size !== items.length) throw new Error('A move names each item once.')
  const rest = list.filter((item) => !keys.has(keyOf(item)))
  const at = before === null ? -1 : rest.findIndex((item) => keyOf(item) === keyOf(before))
  const place = at < 0 ? rest.length : at
  return [...rest.slice(0, place), ...items, ...rest.slice(place)]
}

const preferred = (preferences: Readonly<Record<string, unknown>>, key: string, entry: string | undefined, value: unknown): Record<string, unknown> => {
  if (entry === undefined) return value === null ? without(preferences, key) : { ...preferences, [key]: value }
  const was = preferences[key]
  const entries = typeof was === 'object' && was !== null && !Array.isArray(was) ? (was as Record<string, unknown>) : {}
  const next = value === null ? without(entries, entry) : { ...entries, [entry]: value }
  return Object.keys(next).length === 0 ? without(preferences, key) : { ...preferences, [key]: next }
}

export function checkLabels(labels: Readonly<Record<string, string | null>>): void {
  const problem = Object.entries(labels).map(([key, value]) => labelProblem(key, value)).find((found) => found !== undefined)
  if (problem !== undefined) throw new Error(`anyhost labels nothing, as ${problem}`)
}

function organized(shared: Shared, change: Exclude<Organize, { op: 'window' }>): Shared {
  switch (change.op) {
    case 'defineTag': {
      if (change.name.trim() === '') throw new Error('A tag needs a name.')
      const problem = labelProblem(change.id, '')
      if (problem !== undefined) throw new Error(`A tag is a label, and ${problem}`)
      return { ...shared, tags: { ...shared.tags, [change.id]: { name: change.name.trim(), color: change.color } } }
    }
    case 'dropTag':
      return { ...shared, tags: without(shared.tags, change.id) }
    case 'labelSession': {
      checkLabels(change.labels)
      const labels = Object.entries(change.labels).reduce<Record<string, string>>((each, [key, value]) => (value === null ? without(each, key) : { ...each, [key]: value }), { ...shared.codexLabels[change.session] })
      return { ...shared, codexLabels: Object.keys(labels).length === 0 ? without(shared.codexLabels, change.session) : { ...shared.codexLabels, [change.session]: labels } }
    }
    case 'defineStages': {
      const kept = new Set(change.stages.map(({ id }) => id))
      if (kept.size !== change.stages.length || change.stages.some(({ name }) => name.trim() === '')) throw new Error('Each stage needs a name and an id of its own.')
      return { ...shared, stages: change.stages.map(({ id, name }) => ({ id, name: name.trim() })), staged: Object.fromEntries(Object.entries(shared.staged).filter(([, stage]) => kept.has(stage))) }
    }
    case 'defineRules': {
      const names = new Set(change.rules.map(({ name }) => name))
      if (names.size !== change.rules.length || change.rules.some(({ name }) => name.trim() === '')) throw new Error('Each rule needs a name of its own.')
      if (change.rules.some(({ list, open }) => !['inbox', 'background', 'hidden'].includes(list) || !['tab', 'peek'].includes(open))) throw new Error('A rule lists a session in inbox, background or hidden, and opens it as a tab or a peek.')
      return { ...shared, rules: change.rules }
    }
    case 'stageSession':
      if (change.stage !== '' && !shared.stages.some(({ id }) => id === change.stage)) throw new Error(`No stage has the id ${change.stage}.`)
      return { ...shared, staged: change.stage === '' ? without(shared.staged, change.session) : { ...shared.staged, [change.session]: change.stage } }
    case 'parentSession':
      return { ...shared, parents: parented(shared.parents, change) }
    case 'moveProjects':
      return { ...shared, projectOrder: moved(shared.projectOrder, change.projects, change.before) }
    case 'movePins':
      return { ...shared, pinOrder: moved(shared.pinOrder, change.sessions, change.before) }
    case 'moveWorktrees':
      return { ...shared, worktreeOrder: { ...shared.worktreeOrder, [change.project]: moved(shared.worktreeOrder[change.project] ?? [], change.worktrees, change.before, worktreeKey) } }
    case 'prefer':
      return { ...shared, preferences: preferred(shared.preferences, change.key, change.entry, change.value) }
  }
}

const windowed = (windows: Windows, change: Extract<Organize, { op: 'window' }>): Windows =>
  change.fields === null ? without(windows, change.id) : { ...windows, [change.id]: { ...windows[change.id], ...change.fields } }

export async function organize(relay: Relay, device: string, changes: readonly Organize[]): Promise<void> {
  const windowChanges = changes.filter((change): change is Extract<Organize, { op: 'window' }> => change.op === 'window')
  const sharedChanges = changes.filter((change): change is Exclude<Organize, { op: 'window' }> => change.op !== 'window')
  if (sharedChanges.length > 0) await updateShared(relay, (shared) => sharedChanges.reduce(organized, shared))
  if (windowChanges.length > 0) await updateObject(relay, windowsKeyOf(device), windowsIn, (windows) => windowChanges.reduce(windowed, windows))
}

const windowOf = ({ layout, zoomed }: Window): Window => ({ ...(layout === undefined ? {} : { layout }), ...(zoomed === undefined ? {} : { zoomed }) })

export async function tidyWindows(relay: Relay, device: string): Promise<void> {
  const keys = [`tabOrder@${device}`, `tabLayouts@${device}`, `windows@${device}`]
  const [{ preferences }, [answer]] = await Promise.all([sharedOf(relay), relay.read([windowsKeyOf(device)])])
  const isMoved = !keys.some((key) => key in preferences)
  if (isMoved && Object.values(windowsIn(answer)).every((window) => Object.keys(window).length === Object.keys(windowOf(window)).length)) return
  const layouts = (preferences[`windows@${device}`] ?? {}) as Record<string, Record<string, unknown>>
  const moved = Object.fromEntries(Object.entries(layouts).map(([id, { zoomed = null, ...layout }]): [string, Window] => [id, { layout, zoomed: zoomed as string | null }]))
  await updateObject(relay, windowsKeyOf(device), windowsIn, (windows) => Object.fromEntries(Object.entries({ ...moved, ...windows }).map(([id, window]): [string, Window] => [id, windowOf(window)]).filter(([, window]) => Object.keys(window).length > 0)))
  if (!isMoved) await updateShared(relay, (shared) => ({ ...shared, preferences: Object.fromEntries(Object.entries(shared.preferences).filter(([key]) => !keys.includes(key))) }))
}

export const pin = (relay: Relay, session: string, pinned: boolean): Promise<Shared> =>
  updateShared(relay, (shared) =>
    pinned
      ? { ...shared, pinned: { ...shared.pinned, [session]: shared.pinned[session] ?? markedNow() }, settled: { ...shared.settled, [session]: { settled: false, at: markedNow() } }, snoozed: without(shared.snoozed, session) }
      : { ...shared, ...unpinned(shared, session) },
  )
