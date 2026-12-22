import type { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type * as Protocol from '../../relay/protocol.ts'
import { basesOf, checkoutOfEntry, continueJournal, isCodePart, journalIn, journalOf, linesOf, recordForkStarts, recordSource, recordSummary, saveFile, sha256, stopJournal, tailOf, workingFolderOf, writeIndex, type Capture, type FileState, type IndexedSession, type RecordHeader } from './capture.ts'
import { claimsOf, HeldElsewhere, takeClaim } from './claims.ts'
import { checkoutPlaced, cloneRemote, isCheckout, isUnfinishedCheckout, placeCheckout } from './code.ts'
import { boardData, cmod, cmodPath, dataFolders, devicesOf, runningHere, type MachineRoots } from './device.ts'
import { relocate, rewritesContent, type Roots } from './relocate.ts'
import { downloadJournal, indexesOf, listSessions, titleOfPrompt, type ListedSession, type Replayed, type ReplayedFile } from './sessions.ts'
import { filesUnder, FORK_VERSION, forkedTranscript, historyOf, lastMessageIn, linesFiles, ownerOf, type Tool } from './transcript.ts'

const NOTHING = new Uint8Array()
const SUMMARIZED = 'summarized.jsonl'
const SUMMARIZED_FOLDER = 'summarized'
const VIEW_PIECE_BYTES = 4 * 2 ** 20


const isFolder = (path: string): Promise<boolean> => stat(path).then((found) => found.isDirectory(), () => false)

async function realCheckouts(capture: Capture): Promise<string[]> {
  const known = capture.db
    .query<{ cwd: string; repo_folder: string }, []>("select distinct cwd, repo_folder from sessions where repo != ''")
    .all()
    .map(({ cwd, repo_folder }) => (repo_folder === '' ? cwd : cwd.slice(0, -repo_folder.length - 1)))
  const folders = [...new Set(known)]
  const areReal = await Promise.all(folders.map(async (folder) => (await capture.repositoryOf({ folder }))?.isGuarded !== true && (await isCheckout(folder))))
  return folders.filter((_, index) => areReal[index])
}

function sharedFolder(a: string, b: string): string {
  const [left, right] = [a.split('/'), b.split('/')]
  const same = left.findIndex((part, index) => part !== right[index])
  return left.slice(0, same < 0 ? left.length : same).join('/') || '/'
}

function checkoutsOf(real: readonly string[], home: string): string {
  const shared = real.map((root) => dirname(root)).reduce<string | undefined>((folder, parent) => (folder === undefined ? parent : sharedFolder(folder, parent)), undefined)
  return shared === undefined || shared === '/' ? home : shared
}

async function isCheckoutOf(capture: Capture, folder: string, repository: string): Promise<boolean> {
  const found = await capture.repositoryOf({ folder })
  return found?.isGuarded !== true && found?.root === folder && found.repository === repository
}

async function findCheckout(capture: Capture, repository: string, real: readonly string[], checkouts: string): Promise<string | undefined> {
  const names = (await isFolder(checkouts)) ? (await readdir(checkouts)).filter((name) => !isUnfinishedCheckout(name)) : []
  for (const root of [...real, ...names.map((name) => join(checkouts, name))]) if (await isCheckoutOf(capture, root, repository)) return root
  return undefined
}

type Writers = { readonly rootsOf: (writer: Writer) => Roots; readonly tracked: ReadonlyMap<string, string> }
type Writer = Pick<RecordHeader, 'device' | 'checkout'>

function writersOf(devices: ReadonlyMap<string, Protocol.Device>, indexes: ReadonlyMap<string, readonly IndexedSession[]>, session: ListedSession): (writer: Writer) => Roots {
  return ({ device, checkout }) => {
    const roots = devices.get(device)?.roots
    if (roots === undefined) throw new Error(`The session ${session.id} holds records of the device ${device}, and the relay knows no machine of that id, so anyhost cannot rewrite its paths.`)
    return { ...roots, checkout: checkout ?? checkoutOfEntry(indexes.get(device)?.find((entry) => entry.id === session.id) ?? session, roots.home) }
  }
}

function relocatedTo(rootsOf: (writer: Writer) => Roots, to: Roots): (header: RecordHeader) => string {
  const named = new Map<string, string>()
  return (writer) => {
    const key = `${writer.device}\0${writer.checkout ?? ''}\0${writer.path}`
    if (!named.has(key)) named.set(key, relocate(NOTHING, writer.path, rootsOf(writer), to).path)
    return named.get(key) ?? writer.path
  }
}

export async function localFolder(capture: Capture, session: Pick<IndexedSession, 'repo' | 'repoFolder' | 'cwd'>, writer: MachineRoots, chosen: string, ranHere = ''): Promise<string> {
  const { home } = capture.roots
  if (session.repo !== '' && ranHere !== '' && (await capture.repositoryOf({ folder: ranHere }))?.repository === session.repo) return ranHere
  if (session.repo !== '') {
    const real = await realCheckouts(capture)
    const checkouts = chosen === '' ? checkoutsOf(real, home) : chosen
    return join((await findCheckout(capture, session.repo, real, checkouts)) ?? join(checkouts, basename(session.repo)), session.repoFolder)
  }
  if (session.cwd === '') return home
  return relocate(NOTHING, session.cwd, { ...writer, checkout: writer.home }, { ...capture.roots, checkout: home }).path
}

export async function cloneMissing(session: Pick<IndexedSession, 'repo' | 'repoUrl' | 'repoFolder'>, cwd: string, home: string, branch = ''): Promise<void> {
  const checkout = checkoutOfEntry({ ...session, cwd }, home)
  const { repoUrl } = session
  if (repoUrl === undefined) return
  await checkoutPlaced(checkout)
  if (await isFolder(checkout)) return
  console.log(`Cloning ${repoUrl} into ${checkout}`)
  await placeCheckout(checkout, (unfinished) => cloneRemote(repoUrl, unfinished, { branch }))
}

async function readStaged(file: ReplayedFile, offset: number, size: number): Promise<Uint8Array> {
  return new Uint8Array(await Bun.file(file.staged).slice(offset, offset + size).arrayBuffer())
}

async function trackedFilesOf(replayed: Replayed, session: string): Promise<Map<string, string>> {
  const tracked = new Map<string, string>()
  for (const [path, file] of replayed.files) {
    if (!path.endsWith(`${session}.jsonl`)) continue
    for (const match of (await Bun.file(file.staged).text()).matchAll(/"(\/(?:[^"\\]|\\.)*)":\{"backupFileName":"([^"]+)"/g)) tracked.set(match[2] ?? '', JSON.parse(`"${match[1]}"`) as string)
  }
  return tracked
}

