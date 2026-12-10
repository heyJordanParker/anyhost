import { commandOf, processes } from '../cli/src/claude.ts'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { board as boardOf, type Backend } from '@vercel/board'
import { conformance } from '@vercel/board/conformance'
import { bundleRelay } from './build.ts'
import {
  ANSWER,
  CLOSE_DEVICE_LIVE,
  CLOSE_OLDER_PROGRAM,
  CLOSE_REMOVED,
  CLOSE_UNKNOWN_TOKEN,
  COMPATIBILITY_DATE,
  COMPATIBILITY_FLAGS,
  INVITE_MS,
  MAX_MESSAGE_BYTES,
  MAX_OPS,
  PROTOCOL_VERSION,
  RELAY_VERSION,
  REQUEST,
  cloneFixFor,
  decodeMessage,
  encodeMessage,
  type Condition,
  type JoiningDevice,
  type Op,
  type Roots,
} from './protocol.ts'

const BUCKET = 'anyhost-test'

const sha256 = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const md5 = (bytes: Uint8Array | string): string => new Bun.CryptoHasher('md5').update(bytes).digest('hex')
const hex = (size: number): string => Buffer.from(crypto.getRandomValues(new Uint8Array(size))).toString('hex')
const bytesOf = (size: number, fill = 7): Uint8Array => new Uint8Array(size).fill(fill)

const LIVE = 3000
const BOARD_TIMER = 1000
const HTTP_BACKEND = './node_modules/@vercel/board/dist/server-Dopjgh9D.mjs'
const { c: http } = (await import(HTTP_BACKEND)) as { readonly c: (url: string, options: { readonly fetch: typeof fetch }) => Backend }

const startRelay = async ({ objects, setupCode, bindings = {} }: { readonly objects: Readonly<Record<string, string>>; readonly setupCode: string; readonly bindings?: Readonly<Record<string, string>> }) => {
  const folder = mkdtempSync(join(tmpdir(), 'anyhost-relay-'))
  const contents = await bundleRelay()
  const options = (code: string) =>
    convertV4MiniflareOptions({
      modules: [{ type: 'ESModule', path: 'relay.js', contents }],
      compatibilityDate: COMPATIBILITY_DATE,
      compatibilityFlags: COMPATIBILITY_FLAGS,
      durableObjects: { POOL: { className: 'Pool', useSQLite: true } },
      r2Buckets: { BUCKET },
      bindings: { BUCKET_NAME: BUCKET, SETUP_CODE_SHA256: sha256(code), LIVE_MS: String(LIVE), BOARD_TIMER_MS: String(BOARD_TIMER), ...bindings },
      resourcePersistencePath: folder,
    })
  let miniflare = new Miniflare(options(setupCode))
  const bucket = await miniflare.getR2Bucket('BUCKET')
  for (const [key, body] of Object.entries(objects)) await bucket.put(key, body)
  let url = (await miniflare.ready).origin
  return {
    url: () => url,
    bucket: BUCKET,
    async setSetupCode(code: string) {
      await miniflare.dispose()
      miniflare = new Miniflare(options(code))
      url = (await miniflare.ready).origin
    },
    async stop() {
      await miniflare.dispose()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

async function startSplit(code: string, poolCode: string): Promise<Miniflare> {
  const shared = { modules: [{ type: 'ESModule' as const, path: 'relay.js', contents: await bundleRelay() }], compatibilityDate: COMPATIBILITY_DATE, compatibilityFlags: COMPATIBILITY_FLAGS, r2Buckets: { BUCKET } }
  return new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        { ...shared, name: 'relay', bindings: { BUCKET_NAME: BUCKET, SETUP_CODE_SHA256: sha256(code) }, durableObjects: { POOL: { className: 'Pool', scriptName: 'pool' } } },
        { ...shared, name: 'pool', bindings: { BUCKET_NAME: BUCKET, SETUP_CODE_SHA256: sha256(poolCode) }, durableObjects: { POOL: { className: 'Pool', useSQLite: true } } },
      ],
    }),
  )
}

setDefaultTimeout(60_000)

const run = hex(4)
const prefix = `relay-test/${run}/`
const roots = (home: string) => ({ home, claudeHome: `${home}/.claude`, claudeTmp: '/tmp/claude-1000', codexHome: `${home}/.codex` })
const machine = (name: string, os = 'linux'): JoiningDevice => ({ id: hex(16), name: `${name}-${run}`, os, arch: 'arm64', roots: roots(`/home/${name}`) })

type Json = Record<string, any>
type Message = Json | Uint8Array
type Connecting = { readonly version?: string; readonly isMachineLink?: boolean }

class Socket {
  readonly ws: WebSocket
  readonly closed: Promise<{ code: number; reason: string }>
  readonly #inbox: Message[] = []
  readonly #pinger = setInterval(() => this.ws.readyState === WebSocket.OPEN && this.ws.send('ping'), LIVE / 4)
  #wake = (): void => undefined
  #id = 0

