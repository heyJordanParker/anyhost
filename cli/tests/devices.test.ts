import { expect } from 'bun:test'
import { test } from './test.ts'
import { memoryRelay, until } from './memory.ts'
import { cmodServeOf, freePort, LAPTOP, machineFor, serveOn, tailnetOf, withCmod, WORKER } from './program.ts'

type Machine = { readonly id: string; readonly name: string; readonly isOnline?: boolean }

function devicesOn(machine: { readonly env: Record<string, string> }) {
  const { heard, once, provides, listen, call } = cmodServeOf(machine)
  const changesOf = (device?: string): number => heard.filter(({ event, payload }) => event === 'Change' && (device === undefined || (payload as { readonly device: string }).device === device)).length
  return {
    heard,
    provides: () => provides('cmod/Devices'),
    listen: (event: string) => listen('cmod/Devices', event),
    devices: () => call('cmod/Devices', 'devices') as Promise<Machine[]>,
    send: (device: string, message: unknown) => call('cmod/Devices', 'send', device, message),
    messages: (count: number) => once(() => heard.filter(({ event }) => event === 'Message').length >= count),
    nextChange(device?: string): Promise<void> {
      const told = changesOf(device)
      return once(() => changesOf(device) > told)
    },
    async listing(expected: readonly Machine[]): Promise<void> {
      for (;;) {
        const change = this.nextChange()
        if (JSON.stringify(await this.devices()) === JSON.stringify(expected)) return
        await change
      }
    },
  }
}

const laptopMachine = { ...LAPTOP, isReachable: true }
const workerMachine = { ...WORKER, isReachable: true }

test("cmod/Devices lists each other machine whose relay link is up, carries cmod serve's messages to that machine's cmod serve in order as Message from this machine, and tells Change when that link or this machine's own drops", async () => {
  const relay = await memoryRelay()
  const [worker, laptop] = [await machineFor(relay, WORKER), await machineFor(relay, LAPTOP)]
  const [here, there] = [devicesOn(worker), devicesOn(laptop)]
  await Promise.all([serveOn(withCmod(worker.env)), serveOn(withCmod(laptop.env))])
  await Promise.all([here.provides(), there.provides()])
  await Promise.all([here.listen('Change'), here.listen('Message'), there.listen('Change'), there.listen('Message')])
  await Promise.all([here.listing([laptopMachine]), there.listing([workerMachine])])

  const messages = [
    { jsonrpc: '2.0', method: '$/link', params: { link: 'worker-link' } },
    { jsonrpc: '2.0', id: 1, method: '$/providers', params: { interface: 'demo/Platform', device: LAPTOP.id } },
    { jsonrpc: '2.0', id: 2, result: [{ name: 'eu-1', ids: [1, 2, 3], nested: { text: 'a "quoted" line\n' } }] },
  ]
  for (const message of messages) await here.send(LAPTOP.id, message)
  await there.messages(messages.length)
  expect(there.heard.filter(({ event }) => event === 'Message')).toEqual(messages.map((message) => ({ event: 'Message', payload: { device: WORKER.id, message } })))

  const dropped = here.nextChange(LAPTOP.id)
  const reconnect = relay.disconnect(LAPTOP.id)
  await dropped
  expect(await here.devices()).toEqual([])

  const back = here.nextChange(LAPTOP.id)
  reconnect()
  await back
  expect(await here.devices()).toEqual([laptopMachine])

  const ownDropped = here.nextChange(LAPTOP.id)
  relay.disconnect(WORKER.id)
  await ownDropped
  expect(await here.devices()).toEqual([])
  await expect(here.send(LAPTOP.id, messages[0])).rejects.toThrow(/^(anyhost-a is still connecting to its relay\.|The relay at http:\/\/127\.0\.0\.1:\d+ .*)$/)
}, 60_000)

test("cmod/Devices lists a machine of the same tailnet linked directly, and carries cmod serve's messages to it while neither machine reaches the relay, and says what Tailscale says of it: on, off, or nothing", async () => {
  const relay = await memoryRelay()
  const [worker, laptop] = [await machineFor(relay, WORKER), await machineFor(relay, LAPTOP)]
  const tailnet = [
    { folder: worker.folder, port: freePort() },
    { folder: laptop.folder, port: freePort() },
  ]
  tailnetOf(tailnet)
  relay.disconnect(WORKER.id)
  relay.disconnect(LAPTOP.id)
  const [here, there] = [devicesOn(worker), devicesOn(laptop)]
  const [workerServe, laptopServe] = await Promise.all([serveOn(withCmod(worker.env)), serveOn(withCmod(laptop.env))])
  await Promise.all([here.provides(), there.provides()])
  await Promise.all([here.listen('Change'), here.listen('Message'), there.listen('Change'), there.listen('Message')])
  await Promise.all([
    until(async () => Bun.deepEquals(await here.devices(), [{ ...laptopMachine, isOnline: true }]), 'the worker listing the laptop'),
    until(async () => Bun.deepEquals(await there.devices(), [{ ...workerMachine, isOnline: true }]), 'the laptop listing the worker'),
  ])
  expect([workerServe.logged(), laptopServe.logged()].join('')).not.toContain('could not read the tailnet')

  const messages = [
    { jsonrpc: '2.0', method: '$/link', params: { link: 'worker-link' } },
    { jsonrpc: '2.0', id: 1, method: 'cmod/Database.changes', params: ['board', { since: 0 }] },
  ]
  for (const message of messages) await here.send(LAPTOP.id, message)
  await there.messages(messages.length)
  expect(there.heard.filter(({ event }) => event === 'Message')).toEqual(messages.map((message) => ({ event: 'Message', payload: { device: WORKER.id, message } })))

  tailnetOf(tailnet.map((machine) => ({ ...machine, isOnline: machine.folder !== laptop.folder })))
  expect(await here.devices()).toEqual([{ ...laptopMachine, isOnline: false }])
  tailnetOf(tailnet.slice(0, 1))
  expect(await here.devices()).toEqual([laptopMachine])
}, 60_000)