function rulesPathOf(path: string, from: Roots, writers: Writers): string | undefined {
  if (isCodePart(path)) return undefined
  const tracked = path.includes('/file-history/') ? writers.tracked.get(basename(path)) : undefined
  if (tracked === undefined) return path
  const isState = [from.claudeHome, from.codexHome, from.claudeTmp].some((root) => tracked.startsWith(`${root}/`))
  return isState ? tracked : path
}

async function* viewOf(file: ReplayedFile, writers: Writers, to: Roots): AsyncGenerator<Uint8Array> {
  for (const segment of file.segments) {
    const from = writers.rootsOf(segment)
    const rules = rulesPathOf(segment.path, from, writers)
    const head = await readStaged(file, segment.offset, Math.min(segment.size, VIEW_PIECE_BYTES))
    if (rules !== undefined && rewritesContent(head, rules, from, to)) {
      yield relocate(await readStaged(file, segment.offset, segment.size), rules, from, to).bytes
      continue
    }
    yield head
    for (let at = head.length; at < segment.size; at += VIEW_PIECE_BYTES) yield await readStaged(file, segment.offset + at, Math.min(VIEW_PIECE_BYTES, segment.size - at))
  }
}

async function checkFile(file: ReplayedFile, writers: Writers): Promise<void> {
  const { path, after } = file.last
  const hasher = new Bun.CryptoHasher('sha256')
  let size = 0
  for await (const part of viewOf(file, writers, writers.rootsOf(file.last))) {
    hasher.update(part)
    size += part.length
  }
  const found = hasher.digest('hex')
  if (size !== after.size || found !== after.sha256) {
    throw new Error(`${path} rebuilds to ${size} bytes with sha256 ${found}, and its last record says ${after.size} bytes with sha256 ${after.sha256}, so anyhost places none of its journal's files.`)
  }
}