  constructor(url: string, token: string, name: string, roots: Roots, { version, isMachineLink = true }: Connecting) {
    const headers = {
      authorization: `Bearer ${token}`,
      'x-anyhost-name': name,
      'x-anyhost-roots': JSON.stringify(roots),
      ...(version === undefined ? {} : { 'x-anyhost-version': version }),
      ...(isMachineLink ? { 'x-anyhost-link': 'machine' } : {}),
    }
    this.ws = new WebSocket(`${url.replace(/^http/, 'ws')}/v1/connect`, { headers } as any)
    this.ws.binaryType = 'arraybuffer'
    this.ws.addEventListener('open', () => this.ws.send('ping'))
    this.ws.addEventListener('message', (event) => {
      const message = typeof event.data === 'string' ? (event.data === 'pong' ? { t: 'pong' } : (JSON.parse(event.data) as Json)) : new Uint8Array(event.data as ArrayBuffer)
      this.#inbox.push(message)
      this.#wake()
    })
    this.closed = new Promise((resolve) =>
      this.ws.addEventListener('close', (event) => {
        clearInterval(this.#pinger)
        resolve({ code: event.code, reason: event.reason })
      }),
    )
  }

  silence(): void {
    clearInterval(this.#pinger)
  }

  async next(match: (message: Message) => boolean, what: string, ms = 15_000): Promise<Message> {
    const until = Date.now() + ms
    for (;;) {
      const index = this.#inbox.findIndex(match)
      if (index >= 0) return this.#inbox.splice(index, 1)[0]!
      if (Date.now() > until) throw new Error(`No ${what} came within ${ms} ms. The inbox holds ${JSON.stringify(this.#inbox.map((m) => (m instanceof Uint8Array ? `${m.length} bytes` : m)))}.`)
      await new Promise<void>((resolve) => {
        this.#wake = resolve
        setTimeout(resolve, 100)
      })
    }
  }

  heard(t: string): Json[] {
    return this.#inbox.filter((m): m is Json => !(m instanceof Uint8Array) && m['t'] === t)
  }

  async message(t: string): Promise<Json> {
    return (await this.next((m) => !(m instanceof Uint8Array) && m['t'] === t, `${t} message`)) as Json
  }

  async none(t: string, ms = 1500): Promise<void> {
    await Bun.sleep(ms)
    expect(this.#inbox.filter((m) => !(m instanceof Uint8Array) && m['t'] === t)).toEqual([])
  }

  send(message: Json | Uint8Array | string): void {
    this.ws.send(message instanceof Uint8Array || typeof message === 'string' ? message : JSON.stringify(message))
  }

  async request(ops: readonly Op[], parts: readonly Uint8Array[] = []): Promise<{ answer: Json; gets: Uint8Array[] }> {
    const id = ++this.#id
    this.send(encodeMessage(REQUEST, { id, ops }, parts))
    return this.answer(id)
  }

  async answer(id: number | null): Promise<{ answer: Json; gets: Uint8Array[] }> {
    const message = (await this.next((m) => m instanceof Uint8Array && m[0] === ANSWER && (decodeMessage(m).header as Json)['id'] === id, `answer ${id}`)) as Uint8Array
    const { header, bytes } = decodeMessage(message)
    const answer = header as Json
    const gets: Uint8Array[] = []
    let at = 0
    for (const result of answer['results'] ?? []) {
      if (result.status !== 200 || result.size === undefined) continue
      gets.push(bytes.subarray(at, at + result.size))
      at += result.size
    }
    expect(at).toBe(bytes.length)
    return { answer, gets }
  }

  async results(...ops: Op[]): Promise<Json[]> {
    const { answer } = await this.request(ops)
    expect(answer['error']).toBeUndefined()
    return answer['results']
  }

  close(): void {
    clearInterval(this.#pinger)
    this.ws.terminate()
  }
}

let relay: Awaited<ReturnType<typeof startRelay>>
const sockets: Socket[] = []
const url = (path: string): string => `${relay.url()}${path}`
const post = (path: string, body: unknown): Promise<Response> => fetch(url(path), { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
async function json(response: Response): Promise<Json> {
  const text = await response.text()
  try {
    return { status: response.status, ...(JSON.parse(text) as Json) }
  } catch {
    throw new Error(`${response.url} answered ${response.status} with no JSON: ${text.slice(0, 300)}`)
  }
}

async function connect(token: string, name: string, roots: Roots, connecting: Connecting = {}): Promise<Socket> {
  const socket = new Socket(relay.url(), token, name, roots, connecting)
  sockets.push(socket)
  await new Promise((resolve, reject) => {
    socket.ws.addEventListener('open', resolve)
    socket.ws.addEventListener('error', () => reject(new Error(`The socket of ${name} failed to open.`)))
  })
  return socket
}

type Joined = { device: JoiningDevice; token: string; socket: Socket }

async function joinWith(code: string, device: JoiningDevice): Promise<Joined> {
  const answer = await json(await post('/v1/join', { invite: code, device }))
  expect(answer).toMatchObject({ status: 200, device: { id: device.id, name: device.name }, relay: RELAY_VERSION, protocol: PROTOCOL_VERSION, bucket: relay.bucket })
  const socket = await connect(answer['token'], device.name, device.roots)
  expect(await socket.message('welcome')).toMatchObject({ device: { id: device.id, name: device.name } })
  return { device, token: answer['token'], socket }
}

const claimedOf = (socket: Socket, session: string): Promise<Message> => socket.next((m) => !(m instanceof Uint8Array) && m['t'] === 'claimed' && m['session'] === session, `claimed of ${session}`)
const codeOf = (link: string): string => link.slice(link.indexOf('#') + 1)
async function invite(by: Joined): Promise<string> {
  const [made] = await by.socket.results({ op: 'invite' })
  return codeOf(made!['link'])
}
const joinNew = async (by: Joined, name: string, os?: string): Promise<Joined> => joinWith(await invite(by), machine(name, os))

const objectUrl = (key: string): string => url(`/v1/objects/${key.split('/').map(encodeURIComponent).join('/')}`)
const putObject = (token: string, key: string, body: Uint8Array | string, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(objectUrl(key), { method: 'PUT', body, headers: { authorization: `Bearer ${token}`, ...headers } })
const getObject = (token: string, key: string, headers: Record<string, string> = {}): Promise<Response> => fetch(objectUrl(key), { headers: { authorization: `Bearer ${token}`, ...headers } })

const imported = {
  mac: { id: hex(16), record: { name: `mac-${run}`, os: 'darwin', arch: 'arm64', ssh: `mac-${run}`, ...roots('/Users/jordan') } },
  old: { id: hex(16), record: { name: `old-${run}`, os: 'linux', arch: 'x64', ssh: `old-${run}`, home: '/home/old', claudeTmp: '/tmp/claude-1000', codexHome: '/home/old/.codex' } },
  session: crypto.randomUUID(),
  broken: hex(16),
}
const firstCode = hex(32)
let mac: Joined

beforeAll(async () => {
  relay = await startRelay({
    setupCode: firstCode,
    objects: {
      [`devices/${imported.mac.id}.json`]: JSON.stringify(imported.mac.record),
      [`devices/${imported.old.id}.json`]: JSON.stringify(imported.old.record),
      [`devices/${imported.broken}.json`]: '{"name":',
      [`claims/${imported.session}.json`]: JSON.stringify({ device: imported.old.id, at: '2026-11-05T06:52:05.684Z' }),
    },
  })
  mac = await joinWith(firstCode, { id: imported.mac.id, ...imported.mac.record, roots: roots('/Users/jordan') })
}, 300_000)

afterAll(async () => {
  if (mac !== undefined) {
    const cleaner = await connect(mac.token, mac.device.name, mac.device.roots)
    for (;;) {
      const [listed] = await cleaner.results({ op: 'list', prefix })
      const keys = (listed!['objects'] as Json[]).map((object) => object['key'] as string)
      if (keys.length === 0) break
      await cleaner.results({ op: 'delete', keys })
    }
  }
  for (const socket of sockets) socket.close()
  await relay?.stop()
  const left = processes().filter(({ parent }) => parent === process.pid).map(({ pid }) => `${pid} ${String(commandOf(pid))}`)
  if (left.length > 0) throw new Error(`The relay tests left processes running: ${left.join('; ')}`)
})

describe('the first start', () => {
  test('imports devices/ and claims/ into SQLite and deletes them from R2, leaving a record it cannot read', async () => {
    const [devices, claims, devicesLeft, claimsLeft] = await mac.socket.results({ op: 'devices' }, { op: 'claims' }, { op: 'list', prefix: 'devices/' }, { op: 'list', prefix: 'claims/' })
    const byId = new Map((devices!['devices'] as Json[]).map((device) => [device['id'], device]))
    expect(byId.get(imported.mac.id)).toMatchObject({ name: imported.mac.record.name, os: 'darwin', connected: true, roots: roots('/Users/jordan') })
    expect(byId.get(imported.old.id)).toMatchObject({ name: imported.old.record.name, os: 'linux', arch: 'x64', connected: false, roots: roots('/home/old') })
    expect(claims!['claims'][imported.session]).toEqual({ id: imported.old.id, name: imported.old.record.name })
    const keysLeft = [...devicesLeft!['objects'], ...claimsLeft!['objects']].map((object: Json) => object['key'])
    expect(keysLeft).toContain(`devices/${imported.broken}.json`)
    for (const key of [`devices/${imported.mac.id}.json`, `devices/${imported.old.id}.json`, `claims/${imported.session}.json`]) expect(keysLeft).not.toContain(key)
    expect(await mac.socket.results({ op: 'delete', keys: [`devices/${imported.broken}.json`] })).toEqual([{ status: 200 }])
  })
})

describe('HTTP', () => {
  test('/v1/health names the relay, its protocol and its bucket without a token', async () => {
    expect(await json(await fetch(url('/v1/health')))).toEqual({ status: 200, relay: RELAY_VERSION, protocol: PROTOCOL_VERSION, bucket: relay.bucket })
  })

  test('a route the relay lacks answers 404', async () => {
    expect(await json(await fetch(url('/v2/health')))).toMatchObject({ status: 404, error: 'missing' })
  })
})

describe('joining', () => {
  test('a setup code joins one machine, and the next setup code joins one more', async () => {
    const used = await json(await post('/v1/join', { invite: firstCode, device: machine('second') }))
    expect(used).toMatchObject({ status: 403, error: 'invite_used' })
    expect(used['message']).toContain(mac.device.name)
    const nextCode = hex(32)
    await relay.setSetupCode(nextCode)
    mac.socket = await connect(mac.token, mac.device.name, mac.device.roots)
    const setup = await joinWith(nextCode, machine('setup'))
    expect(await json(await post('/v1/join', { invite: nextCode, device: setup.device }))).toMatchObject({ status: 200, device: { id: setup.device.id } })
    expect(await json(await post('/v1/join', { invite: nextCode, device: machine('third') }))).toMatchObject({ status: 403, error: 'invite_used' })
    expect(await json(await post('/v1/join', { invite: firstCode, device: machine('third') }))).toMatchObject({ status: 403, error: 'invite_used' })
  })

  test('the setup code the Worker holds joins one machine while the Pool still holds an older one, which joins none', async () => {
    const [older, newer] = [hex(32), hex(32)]
    const split = await startSplit(newer, older)
    try {
      const origin = (await split.ready).origin
      const join = async (code: string, device: JoiningDevice): Promise<Json> =>
        json(await fetch(`${origin}/v1/join`, { method: 'POST', body: JSON.stringify({ invite: code, device }), headers: { 'content-type': 'application/json' } }))
      const setup = machine('busy-setup')
      expect(await join(newer, setup)).toMatchObject({ status: 200, device: { id: setup.id, name: setup.name } })
      const second = await join(newer, machine('busy-second'))
      expect(second).toMatchObject({ status: 403, error: 'invite_used' })
      expect(second['message']).toContain(setup.name)
      expect(await join(older, machine('busy-older'))).toMatchObject({ status: 403, error: 'invite_unknown' })
    } finally {
      await split.dispose()
    }
  })

  test('an invite joins one machine within 10 minutes, and is refused when used or unknown', async () => {
    const [made] = await mac.socket.results({ op: 'invite' })
    expect(made!['link']).toStartWith(`${relay.url()}/v1/join#`)
    expect(codeOf(made!['link'])).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(Date.parse(made!['expiresAt']) - Date.now()).toBeWithin(INVITE_MS - 60_000, INVITE_MS + 1)
    const joined = await joinWith(codeOf(made!['link']), machine('invited'))
    const used = await json(await post('/v1/join', { invite: codeOf(made!['link']), device: machine('late') }))
    expect(used).toMatchObject({ status: 403, error: 'invite_used' })
    expect(used['message']).toContain(joined.device.name)
    expect(await json(await post('/v1/join', { invite: 'K7QX2M4W9TPR6ZC3HN8JD5VB00', device: machine('stranger') }))).toMatchObject({ status: 403, error: 'invite_unknown' })
    expect(await json(await post('/v1/join', { invite: codeOf(made!['link']) }))).toMatchObject({ status: 400, error: 'invalid' })
  })

  test('a join the same machine sends again within 10 minutes of its use, as after a lost answer, joins it with a new token, and the invite still refuses any other', async () => {
    const code = await invite(mac)
    const first = await joinWith(code, machine('repeated'))
    first.socket.close()
    await first.socket.closed
    const again = await json(await post('/v1/join', { invite: code, device: first.device }))
    expect(again).toMatchObject({ status: 200, device: { id: first.device.id, name: first.device.name } })
    expect(again['token']).not.toBe(first.token)
    const stale = await connect(first.token, first.device.name, first.device.roots)
    expect(await stale.closed).toMatchObject({ code: CLOSE_UNKNOWN_TOKEN })
    const current = await connect(again['token'], first.device.name, first.device.roots)
    expect(await current.message('welcome')).toMatchObject({ device: { id: first.device.id } })
    const other = await json(await post('/v1/join', { invite: code, device: machine('other') }))
    expect(other).toMatchObject({ status: 403, error: 'invite_used' })
    expect(other['message']).toContain(first.device.name)
  })

  test('a machine with a connected machine\'s id and another name, a clone, is refused with the fix', async () => {
    const original = await joinNew(mac, 'original', 'darwin')
    const clone = { ...original.device, name: `clone-${run}` }
    const refused = await json(await post('/v1/join', { invite: await invite(mac), device: clone }))
    expect(refused).toMatchObject({ status: 409, error: 'device_live' })
    expect(refused['message']).toContain(original.device.name)
    expect(refused['message']).toContain(cloneFixFor('darwin'))
    const cloned = await connect(original.token, clone.name, clone.roots)
    expect(await cloned.closed).toMatchObject({ code: CLOSE_DEVICE_LIVE })
    expect(await original.socket.results({ op: 'claims' })).toMatchObject([{ status: 200 }])
  })

  test('a machine that connects under a new name while no socket holds the old one was renamed', async () => {
    const renamed = await joinNew(mac, 'before')
    renamed.socket.close()
    await mac.socket.next((m) => !(m instanceof Uint8Array) && m['t'] === 'presence' && m['device']['id'] === renamed.device.id && m['connected'] === false, 'presence of the renamed machine, connected false')
    const after = await connect(renamed.token, `after-${run}`, renamed.device.roots)
    expect(await after.message('welcome')).toMatchObject({ device: { id: renamed.device.id, name: `after-${run}` } })
    const [devices] = await mac.socket.results({ op: 'devices' })
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === renamed.device.id)).toMatchObject({ name: `after-${run}`, connected: true })
  })

  test('each connect brings the machine\'s roots, which devices answers from then on, and a connect without them is refused', async () => {
    const moved = await joinNew(mac, 'moved')
    moved.socket.close()
    await moved.socket.closed
    const now = { ...moved.device.roots, claudeHome: '/srv/claude-config', claudeTmp: '/var/tmp/claude-1000' }
    const back = await connect(moved.token, moved.device.name, now)
    await back.message('welcome')
    const [devices] = await mac.socket.results({ op: 'devices' })
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === moved.device.id)).toMatchObject({ roots: now, connected: true })
    const bare = await fetch(url('/v1/connect'), { headers: { upgrade: 'websocket', authorization: `Bearer ${moved.token}`, 'x-anyhost-name': moved.device.name } })
    expect(await json(bare)).toMatchObject({ status: 400, error: 'invalid', message: 'A connect names its machine\'s roots as JSON in X-Anyhost-Roots.' })
  })
})

describe('the socket', () => {
  test('answers ping with pong', async () => {
    mac.socket.send('ping')
    expect(await mac.socket.message('pong')).toEqual({ t: 'pong' })
  })

  test('counts a machine connected while its uploads arrive, though its ping waits behind them past LIVE_MS', async () => {
    const busy = await joinNew(mac, 'busy-link')
    busy.socket.silence()
    const pingArrives = Date.now() + LIVE + LIVE / 9
    for (let upload = 0; Date.now() < pingArrives; upload += 1) {
      const { answer } = await busy.socket.request([{ op: 'put', key: `${prefix}busy/${upload}`, size: 1 }], [bytesOf(1)])
      expect(answer['results']).toEqual([{ status: 200, etag: md5(bytesOf(1)) }])
      await Bun.sleep(LIVE / 9)
    }
    const [devices] = await mac.socket.results({ op: 'devices' })
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === busy.device.id)).toMatchObject({ connected: true })
    mac.socket.send({ t: 'tell', id: 'busy', to: busy.device.id, session: crypto.randomUUID(), text: '', keys: [], lines: 0, sender: '' })
    expect(await busy.socket.message('tell')).toMatchObject({ id: 'busy', from: { id: mac.device.id } })
  })

  test('closes an unknown token with 4401', async () => {
    const stranger = await connect(hex(32), 'stranger', roots('/home/stranger'))
    expect(await stranger.closed).toMatchObject({ code: CLOSE_UNKNOWN_TOKEN })
  })

  test('refuses a request over the limits whole', async () => {
    const tooMany = await mac.socket.request(Array.from({ length: MAX_OPS + 1 }, () => ({ op: 'claims' }) as const))
    expect(tooMany.answer).toMatchObject({ error: 'too_large' })
    const tooBig = await mac.socket.request([{ op: 'put', key: `${prefix}big`, size: MAX_MESSAGE_BYTES + 1 }], [bytesOf(MAX_MESSAGE_BYTES + 1)])
    expect(tooBig.answer).toMatchObject({ error: 'too_large' })
    const short = await mac.socket.request([{ op: 'put', key: `${prefix}short`, size: 10 }], [bytesOf(4)])
    expect(short.answer).toMatchObject({ error: 'invalid' })
    const [unknown] = await mac.socket.results({ op: 'rename' } as unknown as Op)
    expect(unknown).toMatchObject({ status: 400, error: 'invalid' })
  })
})

describe('ops', () => {
  test('put stores, and get answers the bytes with etag and size, or 404', async () => {
    const key = `${prefix}ops/a.txt`
    const { answer } = await mac.socket.request([{ op: 'put', key, size: 5 }], [new TextEncoder().encode('hello')])
    expect(answer['results']).toEqual([{ status: 200, etag: md5('hello') }])
    const { answer: got, gets } = await mac.socket.request([{ op: 'get', key }, { op: 'get', key: `${prefix}ops/none` }])
    expect(got['results'][0]).toEqual({ status: 200, etag: md5('hello'), size: 5 })
    expect(got['results'][1]).toEqual({ status: 404 })
    expect(new TextDecoder().decode(gets[0])).toBe('hello')
  })

  test('get with if noneMatch answers 304 with no bytes while the etag matches, and the bytes once it changed', async () => {
    const key = `${prefix}ops/unchanged.txt`
    await mac.socket.request([{ op: 'put', key, size: 3 }], [new TextEncoder().encode('one')])
    const same = await mac.socket.request([{ op: 'get', key, if: { noneMatch: md5('one') } }])
    expect(same.answer['results']).toEqual([{ status: 304, etag: md5('one') }])
    expect(same.gets).toEqual([])
    await mac.socket.request([{ op: 'put', key, size: 3 }], [new TextEncoder().encode('two')])
    const changed = await mac.socket.request([{ op: 'get', key, if: { noneMatch: md5('one') } }])
    expect(changed.answer['results']).toEqual([{ status: 200, etag: md5('two'), size: 3 }])
    expect(new TextDecoder().decode(changed.gets[0])).toBe('two')
  })

  test('put with if none or if match stores only when it holds, and a refusal names the etag there', async () => {
    const key = `${prefix}ops/conditional.txt`
    const put = async (body: string, condition: Condition): Promise<Json> =>
      (await mac.socket.request([{ op: 'put', key, size: body.length, if: condition }], [new TextEncoder().encode(body)])).answer['results'][0]
    expect(await put('one', { none: '*' })).toEqual({ status: 200, etag: md5('one') })
    expect(await put('two', { none: '*' })).toEqual({ status: 412, etag: md5('one') })
    expect(await put('three', { match: md5('one') })).toEqual({ status: 200, etag: md5('three') })
    expect(await put('four', { match: md5('one') })).toEqual({ status: 412, etag: md5('three') })
    expect(await put('five', { match: md5('five') })).toEqual({ status: 412, etag: md5('three') })
  })

  test('an answer carries get bytes up to 1 MiB, and answers 413 with size and etag for the rest', async () => {
    const big = bytesOf(700 * 1024, 1)
    const [first, second] = [`${prefix}ops/big-1`, `${prefix}ops/big-2`]
    const { answer: stored } = await mac.socket.request([{ op: 'put', key: first, size: big.length }], [big])
    expect(stored['results']).toEqual([{ status: 200, etag: md5(big) }])
    expect((await putObject(mac.token, second, big)).status).toBe(200)
    const { answer, gets } = await mac.socket.request([{ op: 'get', key: first }, { op: 'get', key: second }])
    expect(answer['results']).toEqual([
      { status: 200, etag: md5(big), size: big.length },
      { status: 413, etag: md5(big), size: big.length },
    ])
    expect(gets[0]).toEqual(big)
  })

  test('list answers keys, sizes, upload times and etags up to 1,000 at a time, with a cursor while more remain', async () => {
    const before = Date.now()
    const folder = `${prefix}ops/list/`
    for (let at = 0; at < 1001; at += MAX_OPS) {
      const ops = Array.from({ length: Math.min(MAX_OPS, 1001 - at) }, (_, index) => ({ op: 'put', key: `${folder}${String(at + index).padStart(4, '0')}`, size: 1 }) as const)
      const { answer } = await mac.socket.request(ops, [bytesOf(ops.length)])
      expect((answer['results'] as Json[]).every((result) => result['status'] === 200)).toBe(true)
    }
    const pages: Json[] = []
    let cursor: string | undefined
    do {
      const [page] = await mac.socket.results({ op: 'list', prefix: folder, ...(cursor === undefined ? {} : { cursor }) })
      expect(page!['objects'].length).toBeLessThanOrEqual(1000)
      pages.push(page!)
      cursor = page!['cursor']
    } while (cursor !== undefined)
    expect(pages.length).toBeGreaterThan(1)
    const objects = pages.flatMap((page) => page['objects'] as Json[])
    expect(objects[0]).toEqual({ key: `${folder}0000`, size: 1, uploaded: expect.any(Number), etag: md5(bytesOf(1)) })
    expect(objects.every((object) => Math.abs((object['uploaded'] as number) - before) < 5 * 60_000)).toBe(true)
    const keys = objects.map((object) => object['key'] as string)
    expect(keys).toEqual(Array.from({ length: 1001 }, (_, index) => `${folder}${String(index).padStart(4, '0')}`))
    const [tooMany] = await mac.socket.results({ op: 'delete', keys })
    expect(tooMany).toMatchObject({ status: 400, error: 'invalid' })
    expect(await mac.socket.results({ op: 'delete', keys: keys.slice(0, 1000) }, { op: 'delete', keys: keys.slice(1000) })).toEqual([{ status: 200 }, { status: 200 }])
    const [empty] = await mac.socket.results({ op: 'list', prefix: folder })
    expect(empty).toEqual({ status: 200, objects: [] })
  })

  test('claim takes a free session, refuses one another machine holds, and takes it over with take', async () => {
    const other = await joinNew(mac, 'claimer')
    const session = crypto.randomUUID()
    expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    expect(await other.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 409, holder: { id: mac.device.id, name: mac.device.name } }])
    expect(await other.socket.results({ op: 'claim', session, take: true })).toEqual([{ status: 200, told: true }])
    const [claims] = await mac.socket.results({ op: 'claims' })
    expect(claims!['claims'][session]).toEqual({ id: other.device.id, name: other.device.name })
  })

