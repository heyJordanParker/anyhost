import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, dataFolderOn, HOST, isUploaded, LAPTOP, machineFor, serveOn } from './program.ts'

const MOD = 'diary'
const FIRST = '{"said":"Plan the trip"}\n'
const SECOND = '{"said":"Book the train"}\n'


test("anyhost resume --data places another machine's copy of a mod's data folder into this machine's empty one byte for byte, which this machine keeps as its own history, and refuses a folder that holds a file", async () => {
  const relay = await memoryRelay()
  const host = await machineFor(relay, HOST, { uploadEvery: 0 })
  const folder = dataFolderOn(host, MOD)
  const files = { [join('day', '2026-11-13.jsonl')]: `${FIRST}${SECOND}`, 'notes.md': 'Lisbon, then Porto\n', [join('items', 'trip.bin')]: '\u0000\u0001 seat 42' }
  await serveOn(host.env)
  await until(() => relay.isConnected(HOST.id), 'the host connecting')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  await until(() => isUploaded(relay, `${MOD}@${HOST.id}`, 'Lisbon, then Porto') && isUploaded(relay, `${MOD}@${HOST.id}`, 'seat 42') && isUploaded(relay, `${MOD}@${HOST.id}`, 'Book the train'), "the host's data uploaded", 30_000)
  const laptop = await machineFor(relay, LAPTOP, { uploadEvery: 0 })
  const there = dataFolderOn(laptop, MOD)
  mkdirSync(there, { recursive: true })
  writeFileSync(join(there, 'kept.txt'), 'the laptop wrote this\n')
  await serveOn(laptop.env)
  await until(() => relay.isConnected(LAPTOP.id), 'the laptop connecting')

  const refused = await anyhostOn(laptop.env, ['resume', '--data', MOD, '--from', HOST.name])
  const keptAfterRefusal = readdirSync(there)
  rmSync(join(there, 'kept.txt'))
  const placed = await anyhostOn(laptop.env, ['resume', '--data', MOD, '--from', HOST.name])
  await until(() => isUploaded(relay, `${MOD}@${LAPTOP.id}`, 'Lisbon, then Porto'), "the laptop's own history of the placed folder uploaded", 30_000)

  expect(refused.code).toBe(1)
  expect(refused.err).toContain(`${there} holds files already`)
  expect(keptAfterRefusal).toEqual(['kept.txt'])
  expect(placed).toMatchObject({ code: 0, err: '' })
  for (const name of Object.keys(files)) expect(readFileSync(join(there, name))).toEqual(readFileSync(join(folder, name)))
  expect((await relay.claims()).get(`${MOD}@${HOST.id}`)).toBe(HOST.id)
  expect((await relay.claims()).get(`${MOD}@${LAPTOP.id}`)).toBe(LAPTOP.id)
}, 90_000)
