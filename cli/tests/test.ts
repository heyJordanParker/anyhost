import { test as bunTest } from 'bun:test'
import { AsyncLocalStorage } from 'node:async_hooks'

type Body<Args extends unknown[]> = (...args: Args) => unknown
// The second run of a test that its limit stopped raises every limit with this.
const LEAST_LIMIT_MS = Number(process.env['ANYHOST_TEST_LIMIT_MS'] ?? 0)
const limitOf = (timeout: number | undefined): number | undefined => (LEAST_LIMIT_MS === 0 ? timeout : Math.max(timeout ?? 0, LEAST_LIMIT_MS))
const endings = new AsyncLocalStorage<(() => unknown)[]>()

export function whenTestEnds(end: () => unknown): void {
  const ends = endings.getStore()
  if (ends === undefined) throw new Error('whenTestEnds runs inside a test of tests/test.ts, which runs each ending when the test ends.')
  ends.push(end)
}

export async function resultOf(promise: Promise<unknown>): Promise<() => unknown> {
  try {
    const value = await promise
    return () => value
  } catch (error) {
    return () => {
      throw error
    }
  }
}

const scoped =
  <Args extends unknown[]>(body: Body<Args>) =>
  (...args: Args): Promise<void> =>
    endings.run([], async () => {
      try {
        await body(...args)
      } finally {
        const failures: unknown[] = []
        for (const end of (endings.getStore() ?? []).reverse()) {
          try {
            await end()
          } catch (error) {
            failures.push(error)
          }
        }
        if (failures.length === 1) throw failures[0]
        if (failures.length > 1) throw new AggregateError(failures, `${failures.length} endings of this test failed.`)
      }
    })

type Each = {
  <const Row extends readonly unknown[]>(rows: readonly Row[]): (name: string, body: (...row: [...Row]) => unknown, timeout?: number) => void
  <const Row>(rows: readonly Row[]): (name: string, body: (row: Row) => unknown, timeout?: number) => void
}

const each =
  (run: typeof bunTest.each): Each =>
  (rows: readonly unknown[]) =>
  (name: string, body: Body<never[]>, timeout?: number): void =>
    run(rows)(name, scoped(body) as never, limitOf(timeout))

const serial = (name: string, body: Body<[]>, timeout?: number): void => bunTest.serial(name, scoped(body), limitOf(timeout))

export const test = Object.assign((name: string, body: Body<[]>, timeout?: number): void => bunTest(name, scoped(body), limitOf(timeout)), { each: each(bunTest.each.bind(bunTest)), serial })