  test('claims with a prefix answers only the sessions whose id begins with it', async () => {
    const stem = hex(4)
    const under = [`${stem}-${crypto.randomUUID()}`, `${stem}${'f'.repeat(4)}-${crypto.randomUUID()}`]
    const before = `${stem.slice(0, -1)}-${crypto.randomUUID()}`
    const after = `${stem.slice(0, -1)}${String.fromCharCode(stem.charCodeAt(stem.length - 1) + 1)}-${crypto.randomUUID()}`
    for (const session of [...under, before, after]) expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    const [claims] = await mac.socket.results({ op: 'claims', prefix: stem })
    expect(Object.keys(claims!['claims']).sort()).toEqual([...under].sort())
    expect(claims!['claims'][under[0]!]).toEqual({ id: mac.device.id, name: mac.device.name })
    const [all] = await mac.socket.results({ op: 'claims' })
    expect(Object.keys(all!['claims'])).toEqual(expect.arrayContaining([...under, before, after]))
  })

  test('every change of a holder gets the next number and reaches every machine once, and changes answers only those after a number', async () => {
    const other = await joinNew(mac, 'follower')
    const session = crypto.randomUUID()
    const [before] = await other.socket.results({ op: 'changes', since: 0 })
    const last = before!['last'] as number
    await mac.socket.results({ op: 'claim', session, take: false })
    const claimed = { t: 'claimed', changed: last + 1, session, device: mac.device.id, wanted: '' }
    expect(await claimedOf(other.socket, session)).toEqual(claimed)
    expect(await claimedOf(mac.socket, session)).toEqual(claimed)
    await mac.socket.results({ op: 'claim', session, take: false })
    await other.socket.none('claimed', 500)
    await other.socket.results({ op: 'claim', session, take: true })
    expect(await claimedOf(mac.socket, session)).toEqual({ t: 'claimed', changed: last + 2, session, device: other.device.id, wanted: '' })
    expect(await other.socket.results({ op: 'changes', since: last })).toEqual([{ status: 200, changes: [{ ...claimed, changed: last + 2, device: other.device.id }], last: last + 2 }])
    const back = await connect(other.token, other.device.name, other.device.roots)
    expect(await back.message('welcome')).toMatchObject({ changed: last + 2 })
  })

