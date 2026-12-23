import { expect } from 'bun:test'
import { resultOf, test, whenTestEnds } from './test.ts'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MAX_MESSAGE_BYTES, cloneFixFor } from '../../relay/protocol.ts'
import { journalOf, openDatabase } from '../src/capture.ts'
import { followHolders } from '../src/claims.ts'
import { devicesOf, inviteMachine, machinesOf, removeMachine, type Device } from '../src/device.ts'
import { CMOD_LIMIT, connectRelay, PART_BYTES, type Relay, type RelayOptions } from '../src/relay.ts'
import { listSessions } from '../src/sessions.ts'
import { memoryRelay, statusOn, until, welcomed } from './memory.ts'
import plugin from '../../.claude-plugin/plugin.json'
import { anyhostOn, captureOn, HOST, machineFor, roots, serveOn, SESSION, temporaryFolder, uploadFiles } from './program.ts'

const device: Device = { id: 'device-a', name: 'anyhost-a', os: 'linux', arch: 'arm64' }
const connect = (options: Omit<RelayOptions, 'forget'>): Relay => {
  const relay = connectRelay({ ...options, forget: async () => undefined })
  whenTestEnds(() => relay.close())
  return relay
}

test('a request whose answer the dropped socket lost goes again on the next socket, and its frame is stored once', async () => {
  const relay = await memoryRelay()
  const { roots: at, capture } = captureOn(device, relay)
  const transcript = join(at.claudeHome, 'projects', '-work', `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Plan the trip"},"sessionId":"${SESSION}"}\n`)
  await capture.holders.current()
  let frame = ''
  relay.before = (op) => {
    if (op.op !== 'put' || frame !== '') return undefined
    frame = op.key
    relay.dropAnswers = 1
    return undefined
  }

  await uploadFiles(capture, SESSION, transcript)
  expect(relay.requests.filter((ops) => ops.some((op) => op.op === 'put' && op.key === frame))).toHaveLength(2)
  expect(relay.puts.filter(({ key }) => key === frame)).toHaveLength(1)
  expect((await relay.hot(SESSION)).map(({ key }) => key)).toEqual([frame])
  expect(journalOf(capture.db, SESSION)?.end).toBeGreaterThan(0)
})

test('a request made before the welcome gets its answer, and every listener hears the welcome, when one welcome listener fails, as a write to a full disk does', async () => {
  const relay = await memoryRelay()
  const here = relay.connect(device, roots('/home/ada'))
  const heard: string[] = []
  here.on('welcome', () => {
    throw new Error('database or disk is full')
  })
  here.on('welcome', () => void heard.push('welcome'))

  const answer = await here.runOne({ op: 'devices' })

  expect(answer.status).toBe(200)
  expect(heard).toEqual(['welcome'])
})

