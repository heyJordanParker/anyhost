import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { stateFolder } from './device.ts'
import { chanceOf, familyOf } from './transcript.ts'

const PUSH_GAP_MS = 10_000
const LARGEST_CODE_FILE = 100 * 1024 * 1024
const NETWORK_MS = Number(process.env['ANYHOST_NETWORK_MS'] ?? 10 * 60_000)
const UNFINISHED = '.anyhost-'
const PART_LIMIT = 64 * 1024
const GROUP_BYTES = 2 ** 20
const LARGEST_GROUP = 4 * GROUP_BYTES
const GROUP_PATH_BYTES = 2 ** 17
const EMPTY_TREE: Readonly<Record<string, string>> = {
  sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
}
const OPERATION_FILES = ['MERGE_HEAD', 'MERGE_MSG', 'MERGE_MODE', 'SQUASH_MSG', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']
const ANYHOST = { GIT_AUTHOR_NAME: 'anyhost', GIT_AUTHOR_EMAIL: 'anyhost@anyhost.invalid', GIT_COMMITTER_NAME: 'anyhost', GIT_COMMITTER_EMAIL: 'anyhost@anyhost.invalid' }
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
const REBUILT = [
  'node_modules/', 'bower_components/', '.pnpm-store/', '.yarn/cache/', '.npm/', '.next/', '.nuxt/', '.svelte-kit/', '.turbo/', '.parcel-cache/', '.vite/', '.cache/',
  '.venv/', 'venv/', '__pycache__/', '*.py[cod]', '.pytest_cache/', '.mypy_cache/', '.ruff_cache/', '.tox/',
  'target/', '.gradle/', 'build/', 'dist/', 'out/', 'coverage/', '.terraform/', 'Pods/', 'DerivedData/', '.DS_Store',
].join('\n')

type Stage = { readonly path: string; readonly mode: string; readonly stage: string; readonly id: string }
type LeftOut = { readonly path: string; readonly size: number }
type Trees = { readonly index: string; readonly worktree: string; readonly conflicts: readonly Stage[]; readonly leftOut: readonly LeftOut[] }
type Remote = { readonly name: string; readonly url: string }
type Stashed = { readonly id: string; readonly message: string }

type CodeRecord = {
  readonly session: string
  readonly kind: 'repo' | 'folder'
  readonly subfolder: string
  readonly head: string | null
  readonly branch: string | null
  readonly upstream: string | null
  readonly trees: { readonly index: string; readonly worktree: string }
  readonly conflicts: readonly Stage[]
  readonly remote: Remote | null
  readonly keep: string | null
  readonly branches: Readonly<Record<string, string>>
  readonly stash: readonly Stashed[]
  readonly staged: readonly string[]
  readonly unstaged: readonly string[]
  readonly blobs: Readonly<Record<string, string>>
  readonly operation: readonly (readonly [string, string])[]
  readonly bundles: readonly string[]
  readonly parts: readonly (readonly [string, number, 'inline' | 'record'])[]
}

type Part = { readonly hash: string; readonly size: number; readonly bytes?: Uint8Array }

export type CodeCapture = { readonly header: Uint8Array; readonly parts: readonly { readonly path: string; readonly bytes: Uint8Array }[]; readonly counted?: () => Promise<void> }

type Repository = {
  readonly kind: 'repo' | 'folder'
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly subfolder: string
  readonly gitDir: string
  readonly commonDir: string
  readonly index: string
  readonly emptyTree: string
}

type Ran = { readonly code: number | null; readonly out: Uint8Array; readonly err: string; readonly isPastLimit?: boolean }
type RunOptions = { readonly input?: Uint8Array | string; readonly env?: Readonly<Record<string, string>>; readonly deadline?: number }

const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const linesOf = (bytes: Uint8Array): string[] => textOf(bytes).split('\n').filter((line) => line !== '')
const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

class PastLimit extends Error {}

function endFamily(child: { readonly pid: number; kill(): void }): void {
  const [, ...started] = familyOf(child.pid)
  child.kill()
  for (const pid of started) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') console.error(`${new Date().toISOString()} anyhost could not end ${pid}, which git started: ${String(error)}`)
    }
  }
}

