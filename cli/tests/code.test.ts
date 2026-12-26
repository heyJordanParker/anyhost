import { afterAll, beforeAll, expect, setDefaultTimeout, spyOn } from 'bun:test'
import { resultOf, test } from './test.ts'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { captureCode, cloneRemote, restoreCode } from '../src/code.ts'
import { until } from './memory.ts'
import { script, spawnForTest, temporaryFolder } from './program.ts'

const SESSION = '0a1b2c3d-1111-2222-3333-444455556666'
const kept: Record<string, string | undefined> = {}

setDefaultTimeout(60_000)

beforeAll(() => {
  const home = temporaryFolder()
  writeFileSync(join(home, 'gitconfig'), '[user]\n\tname = test\n\temail = test@test.invalid\n[init]\n\tdefaultBranch = main\n')
  const env = { XDG_STATE_HOME: join(home, 'state'), GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
  for (const [name, value] of Object.entries(env)) {
    kept[name] = process.env[name]
    process.env[name] = value
  }
})

afterAll(() => {
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function sh(cwd: string, args: string[], input?: string): string {
  const done = Bun.spawnSync(['git', ...args], { cwd, env: process.env, stdin: input === undefined ? 'ignore' : Buffer.from(input), stdout: 'pipe', stderr: 'pipe' })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')} exited ${done.exitCode}: ${done.stderr.toString()}`)
  return done.stdout.toString()
}

function write(path: string, content: string | Uint8Array): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

function filesOf(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !relative(folder, path).split('/').includes('.git'))
    .map((path) => {
      const found = lstatSync(path)
      const what = found.isSymbolicLink() ? `link ${readlinkSync(path)}` : found.isDirectory() ? 'folder' : `file ${found.mode & 0o111 ? 'x' : '-'} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`
      return `${relative(folder, path)} ${what}`
    })
    .sort()
}

function gitStateOf(folder: string): string[] {
  return [
    sh(folder, ['log', '--all', '--format=%H']),
    sh(folder, ['status', '--porcelain=v2', '--branch']),
    sh(folder, ['stash', 'list']),
  ]
}

function repository(): { base: string; remote: string; work: string } {
  const base = temporaryFolder()
  const remote = join(base, 'remote.git')
  const seed = join(base, 'seed')
  sh(base, ['init', '-q', '--bare', remote])
  sh(base, ['init', '-q', seed])
  write(join(seed, 'a.txt'), 'a\n')
  write(join(seed, 'b.txt'), 'b\n')
  write(join(seed, 'c.txt'), 'c\n')
  write(join(seed, 'gone.txt'), 'gone\n')
  write(join(seed, 'bin.dat'), new Uint8Array([0, 1, 2, 3, 255, 0]))
  write(join(seed, '.gitignore'), '.env\nnode_modules/\n')
  sh(seed, ['add', '-A'])
  sh(seed, ['commit', '-q', '-m', 'seed'])
  sh(seed, ['push', '-q', remote, 'main'])
  const work = join(base, 'work')
  sh(base, ['clone', '-q', remote, work])
  return { base, remote, work }
}

function journalOf() {
  const records = new Map<string, Uint8Array>()
  return {
    records,
    async capture(folder: string, session = SESSION): Promise<Uint8Array> {
      const captured = await captureCode(folder, session)
      if (captured === undefined) throw new Error(`captureCode returned no record for ${folder}.`)
      await captured.counted?.()
      for (const part of captured.parts) records.set(part.path, part.bytes)
      return captured.header
    },
    restore: (header: Uint8Array, folder: string, isMove = true): Promise<string> =>
      restoreCode(header, async (path) => records.get(path) ?? Promise.reject(new Error(`The journal holds no ${path}.`)), folder, isMove),
  }
}

test('a public GitHub repository clones with none of the person’s git config, and keeps the session’s remote', async () => {
  const folder = temporaryFolder()
  const config = join(folder, 'gitconfig')
  writeFileSync(config, '[url "ssh://git@127.0.0.1:1/"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = git@github.com:\n')
  const root = join(folder, 'tiny')
  const before = process.env['GIT_CONFIG_GLOBAL']
  process.env['GIT_CONFIG_GLOBAL'] = config
  try {
    await cloneRemote('git@github.com:octocat/Hello-World.git', root, { noCheckout: true })
  } finally {
    if (before === undefined) delete process.env['GIT_CONFIG_GLOBAL']
    else process.env['GIT_CONFIG_GLOBAL'] = before
  }
  expect(Bun.spawnSync(['git', '-C', root, 'remote', 'get-url', 'origin']).stdout.toString().trim()).toBe('git@github.com:octocat/Hello-World.git')
}, 60_000)

test('the diff record round trip restores staged, partly staged and unstaged edits, new, deleted, binary, executable and linked files, branches and the stash', async () => {
  const { base, work } = repository()
  sh(work, ['switch', '-q', '-c', 'other'])
  write(join(work, 'other.txt'), 'other\n')
  sh(work, ['add', 'other.txt'])
  sh(work, ['commit', '-q', '-m', 'other branch'])
  sh(work, ['switch', '-q', '-c', 'feature', 'main'])
  write(join(work, 'feature.txt'), 'feature\n')
  sh(work, ['add', 'feature.txt'])
  sh(work, ['commit', '-q', '-m', 'unpushed'])
  write(join(work, 'stashed.txt'), 'stashed\n')
  sh(work, ['add', 'stashed.txt'])
  sh(work, ['stash', 'push', '-q', '-m', 'kept for later'])
  write(join(work, 'b.txt'), 'b staged\n')
  sh(work, ['add', 'b.txt'])
  write(join(work, 'c.txt'), 'c staged\n')
  sh(work, ['add', 'c.txt'])
  write(join(work, 'c.txt'), 'c staged, then edited again\n')
  write(join(work, 'a.txt'), 'a unstaged\n')
  write(join(work, 'notes/new.txt'), 'new and untracked\n')
  rmSync(join(work, 'gone.txt'))
  write(join(work, 'bin.dat'), new Uint8Array([9, 0, 8, 0, 7, 255]))
  write(join(work, 'run.sh'), '#!/bin/sh\necho run\n')
  chmodSync(join(work, 'run.sh'), 0o755)
  symlinkSync('a.txt', join(work, 'link'))
  write(join(work, '.env'), 'SECRET=1\n')
  write(join(work, 'node_modules/x/index.js'), 'module.exports = 1\n')

  const journal = journalOf()
  const restored = await journal.restore(await journal.capture(work), join(base, 'restored'))

  expect(restored).toBe(join(base, 'restored'))
  expect(filesOf(restored)).toEqual(filesOf(work).filter((line) => !line.startsWith('.env ') && !line.startsWith('node_modules')))
  expect(gitStateOf(restored)).toEqual(gitStateOf(work))
  expect(sh(restored, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'])).toBe(sh(work, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads']))
})

test('a hidden ref someone else moved is never force-pushed, and the record carries the commits as a bundle', async () => {
  const { base, remote, work } = repository()
  const foreign = sh(remote, ['commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', 'someone else'], '').trim()
  sh(remote, ['update-ref', `refs/anyhost/${SESSION}`, foreign])
  write(join(work, 'x.txt'), 'x\n')
  sh(work, ['add', 'x.txt'])
  sh(work, ['commit', '-q', '-m', 'unpushed'])

  const journal = journalOf()
  const header = await journal.capture(work)
  const restored = await journal.restore(header, join(base, 'restored'))

  expect(sh(remote, ['rev-parse', `refs/anyhost/${SESSION}`]).trim()).toBe(foreign)
  expect(JSON.parse(new TextDecoder().decode(header.subarray(0, header.indexOf(10)))).bundles).toHaveLength(1)
  expect(filesOf(restored)).toEqual(filesOf(work))
  expect(gitStateOf(restored)).toEqual(gitStateOf(work))
})

test("the person's pre-push hook never runs for the hidden ref", async () => {
  const { base, remote, work } = repository()
  write(join(work, '.git/hooks/pre-push'), `#!/bin/sh\ntouch ${join(base, 'hook-ran')}\nexit 1\n`)
  chmodSync(join(work, '.git/hooks/pre-push'), 0o755)
  write(join(work, 'x.txt'), 'x\n')
  sh(work, ['add', 'x.txt'])
  sh(work, ['commit', '-q', '-m', 'unpushed'])

  await (await captureCode(work, SESSION))?.counted?.()

  expect(existsSync(join(base, 'hook-ran'))).toBe(false)
  expect(sh(remote, ['rev-parse', `refs/anyhost/${SESSION}`]).trim()).toBe(sh(work, ['rev-parse', `refs/anyhost/${SESSION}`]).trim())
})

test('a conflicted rebase restores its conflict stages and continues with git rebase --continue', async () => {
  const base = temporaryFolder()
  const work = join(base, 'work')
  sh(base, ['init', '-q', work])
  write(join(work, 'x.txt'), 'base\n')
  sh(work, ['add', 'x.txt'])
  sh(work, ['commit', '-q', '-m', 'base'])
  sh(work, ['switch', '-q', '-c', 'theirs'])
  write(join(work, 'x.txt'), 'theirs\n')
  sh(work, ['commit', '-q', '-am', 'theirs'])
  sh(work, ['switch', '-q', '-c', 'ours', 'main'])
  write(join(work, 'x.txt'), 'ours\n')
  sh(work, ['commit', '-q', '-am', 'ours'])
  expect(Bun.spawnSync(['git', 'rebase', '-q', 'theirs'], { cwd: work, env: process.env, stdout: 'ignore', stderr: 'ignore' }).exitCode).not.toBe(0)

  const journal = journalOf()
  const restored = await journal.restore(await journal.capture(work), join(base, 'restored'))

  expect(filesOf(restored)).toEqual(filesOf(work))
  expect(gitStateOf(restored)).toEqual(gitStateOf(work))
  write(join(restored, 'x.txt'), 'both\n')
  sh(restored, ['add', 'x.txt'])
  expect(Bun.spawnSync(['git', '-c', 'core.editor=true', 'rebase', '--continue'], { cwd: restored, env: process.env, stdout: 'ignore', stderr: 'pipe' }).exitCode).toBe(0)
  expect(sh(restored, ['log', '--format=%s', '-2'])).toBe('ours\ntheirs\n')
})

test('two sessions of one folder restore into one checkout, the second finding its state already there', async () => {
  const { base, work } = repository()
  write(join(work, 'a.txt'), 'both sessions see this edit\n')
  const [first, second] = ['44444444-0000-0000-0000-000000000000', '55555555-0000-0000-0000-000000000000']
  const journal = journalOf()
  const [firstHeader, secondHeader] = await Promise.all([journal.capture(work, first), journal.capture(work, second)])

  const target = join(base, 'restored')
  expect(await journal.restore(firstHeader, target)).toBe(target)
  expect(await journal.restore(secondHeader, target)).toBe(target)
  expect(filesOf(target)).toEqual(filesOf(work))
})

test('a session working in a subfolder restores the whole checkout and continues in that subfolder', async () => {
  const { base, work } = repository()
  write(join(work, 'app/deep/page.ts'), 'export const page = 1\n')
  write(join(work, 'a.txt'), 'edited at the root\n')

  const journal = journalOf()
  const restored = await journal.restore(await journal.capture(join(work, 'app/deep')), join(base, 'restored/app/deep'))

  expect(restored).toBe(join(base, 'restored/app/deep'))
  expect(filesOf(join(base, 'restored'))).toEqual(filesOf(work))
})

test('a part over 64 KiB is its own record, returned once, so the next change returns only a few KB', async () => {
  const { base, work } = repository()
  write(join(work, 'video.bin'), new Uint8Array(Buffer.from(createHash('sha512').update('seed').digest().toString('hex').repeat(3000))))
  const journal = journalOf()
  const first = await captureCode(work, SESSION)
  await first?.counted?.()
  for (const part of first?.parts ?? []) journal.records.set(part.path, part.bytes)
  write(join(work, 'a.txt'), 'a small edit after the big file\n')

  const second = await captureCode(work, SESSION)
  const restored = await journal.restore(second?.header ?? new Uint8Array(), join(base, 'restored'))

  expect(first?.parts.map((part) => part.path)).toEqual([expect.stringMatching(new RegExp(`^anyhost:code/${SESSION}/parts/[0-9a-f]{64}$`))])
  expect(second?.parts).toEqual([])
  expect(second?.header.length).toBeLessThan(4096)
  expect(filesOf(restored)).toEqual(filesOf(work))
})

test('a small edit beside 15 MB of new files returns only the part around it, and the checkout restores whole', async () => {
  const { base, work } = repository()
  for (let at = 0; at < 300; at += 1) write(join(work, `corpus/${String(at).padStart(3, '0')}.txt`), `${createHash('sha512').update(String(at)).digest('hex').repeat(400)}\n`)
  const journal = journalOf()
  await journal.capture(work)
  write(join(work, 'corpus/150.txt'), 'the session edits one file\n')

  const second = await captureCode(work, SESSION)
  for (const part of second?.parts ?? []) journal.records.set(part.path, part.bytes)
  const restored = await journal.restore(second?.header ?? new Uint8Array(), join(base, 'restored'))

  expect(second?.parts.length).toBe(1)
  expect(second?.parts[0]?.bytes.length).toBeLessThan(4 * 2 ** 20)
  expect(filesOf(restored)).toEqual(filesOf(work))
})

test('a file the person ignores after a capture, or stops tracking while it is ignored, leaves the code anyhost keeps', async () => {
  const { base, work } = repository()
  write(join(work, 'out/build.log'), 'built\n')
  const journal = journalOf()
  await journal.capture(work)
  write(join(work, '.gitignore'), '.env\nnode_modules/\nout/\ngone.txt\n')
  await journal.capture(work)
  sh(work, ['rm', '-q', '--cached', 'gone.txt'])

  const restored = await journal.restore(await journal.capture(work), join(base, 'restored'))

  expect(filesOf(restored)).toEqual(filesOf(work).filter((line) => !line.startsWith('out') && !line.startsWith('gone.txt')))
})

test("a capture after the person's git gc pruned the objects of new files records them again, and says so", async () => {
  const { base, work } = repository()
  write(join(work, 'notes/new.txt'), 'new and untracked\n')
  const hourAgo = new Date(Date.now() - 3_600_000)
  utimesSync(join(work, 'notes/new.txt'), hourAgo, hourAgo)
  const journal = journalOf()
  await journal.capture(work)
  sh(work, ['gc', '-q', '--prune=now'])
  write(join(work, 'a.txt'), 'an edit after the gc\n')
  const logged = spyOn(console, 'error').mockImplementation(() => undefined)

  const restored = await journal.restore(await journal.capture(work), join(base, 'restored'))
  const said = logged.mock.calls.map(([line]) => String(line))
  logged.mockRestore()

  expect(filesOf(restored)).toEqual(filesOf(work))
  expect(said).toEqual([expect.stringMatching(/anyhost rebuilds its index of \S*\/work, as git write-tree refused it: error: invalid object/)])
})

test('a file over 100 MiB in a folder outside git, as a database a session copied there, stays out of the code anyhost keeps, the rest restores, and anyhost says so once', async () => {
  const base = temporaryFolder()
  const work = join(base, 'scratchpad')
  write(join(work, 'notes.md'), '# notes\n')
  write(join(work, 'store/history.sqlite'), '')
  truncateSync(join(work, 'store/history.sqlite'), 100 * 2 ** 20 + 1)
  const logged = spyOn(console, 'error').mockImplementation(() => undefined)
  const journal = journalOf()

  const first = await captureCode(work, SESSION)
  await first?.counted?.()
  write(join(work, 'notes.md'), '# notes, edited\n')
  const restored = await journal.restore(await journal.capture(work), join(base, 'restored'))
  const said = logged.mock.calls.map(([line]) => String(line))
  logged.mockRestore()

  expect([first?.parts, (first?.header.length ?? Infinity) < 4096]).toEqual([[], true])
  expect(filesOf(restored)).toEqual(filesOf(work).filter((line) => !line.startsWith('store')))
  expect(said).toEqual([expect.stringContaining('anyhost leaves store/history.sqlite (100 MiB) out of the code it keeps of ')])
})

const stateOf = (folder: string): string[] => [...filesOf(folder), sh(folder, ['rev-parse', 'HEAD']), sh(folder, ['status', '--porcelain=v2', '--branch']), sh(folder, ['worktree', 'list', '--porcelain'])]

test('a move onto a checkout with work of its own changes nothing there, makes no worktree, and the session continues in it', async () => {
  const { base, remote, work } = repository()
  write(join(work, 'a.txt'), 'the session edits a\n')
  write(join(work, 'session.txt'), 'new in the session\n')
  const target = join(base, 'target')
  sh(base, ['clone', '-q', remote, target])
  write(join(target, 'b.txt'), "the person's own edit\n")
  const before = stateOf(target)

  const journal = journalOf()
  const restored = await journal.restore(await journal.capture(work), target)

  expect(restored).toBe(target)
  expect(stateOf(target)).toEqual(before)
  expect(readdirSync(base).filter((name) => name.startsWith('target'))).toEqual(['target'])
})

test('a move onto a clean checkout gets the pushed commits, whether its remote spells the repository another way or it has no such remote', async () => {
  const { base, remote, work } = repository()
  const [spelled, unnamed] = [join(base, 'spelled'), join(base, 'unnamed')]
  sh(base, ['clone', '-q', `file://${remote}`, spelled])
  sh(base, ['clone', '-q', remote, unnamed])
  sh(unnamed, ['remote', 'set-url', 'origin', join(base, 'fork.git')])
  write(join(work, 'route.md'), 'Lisbon\n')
  sh(work, ['add', '-A'])
  sh(work, ['commit', '-q', '-m', 'pushed from the laptop'])
  sh(work, ['push', '-q', 'origin', 'HEAD:main'])
  const journal = journalOf()
  const record = await journal.capture(work)

  for (const root of [spelled, unnamed]) await journal.restore(record, root)

  expect([spelled, unnamed].map((root) => sh(root, ['log', '-1', '--format=%s']).trim())).toEqual(['pushed from the laptop', 'pushed from the laptop'])
  expect(sh(spelled, ['log', '-1', '--format=%s', 'origin/main']).trim()).toBe('pushed from the laptop')
})

test('an open onto a checkout of the repository leaves it exactly as it is, whatever commit and changes it holds', async () => {
  const { base, remote, work } = repository()
  write(join(work, 'a.txt'), 'the session edits a\n')
  const journal = journalOf()
  const header = await journal.capture(work)
  const target = join(base, 'target')
  sh(base, ['clone', '-q', remote, target])
  write(join(target, 'c.txt'), 'committed after the session\n')
  sh(target, ['add', 'c.txt'])
  sh(target, ['commit', '-qm', 'later work'])
  write(join(target, 'b.txt'), 'another agent is editing b\n')
  const before = stateOf(target)

  const restored = await journal.restore(header, target, false)

  expect(restored).toBe(target)
  expect(stateOf(target)).toEqual(before)
  expect(existsSync(join(target, '.git', 'FETCH_HEAD'))).toBe(false)
})

test('an open of a repository this machine lacks clones it at its branch as the remote has it now, with none of the session’s old changes', async () => {
  const { base, remote, work } = repository()
  write(join(work, 'a.txt'), 'the session edits a\n')
  const journal = journalOf()
  const header = await journal.capture(work)
  const later = join(base, 'later')
  sh(base, ['clone', '-q', remote, later])
  write(join(later, 'c.txt'), 'pushed after the session\n')
  sh(later, ['add', 'c.txt'])
  sh(later, ['commit', '-qm', 'later work'])
  sh(later, ['push', '-q'])
  const target = join(base, 'fresh')

  const restored = await journal.restore(header, target, false)

  expect(restored).toBe(target)
  expect(sh(target, ['rev-parse', 'HEAD'])).toBe(sh(later, ['rev-parse', 'HEAD']))
  expect(sh(target, ['status', '--porcelain'])).toBe('')
})

test("a session in a bare repository's folder, as a checkout's root that holds only its worktrees, keeps no code and fails nothing", async () => {
  const root = join(temporaryFolder(), 'dent')
  write(join(root, 'notes.md'), '# notes\n')
  sh(root, ['init', '-q'])
  sh(root, ['config', 'core.bare', 'true'])

  expect(await captureCode(root, SESSION)).toBeUndefined()
})

test('a clone past its limit leaves no folder and no process it started', async () => {
  const folder = temporaryFolder()
  const pids = join(folder, 'pids')
  script(join(folder, 'bin', 'git-remote-hangs'), `#!/bin/sh\nsleep 600 &\necho "$$ $!" >> '${pids}'\nwait\n`)
  const root = join(folder, 'home', 'trip')
  const code = `import { cloneRemote, placeCheckout } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'code.ts'))}\nawait placeCheckout(${JSON.stringify(root)}, (unfinished) => cloneRemote('hangs://trip', unfinished)).catch((error) => console.log(error.message))`

  const child = spawnForTest(['bun', '-e', code], { env: { ...process.env, PATH: `${join(folder, 'bin')}:${process.env['PATH'] ?? ''}`, ANYHOST_NETWORK_MS: '3000' }, stdout: 'pipe', stderr: 'inherit' })
  const said = await new Response(child.stdout).text()

  expect(said).toContain('ended at its limit of 0.05 minutes')
  const started = readFileSync(pids, 'utf8').trim().split(/\s+/)
  expect(started).toHaveLength(2)
  await until(() => started.every((pid) => Bun.spawnSync(['kill', '-0', pid], { stderr: 'ignore' }).exitCode !== 0), 'every process of the clone ending', 5000)
  expect(readdirSync(join(folder, 'home'))).toEqual([])
}, 30_000)

test('an open whose place holds files and no checkout leaves them as they are', async () => {
  const { base, work } = repository()
  const target = join(base, 'restored')
  write(join(target, 'mine.txt'), 'mine\n')
  const journal = journalOf()

  expect(await resultOf(journal.restore(await journal.capture(work), target, false))).toThrow(`${target} holds files and no checkout of its own`)

  expect(readdirSync(target)).toEqual(['mine.txt'])
  expect(readFileSync(join(target, 'mine.txt'), 'utf8')).toBe('mine\n')
})