  test('forget empties the holder of a session only for its holder, and a list and a take after it see no holder', async () => {
    const other = await joinNew(mac, 'forgetter')
    const session = crypto.randomUUID()
    await mac.socket.results({ op: 'claim', session, take: false })
    expect(await other.socket.results({ op: 'forget', session })).toEqual([{ status: 409, holder: { id: mac.device.id, name: mac.device.name } }])
    expect(await mac.socket.results({ op: 'forget', session })).toEqual([{ status: 200 }])
    expect(await claimedOf(other.socket, session)).toMatchObject({ device: mac.device.id })
    expect(await claimedOf(other.socket, session)).toMatchObject({ device: '' })
    expect(await mac.socket.results({ op: 'claims', prefix: session })).toEqual([{ status: 200, claims: {} }])
    expect(await mac.socket.results({ op: 'forget', session })).toEqual([{ status: 200 }])
    expect(await other.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
  })

  test("a forget of a borrow leaves a claim its machine took since, as an open while a rewrite borrows the session, and a borrow of a claim the machine holds is refused", async () => {
    const job = await connect(mac.token, mac.device.name, mac.device.roots, { isMachineLink: false })
    const opened = crypto.randomUUID()
    const held = crypto.randomUUID()
    const rewritten = crypto.randomUUID()
    const holder = { id: mac.device.id, name: mac.device.name }

    const borrowed = await job.results({ op: 'claim', session: opened, take: false, borrow: true })
    await mac.socket.results({ op: 'claim', session: opened, take: true }, { op: 'claim', session: held, take: true })
    const refused = await job.results({ op: 'claim', session: held, take: false, borrow: true })
    await job.results({ op: 'claim', session: rewritten, take: false, borrow: true })
    const forgotten = await job.results({ op: 'forget', session: opened, borrow: true }, { op: 'forget', session: held, borrow: true }, { op: 'forget', session: rewritten, borrow: true })
    const [claims] = await mac.socket.results({ op: 'claims' })

    expect(borrowed).toEqual([{ status: 200, told: true }])
    expect(refused).toEqual([{ status: 409, holder }])
    expect(forgotten).toEqual([{ status: 200 }, { status: 200 }, { status: 200 }])
    expect([opened, held, rewritten].map((session) => claims!['claims'][session])).toEqual([holder, holder, undefined])
  })

  test('devices lists every joined machine with its roots, whether it is connected and the newest anyhost it connected with, none for one that sent no version', async () => {
    const [devices] = await mac.socket.results({ op: 'devices' })
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === mac.device.id)).toEqual({
      id: mac.device.id,
      name: mac.device.name,
      os: 'darwin',
      arch: 'arm64',
      roots: roots('/Users/jordan'),
      connected: true,
      seenAt: expect.any(String),
      program: '',
    })
  })
})

