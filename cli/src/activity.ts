import type { AgentStatus } from '../../relay/protocol.ts'
import type { Running } from './device.ts'

export const WAIT_HOLD_MS = Number(process.env['ANYHOST_WAIT_HOLD_MS'] ?? 10_000)

export type Shown = {
  readonly statuses: Readonly<Record<string, AgentStatus>>
  readonly since: Readonly<Record<string, number>>
  readonly background: readonly string[]
  readonly parents: Readonly<Record<string, string>>
  readonly activity: Readonly<Record<string, string>>
}

export const NOTHING_SHOWN: Shown = { statuses: {}, since: {}, background: [], parents: {}, activity: {} }

export const shownFrom = ({ statuses, since = {}, background = [], parents = {}, activity = {} }: Pick<Shown, 'statuses'> & Partial<Shown>): Shown => ({ statuses: { ...statuses }, since: { ...since }, background: [...background], parents: { ...parents }, activity: { ...activity } })

export const shownTogether = (all: readonly Shown[]): Shown => ({
  statuses: Object.assign({}, ...all.map(({ statuses }) => statuses)) as Shown['statuses'],
  since: Object.assign({}, ...all.map(({ since }) => since)) as Shown['since'],
  background: all.flatMap(({ background }) => background),
  parents: Object.assign({}, ...all.map(({ parents }) => parents)) as Shown['parents'],
  activity: Object.assign({}, ...all.map(({ activity }) => activity)) as Shown['activity'],
})

const sinceOf = ({ process }: Running): number => Date.parse(process.statusSince ?? process.startedAt)

const isBackground = ({ process }: Running): boolean => process.status === 'ready' && process.hasBackgroundWork

export function statusOf(running: Running, now = Date.now()): AgentStatus {
  const { status } = running.process
  if (status === 'waiting') return now - sinceOf(running) < WAIT_HOLD_MS ? 'working' : 'waiting'
  return status === 'running' || status === 'starting' ? 'working' : 'idle'
}

export function shownOf(running: readonly Running[], before: Shown = NOTHING_SHOWN, now = Date.now()): Shown {
  const statuses = Object.fromEntries(running.map((each) => [each.id, statusOf(each, now)]))
  return {
    statuses,
    since: Object.fromEntries(running.map((each) => [each.id, before.statuses[each.id] === statuses[each.id] ? (before.since[each.id] ?? sinceOf(each)) : sinceOf(each)])),
    background: running.filter(isBackground).map(({ id }) => id),
    parents: Object.fromEntries(running.flatMap(({ id, parent }) => (parent === undefined || parent === '' ? [] : [[id, parent]]))),
    activity: Object.fromEntries(running.flatMap(({ id, activity }) => (activity === undefined || activity === '' || statuses[id] !== 'working' ? [] : [[id, activity]]))),
  }
}
