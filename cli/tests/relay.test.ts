import { expect, spyOn } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MAX_MESSAGE_BYTES, cloneFixFor } from '../../relay/protocol.ts'
import { hotKey, journalOf, openDatabase, QUIET_MS, sealQuiet } from '../src/capture.ts'
import { followHolders } from '../src/claims.ts'
import { devicesOf, inviteMachine, machinesOf, removeMachine, type Device } from '../src/device.ts'
import { connectRelay, PART_BYTES, type Relay, type RelayOptions } from '../src/relay.ts'
import { listSessions } from '../src/sessions.ts'
import { failTest, memoryRelay, statusOn, until, welcomed } from './memory.ts'
import plugin from '../../.claude-plugin/plugin.json'
import { anyhostOn, captureOn, HOST, machineFor, roots, serveOn, SESSION, temporaryFolder, uploadFiles } from './program.ts'
import { ANSWER_MS } from './times.ts'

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
  const frame = hotKey(SESSION, 0)
  let isDropped = false
  relay.before = (op) => {
    if (op.op !== 'put' || op.key !== frame || isDropped) return undefined
    isDropped = true
    relay.dropAnswers = 1
    return undefined
  }

  await uploadFiles(capture, SESSION, transcript)
  expect(relay.requests.filter((ops) => ops.some((op) => op.op === 'put' && op.key === frame))).toHaveLength(2)
  expect(relay.puts.filter(({ key }) => key === frame)).toHaveLength(1)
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

test('a read the relay answers after this machine wrote the same object keeps the write, so the list never steps back to what another machine wrote before it', async () => {
  const relay = await memoryRelay()
  const here = relay.connect(device, roots('/home/ada'))
  const there = relay.connect({ id: 'device-b', name: 'anyhost-b', os: 'linux', arch: 'arm64' }, roots('/home/bob'))
  await Promise.all([welcomed(here), welcomed(there)])
  const key = 'shared.json'
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)
  const textOf = (read: unknown): string => new TextDecoder().decode((read as { readonly bytes: Uint8Array }).bytes)
  await here.runOne({ op: 'put', key, bytes: bytesOf('{"pinOrder":["a","b"]}') })
  await here.read([key])
  await there.runOne({ op: 'put', key, bytes: bytesOf('{"pinOrder":["b","a"]}') })
  let release = (): void => undefined
  let isHeld = false
  relay.holdAnswer = (op) => {
    if (op.op !== 'get' || op.key !== key) return undefined
    isHeld = true
    return new Promise<void>((resolve) => (release = resolve))
  }
  const reading = here.read([key])
  await until(() => isHeld, 'The relay answering the read')
  relay.holdAnswer = () => undefined
  await here.runOne({ op: 'put', key, bytes: bytesOf('{"pinOrder":["a","b","c"]}') })
  release()

  const [answer] = await reading
  expect(textOf(answer)).toBe('{"pinOrder":["a","b","c"]}')
  expect(textOf(here.cached([key])[0])).toBe('{"pinOrder":["a","b","c"]}')
})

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

test('a refused machine reads refused while it tries again, so doctor never reads it as healthy between tries', async () => {
  const relay = await memoryRelay()
  const { token } = await machineFor(relay, HOST)
  await fetch(`${relay.url}/v1/objects/newer`, { headers: { authorization: `Bearer ${token}`, 'x-anyhost-version': '99.0.0' } })
  let tries = 0
  const again = Promise.withResolvers<string>()
  const service = connect({ url: () => relay.url, token: async () => ((tries += 1) === 1 ? token : await again.promise), device: HOST, roots: roots('/home/ada'), isPatient: true })

  await until(() => tries === 2, 'the service trying again after the refusal')
  const between = service.state.is
  again.resolve(token)

  expect(between).toBe('refused')
}, 30_000)

test('a machine that never joined waits for a join in the service, and connects at once when one comes', async () => {
  const relay = await memoryRelay()
  let login: { url: string; token: string } | undefined
  const service = connect({ url: () => login?.url, token: async () => login?.token, device, roots: roots('/home/ada'), isPatient: true })
  await until(() => service.state.is === 'unjoined', 'the service finding no login')
  let isSettled = false
  const claims = Promise.all(service.run([{ op: 'claims' }])).finally(() => (isSettled = true))
  await Bun.sleep(50)
  expect(isSettled).toBe(false)

  login = { url: relay.url, token: await relay.join(device, roots('/home/ada')) }
  service.reconnect()
  await until(() => service.state.is === 'connected', 'the join connecting')
  expect(await claims).toEqual([{ status: 200, claims: {} }])

  const command = connect({ url: () => undefined, token: async () => undefined, device, roots: roots('/home/ada'), isPatient: false })
  await expect(Promise.all(command.run([{ op: 'claims' }]))).rejects.toThrow('This machine is not joined to your relay')
})

test('each connect brings this machine\'s roots, which the relay lists from then on', async () => {
  const relay = await memoryRelay()
  const token = await relay.join(device, roots('/home/ada'))
  const moved = { ...roots('/home/ada'), claudeHome: '/srv/claude-config' }
  const service = connect({ url: () => relay.url, token: async () => token, device, roots: moved, isPatient: true })
  await welcomed(service)

  expect((await devicesOf(service)).get(device.id)?.roots).toEqual(moved)
})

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
  await expect(removeMachine(here, 'device-never-joined')).rejects.toThrow('No machine with the id device-never-joined is joined.')
}, 30_000)