describe('objects over HTTP', () => {
  test('PUT /v1/objects honours If-None-Match and If-Match, and needs a Content-Length', async () => {
    const key = `${prefix}http/frame.zst`
    expect(await json(await putObject(mac.token, key, 'first', { 'if-none-match': '*' }))).toEqual({ status: 200, etag: md5('first') })
    expect(await json(await putObject(mac.token, key, 'again', { 'if-none-match': '*' }))).toMatchObject({ status: 412, error: 'precondition', etag: md5('first') })
    expect(await json(await putObject(mac.token, key, 'second', { 'if-match': `"${md5('first')}"` }))).toEqual({ status: 200, etag: md5('second') })
    expect(await json(await putObject(mac.token, key, 'third', { 'if-match': `"${md5('first')}"` }))).toMatchObject({ status: 412, etag: md5('second') })
    const unsized = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('no length'))
        controller.close()
      },
    })
    const chunked = await json(await fetch(objectUrl(`${key}.chunked`), { method: 'PUT', body: unsized, headers: { authorization: `Bearer ${mac.token}` } }))
    expect(chunked).toMatchObject({ status: 411, error: 'length_required' })
  })

  test('a multipart upload stores its parts as one object, which If-None-Match: * refuses to replace', async () => {
    const key = `${prefix}http/multipart.bin`
    const [first, last] = [bytesOf(5 * 2 ** 20, 1), bytesOf(1000, 2)]
    const upload = (method: string, query: string, body?: Uint8Array | string, headers: Record<string, string> = {}): Promise<Json> =>
      fetch(`${objectUrl(key)}?${query}`, { method, ...(body === undefined ? {} : { body }), headers: { authorization: `Bearer ${mac.token}`, 'if-none-match': '*', ...headers } }).then(json)

    const { uploadId } = (await upload('POST', 'uploads')) as { uploadId: string }
    const parts = [
      { partNumber: 1, etag: ((await upload('PUT', `partNumber=1&uploadId=${uploadId}`, first)) as { etag: string }).etag },
      { partNumber: 2, etag: ((await upload('PUT', `partNumber=2&uploadId=${uploadId}`, last)) as { etag: string }).etag },
    ]
    const completed = await upload('POST', `uploadId=${uploadId}`, JSON.stringify({ parts }))
    const whole = new Uint8Array(await (await getObject(mac.token, key)).arrayBuffer())

    expect(completed).toMatchObject({ status: 200, etag: expect.any(String) })
    expect(whole.length).toBe(first.length + last.length)
    expect([whole[0], whole.at(-1)]).toEqual([1, 2])
    expect(await upload('POST', 'uploads')).toMatchObject({ status: 412, error: 'precondition' })
  })

  test('GET /v1/objects streams the object with ETag, Content-Length and Last-Modified, and a Range of it', async () => {
    const key = `${prefix}http/range.bin`
    const body = Uint8Array.from({ length: 256 }, (_, index) => index)
    expect((await putObject(mac.token, key, body)).status).toBe(200)
    const whole = await getObject(mac.token, key)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('etag')).toBe(`"${md5(body)}"`)
    expect(whole.headers.get('content-length')).toBe('256')
    expect(Date.parse(whole.headers.get('last-modified') ?? '')).not.toBeNaN()
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(body)
    const part = await getObject(mac.token, key, { range: 'bytes=10-19' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 10-19/256')
    expect(part.headers.get('content-length')).toBe('10')
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(body.subarray(10, 20))
    const rest = await getObject(mac.token, key, { range: 'bytes=250-' })
    expect(rest.headers.get('content-range')).toBe('bytes 250-255/256')
    expect(new Uint8Array(await rest.arrayBuffer())).toEqual(body.subarray(250))
    const tail = await getObject(mac.token, key, { range: 'bytes=-4' })
    expect(tail.headers.get('content-range')).toBe('bytes 252-255/256')
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(body.subarray(252))
    expect(await json(await getObject(mac.token, `${prefix}http/none`))).toMatchObject({ status: 404, error: 'missing' })
  })

  test('a GET whose range starts past the object\'s end answers 416, and any other error of R2 on a ranged GET 503', async () => {
    const key = `${prefix}http/short.bin`
    const body = Uint8Array.from({ length: 256 }, (_, index) => index)
    expect((await putObject(mac.token, key, body)).status).toBe(200)
    const past = await getObject(mac.token, key, { range: 'bytes=300-' })
    expect(past.status).toBe(200)
    expect(past.headers.get('content-range')).toBeNull()
    expect(new Uint8Array(await past.arrayBuffer())).toEqual(body)
    const failed = await json(await getObject(mac.token, `${prefix}http/${'k'.repeat(1100)}`, { range: 'bytes=10-' }))
    expect(failed).toMatchObject({ status: 503, error: 'unavailable' })
    expect(failed['message']).toContain('(10020)')
  })

  test('an unknown token is refused with 401', async () => {
    expect(await json(await getObject(hex(32), `${prefix}http/range.bin`))).toMatchObject({ status: 401, error: 'unknown_token' })
    expect(await json(await putObject(hex(32), `${prefix}http/x`, 'x'))).toMatchObject({ status: 401, error: 'unknown_token' })
  })
})

