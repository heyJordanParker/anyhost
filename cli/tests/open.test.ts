import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay, until } from './memory.ts'
import { anyhostOn, cmodServeOf, coreEvent, coreSays, hookOn, isIndexed, killMachine, LAPTOP, logOf, machineFor, postTo, runningOn, runsOn, script, serveOn, SESSION, tripOn, withCmod, WORKER, workerOn } from './program.ts'

test("an open runs Claude Code through cmod, resumed in the folder it last ran in, with no anyhost process in between, and its tab carries none of anyhost's cmod identity", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, ['sleep', '600'], { CMOD_MOD: 'anyhost', CMOD_PROGRAM: 'anyhost', CMOD_DATA: '/data/anyhost', CMOD_CACHE: '/cache/anyhost' })

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect(opened.status).toBe(200)
  expect(logOf(laptop.folder, 'calls.log').filter((call) => call.startsWith('run ') && call.includes('anyhost.session=')).length).toBe(1)
  expect(logOf(laptop.folder, 'identity.log').filter((call) => call.includes('anyhost.session='))).toEqual([])
  expect(runsOn(laptop.folder).map(({ cwd, command }) => ({ cwd, command: command.split(' ').slice(-3).join(' ') }))).toEqual([{ cwd: laptop.cwd, command: `claude --resume ${SESSION}` }])
  expect(runsOn(laptop.folder)[0]?.command).not.toContain(' run ')
}, 60_000)

test('an open after the tab it opened ended opens a new tab, and never answers the ended one', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const open = async (): Promise<string> => String((await postTo(laptop.socket, '/agents/open', { session: SESSION })).body['terminal'])
  const tabOf = async (): Promise<string | undefined> => (JSON.parse((await anyhostOn(laptop.env, ['list', '--json'])).out) as { agents: { id: string; terminal: string }[] }).agents.find(({ id }) => id === SESSION)?.terminal

  const first = await open()
  await until(async () => (await tabOf()) === first, 'the list showing the tab')
  coreSays(laptop.folder, coreEvent('removed', first, {}))
  await until(async () => (await tabOf()) === '', 'the list dropping the ended tab')
  const second = await open()

  expect(second).not.toBe(first)
  expect(logOf(laptop.folder, 'calls.log').filter((call) => call.startsWith('run ') && call.includes('anyhost.session='))).toHaveLength(2)
}, 60_000)

const herdrAppOn = (folder: string): void => void
  script(join(folder, 'bin', 'herdr-app'), `#!/bin/sh\ncase "$1" in\n  ls) printf '{"spaces":[{"tabs":[{"terminals":[{"terminal":"t0","pane":"p0"},{"terminal":"t1","pane":"p1"},{"terminal":"t2","pane":"p2"},{"terminal":"t3","pane":"p3"},{"terminal":"t4","pane":"p4"},{"terminal":"t5","pane":"p5"},{"terminal":"t6","pane":"p6"},{"terminal":"t7","pane":"p7"},{"terminal":"t8","pane":"p8"},{"terminal":"t9","pane":"p9"}]}]}]}' ;;\nesac\n`)

const placedOn = (folder: string): Map<string, string> =>
  new Map(logOf(folder, 'labels.log').flatMap((line) => {
    const space = /herdr\.space=(\S+)/.exec(line)?.[1]
    const tab = /herdr\.tab=(\S+)/.exec(line)?.[1]
    return space === undefined || tab === undefined ? [] : [[tab, space] as const]
  }))

test("a sleeping session whose row in anyhost.db names its worktree shows in that worktree's space, as git names it", async () => {
  const relay = await memoryRelay()
  const laptop = await machineFor(relay, LAPTOP)
  herdrAppOn(laptop.folder)
  const cmod = cmodServeOf(laptop)
  await serveOn(withCmod(laptop.env))
  await until(() => relay.isConnected(LAPTOP.id), 'the machine connecting')
  const checkout = tripOn(laptop)
  const fix = `${checkout}-fix`
  Bun.spawnSync(['git', '-C', checkout, 'worktree', 'add', '-b', 'fix', fix], { stdout: 'ignore', stderr: 'ignore' })
  const cwd = join(fix, 'plans')
  cmod.keys.set(cwd, { repository: 'example.com/ada/trip', repositoryUrl: 'git@example.com:ada/trip.git', root: fix })
  const transcript = join(laptop.env['HOME'] ?? '', '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(join(transcript, '..'), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`)
  await hookOn(laptop.socket, 'started', cwd)
  await until(() => isIndexed(relay, LAPTOP, SESSION), "the machine's index listing the session")

  expect((await postTo(laptop.socket, '/agents/show', { session: SESSION })).status).toBe(200)

  expect(placedOn(laptop.folder)).toEqual(new Map([[SESSION.slice(0, 8), `anyhost-w-${new Bun.CryptoHasher('sha256').update(fix).digest('hex').slice(0, 12)}`]]))
}, 60_000)

test('an open continues a session here from R2 while the machine that ran it is gone, and answers its terminal', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  killMachine(laptop)
  type Machines = { readonly machines: readonly { readonly id: string; readonly connected: boolean }[] }
  const isLaptopGone = async (): Promise<boolean> => !((await (await fetch('http://localhost/machines', { unix: worker.socket })).json()) as Machines).machines.some(({ id, connected }) => id === LAPTOP.id && connected)
  await until(isLaptopGone, 'the Pool counting the laptop gone', 60_000)

  const opened = await postTo(worker.socket, '/agents/open', { session: SESSION.slice(0, 8) })
  const again = await postTo(worker.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect([opened.status, opened.body['message']]).toEqual([200, undefined])
  expect([opened.body['session'], opened.body['machine'], typeof opened.body['terminal']]).toEqual([SESSION, WORKER.name, 'string'])
  expect(again.body).toEqual(opened.body)
  expect(runsOn(worker.folder).map(({ session, command }) => ({ session, command: command.split(' ').slice(-3).join(' ') }))).toEqual([{ session: SESSION, command: `claude --resume ${SESSION}` }])
  expect((await relay.claims()).get(SESSION)).toBe(WORKER.id)
}, 90_000)

test('an open of a session a connected machine runs, as a click on a list read before that machine connected again asks, takes nothing and leaves its copy running there', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)

  const opened = await postTo(worker.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect(opened.status).toBe(400)
  expect(opened.body['message']).toBe(`${LAPTOP.name} runs ${SESSION.slice(0, 8)} and is connected, so ${SESSION.slice(0, 8)} opens there and not on ${WORKER.name}.`)
  expect((await relay.claims()).get(SESSION)).toBe(LAPTOP.id)
  expect(runsOn(worker.folder)).toEqual([])
  expect(laptop.claude.exitCode).toBeNull()
}, 60_000)

test('an open whose session cmod finds with no process right after it opened it fails with what cmod said', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  writeFileSync(join(laptop.folder, 'unlisted'), '')

  const opened = await postTo(laptop.socket, '/agents/open', { session: SESSION.slice(0, 8) })

  expect(opened.body['message']).toBe(`cmod did not run ${SESSION.slice(0, 8)} on ${LAPTOP.name} after it opened it: cmod sessions: session ${SESSION} ended before it reached starting or ready or running or waiting.`)
}, 60_000)
