import { expect } from 'bun:test'
import { test } from './test.ts'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commandOf, processes } from '../src/claude.ts'
import { memoryRelay, until } from './memory.ts'
import { childrenOf, logOf, postTo, runningOn, runsOn, serveOn, SESSION, stepsOf, WORKER, workerOn } from './program.ts'

test("a move to a worker whose program restarts before its Claude Code ran the session runs it there at the program's next start, and reaches moved", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay, (folder) => writeFileSync(join(folder, 'hang'), '60'))

  await postTo(laptop.socket, '/move', { session: SESSION, machine: WORKER.name })
  const isHanging = (): boolean => {
    const run = processes().find(({ pid }) => commandOf(pid).includes(`${worker.folder}/bin/hc run`))
    return run !== undefined && childrenOf(run.pid).some((child) => commandOf(child).split(' ')[0] === 'sleep')
  }
  await until(isHanging, "the worker's first herdr-core hanging", 30_000)
  worker.child.kill('SIGKILL')
  await worker.child.exited
  rmSync(join(worker.folder, 'hang'))
  const killedAt = Date.now()
  await serveOn(worker.env)
  await until(() => relay.isConnected(WORKER.id), 'the worker connecting again')
  const { last } = await stepsOf(laptop.socket)

  expect(Date.now() - killedAt).toBeLessThan(40_000)
  expect(last.step).toBe('moved')
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
  expect(await relay.wanted()).toEqual(new Map())
  expect(runsOn(worker.folder).filter((run) => run.session === SESSION)).toHaveLength(2)
  expect(logOf(laptop.folder, 'cmod.log').filter((line) => line.startsWith('sessions release'))).toEqual([`sessions release ${SESSION}`])
}, 90_000)
