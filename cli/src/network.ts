import type { Server, ServerWebSocket } from 'bun'
import type { Database } from 'bun:sqlite'
import { run } from './claude.ts'
import type { Device } from './device.ts'

export const NETWORK_PORT = Number(process.env['ANYHOST_NETWORK_PORT'] ?? 47_320)
const SCAN_MS = Number(process.env['ANYHOST_NETWORK_SCAN_MS'] ?? 60_000)
const PING_MS = Number(process.env['ANYHOST_PING_MS'] ?? 10_000)
const SILENT_MS = Number(process.env['ANYHOST_LIVE_MS'] ?? 30_000)
const STATUS_MS = 2000
const PATH = '/anyhost/link'

type Frame = { readonly t: 'hello'; readonly device: Device } | { readonly t: 'cmod'; readonly message: unknown } | { readonly t: 'ping' }
type Status = { readonly Self?: { readonly UserID?: number; readonly TailscaleIPs?: readonly string[] }; readonly Peer?: Record<string, { readonly UserID?: number; readonly Online?: boolean; readonly OS?: string; readonly TailscaleIPs?: readonly string[] }> }
type Whois = { readonly Node?: { readonly User?: number }; readonly UserProfile?: { readonly ID?: number } }

type Link = {
  readonly address: string
  readonly isDialed: boolean
  readonly send: (frame: Frame) => void
  readonly close: () => void
  device: Device | undefined
  heardAt: number
}

export type Network = {
  readonly devices: () => Device[]
  readonly online: () => Promise<ReadonlyMap<string, boolean>>
  readonly send: (to: string, message: unknown) => boolean
  readonly scan: () => Promise<void>
  readonly stop: () => void
}

export const tailscale = (): string | undefined => Bun.which('tailscale', { PATH: `${process.env['PATH'] ?? ''}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/Applications/Tailscale.app/Contents/MacOS` }) ?? undefined
const ipv4Of = (addresses: readonly string[] | undefined): string | undefined => addresses?.find((address) => /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(address))
const urlOf = (address: string): string => `ws://${address.includes(':') ? address : `${address}:${NETWORK_PORT}`}${PATH}`
const hostOf = (address: string): string => address.split(':')[0] ?? address

const parsed = (data: string | Buffer): Frame | undefined => {
  try {
    return JSON.parse(String(data)) as Frame
  } catch {
    return undefined
  }
}

async function statusOf(program: string): Promise<Status> {
  return JSON.parse(await run([program, 'status', '--json'])) as Status
}