describe('the holder', () => {
  test('a put with holder is refused with 409 once another machine took the session, on the socket and over HTTP', async () => {
    const taker = await joinNew(mac, 'taker')
    const session = crypto.randomUUID()
    const frame = (start: number): string => `${prefix}journals/${session}/hot/${String(start).padStart(16, '0')}.zst`
    expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    const { answer: written } = await mac.socket.request([{ op: 'put', key: frame(0), size: 3, if: { none: '*' }, holder: session }], [bytesOf(3)])
    expect(written['results']).toEqual([{ status: 200, etag: md5(bytesOf(3)) }])
    expect((await putObject(mac.token, frame(3), 'abc', { 'if-none-match': '*', 'x-anyhost-holder': session })).status).toBe(200)
    expect((await putObject(taker.token, `${prefix}free`, 'abc', { 'x-anyhost-holder': crypto.randomUUID() })).status).toBe(200)
    expect(await taker.socket.results({ op: 'claim', session, take: true })).toEqual([{ status: 200, told: true }])
    const { answer: refused } = await mac.socket.request([{ op: 'put', key: frame(6), size: 3, if: { none: '*' }, holder: session }], [bytesOf(3)])
    expect(refused['results']).toEqual([{ status: 409, holder: { id: taker.device.id, name: taker.device.name } }])
    expect(await json(await putObject(mac.token, frame(6), 'abc', { 'if-none-match': '*', 'x-anyhost-holder': session }))).toMatchObject({
      status: 409,
      error: 'held',
      holder: { id: taker.device.id, name: taker.device.name },
    })
    const [listed] = await taker.socket.results({ op: 'list', prefix: `${prefix}journals/${session}/` })
    expect((listed!['objects'] as Json[]).map((object) => object['key'])).toEqual([frame(0), frame(3)])
  })

  test("the first frame of a session no machine holds claims it for its writer, on the socket and over HTTP, and refuses another machine's frame after it", async () => {
    const other = await joinNew(mac, 'second-writer')
    const [bySocket, byHttp] = [crypto.randomUUID(), crypto.randomUUID()]
    const frame = (session: string, start: number): string => `${prefix}journals/${session}/hot/${String(start).padStart(16, '0')}.zst`
    const { answer: written } = await mac.socket.request([{ op: 'put', key: frame(bySocket, 0), size: 3, if: { none: '*' }, holder: bySocket }], [bytesOf(3)])
    expect(written['results']).toEqual([{ status: 200, etag: md5(bytesOf(3)) }])
    expect((await putObject(mac.token, frame(byHttp, 0), 'abc', { 'if-none-match': '*', 'x-anyhost-holder': byHttp })).status).toBe(200)

    for (const session of [bySocket, byHttp]) {
      const [claims] = await other.socket.results({ op: 'claims', prefix: session })
      expect(claims!['claims']).toEqual({ [session]: { id: mac.device.id, name: mac.device.name } })
      const { answer: refused } = await other.socket.request([{ op: 'put', key: frame(session, 3), size: 3, if: { none: '*' }, holder: session }], [bytesOf(3)])
      expect(refused['results']).toEqual([{ status: 409, holder: { id: mac.device.id, name: mac.device.name } }])
    }
  })

  test('a takeover answers only after the frame a streaming PUT is writing landed, or that PUT is refused', async () => {
    const taker = await joinNew(mac, 'waiter')
    const session = crypto.randomUUID()
    const key = `${prefix}journals/${session}/hot/0000000000000000.zst`
    expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    const size = 64 * 1024
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let sent = 0; sent < size; sent += 8 * 1024) {
          controller.enqueue(bytesOf(8 * 1024, 3))
          await Bun.sleep(375)
        }
        controller.close()
      },
    })
    const putting = fetch(objectUrl(key), { method: 'PUT', body, headers: { authorization: `Bearer ${mac.token}`, 'content-length': String(size), 'x-anyhost-holder': session } }).then(async (response) => ({
      status: response.status,
      at: performance.now(),
    }))
    await Bun.sleep(1000)
    const takeAt = performance.now()
    const [taken] = await taker.socket.results({ op: 'claim', session, take: true })
    const takenAt = performance.now()
    expect(taken).toEqual({ status: 200, told: true })
    const put = await putting
    const [got] = await taker.socket.results({ op: 'get', key })
    if (put.status === 200) {
      expect(takenAt - takeAt).toBeGreaterThan(1000)
      expect(put.at).toBeLessThanOrEqual(takenAt + 50)
      expect(got).toMatchObject({ status: 200, size })
    } else {
      expect(put.status).toBe(409)
      expect(got).toEqual({ status: 404 })
    }
    console.log(`The streaming PUT answered ${put.status} at ${Math.round(put.at - takeAt)} ms, and the takeover at ${Math.round(takenAt - takeAt)} ms.`)
  })

  test('a takeover waits for the frames a request is writing on the socket', async () => {
    const taker = await joinNew(mac, 'socket-waiter')
    const session = crypto.randomUUID()
    const frame = bytesOf(MAX_MESSAGE_BYTES - 64, 5)
    const key = `${prefix}journals/${session}/hot/0000000000000000.zst`
    expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    const writing = mac.socket.request([{ op: 'put', key, size: frame.length, if: { none: '*' }, holder: session }], [frame])
    const [taken] = await taker.socket.results({ op: 'claim', session, take: true })
    const [got] = await taker.socket.results({ op: 'get', key })
    const { answer } = await writing
    if (answer['results'][0].status === 200) expect(got).toMatchObject({ status: 200, size: frame.length })
    else expect(answer['results'][0]).toMatchObject({ status: 409, holder: { id: taker.device.id } })
    expect(taken).toEqual({ status: 200, told: true })
  })

  test('two takes while the offline holder\'s PUT streams both answer after the PUT ended, the first with the holder it took the session from', async () => {
    const away = await joinNew(mac, 'twice-away')
    const taker = await joinNew(mac, 'twice-taker')
    const session = crypto.randomUUID()
    expect(await away.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    away.socket.close()
    await away.socket.closed
    await Bun.sleep(500)
    const size = 64 * 1024
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let sent = 0; sent < size; sent += 8 * 1024) {
          controller.enqueue(bytesOf(8 * 1024, 4))
          await Bun.sleep(375)
        }
        controller.close()
      },
    })
    const key = `${prefix}journals/${session}/hot/0000000000000000.zst`
    const putting = fetch(objectUrl(key), { method: 'PUT', body, headers: { authorization: `Bearer ${away.token}`, 'content-length': String(size), 'x-anyhost-holder': session } }).then((response) => ({
      status: response.status,
      at: performance.now(),
    }))
    await Bun.sleep(1000)
    const next = await connect(taker.token, taker.device.name, taker.device.roots)
    await next.message('welcome')
    const take = (on: Socket) => on.results({ op: 'claim', session, take: true }).then(([answer]) => ({ answer, at: performance.now() }))
    const first = take(taker.socket)
    const again = take(next)
    const answers = await Promise.all([first, again])
    const put = await putting
    const untold = { status: 200, previous: { id: away.device.id, name: away.device.name }, told: false }
    expect(answers.map(({ answer }) => answer)).toEqual(expect.arrayContaining([untold, { status: 200, told: true }]))
    if (put.status === 200) for (const { at } of answers) expect(put.at).toBeLessThanOrEqual(at + 50)
    else expect(put.status).toBe(409)
  })

  test('a holder that was offline when another machine took its session reads the new holder from changes at its next welcome', async () => {
    const away = await joinNew(mac, 'away')
    const session = crypto.randomUUID()
    expect(await away.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    const [read] = await away.socket.results({ op: 'changes', since: 0 })
    away.socket.close()
    await away.socket.closed
    await Bun.sleep(500)
    expect(await mac.socket.results({ op: 'claim', session, take: true })).toEqual([{ status: 200, previous: { id: away.device.id, name: away.device.name }, told: false }])
    const back = await connect(away.token, away.device.name, away.device.roots)
    expect(((await back.message('welcome'))['changed'] as number) > (read!['last'] as number)).toBe(true)
    const [since] = await back.results({ op: 'changes', since: read!['last'] as number })
    expect((since!['changes'] as Json[]).find((change) => change['session'] === session)).toMatchObject({ device: mac.device.id })
  })

  test("a take of a session whose holder's socket is open but silent past LIVE_MS answers told false with previous and closes that socket, while a holder that pinged answers told true and hears the new holder at once", async () => {
    const asleep = await joinNew(mac, 'asleep')
    const awake = await joinNew(mac, 'awake')
    const [sleeping, pinging] = [crypto.randomUUID(), crypto.randomUUID()]
    expect(await asleep.socket.results({ op: 'claim', session: sleeping, take: false })).toEqual([{ status: 200, told: true }])
    expect(await awake.socket.results({ op: 'claim', session: pinging, take: false })).toEqual([{ status: 200, told: true }])
    asleep.socket.silence()
    await Bun.sleep(LIVE + LIVE / 2)

    expect(await mac.socket.results({ op: 'claim', session: sleeping, take: true })).toEqual([{ status: 200, previous: { id: asleep.device.id, name: asleep.device.name }, told: false }])
    expect(await mac.socket.results({ op: 'claim', session: pinging, take: true })).toEqual([{ status: 200, told: true }])
    expect(await claimedOf(awake.socket, pinging)).toMatchObject({ device: awake.device.id })
    expect(await claimedOf(awake.socket, pinging)).toMatchObject({ device: mac.device.id })
    const [devices] = await mac.socket.results({ op: 'devices' })
    const connected = (id: string): unknown => (devices!['devices'] as Json[]).find((device) => device['id'] === id)?.['connected']
    expect([connected(asleep.device.id), connected(awake.device.id)]).toEqual([false, true])
    expect(await asleep.socket.closed).toEqual({ code: 1000, reason: `The relay heard nothing on this socket for ${LIVE / 1000} seconds` })
  })

  test("a want names the machine a session should run on and a start's spec, reaches every machine with its holder as claimed and in changes, and the next want replaces all of it", async () => {
    const worker = await joinNew(mac, 'wanted-on')
    const session = crypto.randomUUID()
    const [before] = await worker.socket.results({ op: 'changes', since: 0 })
    await mac.socket.results({ op: 'claim', session, take: false })
    const spec = { repo: 'git@github.com:acme/trip.git', prompt: 'Plan the trip' }
    expect(await mac.socket.results({ op: 'want', session, device: worker.device.id, spec })).toEqual([{ status: 200 }])
    expect(await claimedOf(worker.socket, session)).toMatchObject({ device: mac.device.id, wanted: '' })
    expect(await claimedOf(worker.socket, session)).toEqual({ t: 'claimed', changed: (before!['last'] as number) + 2, session, device: mac.device.id, wanted: worker.device.id, spec })
    expect(await worker.socket.results({ op: 'want', session, device: '', error: 'The checkout is gone' })).toEqual([{ status: 200 }])
    const [since] = await worker.socket.results({ op: 'changes', since: (before!['last'] as number) + 2 })
    expect(since!['changes']).toEqual([{ t: 'claimed', changed: (before!['last'] as number) + 3, session, device: mac.device.id, wanted: '', error: 'The checkout is gone' }])
    expect((await mac.socket.results({ op: 'want', session, device: 'x', spec: [] as never }))[0]).toMatchObject({ status: 400, error: 'invalid' })
    expect(await mac.socket.results({ op: 'want', session, device: '', if: { wanted: worker.device.id } })).toEqual([{ status: 409, wanted: '' }])
    expect(await mac.socket.results({ op: 'want', session, device: worker.device.id, if: { wanted: '' } })).toEqual([{ status: 200 }])
  })

  test('a take sent again after the machine it took the session from was removed answers told true', async () => {
    const away = await joinNew(mac, 'removed-holder')
    const session = crypto.randomUUID()
    expect(await away.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    away.socket.close()
    await away.socket.closed
    await Bun.sleep(500)
    expect(await mac.socket.results({ op: 'claim', session, take: true })).toEqual([{ status: 200, previous: { id: away.device.id, name: away.device.name }, told: false }])
    expect(await mac.socket.results({ op: 'remove', device: away.device.id })).toEqual([{ status: 200 }])
    expect(await mac.socket.results({ op: 'claim', session, take: true })).toEqual([{ status: 200, told: true }])
  })

  test('a take if gone of a session whose holder sent a request just before its link broke answers told false once the other machines heard that holder gone', async () => {
    const lost = await joinNew(mac, 'lost-link')
    const session = crypto.randomUUID()
    expect(await lost.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    lost.socket.send(encodeMessage(REQUEST, { id: 0, ops: [{ op: 'claims', prefix: session }] }, []))
    lost.socket.ws.terminate()
    await mac.socket.next((m) => !(m instanceof Uint8Array) && m['t'] === 'presence' && m['device']['id'] === lost.device.id && m['connected'] === false, `presence of ${lost.device.name}, connected false`)

    const [devices] = await mac.socket.results({ op: 'devices' })
    const taken = await mac.socket.results({ op: 'claim', session, take: true, if: { gone: true } })

    expect((devices!['devices'] as Json[]).find((device) => device['id'] === lost.device.id)?.['connected']).toBe(false)
    expect(taken).toEqual([{ status: 200, previous: { id: lost.device.id, name: lost.device.name }, told: false }])
  })
})

describe('remove', () => {
  test('closes the machine\'s sockets with 4403 and refuses its token on every route, until it joins again', async () => {
    const gone = await joinNew(mac, 'gone')
    const second = await connect(gone.token, gone.device.name, gone.device.roots)
    await second.message('welcome')
    expect(await mac.socket.results({ op: 'remove', device: gone.device.id })).toEqual([{ status: 200 }])
    expect(await gone.socket.closed).toMatchObject({ code: CLOSE_REMOVED })
    expect(await second.closed).toMatchObject({ code: CLOSE_REMOVED })
    expect(await json(await getObject(gone.token, `${prefix}http/range.bin`))).toMatchObject({ status: 403, error: 'removed' })
    expect(await json(await putObject(gone.token, `${prefix}gone`, 'x'))).toMatchObject({ status: 403, error: 'removed' })
    const refused = await connect(gone.token, gone.device.name, gone.device.roots)
    expect(await refused.closed).toMatchObject({ code: CLOSE_REMOVED })
    expect(await mac.socket.results({ op: 'remove', device: hex(16) })).toMatchObject([{ status: 404, error: 'unknown_device' }])
    const rejoined = await joinWith(await invite(mac), gone.device)
    expect((await getObject(rejoined.token, `${prefix}http/range.bin`)).status).toBe(200)
    expect(await json(await getObject(gone.token, `${prefix}http/range.bin`))).toMatchObject({ status: 401 })
  })

  test('a remove sent again answers 200 as the first did', async () => {
    const gone = await joinNew(mac, 'removed-twice')
    expect(await mac.socket.results({ op: 'remove', device: gone.device.id })).toEqual([{ status: 200 }])
    expect(await mac.socket.results({ op: 'remove', device: gone.device.id })).toEqual([{ status: 200 }])
    expect(await gone.socket.closed).toMatchObject({ code: CLOSE_REMOVED })
  })

  test('devices answers a removed machine with when it was removed and the roots its sessions were written at', async () => {
    const gone = await joinNew(mac, 'removed')
    const removedAt = Date.now()
    expect(await mac.socket.results({ op: 'remove', device: gone.device.id })).toEqual([{ status: 200 }])
    const [devices] = await mac.socket.results({ op: 'devices' })
    const listed = (devices!['devices'] as Json[]).find((device) => device['id'] === gone.device.id)
    expect(Math.abs(Date.parse(listed!['removedAt']) - removedAt)).toBeLessThan(120_000)
    expect(listed).toMatchObject({ name: gone.device.name, roots: gone.device.roots, connected: false })
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === mac.device.id)).not.toHaveProperty('removedAt')
    await joinWith(await invite(mac), gone.device)
    const [again] = await mac.socket.results({ op: 'devices' })
    expect((again!['devices'] as Json[]).find((device) => device['id'] === gone.device.id)).not.toHaveProperty('removedAt')
  })
})

