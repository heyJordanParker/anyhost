import { existsSync } from 'node:fs'
import { MAX_KEYS } from '../../relay/protocol.ts'
import { backupMarkOf, basesOf, bornCurrent, bytesOfChunks, chainOf, changedFiles, chunkReader, chunksPrefix, decompressDelta, deleteFrames, downloadBase, hasNoRoom, isTranscript, journalIn, journalOf, journalPrefix, keptAnswer, LET_GO, RECENT_MS, sealJournal, sha256, type Capture, type ChunkReader, type Problems, type RecordHeader } from './capture.ts'
import { partPath } from './code.ts'
import { keepCodeFile, manifestOf, recordKeptCode } from './kept.ts'

const PASS_MS = 20_000
const RETRY_MS = 86_400_000
const LARGE_JOURNAL_BYTES = 2 ** 30
export type BackupMark = { readonly device: string; readonly manifest: string }

const HELD_HERE = "journals.tool = 'claude' and stopped = '' and holder = '' and let_go = 0 and end > 0"
const HAS_CODE = "exists (select 1 from files where files.session = journals.session and path like '%/' and sha256 != '')"
export const CODE_IS_KEPT = `(not ${HAS_CODE} or exists (select 1 from kept_code where kept_code.session = journals.session and kept_code.end = journals.end))`

const sessionsWhere = ({ db }: Capture, condition: string, before: number): string[] =>
  db.query<{ session: string }, [number]>(`select session from journals where ${HELD_HERE} and written_at < ? and ${condition} order by written_at`).all(before).map(({ session }) => session)

const tooBigToTidy = (capture: Capture, condition: string): string[] =>
  sessionsWhere(capture, `compacted_kept + sealed - compacted_end > ${LARGE_JOURNAL_BYTES} and ${condition}`, Date.now()).filter((session) => hasNoRoom(capture, session))

const failuresIn = ({ db }: Capture) => keptAnswer<Readonly<Record<string, number>>>(db, 'older copies that failed')

const dueIn = (capture: Capture, condition: string, now: number): string[] => {
  const failed = failuresIn(capture).last ?? {}
  return [...new Set([...tooBigToTidy(capture, condition), ...sessionsWhere(capture, condition, now - RECENT_MS)])].filter((session) => (failed[session] ?? 0) < now - RETRY_MS)
}

export const codeDue = (capture: Capture, now = Date.now()): string[] => dueIn(capture, `not ${CODE_IS_KEPT}`, now)
export const letGoDue = (capture: Capture, now = Date.now()): string[] => dueIn(capture, `${CODE_IS_KEPT} and exists (select 1 from backed_up where backed_up.session = journals.session and backed_up.end = journals.end)`, now)

type Collected = { readonly header: RecordHeader; readonly body: Uint8Array }

async function* recordsIn(bodies: AsyncIterable<{ readonly bytes: Uint8Array }>, isWanted: (header: RecordHeader) => boolean): AsyncGenerator<Collected> {
  let rest: Uint8Array = new Uint8Array()
  let current: { readonly header: RecordHeader; left: number; readonly parts: Uint8Array[]; readonly isKept: boolean } | undefined
  for await (const { bytes } of bodies) {
    const data = rest.length === 0 ? bytes : Buffer.concat([rest, bytes])
    let at = 0
    for (;;) {
      if (current === undefined) {
        const newline = data.indexOf(10, at)
        if (newline < 0) break
        const header = JSON.parse(new TextDecoder().decode(data.subarray(at, newline))) as RecordHeader
        current = { header, left: header.size, parts: [], isKept: isWanted(header) }
        at = newline + 1
      }
      const take = Math.min(current.left, data.length - at)
      if (current.isKept && take > 0) current.parts.push(data.slice(at, at + take))
      current.left -= take
      at += take
      if (current.left > 0) break
      if (current.isKept) yield { header: current.header, body: Buffer.concat(current.parts) }
      current = undefined
    }
    rest = data.slice(at)
  }
}

async function contentOf(capture: Capture, { header, body }: Collected, read: ChunkReader): Promise<Uint8Array> {
  if (header.chunks !== undefined) return await bytesOfChunks(read, header)
  return header.base === undefined ? body : await decompressDelta(body, await downloadBase(capture.relay, basesOf(capture.db), header.base))
}