test('an invite is the command that installs anyhost with the invite in the option join, quoted for any shell', async () => {
  const relay = await memoryRelay()
  const here = relay.connect(device, roots('/home/ada'))
  const { command, expiresAt } = await inviteMachine(here)
  expect(command).toMatch(new RegExp(`^cmod install heyJordanParker/anyhost --option 'join=${relay.url}/v1/join#[0-9A-HJKMNP-TV-Z]{26}'$`))
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000)
})

test('a command fails with the relay it could not reach, instead of waiting for it', async () => {
  const command = connect({ url: () => 'http://127.0.0.1:9', token: async () => 'token', device, roots: roots('/home/ada'), isPatient: false })
  await expect(Promise.all(command.run([{ op: 'claims' }]))).rejects.toThrow('The relay at http://127.0.0.1:9 closed the connection')
})

test.serial('a service whose first connect fails logs the stage it failed at and when it tries again', async () => {
  let heard: (line: string) => void = () => undefined
  const firstLine = new Promise<string>((resolve) => (heard = resolve))
  const logged = spyOn(console, 'error').mockImplementation((line: unknown) => heard(String(line)))
  whenTestEnds(() => logged.mockRestore())
  const service = connect({ url: () => 'http://127.0.0.1:9', token: async () => 'token', device, roots: roots('/home/ada'), isPatient: true })

  const line = await firstLine
  expect(service.state.is).toBe('offline')
  expect(line).toMatch(/^\S+ The relay at http:\/\/127\.0\.0\.1:9 closed the connection with 1006.*\. anyhost tries again in 1 s\.$/)
})

test('an object over 1 MiB goes by HTTP, and a broken download goes on from the byte it reached', async () => {
  const relay = await memoryRelay()
  const client = relay.connect(device, roots('/home/ada'))
  const bytes = crypto.getRandomValues(new Uint8Array(3 * MAX_MESSAGE_BYTES))
  const [put] = client.run([{ op: 'put', key: 'files/big.bin', bytes, if: { none: '*' } }])
  expect(await put).toMatchObject({ status: 200 })
  expect(relay.requests.flat()).toEqual([])
  relay.cutDownloads = 1

  const got = await client.getObject('files/big.bin')
  expect(Buffer.from(got?.bytes ?? new Uint8Array()).equals(Buffer.from(bytes))).toBe(true)
  expect(relay.ranges[0]).toBeNull()
  expect(relay.ranges[1]).toMatch(/^bytes=\d+-$/)
  expect(Number(relay.ranges[1]?.slice('bytes='.length, -1))).toBeGreaterThan(0)
})

const md5 = (bytes: Uint8Array): string => new Bun.CryptoHasher('md5').update(bytes).digest('hex')

test('a machine that joins again while connected puts an object over 1 MiB with its new token', async () => {
  const relay = await memoryRelay()
  let login = { url: relay.url, token: await relay.join(device, roots('/home/ada')) }
  const service = connect({ url: () => login.url, token: async () => login.token, device, roots: roots('/home/ada'), isPatient: true })
  await welcomed(service)
  login ={ url: relay.url, token: await relay.join(device, roots('/home/ada')) }
  service.reconnect()

  const bytes = crypto.getRandomValues(new Uint8Array(2 * MAX_MESSAGE_BYTES))
  expect(await service.runOne({ op: 'put', key: 'files/big.bin', bytes })).toEqual({ status: 200, etag: md5(bytes) })
})

test('a request the relay leaves unanswered goes again on a new socket ANSWER_MS later though messages still arrive on the old one, so the seal that ends a backup pass ends', async () => {
  const relay = await memoryRelay()
  const { roots: at, capture } = captureOn(device, relay)
  const there = relay.connect({ id: 'device-b', name: 'anyhost-b', os: 'linux', arch: 'arm64' }, roots('/home/bob'))
  await welcomed(there)
  const transcript = join(at.claudeHome, 'projects', '-work', `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":"Plan the trip"},"sessionId":"${SESSION}"}\n`)
  await uploadFiles(capture, SESSION, transcript)
  const heardAt: number[] = []
  capture.relay.on('told', () => void heardAt.push(Date.now()))
  const sending = setInterval(() => there.send({ t: 'told', id: `tell-${heardAt.length}`, to: device.id, error: 'Plan the trip' }), ANSWER_MS / 8)
  try {
    const asked = relay.requests.length
    relay.unanswered = 1
    const quiet = (journalOf(capture.db, SESSION)?.writtenAt ?? 0) + QUIET_MS + 60_000

    const started = Date.now()
    expect(await sealQuiet(capture, failTest, quiet)).toEqual(new Map())
    expect(Date.now() - started).toBeGreaterThanOrEqual(ANSWER_MS)
    expect(heardAt.some((at) => at - started >= ANSWER_MS / 2)).toBe(true)
    expect(relay.requests.slice(asked, asked + 2)).toEqual([
      [{ op: 'claim', session: SESSION, take: false }],
      [{ op: 'claim', session: SESSION, take: false }],
    ])
    expect(journalOf(capture.db, SESSION)?.sealed).toBe(journalOf(capture.db, SESSION)?.end ?? -1)
  } finally {
    clearInterval(sending)
  }
}, 90_000)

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
