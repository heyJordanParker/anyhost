import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ByteRange, DeviceRef } from '../../relay/protocol.ts'
import type { Relay } from './relay.ts'

export const BACKUP = 'backup/'
const REMOVED = `${BACKUP}removed`
const LISTED_ONCE = ['keys/', 'snapshots/', 'index/']
const ADDS_ONLY = '/adds'
const LIST_TYPE = 'application/vnd.x.restic.rest.v2'
const LARGEST_PACK_BYTES = 256 * 2 ** 20
const SNAPSHOT_DEADLINE_MS = 30 * 60_000
const LOCK_WAIT = '10m'
const NO_REPOSITORY = 10
const NO_SNAPSHOT = 1

export type Backup = {
  readonly program: string
  readonly env: Readonly<Record<string, string>>
  snapshot(session: string, command: readonly string[], at?: number): Promise<void>
  snapshotFolder(session: string, folder: string, at?: number): Promise<void>
  newest(): Promise<Map<string, number>>
  restore(session: string, path: string): Promise<boolean>
  forget(sessions: readonly string[], keep: string): Promise<void>
  prune(): Promise<void>
  close(): void
}

type Ran = { readonly code: number; readonly error: string }

const SESSION_TAG = 'session='
const tagOf = (session: string): string => `${SESSION_TAG}${session}`
const timeOf = (at: number): string => new Date(at).toISOString().slice(0, -1).replace('T', ' ')

const rangeOf = (header: string | null): ByteRange | undefined => {
  const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(header ?? '') ?? []
  return first === undefined || last === undefined ? undefined : { position: Number(first), length: Number(last) - Number(first) + 1 }
}

async function readObject(relay: Relay, key: string, range?: ByteRange): Promise<Uint8Array | undefined> {
  const answer = await relay.runOne({ op: 'get', key, ...(range === undefined ? {} : { range }) })
  return answer.status === 200 ? answer.bytes : undefined
}

const answerRestic = (relay: Relay): ((request: Request) => Promise<Response>) => {
  let newKey: { readonly key: string; readonly bytes: Uint8Array } | undefined
  const known = new Map<string, Map<string, number>>()
  let removedSeen: string | undefined
  let isRemovalTold = false
  const removedNow = async (): Promise<string> => {
    const answer = await relay.runOne({ op: 'get', key: REMOVED })
    return answer.status === 200 ? answer.etag : ''
  }
  const list = async (name: string): Promise<Map<string, number>> => new Map((await relay.list(`${BACKUP}${name}`)).map(({ key, size }) => [key.slice(BACKUP.length + name.length), size]))
  const listKnown = async (name: string): Promise<Map<string, number>> => {
    const removed = await removedNow()
    if (removed !== removedSeen) known.clear()
    removedSeen = removed
    const kept = known.get(name)
    if (kept !== undefined) return kept
    const listed = await list(name)
    known.set(name, listed)
    return listed
  }
  const put = async (key: string, bytes: Uint8Array): Promise<boolean> => (await relay.runOne({ op: 'put', key, bytes, if: { none: '*' } })).status === 200
  const createConfig = async (key: string, bytes: Uint8Array): Promise<Response> => {
    const isCreated = await put(key, bytes)
    if (isCreated && newKey !== undefined) await put(newKey.key, newKey.bytes)
    newKey = undefined
    return new Response(null, { status: isCreated ? 200 : 403 })
  }
  return async (request) => {
    const { pathname, searchParams } = new URL(request.url, 'http://backup')
    const isAdding = pathname.startsWith(`${ADDS_ONLY}/`)
    const name = pathname.slice(isAdding ? ADDS_ONLY.length + 1 : 1)
    const folder = name.slice(0, name.indexOf('/') + 1)
    const key = `${BACKUP}${name}`
    if (request.method === 'POST' && searchParams.get('create') === 'true') return new Response()
    if (name.endsWith('/')) {
      const listed = await (isAdding && LISTED_ONCE.includes(name) ? listKnown(name) : list(name))
      return Response.json([...listed].map(([file, size]) => ({ name: file, size })), { headers: { 'content-type': LIST_TYPE } })
    }
    switch (request.method) {
      case 'POST': {
        const bytes = await request.bytes()
        if (name === 'config') return await createConfig(key, bytes)
        if (folder === 'locks/') isRemovalTold = false
        if (name.startsWith('keys/')) newKey = { key, bytes }
        else await put(key, bytes)
        known.get(folder)?.set(name.slice(folder.length), bytes.length)
        return new Response()
      }
      case 'DELETE':
        if (name === 'config') return new Response(null, { status: 403 })
        if (LISTED_ONCE.includes(folder) && !isRemovalTold) {
          await relay.runOne({ op: 'put', key: REMOVED, bytes: new TextEncoder().encode(crypto.randomUUID()) })
          isRemovalTold = true
        }
        await relay.runOne({ op: 'delete', keys: [key] })
        return new Response()
      case 'HEAD': {
        const bytes = await readObject(relay, key)
        return bytes === undefined ? new Response(null, { status: 404 }) : new Response(null, { headers: { 'content-length': String(bytes.length) } })
      }
      default: {
        const range = rangeOf(request.headers.get('range'))
        const bytes = await readObject(relay, key, range)
        return bytes === undefined ? new Response(null, { status: 404 }) : new Response(bytes as Uint8Array<ArrayBuffer>, { status: range === undefined ? 200 : 206 })
      }
    }
  }
}

