# Peer-first session data, R2 as backup (revision 2)

Goal:
- Every machine keeps its own last 60 days of session history locally, in cmod's native format, which is fast to search.
- Nothing is copied between machines.
- Opening or driving a session that lives on another machine reads it from that machine.
- R2 is read only when that machine is unreachable, and R2 is the backup.

Accepted from revision 1, unchanged:
- the Precedent (LiteFS)
- the offline cases
- the 60 s backup interval (`docs/architecture/decisions/0001-r2-backup-interval.md`)

## 1. Who owns what

```text
Each machine
├── Claude Code transcripts (~/.claude/projects)  <- Claude Code. All 3 machines keep them forever (cleanupPeriodDays 100000000)
├── cmod's history index                           <- cmod owns the format, search and the 60-day window
│   ├── ~/.local/share/cmod/history.sqlite          catalog: sessions, session_weeks (cmod cli/src/history.ts:55)
│   └── ~/.local/share/cmod/history/<device>/<week>.sqlite
│                                                   one shard a week: message positions, searchable text,
│                                                   a compressed copy without tool output, turns, tasks
│                                                   (cmod docs commands.md:277). This Mac: 4.8 GB, 58 MB catalog
└── anyhost.db and spool/                          <- anyhost: its index rows, and frames until the seal
R2 (through anyhost)
├── journals/, batches/, chunks/                   <- the backup of each session's files
└── repositories/cmod/history/<device>/<week>.sqlite
                                                   <- cmod's weeks past 60 days, through cmod/Repository
```

cmod already declares the tier. `cmod/Repository` exists "so cmod moves weeks of its conversation index there and reads them back when a search reaches them, as an Elasticsearch snapshot repository does" (cmod docs dependencies.md:108). No cmod code calls `cmod/Repository` yet: `rg Repository` in cmod's `cli/src` and `core/src` finds only the interface's declaration at `core/src/mod.ts:327`. Today cmod keeps every week locally and deletes none.

## 2. The 60-day window, and who deletes what

| Data | Kept locally | Deleted after 60 days by |
|---|---|---|
| cmod's weekly history shards | last 60 days | cmod, once the shard is in `cmod/Repository`. A search that reaches an older week reads the shard back, as Elasticsearch mounts a searchable snapshot |
| cmod's catalog (`history.sqlite`) | every session | nobody. It names the week of every message, so search knows which shard to fetch |
| Claude Code transcripts | the person's Claude Code setting (forever on all 3) | nobody. anyhost and cmod never delete Claude Code's files |
| anyhost's spool | until the seal | anyhost (`dropSealedSpool`), unchanged |
| anyhost's index rows | every session | nobody |

The ask to cmod is a need, not a design: each machine keeps 60 days of its history index locally, moves older weeks to `cmod/Repository`, deletes them locally, and reads them back when a search reaches them.

R2 cost of that tier: one put per finished week per machine, about 0.4 a day. The weeks already past 60 days go up once: this Mac's 4.8 GB of shards is ~30 files. Each later search that reaches an old week reads one shard. That count is unknown until cmod ships the tier.

## 3. A peer read is served from the owning machine

anyhost reads cmod's store only through `cmod/Sessions`, and cmod routes each call to the device that holds the session:

| Work | cmod call | Served from |
|---|---|---|
| list a machine's sessions | `cmod/Sessions` `sessions` | that machine's catalog |
| search | `cmod/Sessions` `search` | each machine's own shards, merged |
| read messages, turns, tasks, usage | `cmod/Sessions` `read` | the owning machine |
| drive it: send, open, end, attach | `cmod/Sessions` `send`, `open`, `end`, and `cmod sessions attach` (`hc attach` on that machine) | the owning machine |
| move it here | `cmod/Sessions` `export` on the owner, then `cmod/Sessions` `import` here | the owner's export file, carried by anyhost's peer link |

A move is the one case that needs bytes from another machine. cmod's `export` writes a file on the owner, and cmod has no way to carry it across.

anyhost's peer link will carry it. The owner's anyhost runs `export` with `since` to a temporary path and streams the file over the tailnet, as a LiteFS replica pulls from its primary. The machine taking the session runs `import`.

## 4. When R2 is read instead

The owning machine is unreachable when the Pool's presence says so (`LIVE_MS`), or when the peer link and the relay both fail to reach it. Then, and only then:
- anyhost's `cmod/Sessions` provider for offline machines answers `sessions`, `session` and `read` from R2, as today (`resume.ts:391`, `serve.ts:1741`)
- a move restores the session from the R2 journal, as today (`restore`)
- `cmod/Board` reads use the R2 copy, as today (`placeBoard`)

## 5. Removed from revision 1

- Revision 1's slice 3, which streamed journal frames to another machine, is deleted. cmod's `export` and `import` replace it for moves, and reads stay on the owner.
- No slice copies history between machines.

