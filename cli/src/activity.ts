import { stat } from 'node:fs/promises'
import type { AgentStatus, HookEvent } from '../../relay/protocol.ts'
import { statusOfRecord, type RunningSession } from './claude.ts'
import { lastTurnOf, type Turn } from './transcript.ts'

const HEARD: Partial<Record<HookEvent, AgentStatus>> = { turnStart: 'working', asked: 'waiting', turnEnd: 'idle' }
const OPENS: Partial<Record<HookEvent, boolean>> = { turnStart: true, turnEnd: false, ended: false, quit: false, interrupted: false }
const RECORD_DECIDES = new Set<HookEvent>(['started', 'ended', 'quit', 'interrupted'])
const BACKGROUND = new Set(['busy', 'shell'])
const OUT_OF_TURN = new Set(['idle', 'shell'])
export const WAIT_HOLD_MS = Number(process.env['ANYHOST_WAIT_HOLD_MS'] ?? 10_000)

type Heard = { readonly status: AgentStatus; readonly at: number }
export type Shown = { readonly statuses: Readonly<Record<string, AgentStatus>>; readonly since: Readonly<Record<string, number>>; readonly background: readonly string[] }

export class Activity {
  readonly #heard = new Map<string, Heard>()
  readonly #turns = new Map<string, Turn>()
  readonly #readFor = new Map<string, { readonly written: string; readonly read: Promise<void> }>()

  hear(session: string, event: HookEvent, at: number): boolean {
    const isOpen = OPENS[event]
    const turned = isOpen !== undefined && this.#learn(session, { isOpen, at, startedAt: at })
    const status = HEARD[event]
    if (status === undefined) return (RECORD_DECIDES.has(event) && this.#heard.delete(session)) || turned
    const before = this.#heard.get(session)
    if (before !== undefined && before.at > at) return turned
    this.#heard.set(session, { status, at })
    return turned || before?.status !== status
  }

  #learn(session: string, turn: Turn): boolean {
    const known = this.#turns.get(session)
    if (known !== undefined && known.at > turn.at) return false
    this.#turns.set(session, turn)
    return known?.isOpen !== turn.isOpen
  }

  #newer(record: RunningSession): Heard | undefined {
    const heard = this.#heard.get(record.sessionId)
    return heard !== undefined && (record.isFrozen === true || heard.at > (record.statusSince ?? 0)) ? heard : undefined
  }

  #isInTurn(record: RunningSession): boolean {
    const known = this.#turns.get(record.sessionId)
    if (OUT_OF_TURN.has(record.status ?? 'idle') && (known === undefined || known.at <= (record.statusSince ?? 0))) return false
    return known?.isOpen ?? true
  }

  #mayHaveTurned(record: RunningSession): boolean {
    const known = this.#turns.get(record.sessionId)
    return record.status === 'busy' && (known === undefined || known.at < (record.statusSince ?? 0))
  }

  of(record: RunningSession | undefined): AgentStatus | undefined {
    if (record === undefined) return undefined
    const heard = this.#newer(record)
    if (record.isFrozen === true) return heard?.status ?? 'idle'
    return heard !== undefined && heard.status !== 'idle' ? heard.status : statusOfRecord(record.status)
  }

  mainOf(record: RunningSession, now = Date.now()): AgentStatus {
    const counted = this.#counted(record, now)
    const heard = this.#newer(counted)
    if (heard?.status === 'waiting' && now - heard.at < WAIT_HOLD_MS) return this.isBackground(counted) ? 'idle' : 'working'
    return heard?.status ?? (counted.isFrozen === true || this.isBackground(counted) ? 'idle' : statusOfRecord(counted.status))
  }

  mainSince(record: RunningSession, now = Date.now()): number {
    const counted = this.#counted(record, now)
    const turn = this.#turns.get(record.sessionId)
    return this.mainOf(record, now) === 'working' && turn?.isOpen === true ? turn.startedAt : (this.#newer(counted)?.at ?? counted.statusSince ?? 0)
  }

  #counted(record: RunningSession, now: number): RunningSession {
    return record.status === 'waiting' && now - (record.statusSince ?? 0) < WAIT_HOLD_MS ? { ...record, status: 'busy' } : record
  }

  isBackground(record: RunningSession): boolean {
    return record.isFrozen !== true && BACKGROUND.has(record.status ?? '') && !this.#isInTurn(record)
  }

  async shownOf(records: readonly RunningSession[], transcriptOf: (session: string) => Promise<string | undefined>): Promise<Shown> {
    await Promise.all(
      records
        .filter((record) => this.#mayHaveTurned(record))
        .map(async ({ sessionId }) => {
          const transcript = await transcriptOf(sessionId)
          const found = transcript === undefined ? undefined : await stat(transcript).catch(() => undefined)
          const written = found === undefined ? '' : `${found.mtimeMs} ${found.size}`
          if (transcript === undefined || written === '') return
          const known = this.#readFor.get(sessionId)
          if (known?.written === written) return await known.read.catch(() => undefined)
          const read = lastTurnOf(transcript).then((turn) => void (turn === undefined ? undefined : this.#learn(sessionId, turn)))
          this.#readFor.set(sessionId, { written, read })
          await read
        }),
    )
    const now = Date.now()
    return {
      statuses: Object.fromEntries(records.map((record) => [record.sessionId, this.mainOf(record, now)])),
      since: Object.fromEntries(records.map((record) => [record.sessionId, this.mainSince(record, now)])),
      background: records.filter((record) => this.isBackground(this.#counted(record, now))).map(({ sessionId }) => sessionId),
    }
  }
}