export function openBackup({ relay, device, folder, program }: { readonly relay: Relay; readonly device: DeviceRef; readonly folder: string; readonly program: string }): Backup {
  mkdirSync(folder, { recursive: true })
  const socket = join(folder, 'restic.sock')
  rmSync(socket, { force: true })
  const answer = answerRestic(relay)
  const server = Bun.serve({
    unix: socket,
    maxRequestBodySize: LARGEST_PACK_BYTES,
    fetch: (request, served) => {
      served.timeout(request, 0)
      return answer(request)
    },
  })
  const env = { RESTIC_REPOSITORY: `rest:http+unix://${socket}:/`, RESTIC_CACHE_DIR: join(folder, 'restic'), TZ: 'UTC' }

  const run = async ([command = '', ...args]: readonly string[], options: { readonly stdout?: string; readonly cwd?: string; readonly timeout?: number; readonly repository?: string } = {}): Promise<Ran> => {
    const child = Bun.spawn([program, command, '--quiet', '--insecure-no-password', '--retry-lock', LOCK_WAIT, ...args], {
      env: { ...process.env, ...env, ...(options.repository === undefined ? {} : { RESTIC_REPOSITORY: options.repository }) },
      stdin: 'ignore',
      stdout: options.stdout === undefined ? 'ignore' : Bun.file(options.stdout),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
      stderr: 'pipe',
    })
    const [error, code] = await Promise.all([new Response(child.stderr).text(), child.exited])
    return { code, error: error.trim() }
  }
  const succeed = async (args: readonly string[], options?: { readonly cwd?: string; readonly timeout?: number; readonly repository?: string }): Promise<void> => {
    const { code, error } = await run(args, options)
    if (code !== 0) throw new Error(`restic ${args[0]} failed with ${code}: ${error}`)
  }
  const hasRepository = async (): Promise<boolean> => {
    const { code, error } = await run(['cat', 'config'])
    if (code !== 0 && code !== NO_REPOSITORY) throw new Error(`restic cat config failed with ${code}: ${error}`)
    return code === 0
  }
  const createRepository = async (): Promise<void> => {
    if (await hasRepository()) return
    const { code, error } = await run(['init'])
    if (code !== 0 && !(await hasRepository())) throw new Error(`restic init failed with ${code}: ${error}`)
  }
  let created: Promise<void> | undefined
  const repository = (): Promise<void> =>
    (created ??= createRepository().catch((error: unknown) => {
      created = undefined
      throw error
    }))

  const take = async (session: string, source: readonly string[], at?: number, cwd?: string): Promise<void> => {
    await repository()
    await succeed(['backup', '--host', device.id, '--tag', tagOf(session), ...(at === undefined ? [] : ['--time', timeOf(at)]), ...source], { timeout: SNAPSHOT_DEADLINE_MS, repository: `rest:http+unix://${socket}:${ADDS_ONLY}/`, ...(cwd === undefined ? {} : { cwd }) })
  }

  return {
    program,
    env,
    snapshot: (session, command, at) => take(session, ['--stdin-filename', session, '--stdin-from-command', '--', ...command], at),
    snapshotFolder: (session, path, at) => take(session, ['.'], at, path),
    async newest() {
      await repository()
      const path = join(folder, 'snapshots.json')
      const { code, error } = await run(['snapshots', '--json', '--latest', '1', '--group-by', 'tags'], { stdout: path })
      if (code !== 0) throw new Error(`restic snapshots failed with ${code}: ${error}`)
      const groups = (await Bun.file(path).json()) as readonly { readonly snapshots: readonly { readonly time: string; readonly tags?: readonly string[] }[] }[]
      rmSync(path, { force: true })
      return new Map(groups.flatMap(({ snapshots }) => snapshots.flatMap(({ time, tags = [] }) => tags.filter((tag) => tag.startsWith(SESSION_TAG)).map((tag): [string, number] => [tag.slice(SESSION_TAG.length), Date.parse(time)]))))
    },
    async restore(session, path) {
      await repository()
      const { code, error } = await run(['dump', '--tag', tagOf(session), 'latest', session], { stdout: path })
      if (code === 0) return true
      rmSync(path, { force: true })
      if (code === NO_SNAPSHOT && error.includes('no snapshot found')) return false
      throw new Error(`restic dump of ${session} failed with ${code}: ${error}`)
    },
    async forget(sessions, keep) {
      await repository()
      await succeed(['unlock'])
      await succeed(['forget', ...sessions.flatMap((session) => ['--tag', tagOf(session)]), '--group-by', 'tags', '--keep-last', '1', '--keep-within-hourly', '24h', '--keep-within-daily', keep])
    },
    async prune() {
      await repository()
      await succeed(['prune'])
    },
    close() {
      void server.stop(true)
      rmSync(socket, { force: true })
    },
  }
}