export async function keepCode(capture: Capture, session: string): Promise<void> {
  const { relay, db } = capture
  const end = journalOf(db, session)?.end ?? 0
  const { frames, origin } = await journalIn(relay, session)
  let newest: Collected | undefined
  for await (const record of recordsIn(chainOf(relay, frames, origin), ({ path }) => path.endsWith('/'))) newest = record
  if (newest === undefined) throw new Error(`The journal of ${session} in R2 holds no code record, and ${capture.device.name} counted one, so the older store keeps the session.`)
  const { header, body } = newest
  if (sha256(body) !== header.after?.sha256) throw new Error(`The code record of ${session} does not hash to the sha256 its header says, so the older store keeps the session.`)
  const { parts } = JSON.parse(new TextDecoder().decode(body.subarray(0, body.indexOf(10)))) as { readonly parts: readonly (readonly [string, number, string])[] }
  const named = parts.flatMap(([hash, , where]) => (where === 'record' ? [hash] : []))
  if (named.length > 0) {
    const paths = new Map(named.map((hash) => [partPath(session, hash), hash]))
    const read = chunkReader(relay, session)
    const found = new Set<string>()
    const pieces = new Map<string, Uint8Array[]>()
    for await (const record of recordsIn(chainOf(relay, frames, origin), ({ path }) => paths.has(path) && !found.has(paths.get(path) ?? ''))) {
      const { path, at } = record.header
      const hash = paths.get(path) ?? ''
      const content = await contentOf(capture, record, read)
      const before = at === 0 ? [] : (pieces.get(path) ?? [])
      if (before.reduce((total, piece) => total + piece.length, 0) !== at) continue
      const whole = [...before, content]
      if (sha256(Buffer.concat(whole)) !== hash) {
        pieces.set(path, whole)
        continue
      }
      keepCodeFile(db, hash, Buffer.concat(whole))
      found.add(hash)
      pieces.delete(path)
    }
    const missing = named.filter((hash) => !found.has(hash))
    if (missing.length > 0) throw new Error(`The journal of ${session} in R2 lacks ${missing.length} parts its newest code names, so the older store keeps the session.`)
  }
  keepCodeFile(db, header.after.sha256, body)
  recordKeptCode(db, session, end, { folder: header.path.slice(0, -1), device: header.device, ...(header.checkout === undefined ? {} : { checkout: header.checkout }), record: header.after.sha256, parts: named })
}

export async function letGo(capture: Capture, session: string, problems: Problems): Promise<boolean> {
  const { relay, db, device, roots } = capture
  const journal = journalOf(db, session)
  if (journal === undefined || capture.codeRuns.has(session) || capture.codeWaiting.has(session)) return false
  const transcripts = db.query<{ path: string }, [string]>("select path from files where session = ? and sha256 != ''").all(session).filter(({ path }) => isTranscript(path, roots))
  if (!transcripts.some(({ path }) => existsSync(path)) || (await changedFiles(capture, 0, session)).size > 0) return false
  if ((await sealJournal(capture, session, journal.tool, problems)).size > 0) return false
  const mark = backupMarkOf(session, journal.end)
  const put = await relay.runOne({ op: 'put', key: mark, bytes: new TextEncoder().encode(JSON.stringify({ device: device.id, manifest: manifestOf(db, session) } satisfies BackupMark)), holder: session })
  if (put.status !== 200) return false
  if (journalOf(db, session)?.end !== journal.end) {
    await deleteFrames(relay, session, [mark])
    return false
  }
  const [frames, chunks] = await Promise.all([relay.list(journalPrefix(session)), relay.list(chunksPrefix(session))])
  const keys = [...frames, ...chunks].map(({ key }) => key).filter((key) => key !== mark)
  for (let from = 0; from < keys.length; from += MAX_KEYS) {
    const deleted = await relay.runOne({ op: 'delete', keys: keys.slice(from, from + MAX_KEYS), holder: session })
    if (deleted.status !== 200) throw new Error(`The relay answered ${deleted.status} to the delete of ${session}'s older copy.`)
  }
  db.transaction(() => {
    db.query('update journals set let_go = ?, compacted_end = end, compacted_kept = 0, compact_after = 0, replaced = 0 where session = ?').run(LET_GO, session)
    for (const table of ['stored_chunks', 'doomed_chunks']) db.query(`delete from ${table} where session = ?`).run(session)
    bornCurrent(db, session)
  })()
  return true
}

export async function moveToBackup(capture: Capture, problems: Problems, now = Date.now()): Promise<{ readonly isDone: boolean }> {
  const until = Date.now() + PASS_MS
  let isDone = true
  const each = async (sessions: readonly string[], work: (session: string) => Promise<unknown>): Promise<void> => {
    for (const session of sessions) {
      if (Date.now() >= until) {
        isDone = false
        return
      }
      try {
        await work(session)
        problems.clear(`older copy ${session}`)
      } catch (error) {
        problems.set(`older copy ${session}`, error)
        const { last = {}, keep } = failuresIn(capture)
        keep({ ...Object.fromEntries(Object.entries(last).filter(([, at]) => at >= now - RETRY_MS)), [session]: now })
      }
    }
  }
  await each(codeDue(capture, now), (session) => keepCode(capture, session))
  return { isDone }
}
