import type { AgentStatus } from '../../relay/protocol.ts'
import type { Running } from './device.ts'

export const WAIT_HOLD_MS = Number(process.env['ANYHOST_WAIT_HOLD_MS'] ?? 10_000)

export type Shown = { readonly statuses: Readonly<Record<string, AgentStatus>>; readonly since: Readonly<Record<string, number>>; readonly background: readonly string[] }

export const NOTHING_SHOWN: Shown = { statuses: {}, since: {}, background: [] }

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
  }
}