async function mergeLines(path: string, placed: Uint8Array): Promise<void> {
  const local = existsSync(path) ? await Bun.file(path).text() : ''
  const present = new Set(local.split('\n'))
  const missing = new TextDecoder().decode(placed).split('\n').filter((line) => line !== '' && !present.has(line))
  await mkdir(dirname(path), { recursive: true })
  if (missing.length > 0) await appendFile(path, `${local === '' || local.endsWith('\n') ? '' : '\n'}${missing.map((line) => `${line}\n`).join('')}`)
}

async function placeFile(session: string, file: ReplayedFile, writers: Writers, here: Roots, writeTo?: (path: string) => string): Promise<FileState> {
  const path = relocate(NOTHING, file.last.path, writers.rootsOf(file.last), here).path
  const lines = linesFiles(here).get(path)
  const known = { journalSize: file.size, mtime: 0 }
  if (lines !== undefined) {
    const parts: Uint8Array[] = []
    for await (const part of viewOf(file, writers, here)) parts.push(part)
    await mergeLines(path, Buffer.concat(parts))
    const local = linesOf(await Bun.file(path).text(), lines.lines, session)
    return { session, path, ...known, localSize: local.length, tail: tailOf(local), sha256: sha256(local) }
  }
  const written = writeTo?.(path) ?? path
  await mkdir(dirname(path), { recursive: true })
  const handle = await open(written, 'w')
  const hasher = new Bun.CryptoHasher('sha256')
  let size = 0
  let tail: Uint8Array = NOTHING
  try {
    for await (const part of viewOf(file, writers, here)) {
      for (let at = 0; at < part.length; ) at += (await handle.write(part, at)).bytesWritten
      hasher.update(part)
      size += part.length
      tail = tailOf(Buffer.concat([tail, tailOf(part)]))
    }
  } finally {
    await handle.close()
  }
  return { session, path, ...known, localSize: size, tail: Uint8Array.from(tail), sha256: hasher.digest('hex'), mtime: (await stat(written)).mtimeMs }
}

type LocalTranscript = { readonly path: string; readonly bytes: Uint8Array }

async function transcriptsHere(claudeHome: string, session: string): Promise<LocalTranscript[]> {
  const projects = join(claudeHome, 'projects')
  if (!existsSync(projects)) return []
  const paths = [...new Bun.Glob(`*/${session}.jsonl`).scanSync({ cwd: projects })].map((path) => join(projects, path))
  return await Promise.all(paths.map(async (path) => ({ path, bytes: await Bun.file(path).bytes() })))
}

const linesOfTurns = (text: string): { readonly uuid: string; readonly isTurn: boolean }[] =>
  text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as { readonly uuid?: unknown; readonly type?: unknown; readonly isMeta?: unknown; readonly isSidechain?: unknown }
      if (typeof entry.uuid !== 'string') return []
      return [{ uuid: entry.uuid, isTurn: (entry.type === 'user' || entry.type === 'assistant') && entry.isMeta !== true && entry.isSidechain !== true }]
    } catch {
      return []
    }
  })

export function titleOf(db: Database, session: string): string {
  const row = db.query<{ title: string; first_prompt: string }, [string]>('select title, first_prompt from sessions where id = ?').get(session)
  return row?.title || titleOfPrompt(row?.first_prompt ?? '') || session.slice(0, 8)
}