export async function startNetwork({ here, db, linked, dropped, heard, failed }: {
  readonly here: Device
  readonly db: Database
  readonly linked: (device: Device) => void
  readonly dropped: (device: Device) => void
  readonly heard: (device: Device, message: unknown) => void
  readonly failed: (what: string, error: unknown) => void
}): Promise<Network | undefined> {
  const program = tailscale()
  if (program === undefined) return undefined
  const self = (await statusOf(program).catch(() => undefined))?.Self
  const listenOn = ipv4Of(self?.TailscaleIPs)
  if (self?.UserID === undefined || listenOn === undefined) return undefined
  const links = new Set<Link>()
  const dialing = new Set<string>()
  let isStopped = false
  let peers: NonNullable<Status['Peer']> = {}

  const keepNodes = (): void => {
    const addresses = new Set(Object.values(peers).flatMap(({ TailscaleIPs = [] }) => TailscaleIPs.map(hostOf)))
    for (const { address, device } of links) if (device !== undefined && addresses.has(hostOf(address))) db.query('insert into tailnet_nodes (device, address) values (?, ?) on conflict (device) do update set address = excluded.address').run(device.id, hostOf(address))
  }
  const readPeers = async (): Promise<NonNullable<Status['Peer']>> => {
    peers = (await statusOf(program)).Peer ?? {}
    keepNodes()
    return peers
  }

  const current = (id: string): Link | undefined => [...links].find((link) => link.device?.id === id)
  const hello = (link: Link, device: Device): void => {
    const isLinked = current(device.id) !== undefined
    link.device = device
    keepNodes()
    if (!isLinked) linked(device)
  }
  const receive = (link: Link, data: string | Buffer): void => {
    link.heardAt = Date.now()
    const frame = parsed(data)
    if (frame === undefined) return
    if (frame.t === 'hello') return hello(link, frame.device)
    if (frame.t === 'cmod' && link.device !== undefined) heard(link.device, frame.message)
  }
  const lost = (link: Link): void => {
    if (!links.delete(link)) return
    const { device } = link
    if (device !== undefined && current(device.id) === undefined) dropped(device)
  }
  const isSameUser = async (address: string): Promise<boolean> => {
    const whois = JSON.parse(await run([program, 'whois', '--json', address])) as Whois
    return whois.UserProfile?.ID === self.UserID || whois.Node?.User === self.UserID
  }

  const server: Server<Link> = Bun.serve<Link>({
    hostname: hostOf(listenOn),
    port: listenOn.includes(':') ? Number(listenOn.split(':')[1]) : NETWORK_PORT,
    async fetch(request, served) {
      if (new URL(request.url).pathname !== PATH) return new Response(null, { status: 404 })
      const address = served.requestIP(request)?.address ?? ''
      if (!(await isSameUser(address).catch(() => false))) return new Response('anyhost links only machines of the same Tailscale user.', { status: 403 })
      let socket: ServerWebSocket<Link> | undefined
      const link: Link = { address, isDialed: false, device: undefined, heardAt: Date.now(), send: (frame) => void socket?.send(JSON.stringify(frame)), close: () => socket?.close() }
      if (served.upgrade(request, { data: link })) return undefined
      return new Response(null, { status: 400 })
    },
    websocket: {
      open(socket) {
        const link = socket.data
        Object.assign(link, { send: (frame: Frame) => void socket.send(JSON.stringify(frame)), close: () => socket.close() })
        links.add(link)
        link.send({ t: 'hello', device: here })
      },
      message: (socket, data) => receive(socket.data, data),
      close: (socket) => lost(socket.data),
    },
  })

  const dial = (address: string): void => {
    if (isStopped || dialing.has(address) || [...links].some((link) => link.address === address)) return
    dialing.add(address)
    const socket = new WebSocket(urlOf(address))
    const link: Link = { address, isDialed: true, device: undefined, heardAt: Date.now(), send: (frame) => socket.send(JSON.stringify(frame)), close: () => socket.close() }
    socket.addEventListener('open', () => {
      dialing.delete(address)
      links.add(link)
      link.send({ t: 'hello', device: here })
    })
    socket.addEventListener('message', (event) => receive(link, event.data as string))
    socket.addEventListener('close', () => {
      dialing.delete(address)
      lost(link)
    })
    socket.addEventListener('error', () => dialing.delete(address))
  }

  const scan = async (): Promise<void> => {
    for (const peer of Object.values(await readPeers())) {
      const address = ipv4Of(peer.TailscaleIPs)
      if (address === undefined || peer.Online !== true || peer.UserID !== self.UserID || (peer.OS !== 'linux' && peer.OS !== 'macOS')) continue
      dial(address)
    }
  }
  const scanning = setInterval(() => void scan().catch((error: unknown) => failed('the tailnet', error)), SCAN_MS)
  const pinging = setInterval(() => {
    for (const link of links) {
      if (Date.now() - link.heardAt > SILENT_MS) {
        link.close()
        lost(link)
      } else link.send({ t: 'ping' })
    }
  }, PING_MS)
  void scan().catch((error: unknown) => failed('the tailnet', error))

  return {
    devices: () => [...links].flatMap((link) => (link.device !== undefined && current(link.device.id) === link ? [link.device] : [])),
    online: async () => {
      const now = await Promise.race([readPeers(), Bun.sleep(STATUS_MS).then(() => peers)]).catch((): typeof peers => ({}))
      const nodes = db.query<{ device: string; address: string }, []>('select device, address from tailnet_nodes').all()
      return new Map(
        nodes.flatMap(({ device, address }) => {
          const peer = Object.values(now).find(({ TailscaleIPs = [] }) => TailscaleIPs.map(hostOf).includes(address))
          return peer === undefined ? [] : [[device, peer.Online === true] as const]
        }),
      )
    },
    send: (to, message) => {
      const link = current(to)
      if (link === undefined) return false
      link.send({ t: 'cmod', message })
      return true
    },
    scan,
    stop: () => {
      isStopped = true
      clearInterval(scanning)
      clearInterval(pinging)
      for (const link of links) link.close()
      void server.stop(true)
    },
  }
}
