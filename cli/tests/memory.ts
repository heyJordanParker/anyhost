import type { ServerWebSocket } from 'bun'
import { zstdDecompressSync } from 'node:zlib'
import { Miniflare, convertV4MiniflareOptions } from '../../relay/node_modules/miniflare'
import { bundleRelay } from '../../relay/build.ts'
import { ANSWER, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, REQUEST, decodeMessage, encodeMessage, type Answer, type HotFrame, type Op, type Request, type Result } from '../../relay/protocol.ts'
import type { Code, Problems } from '../src/capture.ts'
import type { Device, MachineRoots } from '../src/device.ts'
import { connectRelay, type Relay } from '../src/relay.ts'
import type { Status } from '../src/serve.ts'
import { whenTestEnds } from './test.ts'
import { JOIN_MS, LIVE_MS } from './times.ts'

export const noCode: Code = { captureCode: async () => undefined, restoreCode: async (_header, _readPart, folder) => folder }
export const failTest: Problems = {
  set: (_key, error) => {
    throw error
  },
  clear: () => undefined,
}

type Bucket = Awaited<ReturnType<Miniflare['getR2Bucket']>>
type Asked = { readonly ops: readonly Op[]; readonly refused: readonly (readonly [number, Result])[]; readonly puts: readonly { readonly index: number; readonly key: string; readonly body: Uint8Array }[] }
type Front = {
  readonly headers: Record<string, string>
  readonly joinedAs: string | undefined
  readonly queued: (string | Uint8Array)[]
  readonly asked: Map<number, Asked>
  pool?: WebSocket
  device?: string
  held?: (string | Uint8Array)[] | undefined
  up: Promise<void>
  down: Promise<void>
  isSilent?: boolean
}

export type MemoryRelay = {
  readonly url: string
  readonly objects: Bucket
  readonly puts: { readonly key: string; readonly body: Uint8Array }[]
  readonly requests: (readonly Op[])[]
  readonly commits: Extract<Op, { readonly op: 'commit' }>[]
  refuse: (op: Op) => string | undefined
  before: (op: Op) => Promise<void> | undefined
  holdAnswer: (op: Op) => Promise<void> | undefined
  delayMs: number
  stalled: boolean
  dropAnswers: number
  unanswered: number
  downloadBytesPerMs: number
  uploadBytesPerMs: number
  dailyLimited: number
  poolLimited: number
  rowsLimited: number
  cutDownloads: number
  readonly ranges: (string | null)[]
  mostAtOnce: number
  keys(prefix: string): Promise<string[]>
  read(key: string): Promise<Uint8Array | undefined>
  hot(session: string): Promise<HotFrame[]>
  journal(session: string): Promise<string[]>
  hotBytes(session: string): Promise<Uint8Array>
  claims(): Promise<Map<string, string>>
  wanted(): Promise<Map<string, string>>
  join(device: Device, roots: MachineRoots): Promise<string>
  isConnected(device: string): boolean
  remove(device: string): void
  holdNext(t: string): Promise<() => void>
  loseNext(device: string, t: string): Promise<void>
  dropNext(device: string, t: string): Promise<void>
  withholdClaimed(device: string): () => void
  disconnect(device: string, kept?: number): () => void
  silence(device: string): () => Promise<void>
  connect(device: Device, roots: MachineRoots): Relay
  stop(): Promise<void>
}

export const MEMORY = 'memory'
const WORKER = 'relay'

export async function welcomed(relay: Relay): Promise<void> {
  while (relay.state.is !== 'connected') await Bun.sleep(2)
}

export async function until(isTrue: () => boolean | Promise<boolean>, what = 'It', ms = 15_000): Promise<void> {
  for (const started = performance.now(); !(await isTrue()); await Bun.sleep(10)) {
    if (performance.now() - started > ms) throw new Error(`${what} did not happen within ${ms} ms.`)
  }
}

export async function eventLoopDuring<T>(work: () => Promise<T>): Promise<{ readonly value: T; readonly ticks: number; readonly longestStallMs: number }> {
  let ticks = 0
  let last = performance.now()
  let longestStallMs = 0
  const passed = (): void => {
    const now = performance.now()
    longestStallMs = Math.max(longestStallMs, now - last)
    last = now
  }
  const timer = setInterval(() => {
    ticks += 1
    passed()
  }, 1)
  try {
    const value = await work()
    passed()
    return { value, ticks, longestStallMs }
  } finally {
    clearInterval(timer)
  }
}

