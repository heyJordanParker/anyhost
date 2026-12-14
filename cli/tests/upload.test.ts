import { expect, jest, spyOn } from 'bun:test'
import { UploadQueue, uploadEveryOf } from '../src/serve.ts'
import { SESSION } from './program.ts'
import { test, whenTestEnds } from './test.ts'

test('a session that writes for a minute puts one batch to R2, even when it ends a turn every 4 seconds', async () => {
  jest.useFakeTimers()
  whenTestEnds(() => void jest.useRealTimers())
  const passes: number[] = []
  const queue = new UploadQueue(uploadEveryOf(undefined), (sessions) => {
    passes.push(Date.now())
    return sessions.map((changed) => [changed, Promise.resolve(new Set<string>())] as const)
  }, () => undefined)
  whenTestEnds(() => void (queue.uploadEvery = 0))
  const started = Date.now()
  for (let second = 0; second < 600; second += 1) {
    queue.add(SESSION, 'claude', '/transcript.jsonl')
    if (second % 4 === 0) queue.turnEnded(SESSION)
    jest.advanceTimersByTime(1000)
    for (let tick = 0; tick < 3; tick += 1) await Promise.resolve()
  }

  expect(passes.map((at) => Math.round((at - started) / 1000))).toEqual([0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600])
})

test("a turn's end after a quiet minute puts its batch at once", async () => {
  jest.useFakeTimers()
  whenTestEnds(() => void jest.useRealTimers())
  const passes: number[] = []
  const queue = new UploadQueue(uploadEveryOf(undefined), (sessions) => {
    passes.push(Date.now())
    return sessions.map((changed) => [changed, Promise.resolve(new Set<string>())] as const)
  }, () => undefined)
  whenTestEnds(() => void (queue.uploadEvery = 0))
  const started = Date.now()
  queue.add(SESSION, 'claude', '/transcript.jsonl')
  queue.turnEnded(SESSION)
  jest.advanceTimersByTime(90_000)
  for (let tick = 0; tick < 3; tick += 1) await Promise.resolve()
  queue.add(SESSION, 'claude', '/transcript.jsonl')
  queue.turnEnded(SESSION)

  expect(passes.map((at) => Math.round((at - started) / 1000))).toEqual([0, 90])
})

test("a move's flush puts its batch at once, and the log names it as a pass outside the interval", async () => {
  jest.useFakeTimers()
  whenTestEnds(() => void jest.useRealTimers())
  const lines: string[] = []
  const logged = spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line))
  whenTestEnds(() => logged.mockRestore())
  const passes: number[] = []
  const queue = new UploadQueue(uploadEveryOf(undefined), (sessions) => {
    passes.push(Date.now())
    return sessions.map((changed) => [changed, Promise.resolve(new Set<string>())] as const)
  }, () => undefined)
  whenTestEnds(() => void (queue.uploadEvery = 0))
  const started = Date.now()
  queue.add(SESSION, 'claude', '/transcript.jsonl')
  queue.turnEnded(SESSION)
  for (let tick = 0; tick < 3; tick += 1) await Promise.resolve()
  jest.advanceTimersByTime(10_000)
  queue.add(SESSION, 'claude', '/transcript.jsonl')
  await queue.flush(SESSION, new AbortController().signal, () => undefined)

  expect(passes.map((at) => Math.round((at - started) / 1000))).toEqual([0, 10])
  expect(lines.filter((line) => line.includes('outside its 60 s pass')).map((line) => line.slice(25))).toEqual([`anyhost put a batch outside its 60 s pass, for a move's flush: ${SESSION.slice(0, 8)}`])
})