export async function writeFork(source: string, path: string, whole: Uint8Array, fork: { readonly session: string; readonly message: string; readonly title: string }): Promise<string> {
  const { bytes } = await forkedTranscript(whole, { version: FORK_VERSION, source, time: new Date().toISOString(), ...fork })
  const forked = join(dirname(path), `${fork.session}.jsonl`)
  await writeFile(forked, bytes, { flag: 'wx' })
  return forked
}

export async function keepConflictedCopy(capture: Capture, session: string, local: LocalTranscript, kept: string): Promise<string | undefined> {
  const held = new Set(linesOfTurns(kept).map(({ uuid }) => uuid))
  if (!linesOfTurns(new TextDecoder().decode(local.bytes)).some(({ uuid, isTurn }) => isTurn && !held.has(uuid))) return undefined
  const whole = local.bytes.subarray(0, local.bytes.lastIndexOf(10) + 1)
  const message = lastMessageIn(whole)
  if (message === undefined) return undefined
  const title = `${titleOf(capture.db, session)} (conflicted copy from ${capture.device.name})`
  const copy = Bun.randomUUIDv5(message, session)
  if (existsSync(join(dirname(local.path), `${copy}.jsonl`))) return title
  await writeFork(session, local.path, whole, { session: copy, message, title })
  console.error(`${new Date().toISOString()} ${capture.device.name} held turns of ${session} that the session's journal in R2 does not, so it keeps them as the session ${copy}, ${title}.`)
  return title
}

export async function openSession(tool: Tool, id: string, cwd: string): Promise<number> {
  process.chdir(cwd)
  if (tool === 'claude') await cmod(['sessions', 'open', id], { deadlineMs: Infinity })
  return await Bun.spawn([await cmodPath(), 'sessions', 'attach', id], { env: process.env, stdio: ['inherit', 'inherit', 'inherit'] }).exited
}

export async function resumeHere(capture: Capture, id: string, options: { take: boolean; checkouts: string }): Promise<{ tool: Tool; cwd: string }> {
  if ((await runningHere(capture.device.id)).some((running) => running.id === id)) throw new Error(`${id.slice(0, 8)} runs on ${capture.device.name} already. The Herdr app shows its terminal.`)
  const journal = journalOf(capture.db, id)
  const cwd = workingFolderOf(capture.db, id)
  if (journal !== undefined && journal.holder === '' && cwd !== '' && (await claimsOf(capture.relay, id)).get(id)?.id === capture.device.id) return { tool: journal.tool, cwd }
  const { session, cwd: restored } = await restore(capture, id, options)
  return { tool: session.tool, cwd: restored }
}