describe('the program version', () => {
  const older = (version: string, kept: string): string => `anyhost ${version} is older than anyhost ${kept}, which this machine connected with.`
  const welcomedWith = async (machine: Joined, version: string): Promise<void> => {
    const socket = await connect(machine.token, machine.device.name, machine.device.roots, { version })
    await socket.message('welcome')
    socket.close()
    await socket.closed
  }

  test('a machine that connected with an anyhost is refused with 4426 by an older one and by one that names no version, and a newer one raises what it keeps', async () => {
    const machine = await joinNew(mac, 'versioned')
    const { token, device } = machine
    await welcomedWith(machine, '0.9.0')
    expect(await (await connect(token, device.name, device.roots, { version: '0.8.0' })).closed).toEqual({ code: CLOSE_OLDER_PROGRAM, reason: older('0.8.0', '0.9.0') })
    expect(await (await connect(token, device.name, device.roots)).closed).toEqual({ code: CLOSE_OLDER_PROGRAM, reason: 'This anyhost names no version, and this machine connected with anyhost 0.9.0.' })
    await welcomedWith(machine, '0.9.1')
    expect(await (await connect(token, device.name, device.roots, { version: '0.9.0' })).closed).toEqual({ code: CLOSE_OLDER_PROGRAM, reason: older('0.9.0', '0.9.1') })
    await welcomedWith(machine, '0.10.0')
    expect(await (await connect(token, device.name, device.roots, { version: '0.9.1' })).closed).toEqual({ code: CLOSE_OLDER_PROGRAM, reason: older('0.9.1', '0.10.0') })
  })

  test('an object PUT or GET of an older anyhost answers 426, and the PUT writes nothing', async () => {
    const machine = await joinNew(mac, 'versioned-objects')
    await welcomedWith(machine, '0.9.0')
    const key = `${prefix}versioned/frame.zst`
    expect(await json(await putObject(machine.token, key, 'older', { 'x-anyhost-version': '0.8.0' }))).toEqual({ status: 426, error: 'older_program', message: older('0.8.0', '0.9.0') })
    expect(await json(await getObject(machine.token, key, { 'x-anyhost-version': '0.8.0' }))).toEqual({ status: 426, error: 'older_program', message: older('0.8.0', '0.9.0') })
    expect(await json(await getObject(machine.token, key, { 'x-anyhost-version': '0.9.0' }))).toMatchObject({ status: 404, error: 'missing' })
  })

  test('a join with a new invite forgets the kept version, so an older anyhost connects again', async () => {
    const machine = await joinNew(mac, 'rolled-back')
    await welcomedWith(machine, '0.9.0')
    const rejoined = await json(await post('/v1/join', { invite: await invite(mac), device: machine.device }))
    expect(rejoined).toMatchObject({ status: 200, device: { id: machine.device.id } })
    const back = await connect(rejoined['token'], machine.device.name, machine.device.roots, { version: '0.8.0' })
    expect(await back.message('welcome')).toMatchObject({ device: { id: machine.device.id } })
  })
})

describe('messages between machines', () => {
  test('tell and told reach the other machine with from, and a message to a machine with no socket answers offline', async () => {
    const target = await joinNew(mac, 'target')
    const session = crypto.randomUUID()
    const tell = { t: 'tell', id: 't1', to: target.device.id, session, text: 'Plan the trip', keys: [], lines: 0, sender: '' }
    mac.socket.send(tell)
    expect(await target.socket.message('tell')).toEqual({ ...tell, from: { id: mac.device.id, name: mac.device.name } })
    target.socket.send({ t: 'told', id: 't1', to: mac.device.id, status: 'idle', screen: '' })
    expect(await mac.socket.message('told')).toEqual({ t: 'told', id: 't1', to: mac.device.id, status: 'idle', screen: '', from: { id: target.device.id, name: target.device.name } })
    mac.socket.send({ ...tell, id: 't2', to: imported.old.id })
    expect(await mac.socket.message('offline')).toEqual({ t: 'offline', id: 't2', to: imported.old.id })
    mac.socket.send({ t: 'claimed', changed: 1, session, device: target.device.id, wanted: '', to: target.device.id })
    expect(await mac.socket.message('invalid')).toMatchObject({ message: 'Only the relay sends claimed.' })
    await target.socket.none('claimed')
  })
})

describe('presence', () => {
  const presenceOf = (on: Joined, of: Joined, connected: boolean, ms?: number): Promise<Message> =>
    on.socket.next((m) => !(m instanceof Uint8Array) && m['t'] === 'presence' && m['device']['id'] === of.device.id && m['connected'] === connected, `presence of ${of.device.name}, connected ${connected}`, ms)

  test('a machine hears every other link that is up at its welcome, each link that comes up after, and each that closes, and no machine sends presence itself', async () => {
    const first = await joinNew(mac, 'present-first')
    const second = await joinNew(mac, 'present-second')
    expect(await presenceOf(second, first, true)).toEqual({ t: 'presence', device: { id: first.device.id, name: first.device.name }, connected: true })
    expect(await presenceOf(first, second, true)).toEqual({ t: 'presence', device: { id: second.device.id, name: second.device.name }, connected: true })
    second.socket.close()
    expect(await presenceOf(first, second, false)).toEqual({ t: 'presence', device: { id: second.device.id, name: second.device.name }, connected: false })
    first.socket.send({ t: 'presence', to: mac.device.id, device: { id: second.device.id, name: second.device.name }, connected: true })
    expect(await first.socket.message('invalid')).toMatchObject({ message: 'Only the relay sends presence.' })
  })

  test("a machine hears another machine's link go dead once that machine's socket stays silent past LIVE_MS, with no message sent meanwhile", async () => {
    const awake = await joinNew(mac, 'present-awake')
    const asleep = await joinNew(mac, 'present-asleep')
    await presenceOf(awake, asleep, true)
    asleep.socket.silence()
    expect(await presenceOf(awake, asleep, false, 2 * LIVE + 15_000)).toEqual({ t: 'presence', device: { id: asleep.device.id, name: asleep.device.name }, connected: false })
    const [devices] = await awake.socket.results({ op: 'devices' })
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === asleep.device.id)).toMatchObject({ connected: false })
  })

  test("only a machine's own link shows it connected: while that link is down, a job's socket and a command's socket under its id tell no machine it came up, devices lists it not connected, and a message to it is answered offline", async () => {
    const observer = await joinNew(mac, 'present-observer')
    const busy = await joinNew(mac, 'present-busy')
    await presenceOf(observer, busy, true)
    busy.socket.close()
    await presenceOf(observer, busy, false)

    const job = await connect(busy.token, busy.device.name, busy.device.roots, { isMachineLink: false })
    const command = await connect(busy.token, busy.device.name, busy.device.roots, { isMachineLink: false })
    await Promise.all([job.message('welcome'), command.message('welcome')])
    const [devices] = await observer.socket.results({ op: 'devices' })
    const heard = observer.socket.heard('presence').filter((m) => m['device']['id'] === busy.device.id)
    observer.socket.send({ t: 'list', id: 'job-test', to: busy.device.id })

    expect(heard).toEqual([])
    expect((devices!['devices'] as Json[]).find((device) => device['id'] === busy.device.id)).toMatchObject({ connected: false })
    expect(await observer.socket.message('offline')).toEqual({ t: 'offline', id: 'job-test', to: busy.device.id })
  })
})