export const statusOn = async (socket: string): Promise<Status> => (await (await fetch('http://localhost/status', { unix: socket })).json()) as Status

let relayCode: Promise<string> | undefined
const sha256 = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const cut = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, Math.floor(bytes.length / 2)))
      setTimeout(() => controller.close(), 100)
    },
  })
function forwarded(request: globalThis.Request, url: string): Record<string, string> {
  const { pathname, search } = new URL(request.url)
  const headers: Record<string, string> = { 'mf-original-url': `${url}${pathname}${search}`, 'accept-encoding': 'identity' }
  for (const [name, value] of request.headers) if (!/^(host|connection|upgrade|content-length|accept-encoding|sec-websocket-.*)$/.test(name)) headers[name] = value
  return headers
}
const closeWith = (socket: { close(code?: number, reason?: string): void; terminate(): void }, code: number, reason: string): void =>
  code === 1000 || (code >= 3000 && code < 5000) ? socket.close(code, reason) : socket.terminate()

export async function memoryRelay(bucket = MEMORY): Promise<MemoryRelay> {
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      name: WORKER,
      modules: [{ type: 'ESModule', path: 'relay.js', contents: await (relayCode ??= bundleRelay()) }],
      compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: COMPATIBILITY_FLAGS,
      durableObjects: { POOL: { className: 'Pool', useSQLite: true } },
      r2Buckets: { BUCKET: bucket },
      bindings: { BUCKET_NAME: bucket, LIVE_MS: String(LIVE_MS) },
      unsafeInspectDurableObjects: true,
    }),
  )
  const origin = (await miniflare.ready).origin
  const [objects, pool] = await Promise.all([miniflare.getR2Bucket('BUCKET'), miniflare.unsafeGetDurableObjectStorage(WORKER, 'Pool', { name: 'pool' })])
  const tokens = new Map<string, Promise<string>>()
  const bearers = new Map<string, string>()
  const clients: Relay[] = []
  const fronts = new Set<ServerWebSocket<Front>>()
  let atOnce = 0

  const toPool = (front: ServerWebSocket<Front>, message: string | Uint8Array): void => {
    const { pool: socket } = front.data
    if (socket?.readyState === WebSocket.OPEN) socket.send(message)
    else if (socket === undefined || socket.readyState === WebSocket.CONNECTING) front.data.queued.push(message)
  }
  const carried = (after: Promise<void>, message: string | Uint8Array, bytesPerMs: number, carry: () => void): Promise<void> =>
    after.then(async () => {
      if (bytesPerMs > 0) await Bun.sleep((typeof message === 'string' ? Buffer.byteLength(message) : message.length) / bytesPerMs)
      carry()
    })
  const toMachine = (front: ServerWebSocket<Front>, message: string | Uint8Array): void =>
    void (front.data.down = carried(front.data.down, message, relay.downloadBytesPerMs, () => {
      if (fronts.has(front)) front.send(message)
    }))
  const answered = (front: ServerWebSocket<Front>, message: Uint8Array): void => {
    const { header, bytes } = decodeMessage(message)
    const answer = header as Answer
    const asked = answer.id === null ? undefined : front.data.asked.get(answer.id)
    if (asked === undefined || answer.id === null) return toMachine(front, message)
    front.data.asked.delete(answer.id)
    atOnce -= 1
    const results = 'results' in answer ? [...answer.results] : undefined
    for (const [index, result] of asked.refused) results?.splice(index, 0, result)
    for (const { index, key, body } of asked.puts) if (results?.[index]?.status === 200) relay.puts.push({ key, body })
    for (const [index, op] of asked.ops.entries()) if (op.op === 'commit' && results?.[index]?.status === 200) relay.commits.push(op)
    if (relay.dropAnswers > 0) {
      relay.dropAnswers -= 1
      return front.terminate()
    }
    if (relay.unanswered > 0) {
      relay.unanswered -= 1
      return
    }
    const sent = asked.refused.length === 0 || results === undefined ? message : encodeMessage(ANSWER, { id: answer.id, results }, [bytes])
    const held = asked.ops.map((op) => relay.holdAnswer(op)).filter((release) => release !== undefined)
    if (held.length === 0) return toMachine(front, sent)
    void Promise.all(held).then(() => toMachine(front, sent))
  }
  const request = async (front: ServerWebSocket<Front>, message: Uint8Array): Promise<void> => {
    const { header, bytes } = decodeMessage(message)
    const { id, ops } = header as Request
    relay.requests.push(ops)
    const kept: { readonly op: Op; readonly bytes: Uint8Array }[] = []
    const refused: (readonly [number, Result])[] = []
    const puts: Asked['puts'][number][] = []
    let at = 0
    for (const [index, op] of ops.entries()) {
      const part = bytes.subarray(at, at + (op.op === 'put' ? op.size : 0))
      at += part.length
      const failure = relay.refuse(op)
      if (failure !== undefined) refused.push([index, { status: 500, error: 'storage', message: failure }])
      else kept.push({ op, bytes: part })
      if (failure === undefined && op.op === 'put') puts.push({ index, key: op.key, body: part.slice() })
    }
    front.data.asked.set(id, { ops, refused, puts })
    atOnce += 1
    relay.mostAtOnce = Math.max(relay.mostAtOnce, atOnce)
    await Promise.all(ops.map((op) => relay.before(op)))
    await Bun.sleep(relay.delayMs)
    while (relay.stalled) await Bun.sleep(10)
    if (!fronts.has(front)) return
    if (kept.length === 0) return answered(front, encodeMessage(ANSWER, { id, results: [] }, []))
    toPool(front, refused.length === 0 ? message : encodeMessage(REQUEST, { id, ops: kept.map(({ op }) => op) }, kept.map((each) => each.bytes)))
  }
  let holding: { readonly t: string; readonly heard: (release: () => void) => void } | undefined
  let losing: { readonly device: string; readonly t: string; readonly lost: () => void; readonly isKept: boolean } | undefined
  const withheld = new Map<string, (() => void)[]>()
  const disconnected = new Set<string>()
  const welcomes = new Map<string, () => void>()
  const fromMachine = (front: ServerWebSocket<Front>, message: string | Uint8Array): void => {
    if (front.data.isSilent === true) return
    if (front.data.held !== undefined) return void front.data.held.push(message)
    if (typeof message === 'string') {
      if (holding === undefined || !message.includes(`"t":"${holding.t}"`)) return toPool(front, message)
      const { heard } = holding
      holding = undefined
      front.data.held = [message]
      return heard(() => {
        const held = front.data.held ?? []
        front.data.held = undefined
        for (const each of held) fromMachine(front, each)
      })
    }
    if (message[0] === REQUEST) void request(front, message)
    else toPool(front, message)
  }

  const server = Bun.serve<Front>({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request, server) {
      if (relay.dailyLimited > 0) {
        relay.dailyLimited -= 1
        return new Response('error code: 1027', { status: 429, headers: { 'content-type': 'text/plain' } })
      }
      if (relay.poolLimited > 0 && new URL(request.url).pathname !== '/v1/health') {
        relay.poolLimited -= 1
        return Response.json({ error: 'unavailable', message: 'The relay failed: Error: Exceeded allowed volume of requests in Durable Objects free tier.' }, { status: 503 })
      }
      if (relay.rowsLimited > 0 && new URL(request.url).pathname !== '/v1/health') {
        relay.rowsLimited -= 1
        return Response.json({ error: 'unavailable', message: 'The relay failed: Error: Exceeded allowed rows read in Durable Objects free tier.' }, { status: 503 })
      }
      const headers = forwarded(request, url)
      if (request.headers.get('upgrade') === 'websocket') {
        const joinedAs = bearers.get(request.headers.get('authorization') ?? '')
        if (joinedAs !== undefined && disconnected.has(joinedAs)) return new Response(`${joinedAs} has no network.`, { status: 503 })
        if (server.upgrade(request, { data: { headers, joinedAs, queued: [], asked: new Map(), up: Promise.resolve(), down: Promise.resolve() } })) return undefined
        return new Response('The front opened no WebSocket.', { status: 400 })
      }
      const { pathname, search } = new URL(request.url)
      const isObject = pathname.startsWith('/v1/objects/')
      const body = request.method === 'GET' ? undefined : new Uint8Array(await request.arrayBuffer())
      if (isObject && request.method === 'GET') relay.ranges.push(request.headers.get('range'))
      const answer = await fetch(`${origin}${pathname}${search}`, { method: request.method, headers, ...(body === undefined ? {} : { body }) })
      const bytes = new Uint8Array(await answer.arrayBuffer())
      if (isObject && request.method === 'PUT' && answer.status === 200 && body !== undefined) relay.puts.push({ key: decodeURIComponent(pathname.slice('/v1/objects/'.length)), body })
      const isCut = isObject && request.method === 'GET' && answer.ok && relay.cutDownloads > 0
      if (isCut) relay.cutDownloads -= 1
      const answered = Object.fromEntries([...answer.headers].filter(([name]) => !/^(content-length|transfer-encoding|content-encoding)$/.test(name)))
      return new Response(isCut ? cut(bytes) : bytes, { status: answer.status, headers: { ...answered, 'content-length': String(bytes.length) } })
    },
    websocket: {
      open(front) {
        fronts.add(front)
        const socket = new WebSocket(`${origin.replace(/^http/, 'ws')}/v1/connect`, { headers: front.data.headers })
        socket.binaryType = 'arraybuffer'
        front.data.pool = socket
        socket.addEventListener('open', () => {
          for (const message of front.data.queued.splice(0)) socket.send(message)
        })
        socket.addEventListener('message', ({ data }) => {
          if (front.data.isSilent === true) return
          if (typeof data !== 'string') {
            const bytes = new Uint8Array(data as ArrayBuffer)
            return bytes[0] === ANSWER ? answered(front, bytes) : toMachine(front, bytes)
          }
          if (data !== 'pong') {
            const message = JSON.parse(data) as { readonly t: string; readonly device?: { readonly id: string } }
            if (message.t === 'welcome' && message.device !== undefined) {
              front.data.device = message.device.id
              welcomes.get(front.data.device)?.()
              welcomes.delete(front.data.device)
            }
            const held = withheld.get(front.data.device ?? '')
            if (held !== undefined && message.t === 'claimed') return void held.push(() => toMachine(front, data))
            if (losing !== undefined && front.data.device === losing.device && message.t === losing.t) {
              const { lost, isKept } = losing
              losing = undefined
              if (!isKept) front.terminate()
              return lost()
            }
          }
          toMachine(front, data)
        })
        socket.addEventListener('close', ({ code, reason }) => {
          if (fronts.has(front) && front.data.isSilent !== true) closeWith(front, code, reason)
        })
      },
      message(front, message) {
        const sent = typeof message === 'string' ? message : new Uint8Array(message)
        front.data.up = carried(front.data.up, sent, relay.uploadBytesPerMs, () => {
          if (fronts.has(front)) fromMachine(front, sent)
        })
      },
      close(front, code, reason) {
        fronts.delete(front)
        atOnce -= front.data.asked.size
        front.data.asked.clear()
        const { pool: socket } = front.data
        if (socket !== undefined && socket.readyState !== WebSocket.CLOSED && front.data.isSilent !== true) closeWith(socket, code, reason)
      },
    },
  })

  const url = `http://127.0.0.1:${server.port}`
  let stopping: Promise<void> | undefined
  const relay: MemoryRelay = {
    url,
    objects,
    puts: [],
    requests: [],
    commits: [],
    refuse: () => undefined,
    before: () => undefined,
  holdAnswer: () => undefined,
    delayMs: 0,
    stalled: false,
    dropAnswers: 0,
    unanswered: 0,
    downloadBytesPerMs: 0,
    uploadBytesPerMs: 0,
    cutDownloads: 0,
    dailyLimited: 0,
    poolLimited: 0,
    rowsLimited: 0,
    ranges: [],
    mostAtOnce: 0,
    async keys(prefix) {
      const keys: string[] = []
      let cursor: string | undefined
      do {
        const page = await objects.list({ prefix, ...(cursor === undefined ? {} : { cursor }) })
        keys.push(...page.objects.map(({ key }) => key))
        cursor = page.truncated ? page.cursor : undefined
      } while (cursor !== undefined)
      return keys
    },
    async read(key) {
      const object = await objects.get(key)
      return object === null ? undefined : new Uint8Array(await object.arrayBuffer())
    },
    async hot(session) {
      const rows = await pool.exec<{ key: string; written: number; frames: string }>('select key, written, frames from batches')
      const [sealed] = await pool.exec<{ end: number }>('select end from sealed where session = ?', session)
      const frames = rows.flatMap(({ key, written, frames: each }) => (JSON.parse(each) as Omit<HotFrame, 'key' | 'written'>[]).flatMap((frame) => (frame.session === session && frame.end > (sealed?.end ?? -1) ? [{ ...frame, key, written }] : [])))
      return frames.toSorted((a, b) => a.start - b.start || a.written - b.written)
    },
    async journal(session) {
      return [...(await this.keys(`journals/${session}/`)), ...(await this.hot(session)).map(({ key, position }) => `${key}@${position}`)]
    },
    async hotBytes(session) {
      const parts = await Promise.all(
        (await this.hot(session)).map(async ({ key, position, length }) => {
          const object = await objects.get(key, { range: { offset: position, length } })
          return object === null ? new Uint8Array() : zstdDecompressSync(new Uint8Array(await object.arrayBuffer()))
        }),
      )
      return Buffer.concat(parts)
    },
    async claims() {
      const rows = await pool.exec<{ session: string; device: string }>("select session, device from claims where device != ''")
      return new Map(rows.map(({ session, device }) => [session, device]))
    },
    async wanted() {
      const rows = await pool.exec<{ session: string; wanted: string }>("select session, wanted from claims where wanted != ''")
      return new Map(rows.map(({ session, wanted }) => [session, wanted]))
    },
    join(device, roots) {
      const token = (async (): Promise<string> => {
        const invite = crypto.randomUUID()
        await pool.exec('insert into invites (code_sha256) values (?)', sha256(invite))
        const joined = (await fetch(`${origin}/v1/join`, { method: 'POST', body: JSON.stringify({ invite, device: { ...device, roots } }), signal: AbortSignal.timeout(JOIN_MS) })
          .then(async (answer) => await answer.json())
          .catch((error: unknown) => {
            throw new Error(`The test relay's POST /v1/join for ${device.name} failed within its limit of ${JOIN_MS / 1000} seconds: ${error instanceof Error ? error.message : String(error)}`)
          })) as { readonly token?: string; readonly message?: string }
        if (joined.token === undefined) throw new Error(`The relay refused to join ${device.name}: ${joined.message}`)
        bearers.set(`Bearer ${joined.token}`, device.id)
        return joined.token
      })()
      tokens.set(device.id, token)
      return token
    },
    isConnected: (device) => [...fronts].some((front) => front.data.device === device),
    remove(device) {
      const socket = [...fronts].find((front) => front.data.device === device)?.data.pool
      if (socket?.readyState !== WebSocket.OPEN) throw new Error(`No socket of ${device} is open to remove it on.`)
      socket.send(encodeMessage(REQUEST, { id: 0, ops: [{ op: 'remove', device }] }, []))
    },
    holdNext: (t) => new Promise((heard) => void (holding = { t, heard })),
    loseNext: (device, t) => new Promise((lost) => void (losing = { device, t, lost, isKept: false })),
    dropNext: (device, t) => new Promise((lost) => void (losing = { device, t, lost, isKept: true })),
    withholdClaimed(device) {
      const held: (() => void)[] = []
      withheld.set(device, held)
      return () => {
        withheld.delete(device)
        for (const hear of held.splice(0)) hear()
      }
    },
    disconnect(device, kept = 0) {
      disconnected.add(device)
      for (const front of [...fronts].filter((each) => each.data.device === device).slice(kept)) front.terminate()
      return () => void disconnected.delete(device)
    },
    silence(device) {
      disconnected.add(device)
      const silent = [...fronts].filter((front) => front.data.device === device || front.data.joinedAs === device)
      for (const front of silent) front.data.isSilent = true
      return async () => {
        const linked = Promise.withResolvers<void>()
        welcomes.set(device, linked.resolve)
        disconnected.delete(device)
        for (const front of silent) front.terminate()
        await linked.promise
      }
    },
    connect(device, roots) {
      const token = tokens.get(device.id) ?? relay.join(device, roots)
      const client = connectRelay({ url: () => url, token: () => token, forget: async () => undefined, device, roots, isPatient: true, isMachineLink: true })
      clients.push(client)
      return client
    },
    stop: () =>
      (stopping ??= (async () => {
        for (const client of clients) client.close()
        server.stop(true)
        await Promise.allSettled(tokens.values())
        await miniflare.dispose()
      })()),
  }
  whenTestEnds(() => relay.stop())
  return relay
}