## 6. GAP PI: each R2 list and chunk read, why it runs, and its removal

Measured counts come from the relay's `/v1/usage` for Dec 14, scaled to a day. The splits per path come from anyhost.db's own tables on each machine: `rewrites` and `journals.sealed_at`, last 24 h.

| Request | Code line | Why it runs | Per day | Removal |
|---|---|---|---|---|
| ListObjects | `capture.ts:1965` `journalsIn`, every `JOURNALS_EVERY_MS` (1 h, `capture.ts:1927`) and at start (`relistSessions`, `capture.ts:2297`) | pages all of `journals/` to learn which journals carry the `rewritten-4` marker (`readJournalsInR2`, `capture.ts:1980`) | ~10 pages × 24 × 3 (est.) | The rewrite migration is done on every machine: `/status` `rewritten` reads 2505/2508, 2504/2507 and 2504/2507. Slice 5 deletes `journalsIn`, `readJournalsInR2`, `isRewrittenSince` (`capture.ts:2023`) and the markers. A journal written under the current rules is marked rewritten in `anyhost.db` from its first frame |
| ListObjects | `capture.ts:599` `journalIn`, per seal | finds the sealed end and the legacy `hot/` keys | 262 seals (258 Mac, 3 devbox, 1 mac-studio) | The holder knows its sealed end locally (`journals.sealed`) and its hot frames from the Pool. Slice 5 lists only while legacy `hot/` keys remain, and drops the list once the Dec 16 check finds none |
| ListObjects | `capture.ts:1486` `deleteReplaced`, `1793` and `1909` `rewriteJournal`, `1933` chunk list | finds frames a compaction replaced, checks the published keys, and finds the chunks to keep | 3 to 4 per rewrite × 246 rewrites (Mac) | `rewriteJournal` knows the keys it publishes and the chunks it stores (`stored_chunks`). Slice 5 deletes the re-lists |
| ListObjects | `serve.ts:1679` `cmod/Repository` `list` | cmod's own call | 0 today | needed for the history tier |
| ListObjects | `purges.ts:37` `deleteUnder` | lists a purged session's keys before deleting them | a few | needed. R2 deletes by key |
| GetObject chunks | `capture.ts:1811`, `1865`, `1866`, `1882` `rewriteJournal` | re-reads every chunk the journal names, from R2, to prove the compacted journal rebuilds the same files | the Mac's 246 rewrites spent 2,567 relay ops | A LiteFS primary never reads its backup back. The holder checks the compacted journal against its own files on disk. Slice 5 reads R2 only for a session the machine does not hold (`unheldNext`) |
| GetObject chunks | `capture.ts:1059` to `1099`, `deltaChange` and `parentOf` | reads a fork's source chunks to store a delta | per fork | needed: the source's bytes live only there when the source is elsewhere |
| GetObject chunks | `capture.ts:496` `keepChunk` | reads back a chunk whose key already exists, to check its bytes | per collision | The key is its sha256, so equal keys hold equal bytes, unless a bug wrote other bytes (`history.test.ts` "a chunk whose key already holds other bytes"). Kept as the guard for that test |
| GetObject chunks | `capture.ts:403`, `404` `chunkReader` | own key, then the shared key | per restore or offline read | needed only when the owner is unreachable (section 4) |

Why 246 rewrites a day when the migration is done: `rewriteNext`'s `held` query (`capture.ts:2045`) picks every journal not yet rewritten under `REWRITE_RULES`, and every new session's journal starts unrewritten. So each new session pays one rewrite: a listing, a compaction, and a read of all its chunks. Marking new journals as written under the current rules removes all of it.

## 7. GAP PJ: who sends the relay's messages

I counted the messages each machine received from the other two for 10 minutes at 19:24 local. Each machine's anyhost `cmod/Devices` provider told the count of its `Message` events (`/tmp/ahmsgs.ts`).

| Sender → receiver | `cmod/Sessions sessions` | `cmod/Sessions session` | `cmod/Board local` + `tasksList` | `$/listen cmod/Sessions Change` | answers |
|---|---|---|---|---|---|
| Mac → mac-studio | 108 | 12 | 29 + 24 | 15 | 27 |
| Mac → devbox | 104 | 128 | 28 + 24 | 21 | 29 |
| devbox → each | 20 | 0 | 3 to 4 | 0 | 324 to Mac |
| mac-studio → each | 19 | 0 | 2 to 3 | 0 | 198 to Mac |

Total: ~1,370 messages in 10 minutes, so ~197,000 a day at this evening rate. Dec 13 had 648,241.

Senders and triggers:

1. **`cmod/Sessions sessions`.** Any `cmod sessions list` without `--device` fans out to every other device (cmod `routeSessions`).
   - anyhost: `archiveQuits` lists `--every-project --since 1h` every backup pass, 60 s (`device.ts:158`, `serve.ts:702` and `1211`). It needs only this machine's quits, so slice 6 adds `--device <this machine>`. That removes 1 call a minute to each peer from each machine, ~8,600 messages a day with their answers.
   - The second call a minute from devbox and mac-studio, and the other ~9 a minute from the Mac, have no attributed caller yet. The candidates in code are claude-inbox's `listSenders` (`claude-inbox/cli/src/cmod.ts:17`) and cmod web's `readStore` (`cmod/cli/src/web.ts:660`). cmod serve records no caller per `$/call`, so the ask to cmod is a per-caller count.
2. **`cmod/Board local` and `tasksList`.** Every Board read on the Mac (`threads`, `tasksList`, `poll`, `schedules`) fans out through `gathered` (`cmod/cli/src/board/route.ts:281`).
   - It goes to every device as `local`, and to every mod that provides `cmod/Board` on every device as `tasksList` or `threads` (`withMods = true`, `route.ts:310` and `325`).
   - Those mods are anyhost's offline-Board providers. They answer only for a machine that is off, but cmod asks them on every read, even when every device is reachable.
   - The cause is in cmod. It goes to cmod with these counts.
3. **`cmod/Sessions session`.** This is `findSession` (`cmod/core/src/runtime/interfaces.ts:694`): the Mac asked devbox 128 times in 10 minutes for a session by id. Its caller on the Mac is not attributed. The same per-caller count from cmod names it.
4. **`answer`.** One for each call above. It falls with them.

## 8. GAP PK: the direct link, and the ask to cmod

My revision-1 claim was wrong: cmod does not poll an address every 8 seconds.
- `pollMs = 8000` (`cmod/core/src/runtime/rpc.ts:228`) is how long cmod serve holds an empty poll open (`rpc.ts:361`).
- A message to the client answers the held poll at once (`rpc.ts:264`).
- The client's `pollLoop` (`rpc.ts:510` to `512`) polls again right away.
- So an address link delivers each message at once, at the cost of one empty poll per 8 s when idle.

Revision: anyhost's `cmod/Devices` `devices()` answers each peer's tailnet `address`, and cmod's own JSON-RPC over HTTP carries every cmod message. anyhost then carries no cmod message, and the relay stays only for a machine with no tailnet.

The ask to cmod, as one general extension point: "A program, and cmod serve itself, can be reached over the tailnet by the same person's other machines. Each request carries the caller's identity, checked by Tailscale."

Its Precedent is Tailscale Serve with identity headers, backed by `tailscale whois` on each connection. cmod already does this for web apps (`Tailscale-User-Login`, cmod docs jobs.md:339). The ask widens it to programs that are not opened in a browser, including ones that listen on a unix socket. It names no anyhost case.

## 9. Slices, each with a red test and the same GraphQL day count after it

1. **Direct link** (after cmod's tailnet extension). `devices()` answers tailnet addresses.
   - Red test: "a cmod message to a machine with a direct link crosses no relay".
   - R2: none. Relay messages ~197,000 to 648,000 a day → only those to machines with no link.
2. **Lists without R2 reads.** Index and `shared.json` writes are pushed over the link with their etag, and `windows` is read once at start.
   - Red test: "a peer's index write reaches this machine's list with no R2 get".
   - R2: GetObject −39,600 a day.
3. **Move from the owner.** `export` on the owner, carried by anyhost's peer link, `import` here. R2 only when the owner is unreachable.
   - Red test: "a move from an online machine reads no journal or chunk object from R2".
   - R2: GetObject −3,350 a day on journals, plus the restores' chunk reads.
4. **Backup every 60 s and at each turn's end.**
   - Red test: "a session that writes for a minute puts one batch".
   - R2: PutObject ~23,000 → ~5,000 a day.
5. **No list or read-back of the own backup.** Delete `journalsIn` and the rewrite markers, mark new journals as rewritten, check compactions against local files, and seal from the local position.
   - Red test: "a seal and a compaction of a held session list nothing and get no chunk from R2".
   - R2: ListObjects ~6,100 → purges and Repository only. GetObject on chunks ~9,400 → forks, offline reads and collisions.
6. **Quits read only this machine.**
   - Red test: "the backup pass asks no other machine for its sessions".
   - Relay: ~8,600 messages a day fewer.

Asks to cmod, sent only after acceptance:
- the 60-day history tier (section 2)
- the tailnet extension (section 8)
- Board reads ask mod mirrors only for an unreachable device (section 7)
- a per-caller count of `$/call` (section 7)

## 10. R2 requests per day, before and after (projections from the measured counts)

| | Today | After slices 2 to 5 |
|---|---|---|
| Class A (PutObject + ListObjects) | ~35,000 | ~10,000 |
| Class B (GetObject) | ~52,000 | ~10,000 (est.), mostly forks and offline reads |