export async function restore(capture: Capture, id: string, options: { take: boolean; if?: Protocol.TakeCondition; checkouts?: string; isMove?: boolean }): Promise<{ session: ListedSession; cwd: string; later: Promise<void> }> {
  const { relay, db, roots } = capture
  const devices = await devicesOf(relay)
  const [indexes, claims] = await Promise.all([indexesOf(relay, devices.keys()), claimsOf(relay, id)])
  const holders = new Map([...claims].map(([held, holder]) => [held, holder.id]))
  const session = (await listSessions(capture, { devices, indexes, holders })).find((entry) => entry.id === id)
  if (session === undefined) throw new Error(`No machine lists the session ${id}. anyhost list shows every session.`)
  const hasMoved = [...indexes.values()].filter((index) => index.some((entry) => entry.id === id)).length > 1
  await takeClaim(relay, id, { take: options.take || !hasMoved, ...(options.take && options.if !== undefined ? { if: options.if } : {}) }).catch((error: unknown) => {
    if (!(error instanceof HeldElsewhere) || options.take) throw error
    throw new Error(`This session continues on ${error.holder.name}. Run anyhost resume ${id} --take to continue it here.`)
  })
  const rootsOf = writersOf(devices, indexes, session)
  const folder = await localFolder(capture, session, rootsOf({ device: session.device }), options.checkouts ?? '', workingFolderOf(db, id))
  const provisional: Roots = { ...roots, checkout: checkoutOfEntry({ ...session, cwd: folder }, roots.home) }
  const staging = join(dirname(db.filename), 'restore', id)
  await rm(staging, { recursive: true, force: true })
  const isSummarized = (path: string): boolean => (basename(path) === SUMMARIZED && basename(dirname(path)) === id) || (basename(dirname(path)) === SUMMARIZED_FOLDER && basename(dirname(dirname(path))) === id)
  const replayed = await downloadJournal(relay, id, staging, relocatedTo(rootsOf, provisional), basesOf(db), isSummarized)
  const writers: Writers = { rootsOf, tracked: await trackedFilesOf(replayed, id) }
  const jobs = `${join(roots.claudeHome, 'jobs')}/`
  const kept = [...replayed.files].filter(([path]) => !path.startsWith(jobs))
  const files = kept.filter(([path]) => !isSummarized(path))
  const summarized = kept.filter(([path]) => isSummarized(path))
  const deleted = [...replayed.deleted].filter((path) => !path.startsWith(jobs))
  for (const [path, file] of files) if (!linesFiles(roots).has(path)) await checkFile(file, writers)
  const code = [...replayed.code.values()].at(-1)
  if (code !== undefined && sha256(code.bytes) !== code.header.after?.sha256) throw new Error(`The code record of ${code.header.path} does not hash to the sha256 its header says.`)
  const readPart = async (path: string): Promise<Uint8Array> => {
    const part = replayed.files.get(path)
    if (part === undefined) throw new Error(`The code of ${id} names the part ${path}, which its journal does not hold.`)
    return new Uint8Array(await Bun.file(part.staged).arrayBuffer())
  }
  let cwd = folder
  if (code !== undefined) cwd = await capture.restoreCode(code.bytes, readPart, folder, options.isMove === true)
  else await cloneMissing(session, folder, roots.home)
  await mkdir(cwd, { recursive: true })
  const here: Roots = { ...roots, checkout: checkoutOfEntry({ ...session, cwd }, roots.home) }
  const before = session.tool === 'claude' ? await transcriptsHere(roots.claudeHome, id) : []
  stopJournal(db, id, session.tool, `anyhost resume is placing the files of ${id}, and stopped there.`)
  const placed: FileState[] = []
  for (const [path, file] of files) {
    if (isCodePart(path)) placed.push({ session: id, path, journalSize: file.size, localSize: file.size, tail: NOTHING, sha256: file.last.after.sha256, mtime: 0 })
    else placed.push(await placeFile(id, file, writers, here))
  }
  for (const path of deleted) {
    await rm(path, { force: true })
    placed.push({ session: id, path, journalSize: 0, localSize: 0, tail: NOTHING, sha256: '', mtime: 0 })
  }
  const placedPaths = new Set(placed.map(({ path }) => path))
  const left = db.query<{ path: string }, [string]>('select path from files where session = ?').all(id).map(({ path }) => path).filter((path) => {
    const owner = ownerOf(path, roots)
    return !placedPaths.has(path) && !isSummarized(path) && owner !== undefined && 'session' in owner && owner.session === id
  })
  continueJournal(db, { session: id, tool: session.tool, end: replayed.end, sealed: replayed.sealedEnd }, placed)
  for (const path of left) await rm(path, { force: true })
  const transcript = placed.find(({ path }) => {
    const owner = ownerOf(path, roots)
    return owner !== undefined && 'isTranscript' in owner && owner.isTranscript
  })
  const restoredText = transcript === undefined ? '' : await Bun.file(transcript.path).text()
  if (transcript !== undefined && session.tool === 'claude') recordForkStarts(db, transcript.path, new TextEncoder().encode(restoredText))
  for (const kept of before) await keepConflictedCopy(capture, id, kept, restoredText)
  await recordSummary(capture, id, session.tool, [restoredText], replayed.end, session.lastActivity)
  recordSource(db, id, session.source)
  await writeIndex(capture)
  const placeSummarized = async (): Promise<void> => {
    for (const [path, file] of summarized) {
      await replayed.fill(path)
      await checkFile(file, writers)
      const state = await placeFile(id, file, writers, here, (final) => join(dirname(final), `.${basename(final)}.anyhost`))
      saveFile(db, state)
      await rename(join(dirname(state.path), `.${basename(state.path)}.anyhost`), state.path)
    }
  }
  const later = placeSummarized()
    .catch((error: unknown) => console.error(`${new Date().toISOString()} anyhost placed ${id} without the history its last compaction summarized: ${error instanceof Error ? error.message : String(error)}`))
    .finally(() => rm(staging, { recursive: true, force: true }))
  return { session, cwd, later }
}