test("cmod's messages go through the relay up to a burst of 6000, and the next one fails with the limit, so a mod that floods cmod cannot spend the relay's daily Cloudflare limit", async () => {
  const relay = await memoryRelay()
  const here = relay.connect(device, roots('/home/ada'))
  await here.runOne({ op: 'devices' })
  const sendOne = (): string => {
    try {
      return here.send({ t: 'cmod', to: 'device-b', message: { method: '$/call' } }) ? 'sent' : 'not connected'
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  const outcomes = Array.from({ length: 6010 }, sendOne)

  expect(outcomes.slice(0, 6000).every((outcome) => outcome === 'sent')).toBe(true)
  expect(new Set(outcomes.slice(6001))).toEqual(new Set([CMOD_LIMIT]))
})

test("a cmod message of 2.8 MB, the size of a page of cmod's Board, reaches the other machine whole", async () => {
  const relay = await memoryRelay()
  const other: Device = { id: 'device-b', name: 'anyhost-b', os: 'linux', arch: 'arm64' }
  const here = relay.connect(device, roots('/home/ada'))
  const there = relay.connect(other, roots('/home/bob'))
  await Promise.all([welcomed(here), welcomed(there)])
  const page = 'b'.repeat(2_800_000)
  const heard = new Promise<unknown>((resolve) => there.on('cmod', (message) => resolve(message.message)))

  here.send({ t: 'cmod', to: other.id, message: { page } })

  expect(((await heard) as { page: string }).page.length).toBe(page.length)
}, 30_000)

test('a machine with the id of a connected machine and another name, as a clone has, is refused with the fix', async () => {
  const relay = await memoryRelay()
  const token = await relay.join(device, roots('/home/ada'))
  await welcomed(connect({ url: () => relay.url, token: async () => token, device, roots: roots('/home/ada'), isPatient: true, isMachineLink: true }))

  const clone = connect({ url: () => relay.url, token: async () => token, device: { ...device, name: 'anyhost-c' }, roots: roots('/home/ada'), isPatient: true, isMachineLink: true })
  await until(() => clone.state.is === 'refused', 'the refusal')
  expect(clone.state).toEqual({ is: 'refused', message: `The relay refused anyhost-c: anyhost-a is connected with this machine's id. A machine cloned from another keeps its id, so anyhost captures nothing here. ${cloneFixFor('linux')}` })
})

test('a service older than the anyhost this machine last connected with keeps running and answering with the reason, a command fails with it, and anyhost doctor prints both versions and the fix', async () => {
  const relay = await memoryRelay()
  const { env, token, socket } = await machineFor(relay, HOST)
  expect((await fetch(`${relay.url}/v1/objects/newer`, { headers: { authorization: `Bearer ${token}`, 'x-anyhost-version': '99.0.0' } })).status).toBe(404)
  const refusal = `The relay refused ${HOST.name}: anyhost ${plugin.version} is older than anyhost 99.0.0, which this machine connected with. Run cmod update anyhost, or, to run anyhost ${plugin.version} here on purpose, run anyhost join with the link anyhost machines --invite prints on a joined machine.`

  const service = await serveOn(env)
  await service.logs(refusal)
  expect((await statusOn(socket)).relay).toMatchObject({ state: 'refused', message: refusal })
  const listed = await fetch('http://localhost/agents', { unix: socket })
  expect({ status: listed.status, body: (await listed.json()) as unknown }).toEqual({ status: 503, body: { message: refusal } })
  expect(service.child.exitCode).toBeNull()
  expect(await anyhostOn(env, ['machines'])).toEqual({ code: 1, out: '', err: `${refusal}\n` })
  const doctor = await anyhostOn(env, ['doctor'])
  expect(doctor.code).toBe(1)
  expect(doctor.out).toContain(`✘ The anyhost program at ${socket} captures nothing: ${refusal}\n  Do what the line says. The program connects again within a minute.\n`)
}, 30_000)

test('a removed machine leaves the machines list and stays in devicesOf, so its sessions stay listed', async () => {
  const relay = await memoryRelay()
  const other: Device = { id: 'device-b', name: 'anyhost-b', os: 'linux', arch: 'arm64' }
  const here = relay.connect(device, roots('/home/ada'))
  const gone = relay.connect(other, roots('/home/bob'))
  await Promise.all([welcomed(here), welcomed(gone)])
  await relay.objects.put(`sessions/${other.id}/index.json`, new TextEncoder().encode(JSON.stringify([{ id: SESSION, tool: 'claude', cwd: '/home/bob/work', lastActivity: '2026-11-06T00:00:00.000Z' }])))

  await removeMachine(here, other.id)
  await until(() => gone.state.is === 'unjoined', 'the removed machine hearing it', 20_000)
  expect((await machinesOf(here)).map(({ name }) => name)).toEqual(['anyhost-a'])
  expect((await devicesOf(here)).get(other.id)).toMatchObject({ name: 'anyhost-b', roots: roots('/home/bob') })
  expect((await devicesOf(here)).get(other.id)?.removedAt).toBeString()
  expect((await listSessions({ relay: here, holders: followHolders(here, openDatabase(temporaryFolder())) })).map(({ id, machine }) => [id, machine])).toEqual([[SESSION, 'anyhost-b']])
  await removeMachine(here, other.id)
  expect(await resultOf(removeMachine(here, 'device-never-joined'))).toThrow('No machine with the id device-never-joined is joined.')
}, 30_000)

test('an invite is the command that installs anyhost with the invite in the option join, quoted for any shell', async () => {
  const relay = await memoryRelay()
  const here = relay.connect(device, roots('/home/ada'))
  const { command, expiresAt } = await inviteMachine(here)
  expect(command).toMatch(new RegExp(`^cmod install heyJordanParker/anyhost --option 'join=${relay.url}/v1/join#[0-9A-HJKMNP-TV-Z]{26}'$`))
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000)
})

const md5 = (bytes: Uint8Array): string => new Bun.CryptoHasher('md5').update(bytes).digest('hex')

test("a relay token that fails to read is a problem of its own with the reason, the relay's address shows meanwhile, and the next try connects", async () => {
  const relay = await memoryRelay()
  const token = await relay.join(device, roots('/home/ada'))
  let reads = 0
  const tokenRead = async (): Promise<string> => {
    reads += 1
    if (reads === 1) throw new Error('cmod secrets get anyhost token exited with 1.')
    return token
  }
  const service = connect({ url: () => relay.url, token: tokenRead, device, roots: roots('/home/ada'), isPatient: true })

  await until(() => service.state.is !== 'connecting', 'the failed read')
  expect({ state: service.state, url: service.url }).toEqual({ state: { is: 'offline', message: "anyhost could not read this machine's relay login: cmod secrets get anyhost token exited with 1." }, url: relay.url })
  await welcomed(service)
  expect(reads).toBe(2)
})

test('an object request Cloudflare refuses for the daily limit goes again', async () => {
  const relay = await memoryRelay()
  const client = relay.connect(device, roots('/home/ada'))
  await welcomed(client)
  relay.dailyLimited = 1
  const bytes = crypto.getRandomValues(new Uint8Array(2 * MAX_MESSAGE_BYTES))
  expect(await client.runOne({ op: 'put', key: 'files/big.bin', bytes })).toEqual({ status: 200, etag: md5(bytes) })
})

test('a file larger than a part goes up in parts as one object, which a range reads back across the part edge, and an upload asked only if absent leaves it as it was', async () => {
  const relay = await memoryRelay()
  const client = relay.connect(device, roots('/home/a'))
  const folder = temporaryFolder()
  const [path, edge, other] = [join(folder, 'week.sqlite'), join(folder, 'edge.bin'), join(folder, 'other.bin')]
  const bytes = new Uint8Array(PART_BYTES + 4096).map((_, at) => at % 251)
  writeFileSync(path, bytes)
  const key = 'repositories/cmod/history/mac/2026-W49.sqlite'

  const uploaded = await client.uploadFile(key, path, { ifAbsent: true })
  writeFileSync(other, 'other')
  const replaced = await client.uploadFile(key, other, { ifAbsent: true })
  const isRead = await client.downloadFile(key, edge, { position: PART_BYTES - 2, length: 4 })

  expect(uploaded).toMatchObject({ status: 200, etag: expect.any(String) })
  expect(replaced).toEqual({ status: 412 })
  expect(await client.list('repositories/cmod/history/')).toMatchObject([{ key, size: bytes.length, etag: expect.any(String) }])
  expect([isRead, [...new Uint8Array(readFileSync(edge))]]).toEqual([true, [...bytes.subarray(PART_BYTES - 2, PART_BYTES + 2)]])
  expect(await client.downloadFile('repositories/cmod/none', join(folder, 'none.bin'))).toBe(false)
}, 120_000)
