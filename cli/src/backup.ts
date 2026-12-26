import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ByteRange, DeviceRef, Listed } from '../../relay/protocol.ts'
import { resticProgram, stateFolder } from './device.ts'
import type { Relay } from './relay.ts'

export const BACKUP = 'backup/'
const CONFIG = `${BACKUP}config`
const KEYS = `${BACKUP}keys/`
const LIST_TYPE = 'application/vnd.x.restic.rest.v2'
const LARGEST_PACK_BYTES = 256 * 2 ** 20
const SNAPSHOT_DEADLINE_MS = 3 * 3_600_000
const LOCK_WAIT = '10m'
const NO_REPOSITORY = 10
const NO_SNAPSHOT = 1
const SOME_UNREAD = 3
const GONE = /no such file|does not exist|at least one source file could not be read/

export type Backup = {
  readonly program: string
  readonly env: Readonly<Record<string, string>>
  snapshotFiles(tag: string, paths: readonly string[]): Promise<void>
  restorePaths(tag: string, host: string, target: string, paths: readonly string[], isNeeded?: (path: string) => boolean): Promise<readonly string[]>
  restoreFiles(tag: string, host: string, target: string, choice: readonly string[]): Promise<string[]>
  forget(tag: string, keep: string): Promise<void>
  prune(): Promise<void>
  close(): void
}

type Ran = { readonly code: number; readonly error: string }

const hasNone = ({ code, error }: Ran): boolean => code === NO_SNAPSHOT && error.includes('no snapshot found')
const RUNS_ALONE: ReadonlySet<string> = new Set(['forget', 'prune'])
const LOW_PRIORITY = ['nice', '-n', process.env['ANYHOST_BACKUP_NICE'] ?? '19']
const patternOf = (path: string): string => path.replace(/[\\*?[\]]/g, '\\$&').replaceAll('$', '$$$$')
const SOCKET = /^restic-(\d+)\.sock$/

const isAlive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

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
  const unchanging = new Map<string, Uint8Array>()
  let keysListed: readonly Listed[] = []
  const listed = async (key: string): Promise<readonly Listed[]> => {
    if (key !== KEYS) return await relay.list(key)
    if (keysListed.length === 0) keysListed = await relay.list(key)
    return keysListed
  }
  const readWhole = async (key: string): Promise<Uint8Array | undefined> => {
    const found = unchanging.get(key) ?? (await readObject(relay, key))
    if (found !== undefined && (key === CONFIG || key.startsWith(KEYS))) unchanging.set(key, found)
    return found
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
    const name = pathname.slice(1)
    const key = `${BACKUP}${name}`
    if (request.method === 'POST' && searchParams.get('create') === 'true') return new Response()
    if (name.endsWith('/')) {
      return Response.json((await listed(key)).map((object) => ({ name: object.key.slice(key.length), size: object.size })), { headers: { 'content-type': LIST_TYPE } })
    }
    switch (request.method) {
      case 'POST': {
        const bytes = await request.bytes()
        if (name === 'config') return await createConfig(key, bytes)
        if (name.startsWith('keys/')) newKey = { key, bytes }
        else await put(key, bytes)
        return new Response()
      }
      case 'DELETE':
        if (name === 'config') return new Response(null, { status: 403 })
        await relay.runOne({ op: 'delete', keys: [key] })
        return new Response()
      case 'HEAD': {
        const bytes = await readWhole(key)
        return bytes === undefined ? new Response(null, { status: 404 }) : new Response(null, { headers: { 'content-length': String(bytes.length) } })
      }
      default: {
        const range = rangeOf(request.headers.get('range'))
        const bytes = range === undefined ? await readWhole(key) : await readObject(relay, key, range)
        return bytes === undefined ? new Response(null, { status: 404 }) : new Response(bytes as Uint8Array<ArrayBuffer>, { status: range === undefined ? 200 : 206 })
      }
    }
  }
}

export const backupOpener = (relay: Relay, device: DeviceRef): (() => Backup) => {
  let backup: Backup | undefined
  return () => (backup ??= openBackup({ relay, device, folder: join(stateFolder(), 'backup'), program: resticProgram() }))
}