export async function restoreData(capture: Capture, mod: string, from: string): Promise<{ readonly folder: string; readonly files: number }> {
  const { relay, db, roots, device } = capture
  const data = (await dataFolders()).find((each) => each.mod === mod)
  if (data === undefined) throw new Error(`cmod data --json names no data folder of the mod ${mod} on ${device.name}.`)
  if ((await filesUnder(data.folder)).length > 0) throw new Error(`${data.folder} holds files already, so anyhost places no copy of ${mod}'s data there. Empty that folder, and run this again.`)
  const devices = await devicesOf(relay)
  const named = [...devices.values()].filter(({ name }) => name === from)
  const machine = devices.get(from) ?? (named.length === 1 ? named[0] : undefined)
  if (machine === undefined) {
    throw new Error(named.length > 1 ? `${named.length} machines are named ${from}, with the ids ${named.map(({ id }) => id).join(', ')}. Give the id of the one to copy from.` : `No machine of your relay is named ${from} or has that id. anyhost machines lists them.`)
  }
  const history = historyOf(mod, machine.id)
  const here: Roots = { ...roots, checkout: data.folder }
  const rootsOf = ({ device: writer, checkout }: Writer): Roots => {
    const writerRoots = devices.get(writer)?.roots
    if (writerRoots === undefined || checkout === undefined) throw new Error(`The history ${history} holds a record of the machine ${writer}, whose roots or data folder anyhost does not know, so it cannot rewrite its paths.`)
    return { ...writerRoots, checkout }
  }
  const staging = join(dirname(db.filename), 'restore', history)
  await rm(staging, { recursive: true, force: true })
  try {
    const replayed = await downloadJournal(relay, history, staging, relocatedTo(rootsOf, here), basesOf(db))
    const writers: Writers = { rootsOf, tracked: new Map() }
    for (const file of replayed.files.values()) await checkFile(file, writers)
    for (const file of replayed.files.values()) await placeFile(historyOf(mod, device.id), file, writers, here)
    return { folder: data.folder, files: replayed.files.size }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

const flagsOf = ({ all, ...options }: Readonly<Record<string, unknown>>): string[] => [
  ...Object.entries(options).flatMap(([name, value]) => (value === undefined ? [] : [`--${name}`, String(value)])),
  ...(all === true ? ['--nested'] : []),
]

export async function exportJournal(capture: Capture, id: string, path: string): Promise<void> {
  const { relay, db } = capture
  const devices = await devicesOf(relay)
  const [indexes, claims] = await Promise.all([indexesOf(relay, devices.keys()), claimsOf(relay, id)])
  const session = (await listSessions(capture, { devices, indexes, holders: new Map([...claims].map(([held, holder]) => [held, holder.id])) })).find((entry) => entry.id === id)
  if (session === undefined) throw new Error(`No machine lists the session ${id}, so anyhost cannot say where its journal's files belong.`)
  const rootsOf = writersOf(devices, indexes, session)
  const roots = rootsOf({ device: session.device })
  const folder = await mkdtemp(join(tmpdir(), 'anyhost-export-'))
  try {
    const replayed = await downloadJournal(relay, id, folder, relocatedTo(rootsOf, roots), basesOf(db))
    const writers: Writers = { rootsOf, tracked: await trackedFilesOf(replayed, id) }
    const under = `${roots.claudeHome}/`
    const files = [...replayed.files].filter(([file]) => file.startsWith(under) && !file.startsWith(`${under}jobs/`))
    if (!files.some(([file]) => basename(file) === `${id}.jsonl`)) throw new Error(`The journal of ${id} holds no transcript.`)
    const out = Bun.file(path).writer()
    const { home, claudeHome: claude, claudeTmp, checkout } = roots
    out.write(`${JSON.stringify({ format: 'cmod-export', version: 2, harness: 'claude-code', session: id, roots: { home, claude, claudeTmp, cmod: join(home, '.local/share/cmod/data/cmod'), checkout }, cwd: session.cwd === '' ? home : session.cwd })}\n`)
    for (const [file, content] of files) {
      const isLines = linesFiles(roots).has(file)
      if (!isLines) await checkFile(content, writers)
      let length = 0
      for await (const part of viewOf(content, writers, roots)) length += part.length
      out.write(`${JSON.stringify({ name: `claude/${file.slice(under.length)}`, from: 0, length, ...(isLines ? { kind: 'lines' } : {}) })}\n`)
      for await (const part of viewOf(content, writers, roots)) {
        out.write(part)
        await out.flush()
      }
    }
    await out.end()
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
export async function readSession(capture: Capture, session: ListedSession, part: string, options: Readonly<Record<string, unknown>>, restoreSnapshot: (session: string, path: string) => Promise<boolean>): Promise<unknown> {
  const { relay, db } = capture
  const folder = await mkdtemp(join(tmpdir(), 'anyhost-read-'))
  const readFrom = async (source: readonly string[]): Promise<unknown> => JSON.parse(await cmod(['sessions', 'read', part, session.id, ...source, ...flagsOf(options), '--json'], { deadlineMs: Infinity }))
  try {
    const exported = join(folder, 'export')
    if (await restoreSnapshot(session.id, exported)) return await readFrom(['--exports', exported])
    const devices = await devicesOf(relay)
    const rootsOf = writersOf(devices, await indexesOf(relay, devices.keys()), session)
    const claudeHome = join(folder, 'claude')
    const projects = join(claudeHome, 'projects')
    const replayed = await downloadJournal(relay, session.id, join(folder, 'journal'), relocatedTo(rootsOf, { ...rootsOf({ device: session.device }), claudeHome }), basesOf(db))
    await mkdir(projects, { recursive: true })
    for (const [path, file] of replayed.files) {
      if (!path.startsWith(`${projects}/`)) continue
      await mkdir(dirname(path), { recursive: true })
      await rename(file.staged, path)
    }
    return await readFrom(['--transcripts', claudeHome])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

const below = (folder: string, path: string): string | undefined => (path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : undefined)

const inSessionFolder = (session: string) => ({ path }: RecordHeader): string | undefined => {
  const folder = `/cmod/sessions/${session}/`
  const at = path.lastIndexOf(folder)
  return at < 0 ? undefined : path.slice(at + folder.length)
}

async function placeJournal(capture: Capture, journal: string, to: string, placedAt: (header: RecordHeader) => string | undefined, staging: string): Promise<number> {
  const replayed = await downloadJournal(capture.relay, journal, staging, (header) => {
    const relative = placedAt(header)
    return relative === undefined ? header.path : join(to, relative)
  }, basesOf(capture.db))
  const placed = [...replayed.files].filter(([path]) => below(to, path) !== undefined)
  for (const [path, file] of placed) {
    await mkdir(dirname(path), { recursive: true })
    await rename(file.staged, path)
  }
  return placed.length
}

export async function placeBoard(capture: Capture, machine: string, sessions: readonly string[], folder: string): Promise<{ readonly store: string; readonly files: number }> {
  const store = join(folder, 'cmod')
  const staging = join(folder, 'staging')
  const board = historyOf(boardData().mod, machine)
  try {
    let files = (await journalIn(capture.relay, board)).frames.length === 0 ? 0 : await placeJournal(capture, board, join(store, 'board'), ({ checkout, path }) => (checkout === undefined ? undefined : below(checkout, path)), join(staging, board))
    for (const session of sessions) files += await placeJournal(capture, session, join(store, 'sessions', session), inSessionFolder(session), join(staging, session))
    return { store, files }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
