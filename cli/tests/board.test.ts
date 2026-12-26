import { expect } from 'bun:test'
import { test } from './test.ts'
import { memoryRelay } from './memory.ts'
import { cmodServeOf, machineFor, OTHER_SESSION, serveOn, withCmod, WORKER } from './program.ts'

test("anyhost offers cmod no Board, so no list or read of a session waits for one: cmod's own Board holds every machine's posts", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER, { uploadEvery: 0 })
  const cmod = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/Sessions')
  await cmod.call('cmod/Sessions', 'session', OTHER_SESSION).catch(() => undefined)

  expect(cmod.provided()).not.toContain('cmod/Board')
}, 120_000)