export function openBackup({ relay, device, folder, program }: { readonly relay: Relay; readonly device: DeviceRef; readonly folder: string; readonly program: string }): Backup {
  mkdirSync(folder, { recursive: true })
  for (const name of readdirSync(folder)) {
    const pid = Number(SOCKET.exec(name)?.[1])
    if (pid === process.pid || (pid > 0 && !isAlive(pid))) rmSync(join(folder, name), { force: true })
  }
  const socket = join(folder, `restic-${process.pid}.sock`)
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

  const spawnRestic = async ([command = '', ...args]: readonly string[], options: { readonly stdout?: string; readonly timeout?: number } = {}): Promise<Ran> => {
    const child = Bun.spawn([...(command === 'backup' ? LOW_PRIORITY : []), program, command, '--quiet', '--insecure-no-password', '--retry-lock', LOCK_WAIT, ...args], {
      env: { ...process.env, ...env, ...(command === 'backup' ? { GOMAXPROCS: '1' } : {}) },
      stdin: 'ignore',
      stdout: options.stdout === undefined ? 'ignore' : Bun.file(options.stdout),
      ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
      stderr: 'pipe',
    })
    const [error, code] = await Promise.all([new Response(child.stderr).text(), child.exited])
    return { code, error: error.trim() }
  }
  let lastAlone: Promise<unknown> = Promise.resolve()
  const together = new Set<Promise<unknown>>()
  const run = (args: readonly string[], options?: { readonly stdout?: string; readonly timeout?: number }): Promise<Ran> => {
    const isAlone = RUNS_ALONE.has(args[0] ?? '')
    const ran = Promise.all([lastAlone, ...(isAlone ? together : [])]).then(() => spawnRestic(args, options))
    const ended = ran.catch(() => undefined).finally(() => together.delete(ended))
    if (isAlone) lastAlone = ended
    else together.add(ended)
    return ran
  }
  const read = async (args: readonly string[], options?: { readonly stdout?: string }): Promise<Ran> => {
    const ran = await run([...args, '--no-lock'], options)
    return ran.code === 0 || hasNone(ran) ? ran : await run(args, options)
  }
  const succeed = async (args: readonly string[], options?: { readonly timeout?: number }): Promise<void> => {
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

  return {
    program,
    env,
    async snapshotFiles(tag, paths) {
      await repository()
      const list = join(folder, 'files')
      writeFileSync(list, paths.map((path) => `${path}\0`).join(''))
      const { code, error } = await run(['backup', '--host', device.id, '--tag', tag, '--group-by', 'host,tags', '--files-from-raw', list], { timeout: SNAPSHOT_DEADLINE_MS })
      const isOnlyGone = code === SOME_UNREAD && error.split('\n').every((line) => GONE.test(line))
      if (code !== 0 && !isOnlyGone) throw new Error(`restic backup of ${tag} failed with ${code}: ${error}`)
    },
    async restorePaths(tag, host, target, paths, isNeeded = () => true) {
      mkdirSync(target, { recursive: true })
      const listing = `${target}.snapshots`
      const wanted = `${target}.paths`
      const isMissing = (path: string): boolean => !existsSync(join(target, path))
      let missing = [...new Set(paths)].filter(isMissing)
      const restoreFrom = async (snapshot: string): Promise<boolean> => {
        writeFileSync(wanted, missing.map((path) => `${patternOf(path)}\n`).join(''))
        const ran = await read(['restore', snapshot, '--host', host, '--tag', tag, '--target', target, '--include-file', wanted])
        if (hasNone(ran)) return false
        if (ran.code !== 0) throw new Error(`restic restore of ${tag} from ${host} failed with ${ran.code}: ${ran.error}`)
        missing = missing.filter(isMissing)
        return true
      }
      try {
        if (missing.length === 0 || !(await restoreFrom('latest')) || !missing.some(isNeeded)) return missing
        const { code, error } = await read(['snapshots', '--json', '--host', host, '--tag', tag], { stdout: listing })
        if (code !== 0) throw new Error(`restic snapshots of ${tag} from ${host} failed with ${code}: ${error}`)
        const snapshots = (await Bun.file(listing).json()) as readonly { readonly id: string; readonly time: string }[]
        for (const { id } of [...snapshots].sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(1)) {
          if (!missing.some(isNeeded)) break
          await restoreFrom(id)
        }
        return missing
      } finally {
        for (const path of [listing, wanted]) rmSync(path, { force: true })
      }
    },
    async restoreFiles(tag, host, target, choice) {
      await repository()
      const { code, error } = await run(['restore', 'latest', '--host', host, '--tag', tag, '--target', target, ...choice])
      if (code === 0) return (await Array.fromAsync(new Bun.Glob(`**/${tag}`).scan({ cwd: target, onlyFiles: false, dot: true }))).map((path) => join(target, path))
      if (hasNone({ code, error })) return []
      throw new Error(`restic restore of ${tag} from ${host} failed with ${code}: ${error}`)
    },
    async forget(tag, keep) {
      await repository()
      await succeed(['unlock'])
      await succeed(['forget', '--host', device.id, '--tag', tag, '--group-by', 'host,tags', '--keep-last', '1', '--keep-within-hourly', '24h', '--keep-within-daily', keep])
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
