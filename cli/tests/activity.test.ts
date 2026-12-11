import { expect } from 'bun:test'
import { test } from './test.ts'
import { shownOf, type Shown } from '../src/activity.ts'
import type { Running } from '../src/device.ts'
import { SESSION } from './program.ts'
import { WAIT_HOLD_MS } from './times.ts'

type Status = Running['process']['status']
const runningAs = (status: Status, since: number, hasBackgroundWork = false): Running => ({
  id: SESSION,
  process: { id: 'process-1', pid: 1, startedAt: new Date(0).toISOString(), status, statusSince: new Date(since).toISOString(), jobs: [], hasBackgroundWork, runner: { kind: 'detached' }, isOwned: true },
})
const shownAs = (shown: Shown) => [shown.statuses[SESSION], shown.since[SESSION], shown.background.includes(SESSION)]


test("cmod's process status decides each session's status: a turn works, a dialog asks once it holds past the hold, and ready with background work lists its tasks running", () => {
  const now = 100_000
  const statuses: readonly (readonly [Running, ReturnType<typeof shownAs>])[] = [
    [runningAs('starting', 1000), ['working', 1000, false]],
    [runningAs('running', 1000), ['working', 1000, false]],
    [runningAs('waiting', now - WAIT_HOLD_MS + 1), ['working', now - WAIT_HOLD_MS + 1, false]],
    [runningAs('waiting', now - WAIT_HOLD_MS), ['waiting', now - WAIT_HOLD_MS, false]],
    [runningAs('ready', 1000), ['idle', 1000, false]],
    [runningAs('ready', 1000, true), ['idle', 1000, true]],
    [runningAs('stopped', 1000), ['idle', 1000, false]],
    [runningAs('error', 1000), ['idle', 1000, false]],
  ]

  expect(statuses.map(([running]) => shownAs(shownOf([running], undefined, now)))).toEqual(statuses.map(([, shown]) => shown))
})