describe('the Board', () => {
  const atOnce = async (request: Request): Promise<Request> => {
    const url = new URL(request.url)
    if (url.searchParams.has('wait')) url.searchParams.set('wait', '0')
    if (request.method !== 'POST' || !url.pathname.endsWith('/tasks/claim')) return new Request(url.toString(), request)
    const body = JSON.parse(await request.text()) as Json
    return new Request(url.toString(), { method: 'POST', headers: request.headers, body: JSON.stringify({ ...body, wait: 0 }) })
  }
  const boardFor = (token: string, headers: Record<string, string> = {}, isAtOnce = false) => {
    const sent = async (input: string, init?: RequestInit): Promise<Response> => {
      const asked = new Request(input, init)
      const request = isAtOnce ? await atOnce(asked) : asked
      request.headers.set('authorization', `Bearer ${token}`)
      for (const [name, value] of Object.entries(headers)) request.headers.set(name, value)
      return fetch(request)
    }
    return boardOf({ backend: http(url('/v1/board'), { fetch: sent as typeof fetch }) })
  }

  test("the Pool serves Vercel Board's HTTP protocol to a joined machine, and passes Board's conformance suite but for the long-poll it refuses to hold", async () => {
    const report = await conformance(boardFor(mac.token, {}, true).as(null), { withHeaders: (headers) => boardFor(mac.token, headers, true).as(null) })
    expect(report.checks.filter((check) => check.status === 'failed').map(({ group, name }) => `${group} | ${name}`)).toEqual(['core | holds a long-poll open until the next event'])
    expect(report.checks.filter((check) => check.status === 'skipped').map(({ group, name }) => `${group} | ${name}`)).toEqual([
      'grants | lets everyone narrow what something else lets in, and lets no one in itself',
      'grants | caps a person by their team role, so a viewer reads but neither posts nor manages',
      'grants | names an app by its slug or client ID, keeps it by client ID, and every app as a group',
      'grants | lets a member grant on a pattern after a lock under it',
      'grants | lets a project on another team in, in its environments',
    ])
  }, 300_000)

  test('/v1/usage answers a joined machine the calls, rows read and rows written of each kind of request, and refuses an unknown token', async () => {
    await boardFor(mac.token).as(null).post('usage', 'counted')
    const usage = await json(await fetch(url('/v1/usage'), { headers: { authorization: `Bearer ${mac.token}` } }))
    const counted = { ...Object.assign({}, ...Object.values(usage['days'] as Record<string, Json>)), ...(usage['unflushed'] as Json) } as Record<string, Json>
    expect(usage['status']).toBe(200)
    const posts = counted['board POST /messages']!
    expect([posts['count'] > 0, posts['read'] > 0, posts['written'] > 0]).toEqual([true, true, true])
    expect((await fetch(url('/v1/usage'), { headers: { authorization: `Bearer ${hex(32)}` } })).status).toBe(401)
  })

  test('the Board answers at once and refuses a request that asks it to wait or to stream, with what to do instead', async () => {
    const headers = { authorization: `Bearer ${mac.token}` }
    const refusals = await Promise.all([
      fetch(url('/v1/board/events?wait=30'), { headers }),
      fetch(url('/v1/board/me/inbox/events?wait=5'), { headers }),
      fetch(url('/v1/board/events'), { headers: { ...headers, accept: 'text/event-stream' } }),
      fetch(url('/v1/board/tasks/claim'), { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'work', wait: 60 }) }),
    ])
    for (const refused of refusals) expect(await json(refused)).toMatchObject({ status: 400, error: { code: 'wait_refused', message: expect.stringContaining('wake=<your session>') } })
    expect((await fetch(url('/v1/board/events?wait=0'), { headers })).status).toBe(200)
  })

  const limitedBoard = async (bindings: Record<string, string>) => {
    const code = hex(32)
    const limited = await startRelay({ objects: {}, setupCode: code, bindings })
    const joined = (await (await fetch(`${limited.url()}/v1/join`, { method: 'POST', body: JSON.stringify({ invite: code, device: machine('budget') }), headers: { 'content-type': 'application/json' } })).json()) as Json
    const headers = { authorization: `Bearer ${joined['token']}`, 'content-type': 'application/json' }
    const refusalOf = async (response: Response) => {
      const body = (await response.json()) as Json
      return { status: response.status, code: body['error']?.['code'], message: body['error']?.['message'], retryAfter: Number(response.headers.get('retry-after')) }
    }
    return {
      stop: () => limited.stop(),
      post: (text: string) => fetch(`${limited.url()}/v1/board/messages`, { method: 'POST', headers, body: JSON.stringify({ channel: 'budget', text }) }),
      me: () => fetch(`${limited.url()}/v1/board/me`, { headers }),
      keep: () => fetch(`${limited.url()}/v1/objects/budget/kept`, { method: 'PUT', body: 'kept', headers: { authorization: headers.authorization } }),
      refusalOf,
    }
  }
  const spent = { status: 429, code: 'budget_exhausted', message: expect.stringContaining('until 00:00 UTC'), retryAfter: expect.any(Number) }

  test("once a day's Board writes reach the limit, the Board refuses writes until 00:00 UTC with budget_exhausted, and reads and the relay's own work go on", async () => {
    const board = await limitedBoard({ BOARD_ROWS_WRITTEN_PER_DAY: '1' })
    try {
      expect((await board.post('the first write fits')).status).toBe(201)
      expect(await board.refusalOf(await board.post('the limit is spent'))).toEqual({ ...spent, message: expect.stringContaining('Reads still work.') })
      expect((await board.me()).status).toBe(200)
      expect((await board.keep()).status).toBe(200)
    } finally {
      await board.stop()
    }
  })

  test("once a day's Board requests or Board rows read reach their limit, the Board answers no call until 00:00 UTC, and the relay's own work goes on", async () => {
    const byRequests = await limitedBoard({ BOARD_REQUESTS_PER_DAY: '2' })
    const byReads = await limitedBoard({ BOARD_ROWS_READ_PER_DAY: '1' })
    try {
      expect([(await byRequests.me()).status, (await byRequests.me()).status]).toEqual([200, 200])
      expect(await byRequests.refusalOf(await byRequests.me())).toEqual({ ...spent, message: expect.stringContaining('requests for today') })
      expect((await byRequests.keep()).status).toBe(200)

      expect((await byReads.post('reads rows')).status).toBe(201)
      expect(await byReads.refusalOf(await byReads.me())).toEqual({ ...spent, message: expect.stringContaining('rows for today, so it answers none') })
      expect((await byReads.keep()).status).toBe(200)
    } finally {
      await Promise.all([byRequests.stop(), byReads.stop()])
    }
  })

  test('the Board refuses a request with an unknown token with 401', async () => {
    const response = await fetch(url('/v1/board/me'), { headers: { authorization: `Bearer ${hex(32)}` } })
    expect(response.status).toBe(401)
  })

  test('a reply in a thread labeled wake=<session> wakes that session on the machine that holds it with the event, and so does a scheduled reply past the Pool\'s timer limit, which goes out from the alarm', async () => {
    const session = crypto.randomUUID()
    expect(await mac.socket.results({ op: 'claim', session, take: false })).toEqual([{ status: 200, told: true }])
    const root = await boardFor(mac.token).as(`session-${session}`).post('wakes', { text: 'wake me on a reply', labels: { wake: session } })
    const other = await joinNew(mac, 'board-replier')
    const replier = boardFor(other.token).as('replier')
    await replier.reply(root.id, 'here is your reply')
    const eventOf = (woken: Json): Json => JSON.parse(String(woken['text']).replace(/^<board-event>/, '').replace(/<\/board-event>$/, '')) as Json

    const woken = await mac.socket.message('wake')
    expect(woken).toMatchObject({ t: 'wake', session })
    expect(eventOf(woken)).toMatchObject({ type: 'message.posted', message: { text: 'here is your reply' } })
    expect(mac.socket.heard('wake')).toEqual([])

    await replier.schedule({ re: root.id }, { text: 'from the alarm', in: `${(BOARD_TIMER * 3) / 1000}s` })
    expect(eventOf(await mac.socket.message('wake'))).toMatchObject({ type: 'message.posted', message: { text: 'from the alarm' } })
  })
})
