import { expect } from 'bun:test'
import { resultOf, test } from './test.ts'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Machine } from '../../types/index.d.ts'
import { memoryRelay } from './memory.ts'
import { cmodServeOf, copiesOn, LAPTOP, logOf, machineFor, runningOn, runsOn, serveOn, SESSION, stepsOf, tripOn, withCmod, WORKER, workerOn } from './program.ts'

function machinesOn(machine: { readonly env: Record<string, string> }) {
  const cmod = cmodServeOf(machine)
  const changes = (): number => cmod.heard.filter(({ event, payload }) => event === 'Change' && (payload as { readonly part?: string }).part === 'machines').length
  const machines = async (): Promise<Machine[]> => ((await cmod.call('anyhost/Machines', 'machines')) as Machine[]).toSorted((one, other) => one.name.localeCompare(other.name))
  const nextChange = (): Promise<void> => {
    const told = changes()
    return cmod.once(() => changes() > told)
  }
  return {
    cmod,
    machines,
    nextChange,
    call: (method: string, ...params: readonly unknown[]) => cmod.call('anyhost/Machines', method, ...params),
    async reaching(names: readonly string[]): Promise<void> {
      for (;;) {
        const change = nextChange()
        if (JSON.stringify((await machines()).filter(({ isReached }) => isReached).map(({ name }) => name)) === JSON.stringify(names.toSorted())) return
        await change
      }
    },
  }
}

test('anyhost/Machines lists every machine with whether the relay reaches it and which one is this, tells Change as one drops or leaves, invites one and removes one', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const here = machinesOn(laptop)
  await serveOn(withCmod(laptop.env))
  await here.cmod.provides('anyhost/Machines')
  await here.cmod.listen('anyhost/Machines', 'Change')
  await workerOn(relay)
  await here.reaching([LAPTOP.name, WORKER.name])

  expect(await here.machines()).toEqual([
    { id: WORKER.id, name: WORKER.name, os: WORKER.os, arch: WORKER.arch, isReached: true, seenAt: expect.any(String), isHere: false },
    { id: LAPTOP.id, name: LAPTOP.name, os: LAPTOP.os, arch: LAPTOP.arch, isReached: true, seenAt: expect.any(String), isHere: true },
  ])

  const reconnect = relay.disconnect(WORKER.id)
  await here.reaching([LAPTOP.name])
  reconnect()
  await here.reaching([LAPTOP.name, WORKER.name])

  const invite = (await here.call('invite')) as { readonly link: string; readonly command: string; readonly expiresAt: string }
  expect(invite.command).toEndWith(`/anyhost --option 'join=${invite.link}'`)
  expect(Date.parse(invite.expiresAt)).toBeGreaterThan(Date.now())

  const left = here.nextChange()
  await here.call('remove', WORKER.name)
  await left
  expect((await here.machines()).map(({ name }) => name)).toEqual([LAPTOP.name])
  expect(await resultOf(here.call('remove', LAPTOP.id))).toThrow(`${LAPTOP.name} is this machine. Remove it from another machine.`)
}, 60_000)

test('anyhost/Machines starts a session on another machine in its clone of the same repository as the agent named, as anyhost new does', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const here = machinesOn(laptop)
  await serveOn(withCmod(laptop.env))
  await here.cmod.provides('anyhost/Machines')
  await here.cmod.listen('anyhost/Machines', 'Change')
  const worker = await workerOn(relay)
  await here.reaching([LAPTOP.name, WORKER.name])
  const checkout = tripOn(laptop)
  const origin = new TextDecoder().decode(Bun.spawnSync(['git', '-C', checkout, 'config', '--get', 'remote.origin.url']).stdout).trim()
  here.cmod.keys.set(join(checkout, 'plans'), { repository: 'example.com/ada/trip', repositoryUrl: origin, root: checkout })

  const started = await here.call('start', WORKER.id, join(checkout, 'plans'), 'Book the train', { agentType: 'planner' })

  const [run, ...more] = runsOn(worker.folder)
  expect(more).toEqual([])
  expect(started).toEqual({ session: run?.session, machine: WORKER.name })
  expect((await relay.claims()).get(run?.session ?? '')).toBe(WORKER.id)
  expect(realpathSync(run?.cwd ?? '')).toBe(realpathSync(join(worker.env['HOME'] ?? '', 'trip', 'plans')))
  expect(logOf(worker.folder, 'cmod.log').filter((line) => line.startsWith('sessions start'))).toEqual([`sessions start Book the train --agent-type planner --cwd ${run?.cwd} --id ${run?.session}`])
  expect(logOf(worker.folder, 'accounts.log')).toEqual(['start as app+anyhost'])
}, 60_000)

test('anyhost/Machines starts one session for one id, asked twice at once and again once that session sleeps, and answers it each time', async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  const here = machinesOn(laptop)
  await serveOn(withCmod(laptop.env))
  await here.cmod.provides('anyhost/Machines')
  await here.cmod.listen('anyhost/Machines', 'Change')
  const worker = await workerOn(relay)
  await here.reaching([LAPTOP.name, WORKER.name])
  const plans = join(tripOn(laptop), 'plans')
  const start = () => here.call('start', WORKER.id, plans, 'Book the train', { id: SESSION })

  const atOnce = await Promise.all([start(), start()])
  Bun.spawnSync([join(worker.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod'), 'sessions', 'release', SESSION], { env: worker.env })
  const asleep = await start()

  expect([...atOnce, asleep]).toEqual(Array.from({ length: 3 }, () => ({ session: SESSION, machine: WORKER.name })))
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
  expect(copiesOn(worker.folder).map(({ isRunning }) => isRunning)).toEqual([false])
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
}, 60_000)

test('anyhost/Machines moves a session to another machine once its turn ends, and answers where the move stands', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], { CMOD_MOD: 'anyhost', CMOD_PROGRAM: 'anyhost' })
  const here = machinesOn(laptop)
  await here.cmod.provides('anyhost/Machines')
  const worker = await workerOn(relay)
  await laptop.status('busy')

  const moving = await here.call('move', SESSION.slice(0, 8), WORKER.name)

  expect(moving).toEqual({ session: SESSION, to: WORKER.name, step: 'waiting', line: `Waiting for ${SESSION.slice(0, 8)} to finish its turn.` })
  await laptop.status('idle')
  expect((await stepsOf(laptop.socket)).last.step).toBe('moved')
  expect(runsOn(worker.folder).map(({ session }) => session)).toEqual([SESSION])
}, 60_000)