async function run(repo: Pick<Repository, 'cwd' | 'env'>, args: readonly string[], options: RunOptions = {}): Promise<Ran> {
  const child = Bun.spawn(['git', ...args], {
    cwd: repo.cwd,
    env: { ...process.env, ...GIT_ENV, ...repo.env, ...options.env },
    stdin: options.input === undefined ? 'ignore' : typeof options.input === 'string' ? new TextEncoder().encode(options.input) : options.input,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let isPastLimit = false
  const limit =
    options.deadline === undefined
      ? undefined
      : setTimeout(() => {
          isPastLimit = true
          endFamily(child)
        }, options.deadline)
  const [out, err, code] = await Promise.all([new Response(child.stdout).bytes(), new Response(child.stderr).text(), child.exited]).finally(() => clearTimeout(limit))
  if (isPastLimit) return { code: null, out, err: `ended at its limit of ${(options.deadline ?? 0) / 60_000} minutes`, isPastLimit }
  if (child.signalCode !== null) return { code: null, out, err: `ended by ${child.signalCode}` }
  return { code, out, err: err.trim() }
}

async function git(repo: Pick<Repository, 'cwd' | 'env'>, args: readonly string[], options: RunOptions = {}): Promise<Uint8Array> {
  const done = await run(repo, args, options)
  if (done.code !== 0) {
    const reason = `git ${args.join(' ')} in ${repo.cwd} ${done.code === null ? done.err : `exited ${done.code}: ${done.err}`}`
    throw done.isPastLimit === true ? new PastLimit(reason) : new Error(reason)
  }
  return done.out
}

const valueOf = async (repo: Repository, args: readonly string[], options?: RunOptions): Promise<string> => textOf(await git(repo, args, options)).trim()

async function commitOf(repo: Repository, name: string): Promise<string | null> {
  const done = await run(repo, ['rev-parse', '-q', '--verify', `${name}^{commit}`])
  return done.code === 0 ? textOf(done.out).trim() : null
}

async function openRepository(cwd: string, kind: Repository['kind'], env: Readonly<Record<string, string>> = {}): Promise<Repository | undefined> {
  const asked = await run({ cwd, env }, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', '--git-path', 'index', '--show-prefix', '--show-object-format'])
  if (asked.code !== 0 && asked.err.includes('not a git repository')) return undefined
  if (asked.code !== 0) throw new Error(`git rev-parse in ${cwd} exited ${asked.code}: ${asked.err}`)
  const [top = '', gitDir = '', commonDir = '', index = '', prefix = '', format = 'sha1'] = textOf(asked.out).split('\n')
  return { kind, cwd: top, env, subfolder: prefix.replace(/\/$/, ''), gitDir, commonDir, index, emptyTree: EMPTY_TREE[format] ?? EMPTY_TREE['sha1'] ?? '' }
}

const creating = new Map<string, Promise<unknown>>()

async function folderRepository(folder: string): Promise<Repository> {
  const gitDir = join(stateFolder(), 'folders', `${sha256(await realpath(folder)).slice(0, 16)}.git`)
  if (!(await exists(gitDir))) {
    const created = creating.get(gitDir) ?? git({ cwd: folder, env: {} }, ['init', '-q', '--bare', gitDir]).finally(() => creating.delete(gitDir))
    creating.set(gitDir, created)
    await created
  }
  const excludes = join(gitDir, 'info', 'exclude')
  if ((await readFile(excludes, 'utf8').catch(() => '')) !== `${REBUILT}\n`) {
    await mkdir(dirname(excludes), { recursive: true })
    await writeFile(excludes, `${REBUILT}\n`)
  }
  const repo = await openRepository(folder, 'folder', { GIT_DIR: gitDir, GIT_WORK_TREE: folder })
  if (repo === undefined) throw new Error(`git refused ${gitDir} as the git folder of ${folder}.`)
  return repo
}

const SHARED_FOLDERS = [homedir(), '/tmp', '/var/tmp', tmpdir()]

async function repositoryOf(folder: string): Promise<Repository | undefined> {
  if (textOf((await run({ cwd: folder, env: {} }, ['rev-parse', '--is-bare-repository'])).out).trim() === 'true') return undefined
  const found = await openRepository(folder, 'repo')
  if (found !== undefined) return found
  const real = await realpath(folder)
  for (const shared of SHARED_FOLDERS) {
    const sharedReal = await realpath(shared).catch(() => undefined)
    if (sharedReal !== undefined && !relative(real, sharedReal).startsWith('..')) return undefined
  }
  return await folderRepository(folder)
}

async function copyIndex(from: string, to: string): Promise<void> {
  const { atime, mtime } = await stat(from)
  await copyFile(from, to)
  await utimes(to, atime, mtime)
}

async function sizesOf(repo: Repository, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  return new Map(linesOf(await git(repo, ['cat-file', '--batch-check=%(objectname) %(objectsize)'], { input: `${ids.join('\n')}\n` })).map((line) => [line.split(' ')[0] ?? '', Number(line.split(' ')[1])] as const))
}

async function resetToHead(repo: Repository, head: string | null, paths: readonly string[], env: Readonly<Record<string, string>>): Promise<void> {
  const zero = '0'.repeat(repo.emptyTree.length)
  const inHead = head === null ? [] : textOf(await git(repo, ['ls-tree', '-z', '--full-tree', head, '--', ...paths], { env: { GIT_LITERAL_PATHSPECS: '1' } })).split('\0').filter((entry) => entry !== '')
  const atHead = inHead.map((entry) => {
    const [meta = '', path = ''] = entry.split('\t')
    const [mode = '', , id = ''] = meta.split(' ')
    return `${mode} ${id} 0\t${path}`
  })
  await git(repo, ['update-index', '-z', '--index-info'], { env, input: [...paths.map((path) => `0 ${zero}\t${path}`), ...atHead].map((line) => `${line}\0`).join('') })
}

type Changes = { readonly conflicts: Stage[]; readonly staged: { readonly path: string; readonly id: string; readonly isOnDisk: boolean }[]; readonly changed: string[] }

async function changesOf(repo: Repository, env: Readonly<Record<string, string>>, untracked: 'all' | 'no'): Promise<Changes> {
  const changes: Changes = { conflicts: [], staged: [], changed: [] }
  const zero = /^0+$/
  for (const entry of textOf(await git(repo, ['status', '--porcelain=v2', '-z', `--untracked-files=${untracked}`, '--no-renames', '--ignore-submodules=all'], { env })).split('\0')) {
    const fields = entry.split(' ')
    if (fields[0] === '?') changes.changed.push(entry.slice(2))
    if (fields[0] === 'u') {
      const path = fields.slice(10).join(' ')
      for (const stage of [1, 2, 3]) if (!zero.test(fields[2 + stage] ?? '0')) changes.conflicts.push({ path, mode: fields[2 + stage] ?? '', stage: String(stage), id: fields[6 + stage] ?? '' })
    }
    if (fields[0] !== '1') continue
    const [, flags = '..', , , , , head = '', id = ''] = fields
    const path = fields.slice(8).join(' ')
    if (flags[0] !== '.' && !zero.test(id) && id !== head) changes.staged.push({ path, id, isOnDisk: flags[1] === '.' })
    if (flags[1] !== '.') changes.changed.push(path)
  }
  return changes
}

type Env = Readonly<Record<string, string>>

const pathsOf = (bytes: Uint8Array): string[] => textOf(bytes).split('\0').filter((path) => path !== '')
const pathOfEntry = (entry: string): string => entry.slice(entry.indexOf('\t') + 1)
const keptIndexOf = (repo: Repository): string => (repo.kind === 'folder' ? repo.index : join(stateFolder(), 'indexes', sha256(repo.index).slice(0, 16)))
const indexTurns = new Map<string, Promise<unknown>>()
const checkedIgnores = new Map<string, string>()

async function copyEntries(repo: Repository, paths: readonly string[], from: Env, to: Env): Promise<void> {
  const zero = '0'.repeat(repo.emptyTree.length)
  const entries = pathsOf(await git(repo, ['ls-files', '-z', '-s', '--', ...paths], { env: { ...from, GIT_LITERAL_PATHSPECS: '1' } }))
  await git(repo, ['update-index', '-z', '--index-info'], { env: to, input: [...paths.map((path) => `0 ${zero}\t${path}`), ...entries].map((line) => `${line}\0`).join('') })
}

async function ignoreRulesOf(repo: Repository, kept: readonly string[]): Promise<string> {
  const configured = await run(repo, ['config', '--path', '--get', 'core.excludesFile'])
  const global = configured.code === 0 ? textOf(configured.out).trim() : join(process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config'), 'git', 'ignore')
  const files = [join(repo.commonDir, 'info', 'exclude'), global, ...kept.filter((path) => path === '.gitignore' || path.endsWith('/.gitignore')).map((path) => join(repo.cwd, path))]
  const stamps = await Promise.all(files.map(async (file) => [file, (await stat(file).catch(() => undefined))?.mtimeMs ?? '-'].join(' ')))
  return stamps.join('\n')
}

async function forgetIgnored(repo: Repository, kept: string, keptPaths: readonly string[], tracked: ReadonlySet<string>): Promise<void> {
  const rules = `${await ignoreRulesOf(repo, keptPaths)}\n${sha256([...tracked].join('\0'))}`
  if (checkedIgnores.get(kept) === rules) return
  const ignored = pathsOf(await git(repo, ['ls-files', '-z', '-c', '-i', '--exclude-standard'], { env: { GIT_INDEX_FILE: kept } })).filter((path) => !tracked.has(path))
  if (ignored.length > 0) await git(repo, ['update-index', '-z', '--force-remove', '--stdin'], { env: { GIT_INDEX_FILE: kept }, input: ignored.map((path) => `${path}\0`).join('') })
  checkedIgnores.set(kept, rules)
}

async function treesOf(repo: Repository, head: string | null): Promise<Trees> {
  const kept = keptIndexOf(repo)
  const read = (): Promise<Trees> => treesIn(repo, head, kept, false)
  const turn = (indexTurns.get(kept) ?? Promise.resolve()).then(read, read)
  indexTurns.set(kept, turn)
  try {
    return await turn
  } finally {
    if (indexTurns.get(kept) === turn) indexTurns.delete(kept)
  }
}

async function treesIn(repo: Repository, head: string | null, kept: string, isRebuilt: boolean): Promise<Trees> {
  const temp = await mkdtemp(join(tmpdir(), 'anyhost-code-'))
  try {
    const index = join(temp, 'index')
    const env = { GIT_INDEX_FILE: index }
    const keptEnv = { GIT_INDEX_FILE: kept }
    const isRepo = repo.kind === 'repo'
    if (isRepo && (await exists(repo.index))) await copyIndex(repo.index, index)
    const { conflicts, staged: stagedFiles } = isRepo ? await changesOf(repo, env, 'no') : { conflicts: [], staged: [] }
    if (conflicts.length > 0) await resetToHead(repo, head, [...new Set(conflicts.map(({ path }) => path))], env)
    const sizeOnDisk = async (path: string): Promise<number> => (await lstat(join(repo.cwd, path)).catch(() => undefined))?.size ?? 0
    const sizes = await sizesOf(repo, [...new Set(stagedFiles.filter(({ isOnDisk }) => !isOnDisk).map(({ id }) => id))])
    const stagedSized = await Promise.all(stagedFiles.map(async ({ path, id, isOnDisk }) => ({ path, size: isOnDisk ? await sizeOnDisk(path) : (sizes.get(id) ?? 0) })))
    const largeStaged = stagedSized.filter(({ size }) => size > LARGEST_CODE_FILE)
    if (largeStaged.length > 0) await resetToHead(repo, head, largeStaged.map(({ path }) => path), env)
    const staged = isRepo ? await valueOf(repo, ['write-tree'], { env }) : repo.emptyTree
    if (!(await exists(kept)) && (await exists(index))) {
      await mkdir(dirname(kept), { recursive: true })
      await copyIndex(index, kept)
    }
    const tracked = pathsOf(await git(repo, ['ls-files', '-z', '-s'], { env }))
    const keptPaths = pathsOf(await git(repo, ['ls-files', '-z'], { env: keptEnv }))
    const inKept = new Set(keptPaths)
    const missing = tracked.filter((entry) => !inKept.has(pathOfEntry(entry)))
    if (missing.length > 0) await git(repo, ['update-index', '-z', '--index-info'], { env: keptEnv, input: missing.map((entry) => `${entry}\0`).join('') })
    await forgetIgnored(repo, kept, keptPaths, new Set(tracked.map(pathOfEntry)))
    const { changed } = await changesOf(repo, keptEnv, 'all')
    const onDisk = await Promise.all([...new Set([...changed, ...largeStaged.map(({ path }) => path)])].map(async (path) => ({ path, size: await sizeOnDisk(path) })))
    const largeChanges = onDisk.filter(({ size }) => size > LARGEST_CODE_FILE)
    if (largeChanges.length > 0) await copyEntries(repo, largeChanges.map(({ path }) => path), env, keptEnv)
    const nestedRepositories = changed.filter((path) => path.endsWith('/'))
    await git(repo, ['add', '-A', '--', ':/', ...[...largeChanges.map(({ path }) => path), ...nestedRepositories].map((path) => `:(exclude,literal)${path}`)], { env: keptEnv })
    const worktree = await run(repo, ['write-tree'], { env: keptEnv })
    if (worktree.code !== 0 && !isRebuilt) {
      console.error(`${new Date().toISOString()} anyhost rebuilds its index of ${repo.cwd}, as git write-tree refused it: ${worktree.err}`)
      await rm(kept, { force: true })
      checkedIgnores.delete(kept)
      return await treesIn(repo, head, kept, true)
    }
    if (worktree.code !== 0) throw new Error(`git write-tree in ${repo.cwd} exited ${worktree.code}: ${worktree.err}`)
    if (!isRepo) await git(repo, ['-c', 'gc.autoDetach=false', 'gc', '--auto', '--quiet', '--prune=1.hour.ago'])
    return { index: staged, worktree: textOf(worktree.out).trim(), conflicts, leftOut: [...new Map([...largeStaged, ...largeChanges].map((file) => [file.path, file])).values()] }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

async function operationFilesOf(repo: Repository): Promise<[string, Uint8Array][]> {
  const files: [string, Uint8Array][] = []
  for (const name of OPERATION_FILES) {
    const path = join(repo.gitDir, name)
    const found = await stat(path).catch(() => undefined)
    if (found === undefined) continue
    const paths = found.isDirectory()
      ? (await readdir(path, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && entry.name !== 'gpg_sign_opt').map((entry) => join(entry.parentPath, entry.name))
      : [path]
    for (const file of paths.sort()) files.push([`git/${relative(repo.gitDir, file)}`, new Uint8Array(await readFile(file))])
  }
  return files
}

async function remotesOf(repo: Repository): Promise<Remote[]> {
  const urls = await run(repo, ['config', '-z', '--get-regexp', '^remote\\..+\\.url$'])
  if (urls.code !== 0 && urls.code !== 1) throw new Error(`git config --get-regexp remote urls in ${repo.cwd} exited ${urls.code}: ${urls.err}`)
  return textOf(urls.out)
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [key = '', url = ''] = entry.split('\n')
      return { name: key.slice('remote.'.length, -'.url'.length), url: url.replace(/^(https?:\/\/)[^/@]*@/, '$1') }
    })
}

async function refsOf(repo: Repository) {
  const symbolic = textOf((await run(repo, ['symbolic-ref', '-q', 'HEAD'])).out).trim()
  const refs = linesOf(await git(repo, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:remotename)', 'refs/heads', 'refs/stash'])).map((line) => line.split('\0'))
  const branches = Object.fromEntries(refs.filter(([name = '']) => name.startsWith('refs/heads/')).map(([name = '', id = '']) => [name.slice('refs/heads/'.length), id]))
  const current = refs.find(([name]) => name === symbolic)
  const head = symbolic === '' ? await commitOf(repo, 'HEAD') : (current?.[1] ?? null)
  const stash = refs.some(([name]) => name === 'refs/stash')
    ? linesOf(await git(repo, ['log', '-g', '--format=%H%x00%gs', 'refs/stash'])).map((line) => {
        const [id = '', message = ''] = line.split('\0')
        return { id, message }
      })
    : []
  const remotes = await remotesOf(repo)
  const remote = remotes.find(({ name }) => name === current?.[3]) ?? remotes.find(({ name }) => name === 'origin') ?? remotes[0] ?? null
  return {
    head,
    branch: symbolic.startsWith('refs/heads/') ? symbolic.slice('refs/heads/'.length) : null,
    upstream: current?.[2] || null,
    branches,
    stash,
    remote,
  }
}

async function operationCommitsOf(repo: Repository, files: readonly [string, Uint8Array][]): Promise<string[]> {
  const ids = files.flatMap(([, bytes]) => {
    const lines = textOf(bytes).trim().split('\n')
    return lines.every((line) => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(line)) ? lines : []
  })
  if (ids.length === 0) return []
  const types = linesOf(await git(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${ids.join('\n')}\n` }))
  return types.filter((line) => line.endsWith(' commit')).map((line) => line.split(' ')[0] ?? '')
}

async function keepCommits(repo: Repository, session: string, tips: readonly string[]): Promise<string | null> {
  const ref = `refs/anyhost/${session}`
  const kept = await commitOf(repo, ref)
  if (tips.length === 0) return kept
  const loose = new Set(linesOf(await git(repo, ['rev-list', ...tips, '--not', '--remotes', ...(kept === null ? [] : [kept])])))
  const fresh = [...new Set(tips.filter((tip) => loose.has(tip)))]
  if (fresh.length === 0) return kept
  const parents = [...(kept === null ? [] : [kept]), ...fresh].flatMap((id) => ['-p', id])
  const keep = await valueOf(repo, ['commit-tree', '--no-gpg-sign', repo.emptyTree, ...parents, '-m', `anyhost keeps the commits of session ${session}`], { env: ANYHOST })
  await git(repo, ['update-ref', '-m', 'anyhost', ref, keep, kept ?? '0'.repeat(repo.emptyTree.length)])
  return keep
}

type Push = { readonly refs: Set<string>; readonly refused: Promise<Map<string, string>> }
type PushQueue = { startedAt: number; previous: Promise<unknown>; waiting: Push | undefined }
const pushQueues = new Map<string, PushQueue>()
const pushedKeeps = new Map<string, string>()

async function pushRefs(repo: Repository, remote: string, refs: readonly string[]): Promise<Map<string, string>> {
  const done = await run(repo, ['push', '--porcelain', '--no-verify', '--no-follow-tags', '--no-signed', '--recurse-submodules=no', remote, ...refs.map((ref) => `${ref}:${ref}`)], { deadline: NETWORK_MS })
  const answers = new Map(
    textOf(done.out)
      .split('\n')
      .map((line) => line.split('\t'))
      .filter((fields) => fields.length === 3)
      .map(([flag = '', spec = '', summary = '']) => [spec.split(':')[1] ?? '', { flag, summary }] as const),
  )
  return new Map(
    refs.flatMap((ref) => {
      const answer = answers.get(ref)
      if (answer !== undefined && [' ', '*', '='].includes(answer.flag)) return []
      return [[ref, `git push ${remote} ${ref} answered ${answer?.summary ?? (done.code === null ? done.err : `exit ${done.code}: ${done.err}`)}`] as const]
    }),
  )
}

function pushRef(repo: Repository, remote: string, ref: string): Promise<string | undefined> {
  const key = `${repo.commonDir}\0${remote}`
  const queue = pushQueues.get(key) ?? { startedAt: 0, previous: Promise.resolve(), waiting: undefined }
  pushQueues.set(key, queue)
  if (queue.waiting === undefined) {
    const refs = new Set<string>()
    const refused = queue.previous.then(async () => {
      await Bun.sleep(Math.max(0, queue.startedAt + PUSH_GAP_MS - Date.now()))
      queue.waiting = undefined
      queue.startedAt = Date.now()
      return await pushRefs(repo, remote, [...refs])
    })
    queue.waiting = { refs, refused }
    queue.previous = refused.catch(() => undefined)
  }
  queue.waiting.refs.add(ref)
  return queue.waiting.refused.then((answers) => answers.get(ref))
}

async function pushKeep(repo: Repository, remote: Remote, session: string, keep: string): Promise<string | undefined> {
  const key = `${repo.commonDir}\0${remote.name}\0${session}`
  if (pushedKeeps.get(key) === keep) return undefined
  const omitted = linesOf(await git(repo, ['rev-list', '--objects', `--filter=blob:limit=${LARGEST_CODE_FILE + 1}`, '--filter-print-omitted', keep, '--not', '--remotes'])).filter((line) => line.startsWith('~'))
  if (omitted.length > 0) return `its commits hold ${omitted.length === 1 ? 'a file' : `${omitted.length} files`} over the 100 MiB GitHub takes in a push`
  const refused = await pushRef(repo, remote.name, `refs/anyhost/${session}`)
  if (refused === undefined) pushedKeeps.set(key, keep)
  return refused
}

const partOf = (bytes: Uint8Array): Part => ({ hash: sha256(bytes), size: bytes.length, bytes })
export const partPath = (session: string, hash: string): string => `anyhost:code/${session}/parts/${hash}`

type Journaled = { readonly parts: readonly string[]; readonly bundles: readonly Part[]; readonly bundled: string | null; readonly patches: Readonly<Record<string, readonly [string, number]>> }
const journaledPath = (repo: Repository, session: string): string => join(stateFolder(), 'code', session, `${sha256(repo.commonDir).slice(0, 16)}.json`)

async function journaledOf(repo: Repository, session: string): Promise<Journaled> {
  const found = await readFile(journaledPath(repo, session), 'utf8').catch(() => undefined)
  return { parts: [], bundles: [], bundled: null, patches: {}, ...(found === undefined ? {} : (JSON.parse(found) as Partial<Journaled>)) }
}

async function saveJournaled(repo: Repository, session: string, journaled: Journaled): Promise<void> {
  await mkdir(dirname(journaledPath(repo, session)), { recursive: true })
  await writeFile(journaledPath(repo, session), JSON.stringify(journaled))
}

type Entry = { readonly key: string; readonly path: string; readonly size: number }

function groupsOf(entries: readonly Entry[]): Entry[][] {
  const groups: Entry[][] = []
  let bytes = 0
  let pathBytes = 0
  for (const entry of entries.filter(({ size }) => size <= PART_LIMIT)) {
    const spec = Buffer.byteLength(entry.path) + ':(literal)'.length + 1
    if (groups.length === 0 || bytes + entry.size > LARGEST_GROUP || pathBytes + spec > GROUP_PATH_BYTES || (bytes >= PART_LIMIT && chanceOf(entry.path) < entry.size / GROUP_BYTES)) {
      groups.push([])
      bytes = 0
      pathBytes = 0
    }
    groups.at(-1)?.push(entry)
    bytes += entry.size
    pathBytes += spec
  }
  return [...groups, ...entries.filter(({ size }) => size > PART_LIMIT).map((entry) => [entry])]
}

async function patchesOf(repo: Repository, from: string, to: string, held: ReadonlySet<string>, known: ReadonlyMap<string, Part>, used: Map<string, Part>): Promise<Part[]> {
  if (from === to) return []
  const raw = textOf(await git(repo, ['diff-tree', '-r', '-z', '--no-renames', from, to])).split('\0')
  const listed: { readonly key: string; readonly path: string; readonly ids: readonly string[] }[] = []
  for (let at = 0; at + 1 < raw.length; at += 2) {
    const [oldMode = '', newMode = '', oldId = '', newId = ''] = (raw[at] ?? '').slice(1).split(' ')
    listed.push({ key: [raw[at + 1], oldMode, newMode, oldId, newId].join('\0'), path: raw[at + 1] ?? '', ids: [oldId, newId].filter((id) => !/^0+$/.test(id)) })
  }
  const sizes = await sizesOf(repo, [...new Set(listed.flatMap((entry) => entry.ids))])
  const parts: Part[] = []
  for (const group of groupsOf(listed.map(({ key, path, ids }) => ({ key, path, size: Math.max(0, ...ids.map((id) => sizes.get(id) ?? 0)) })))) {
    const key = sha256(JSON.stringify(group.map((entry) => entry.key)))
    const found = known.get(key)
    const part = found !== undefined && held.has(found.hash) ? found : partOf(await git(repo, ['diff-tree', '-p', '--binary', '--full-index', '--no-renames', from, to, '--', ...group.map((entry) => `:(literal)${entry.path}`)]))
    used.set(key, part)
    parts.push(part)
  }
  return parts
}

function encode(record: Omit<CodeRecord, 'parts'>, parts: readonly Part[], records: ReadonlySet<string>): Uint8Array {
  const inline = parts.filter((part) => !records.has(part.hash))
  const header = JSON.stringify({ ...record, parts: parts.map((part) => [part.hash, part.size, records.has(part.hash) ? 'record' : 'inline'] as const) } satisfies CodeRecord)
  return Buffer.concat([Buffer.from(`${header}\n`), ...inline.map((part) => part.bytes ?? new Uint8Array())])
}

async function decode(header: Uint8Array, readPart: (path: string) => Promise<Uint8Array>): Promise<{ record: CodeRecord; parts: Map<string, Uint8Array> }> {
  const end = header.indexOf(10)
  const record = JSON.parse(textOf(header.subarray(0, end))) as CodeRecord
  const parts = new Map<string, Uint8Array>()
  let at = end + 1
  for (const [hash, size, where] of record.parts) {
    if (where === 'inline') {
      parts.set(hash, header.subarray(at, at + size))
      at += size
    }
  }
  if (at !== header.length) throw new Error(`The code record of session ${record.session} holds ${header.length} bytes, and its inline parts end at byte ${at}.`)
  const records = record.parts.filter(([, , where]) => where === 'record')
  await Promise.all(records.map(async ([hash]) => parts.set(hash, await readPart(partPath(record.session, hash)))))
  for (const [hash, size] of record.parts) {
    const bytes = parts.get(hash) ?? new Uint8Array()
    if (bytes.length !== size || sha256(bytes) !== hash) throw new Error(`Part ${hash} of session ${record.session}'s code record came back as ${bytes.length} bytes with sha256 ${sha256(bytes)}.`)
  }
  return { record, parts }
}

const recorded = new Map<string, string>()
const leftOutSaid = new Map<string, string>()

export async function captureCode(folder: string, session: string): Promise<CodeCapture | undefined> {
  if (!(await exists(folder))) throw new Error(`Session ${session} works in ${folder}, which no longer exists, so anyhost keeps its last code record.`)
  const repo = await repositoryOf(resolve(folder))
  if (repo === undefined) return undefined
  const refs = repo.kind === 'repo' ? await refsOf(repo) : { head: null, branch: null, upstream: null, branches: {}, stash: [], remote: null }
  const operation = repo.kind === 'repo' ? await operationFilesOf(repo) : []
  const trees = await treesOf(repo, refs.head)
  const leftOut = trees.leftOut.map(({ path, size }) => `${path} (${Math.round(size / 2 ** 20)} MiB)`).join(', ')
  if (leftOut !== '' && leftOutSaid.get(repo.cwd) !== leftOut) {
    console.error(`${new Date().toISOString()} anyhost leaves ${leftOut} out of the code it keeps of ${repo.cwd}, as it keeps a file of code up to the ${LARGEST_CODE_FILE / 2 ** 20} MiB GitHub takes in a push.`)
  }
  leftOutSaid.set(repo.cwd, leftOut)
  const tips = [refs.head, ...Object.values(refs.branches), ...refs.stash.map(({ id }) => id), ...(await operationCommitsOf(repo, operation))].filter((id) => id !== null)
  const keep = repo.kind === 'repo' ? await keepCommits(repo, session, tips) : null
  const record = { session, kind: repo.kind, subfolder: repo.subfolder, ...refs, trees: { index: trees.index, worktree: trees.worktree }, conflicts: trees.conflicts, keep }
  const fingerprint = sha256(JSON.stringify([record, operation.map(([name, bytes]) => [name, sha256(bytes)])]))
  if (recorded.get(session) === fingerprint && (await exists(journaledPath(repo, session)))) return undefined

  const journaled = await journaledOf(repo, session)
  const held = new Set(journaled.parts)
  const headTree = refs.head === null ? repo.emptyTree : await valueOf(repo, ['rev-parse', `${refs.head}^{tree}`])
  const known = new Map(Object.entries(journaled.patches).map(([key, [hash, size]]) => [key, { hash, size }]))
  const used = new Map<string, Part>()
  const staged = await patchesOf(repo, headTree, trees.index, held, known, used)
  const unstaged = await patchesOf(repo, trees.index, trees.worktree, held, known, used)
  const blobs = new Map<string, Part>()
  for (const { id } of trees.conflicts) blobs.set(id, partOf(await git(repo, ['cat-file', 'blob', id])))
  const files = operation.map(([name, bytes]) => [name, partOf(bytes)] as const)
  const { bundles, bundled } = await bundlesOf(repo, session, keep, refs.remote, journaled)
  const parts = new Map([...staged, ...unstaged, ...blobs.values(), ...files.map(([, part]) => part), ...bundles].map((part) => [part.hash, part]))
  const inline = new Set<string>()
  let inlineBytes = 0
  for (const part of parts.values()) {
    if (bundles.includes(part) || inlineBytes + part.size > PART_LIMIT) continue
    inline.add(part.hash)
    inlineBytes += part.size
  }
  const records = new Set([...parts.keys()].filter((hash) => !inline.has(hash)))
  const header = encode(
    {
      ...record,
      staged: staged.map((part) => part.hash),
      unstaged: unstaged.map((part) => part.hash),
      blobs: Object.fromEntries([...blobs].map(([id, part]) => [id, part.hash])),
      operation: files.map(([name, part]) => [name, part.hash]),
      bundles: bundles.map((part) => part.hash),
    },
    [...parts.values()],
    records,
  )
  const fresh = [...parts.values()].filter((part) => records.has(part.hash) && !held.has(part.hash))
  const patches = Object.fromEntries([...used].filter(([, part]) => records.has(part.hash)).map(([key, part]) => [key, [part.hash, part.size] as const]))
  const counted = async (): Promise<void> => {
    await saveJournaled(repo, session, { parts: [...held, ...fresh.map((part) => part.hash)], bundles: bundles.map(({ hash, size }) => ({ hash, size })), bundled, patches })
    recorded.set(session, fingerprint)
  }
  return { header, parts: fresh.map((part) => ({ path: partPath(session, part.hash), bytes: part.bytes ?? new Uint8Array() })), counted }
}

async function bundlesOf(repo: Repository, session: string, keep: string | null, remote: Remote | null, journaled: Journaled): Promise<{ bundles: Part[]; bundled: string | null }> {
  const chain = journaled.bundles.map(({ hash, size }) => ({ hash, size }))
  if (keep === null) return { bundles: [], bundled: null }
  if (journaled.bundled === keep) return { bundles: chain, bundled: keep }
  const refused = remote === null ? undefined : await pushKeep(repo, remote, session, keep)
  if (remote !== null && refused === undefined) return { bundles: [], bundled: null }
  if (refused !== undefined) console.warn(`anyhost keeps the commits of session ${session} in its journal, because ${refused}.`)
  const since = journaled.bundled !== null && (await commitOf(repo, journaled.bundled)) !== null ? [`^${journaled.bundled}`] : []
  const bundle = partOf(await git(repo, ['bundle', 'create', '-q', '-', `refs/anyhost/${session}`, ...since, '--not', '--remotes']))
  return { bundles: [...(since.length === 0 ? [] : chain), bundle], bundled: keep }
}

const sameTrees = (a: Trees, b: CodeRecord): boolean => a.index === b.trees.index && a.worktree === b.trees.worktree && JSON.stringify(a.conflicts) === JSON.stringify(b.conflicts)

async function check(repo: Repository, record: CodeRecord): Promise<void> {
  const trees = await treesOf(repo, record.head)
  if (!sameTrees(trees, record)) {
    throw new Error(`The restored ${repo.cwd} hashes to index ${trees.index} and worktree ${trees.worktree}, and session ${record.session} recorded index ${record.trees.index} and worktree ${record.trees.worktree}.`)
  }
}

async function apply(repo: Repository, patches: readonly string[], parts: ReadonlyMap<string, Uint8Array>, index: boolean): Promise<void> {
  if (patches.length === 0) return
  await git(repo, ['apply', ...(index ? ['--index'] : []), '--whitespace=nowarn', '-'], { input: Buffer.concat(patches.map((hash) => parts.get(hash) ?? new Uint8Array())) })
}

async function isEmptyFolder(folder: string): Promise<boolean> {
  return (await readdir(folder).catch(() => [])).length === 0
}

async function holdsFolder(folder: string, record: CodeRecord): Promise<boolean> {
  const repo = await folderRepository(folder)
  if ((await treesOf(repo, null)).worktree !== record.trees.worktree) return false
  await rememberJournaled(repo, record)
  return true
}

async function restoreFolder(record: CodeRecord, parts: ReadonlyMap<string, Uint8Array>, folder: string, isMove: boolean): Promise<string> {
  if (!(await isEmptyFolder(folder))) {
    if (isMove && !(await holdsFolder(folder, record))) console.log(`${folder} holds files of its own, so session ${record.session}'s files stay in R2 and were not placed there.`)
    return folder
  }
  await mkdir(folder, { recursive: true })
  const repo = await folderRepository(folder)
  await apply(repo, record.unstaged, parts, false)
  await check(repo, record)
  await rememberJournaled(repo, record)
  return folder
}

async function rememberJournaled(repo: Repository, record: CodeRecord): Promise<void> {
  const sizes = new Map(record.parts.map(([hash, size]) => [hash, size]))
  const bundles = record.bundles.map((hash) => ({ hash, size: sizes.get(hash) ?? 0 }))
  const parts = record.parts.filter(([, , where]) => where === 'record').map(([hash]) => hash)
  await saveJournaled(repo, record.session, { parts, bundles, bundled: bundles.length === 0 ? null : record.keep, patches: {} })
}

export function httpsRemoteOf(url: string): string | undefined {
  const found = /^(?:(?:ssh:\/\/)?git@github\.com[:/]|https:\/\/github\.com\/)(.+?)(?:\.git)?\/?$/.exec(url)
  return found?.[1] === undefined ? undefined : `https://github.com/${found[1]}.git`
}

const repositoryAt = (url: string): string => httpsRemoteOf(url) ?? url.replace(/^file:\/\//, '')

async function readRemote<T>(url: string, read: (from: string, env: Readonly<Record<string, string>>) => Promise<T>): Promise<T> {
  const https = httpsRemoteOf(url)
  if (https === undefined) return await read(url, {})
  return await read(https, { GIT_CONFIG_GLOBAL: '/dev/null' }).catch((error: unknown) => {
    if (error instanceof PastLimit) throw error
    return read(url, {})
  })
}

export const isUnfinishedCheckout = (name: string): boolean => name.startsWith('.') && name.includes(UNFINISHED)

const filling = new Map<string, Promise<boolean>>()

export const checkoutPlaced = async (root: string): Promise<void> => void (await filling.get(root))

export async function placeCheckout(root: string, fill: (unfinished: string) => Promise<void>): Promise<boolean> {
  const other = filling.get(root)
  if (other !== undefined) {
    await other
    return false
  }
  const placed = fillCheckout(root, fill).finally(() => filling.delete(root))
  filling.set(root, placed)
  return await placed
}

async function fillCheckout(root: string, fill: (unfinished: string) => Promise<void>): Promise<boolean> {
  const unfinished = join(dirname(root), `.${basename(root)}${UNFINISHED}${crypto.randomUUID().slice(0, 8)}`)
  try {
    await mkdir(dirname(root), { recursive: true })
    await fill(unfinished)
    await rename(unfinished, root)
    return true
  } catch (error) {
    await rm(unfinished, { recursive: true, force: true })
    const { code = '', syscall = '' } = error as NodeJS.ErrnoException
    if (syscall === 'rename' && ['ENOTEMPTY', 'EEXIST'].includes(code)) return false
    throw error
  }
}

export async function cloneRemote(url: string, root: string, options: { readonly origin?: string; readonly branch?: string; readonly noCheckout?: boolean } = {}): Promise<void> {
  const { origin = 'origin', branch = '', noCheckout = false } = options
  const flags = ['--origin', origin, ...(branch === '' ? [] : ['--branch', branch]), ...(noCheckout ? ['--no-checkout'] : [])]
  await readRemote(url, (from, env) => git({ cwd: dirname(root), env }, ['clone', '-q', ...flags, from, root], { deadline: NETWORK_MS }))
  await git({ cwd: root, env: {} }, ['remote', 'set-url', origin, url])
}

async function checkoutHere(root: string): Promise<Repository | undefined> {
  const found = (await exists(root)) ? await openRepository(root, 'repo') : undefined
  return found !== undefined && (await realpath(found.cwd)) === (await realpath(root)) ? found : undefined
}

export const isCheckout = (folder: string): Promise<boolean> => checkoutHere(folder).then((found) => found !== undefined, () => false)

async function cloneAtBranch(record: CodeRecord & { readonly remote: Remote }, root: string): Promise<void> {
  const { url, name } = record.remote
  if (record.branch !== null) {
    const isCloned = await cloneRemote(url, root, { origin: name, branch: record.branch }).then(
      () => true,
      (error: unknown) => {
        if (error instanceof PastLimit) throw error
        return false
      },
    )
    if (isCloned) return
  }
  await cloneRemote(url, root, { origin: name })
}

async function startCheckout(root: string, record: CodeRecord): Promise<Repository> {
  if (record.remote === null) await git({ cwd: dirname(root), env: {} }, ['init', '-q', root])
  else await cloneRemote(record.remote.url, root, { origin: record.remote.name, noCheckout: true })
  return await checkoutIn(root)
}

async function checkoutIn(root: string): Promise<Repository> {
  const repo = await openRepository(root, 'repo')
  if (repo === undefined) throw new Error(`git made ${root}, and it is not a checkout.`)
  return repo
}

async function fetchCommits(repo: Repository, record: CodeRecord, parts: ReadonlyMap<string, Uint8Array>, fresh: boolean): Promise<void> {
  const ref = `refs/anyhost/${record.session}`
  const url = record.remote?.url
  if (url !== undefined && !fresh) {
    const name = (await remotesOf(repo)).find((remote) => repositoryAt(remote.url) === repositoryAt(url))?.name
    const into = `+refs/heads/*:refs/${name === undefined ? 'anyhost/heads' : `remotes/${name}`}/*`
    await readRemote(url, (from, env) => git(repo, ['fetch', '-q', from, into], { env, deadline: NETWORK_MS }))
  }
  if (record.bundles.length > 0) {
    const temp = await mkdtemp(join(tmpdir(), 'anyhost-bundle-'))
    try {
      for (const hash of record.bundles) {
        await writeFile(join(temp, 'commits.bundle'), parts.get(hash) ?? new Uint8Array())
        await git(repo, ['fetch', '-q', join(temp, 'commits.bundle'), `${ref}:${ref}`])
      }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  } else if (record.keep !== null && url !== undefined) await readRemote(url, (from, env) => git(repo, ['fetch', '-q', from, `${ref}:${ref}`], { env, deadline: NETWORK_MS }))
}

async function workIn(place: Repository, record: CodeRecord): Promise<'session' | 'none' | 'own'> {
  const head = await commitOf(place, 'HEAD')
  const trees = await treesOf(place, head)
  if (head === record.head && sameTrees(trees, record)) return 'session'
  const headTree = head === null ? place.emptyTree : await valueOf(place, ['rev-parse', `${head}^{tree}`])
  const isClean = trees.index === headTree && trees.worktree === headTree && trees.conflicts.length === 0 && (await operationFilesOf(place)).length === 0
  return isClean ? 'none' : 'own'
}

async function checkedOutElsewhere(repo: Repository): Promise<Set<string>> {
  const here = await realpath(repo.cwd)
  const blocks = textOf(await git(repo, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0')
  const elsewhere = new Set<string>()
  for (const block of blocks) {
    const fields = block.split('\0')
    const path = fields.find((field) => field.startsWith('worktree '))?.slice('worktree '.length)
    const branch = fields.find((field) => field.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length)
    if (path === undefined || branch === undefined) continue
    if ((await realpath(path).catch(() => path)) !== here) elsewhere.add(branch)
  }
  return elsewhere
}

async function moveBranches(repo: Repository, record: CodeRecord, fresh: boolean): Promise<void> {
  const elsewhere = await checkedOutElsewhere(repo)
  for (const [name, id] of Object.entries(record.branches)) {
    const current = await commitOf(repo, `refs/heads/${name}`)
    if (current === id) continue
    if (elsewhere.has(name)) console.log(`${name} is checked out in another worktree, so it stays at ${current?.slice(0, 8)} and session ${record.session} keeps ${id.slice(0, 8)} on refs/anyhost/${record.session}.`)
    else if (fresh || current === null || (await run(repo, ['merge-base', '--is-ancestor', current, id])).code === 0) await git(repo, ['update-ref', `refs/heads/${name}`, id])
    else console.log(`${name} has moved here to ${current.slice(0, 8)}, apart from session ${record.session}'s ${id.slice(0, 8)}, so it stays, and refs/anyhost/${record.session} keeps the session's commits.`)
  }
  const branch = record.branch === null ? null : `refs/heads/${record.branch}`
  if (record.head === null) {
    if (branch !== null) await git(repo, ['symbolic-ref', 'HEAD', branch])
  } else if (branch !== null && !elsewhere.has(record.branch ?? '') && (await commitOf(repo, branch)) === record.head) await git(repo, ['symbolic-ref', 'HEAD', branch])
  else {
    await git(repo, ['update-ref', '--no-deref', 'HEAD', record.head])
    if (branch !== null) console.log(`HEAD is detached at ${record.head.slice(0, 8)}, because ${record.branch} could not move here.`)
  }
  if (!fresh) return
  for (const name of linesOf(await git(repo, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads']))) {
    if (!(name in record.branches) && name !== record.branch) await git(repo, ['branch', '-q', '-D', name])
  }
}

async function restoreStash(repo: Repository, record: CodeRecord): Promise<void> {
  const here = (await commitOf(repo, 'refs/stash')) === null ? [] : linesOf(await git(repo, ['log', '-g', '--format=%H', 'refs/stash']))
  for (const { id, message } of [...record.stash].reverse()) if (!here.includes(id)) await git(repo, ['stash', 'store', '-q', '-m', message, id])
}

async function restoreConflicts(repo: Repository, record: CodeRecord, parts: ReadonlyMap<string, Uint8Array>): Promise<void> {
  if (record.conflicts.length === 0) return
  for (const id of new Set(record.conflicts.map((stage) => stage.id))) {
    const written = await valueOf(repo, ['hash-object', '-w', '--stdin'], { input: parts.get(record.blobs[id] ?? '') ?? new Uint8Array() })
    if (written !== id) throw new Error(`The conflict stage ${id} of session ${record.session} came back as ${written}.`)
  }
  const zero = '0'.repeat(repo.emptyTree.length)
  const lines = [...new Set(record.conflicts.map(({ path }) => `0 ${zero}\t${path}`)), ...record.conflicts.map(({ path, mode, stage, id }) => `${mode} ${id} ${stage}\t${path}`)]
  await git(repo, ['update-index', '-z', '--index-info'], { input: lines.map((line) => `${line}\0`).join('') })
}

async function restoreOperation(repo: Repository, record: CodeRecord, parts: ReadonlyMap<string, Uint8Array>): Promise<void> {
  for (const [name, hash] of record.operation) {
    const path = join(repo.gitDir, name.slice('git/'.length))
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, parts.get(hash) ?? new Uint8Array())
  }
}

export async function restoreCode(header: Uint8Array, readPart: (path: string) => Promise<Uint8Array>, folder: string, isMove: boolean): Promise<string> {
  const { record, parts } = await decode(header, readPart)
  const target = resolve(folder)
  if (record.kind === 'folder') return await restoreFolder(record, parts, target, isMove)
  const { subfolder } = record
  if (subfolder !== '' && !target.endsWith(`${sep}${subfolder}`)) throw new Error(`${target} does not end in ${subfolder}, the folder session ${record.session} worked in under its checkout.`)
  const root = subfolder === '' ? target : target.slice(0, -subfolder.length - 1)
  const found = await checkoutHere(root)
  if (found === undefined) {
    const holdsOther = `${root} holds files and no checkout of its own, so session ${record.session}'s code does not restore there.`
    if (!(await isEmptyFolder(root))) throw new Error(holdsOther)
    const { remote } = record
    if (remote !== null) console.log(`Cloning ${remote.url} into ${root}`)
    const isOpen = !isMove && remote !== null
    const isPlaced = await placeCheckout(root, (unfinished) => (isOpen ? cloneAtBranch({ ...record, remote }, unfinished) : fillWithSession(unfinished, record, parts)))
    if ((await checkoutHere(root)) === undefined) throw new Error(holdsOther)
    if (isPlaced && !isOpen) await rememberJournaled(await checkoutIn(root), record)
    if (isPlaced) return target
  }
  if (!isMove) return target
  const repo = found ?? (await checkoutIn(root))
  const here = await workIn(repo, record)
  if (here === 'own') {
    console.log(`${root} holds uncommitted changes of its own, so session ${record.session}'s uncommitted code stays in R2 and was not applied there.`)
    return target
  }
  await applySession(repo, record, parts, false, here)
  await rememberJournaled(repo, record)
  return target
}

async function fillWithSession(unfinished: string, record: CodeRecord, parts: ReadonlyMap<string, Uint8Array>): Promise<void> {
  const repo = await startCheckout(unfinished, record)
  await applySession(repo, record, parts, true, 'none')
  const kept = keptIndexOf(repo)
  await rm(kept, { force: true })
  checkedIgnores.delete(kept)
}

async function applySession(repo: Repository, record: CodeRecord, parts: ReadonlyMap<string, Uint8Array>, fresh: boolean, here: 'session' | 'none'): Promise<void> {
  await fetchCommits(repo, record, parts, fresh)
  if (record.head !== null && (await commitOf(repo, record.head)) === null) {
    throw new Error(`Session ${record.session}'s HEAD ${record.head.slice(0, 8)} is on neither ${record.remote?.url ?? 'a remote'} nor refs/anyhost/${record.session}.`)
  }
  const localHead = fresh ? null : await commitOf(repo, 'HEAD')
  if (localHead !== null && record.head !== null && (await run(repo, ['merge-base', localHead, record.head])).code !== 0) {
    throw new Error(`${repo.cwd} holds a checkout that shares no history with session ${record.session}'s ${record.head.slice(0, 8)}.`)
  }
  await moveBranches(repo, record, fresh)
  if (here !== 'session') {
    if (record.head !== null) await git(repo, ['reset', '-q', '--hard'])
    await apply(repo, record.staged, parts, true)
    await apply(repo, record.unstaged, parts, false)
    await restoreConflicts(repo, record, parts)
  }
  await restoreStash(repo, record)
  await restoreOperation(repo, record, parts)
  const isOnBranch = record.branch !== null && textOf((await run(repo, ['symbolic-ref', '-q', 'HEAD'])).out).trim() === `refs/heads/${record.branch}`
  if (isOnBranch && record.upstream !== null && (await run(repo, ['branch', '-q', `--set-upstream-to=${record.upstream}`, record.branch ?? ''])).code !== 0) {
    console.log(`${record.branch} tracked ${record.upstream}, which this checkout does not have.`)
  }
  await check(repo, record)
}
