# Compaction is a snapshot from the holder's own files

The goal: R2 is a backup the holder only writes to. It never reads it back, also to compact it.

## Precedent: Litestream's snapshots, copied whole

Litestream (https://litestream.io/how-it-works/) streams a database's WAL to object storage. Every `snapshot-interval` it writes a snapshot, a full copy of the database read from the local primary, never from the replica. Retention then deletes the WAL segments and snapshots older than the newest snapshot. A restore fetches the newest snapshot and replays the WAL after it.

```text
Litestream                               anyhost
├── database on the primary          ->  a session's files on its holder (transcript,
│                                        subagents, tool results, code parts, mod data)
├── WAL segment                      ->  a frame: batches/, then journals/<s>/sealed/ (unchanged)
├── snapshot, copied from the local  ->  journals/<s>/compacted/0000000000000000-<E>-<n>.zst:
│   database at a WAL position           one record per file, whole, at journal end E,
│                                        read from the holder's disk
├── snapshot-interval                ->  the compaction trigger that runs today (COMPACTABLE in
│                                        capture.ts: compact_after lag, journal growth)
├── retention: delete WAL and older  ->  delete the frames that end at or before E, and doom
│   snapshots behind the newest one      the chunks only they named
├── restore: snapshot + WAL after    ->  framesOf and chainOf, unchanged: a compacted frame
│                                        0..E is a snapshot already
└── only the primary snapshots       ->  only the holder snapshots
```

Departures, each with the Capability it keeps:
- **The snapshot waits for a quiet, uploaded session.** It is taken only when the journal is sealed to its end and each file's bytes on disk hash to the `files` row's `sha256` at that end. Litestream takes a read transaction, but anyhost cannot lock Claude Code's files. A file that changed after its last upload skips the snapshot, and a later pass takes it. <- The snapshot never holds bytes the journal does not.
- **Large files go as chunks named by their sha256.** A chunk that `stored_chunks` lists is not put again. <- A 100 MB transcript does not re-upload its unchanged pieces.
- **A journal nobody holds is not snapshotted.** The machine that next takes the session (a move or a restore) snapshots it at its next compaction. <- A removed machine's journal still restores as it is.

## What it replaces in `rewriteJournal` (capture.ts:1790)

| Today | Why it reads R2 | After |
|---|---|---|
| `chainOf(relay, chain, 0)` stages every old frame | to rebuild the prefix from the backup | the holder reads its own files |
| `droppedOf` and `foldsOf` | to drop records later ones replaced, and fold appends | gone: one whole record per file has nothing to drop |
| `fileStatesOf(... chunkReader(relay, session))` twice, at capture.ts:1865 and 1866 | replays the old prefix and the new one from R2 chunks to prove equal files | each file's `sha256` is computed on disk and compared with its `files` row |
| put to `next/`, then `get` the same key back (capture.ts:1885) | to prove the object holds what was written | gone. A put answers 200 only once R2 stored the bytes. Litestream does not read back either |
| `bytesOfChunks(check, header)` per changed record | to prove the chunks read back | gone, for the same reason |
| `relay.list` at capture.ts:1793, 1909 and 1933, and `sweepChunks`' list | to find stale frames, check published keys, and find stored chunks | one `journalIn` per snapshot finds the frames to delete. Chunk state comes from `stored_chunks` and `doomed_chunks`, which this machine wrote |

What stays: the `doomed_chunks` day before a chunk is deleted, `compacted_end` and `compacted_kept`, the `replaced` flag that deletes the old frames at the next seal, and `framesOf` and `chainOf` for restores.

## Requests per compaction

| | Today (`rewriteJournal`) | Snapshot |
|---|---|---|
| ListObjects | 3 to 4 | 1 |
| GetObject | every frame of the chain, every chunk twice, each written object once | 0 |
| PutObject | `next/`, `compacted/`, and each copied shared chunk | 1 snapshot, plus each chunk not yet stored |
| DeleteObjects (free) | `next/`, then stale frames | stale frames, then doomed chunks a day later |

## Red tests

1. "a compaction of a held session reads nothing back from R2, and the session restores byte for byte from the snapshot": filter the relay's requests during `sealQuiet` with compaction due, so `get` is `[]`, and `downloadJournal` equals the files on disk.
2. "a compaction skips a session whose file changed after its last upload, and the pass after its upload takes it".
3. "a chunk only the deleted frames named leaves R2 a day after the snapshot, with no list of its chunks".

## Measurement

The same relay `/v1/usage` counters, `op get chunks`, `op get journals`, `op list` and `op put journals`, compared one hour before and one hour after the release on all three machines. Then the same Cloudflare GraphQL count, a day before and a day after.

## Order

This builds after the Dec 16 follow-up, which deletes `journalsIn`, the markers and `unheldNext`. With the migration gone, `rewriteNext` keeps only the doomed-chunk sweep, and compaction is this snapshot.
