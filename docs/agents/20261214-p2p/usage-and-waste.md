# R2's bill, counted where it is made, and the two writes that waste it

Two designs, built after the Dec 16 count so that count measures the 60 s pass alone.

- VJ: `/v1/usage` counts every R2 call the relay makes, by Cloudflare's own action names, so it matches the bill.
- VK: a busy machine's index and its code parts ride inside the pass's one batch, so a pass costs one Class A put.

## Dec 14, hour by hour, from Cloudflare's count

`r2-class-a.ts` and the hourly query below read Cloudflare GraphQL `r2OperationsAdaptiveGroups` for `eu_anyhost`, Class A, one hour per query. The columns are PutObject keys by kind, plus every ListObjects.

| Hour (Z) | Class A | journals | hot | sealed | compacted | next | markers | batches | index |
|---|---|---|---|---|---|---|---|---|---|
| 00 | 3,281 | 2,902 | 2,787 | 71 | 19 | 7 | 18 | 0 | 153 |
| 06 | 3,495 | 2,971 | 2,967 | 4 | 0 | 0 | 0 | 0 | 145 |
| 12 | 4,621 | 3,720 | 3,663 | 37 | 12 | 2 | 6 | 0 | 169 |
| 13 | 6,247 | 5,093 | 5,000 | 64 | 26 | 3 | 0 | 0 | 205 |
| 14 | 5,071 | 4,268 | 4,150 | 66 | 18 | 27 | 7 | 0 | 142 |
| 15 | 4,718 | 3,820 | 3,614 | 139 | 24 | 9 | 34 | 0 | 191 |
| 16 | 2,485 | 871 | 780 | 84 | 1 | 1 | 5 | 867 | 153 |
| 17 | 1,809 | 96 | 0 | 49 | 8 | 31 | 8 | 1,063 | 172 |
| 18 | 1,889 | 80 | 0 | 70 | 2 | 2 | 6 | 1,008 | 149 |
| 19 | 1,291 | 113 | 0 | 84 | 2 | 7 | 20 | 502 | 105 |

Install times, from each tag: 0.19.27 16:15Z (batches), 0.19.30 17:50Z (no rewrite of a new journal, no hourly listing once done), 0.19.31 19:25Z (one pass a minute), 0.19.32 19:40Z (the log of passes outside the minute).

What the hours show:
- `hot` was one put per session per 5 s pass. It ran 1,950 to 5,000 an hour, and 0.19.27 ended it: 0 from 17Z.
- `batches` replaced it at about 1,000 an hour, one per machine per 5 s pass. 0.19.31 cut it to 502 in the hour it landed.
- `sealed`, `compacted`, `next` and markers are seals and compactions, 50 to 150 an hour, the same before and after. The markers left after 0.19.30 are `markRewritten` at each program start (19Z: the two restarts).
- `index` ran 100 to 200 an hour all day, the same before and after every release. Nothing tonight touched it.

## VJ: `/v1/usage` meters each R2 call

Cause. The Pool counts `op <op> <first folder>` once per WebSocket op (`#run`, `pool.ts:659`). A put over `MAX_MESSAGE_BYTES` goes over HTTP (`relay.ts:582`) to `putObject` in `worker.ts`, as does every ranged or large get and every multipart call. Those reach the Pool only as `authorize` (`pool.ts:515`), with no action and no key. And a label counts Pool ops, not R2 calls: a conditional put that misses also heads (`pool.ts:177`), a multipart create with If-None-Match heads first (`worker.ts:42`).

Precedent: Cloudflare's own meter, copied whole. R2 bills each API call by its action, so the relay counts each call where it makes it, under the same names.

```text
Cloudflare R2 billing                       the relay
├── one count per API call               -> meteredBucket(env.BUCKET, count) wraps every call
│                                           the Pool and the Worker make, and nothing else
│                                           reaches env.BUCKET
├── actionType: PutObject, GetObject,    -> label `r2 <actionType> <key's first folder>`,
│   HeadObject, ListObjects, DeleteObjects,  replacing `op put|get|list <folder>`
│   CreateMultipartUpload, UploadPart,
│   CompleteMultipartUpload, AbortMultipartUpload
├── Class A, Class B                     -> /v1/usage days[day].classA and .classB, summed
│                                           from the labels by the same table
└── a Worker call is billed where made   -> the Worker passes its calls to `authorize`
                                            (`calls: [{ action, key }]`), which counts them
                                            in the same Pool call it makes today: no extra
                                            Durable Object request
```

Departure: a head the Worker makes only after a put misses (412) is counted by the Worker's next `authorize`, so it lands on the following request. Class B only.

`RELAY_VERSION` rises, as every Pool change does.

Red test, `relay.test.ts` on Miniflare: a WebSocket put to `batches/`, an HTTP put over `MAX_MESSAGE_BYTES` to `chunks/`, a 2-part multipart upload to `repositories/`, one list, one ranged get. `/v1/usage` then answers `r2 PutObject batches` 1, `r2 PutObject chunks` 1, `r2 CreateMultipartUpload repositories` 1, `r2 UploadPart repositories` 2, `r2 CompleteMultipartUpload repositories` 1, `r2 ListObjects` 1, `r2 GetObject chunks` 1, classA 7, classB 1. On origin the HTTP put and the multipart calls show only `authorize`.

Field check: after the release, `/v1/usage` classA for one whole hour, read at both ends, equals `r2-class-a.ts` for that hour.

## VK, the index: why only this Mac puts it, and the fix

What the index is. `sessions/<device>/index.json` is one machine's list of its sessions: title, folder, last reply, last activity, last prompt (`IndexedSession`, `capture.ts:64`). Other machines read it to list that machine's sessions, again whenever it says `stored` (`serve.ts:1379`).

When a machine writes it. `writeIndex` (`capture.ts:2380`) builds the whole index and puts it only when its text differs from the last put (`capture.lastIndex`). It runs:
- after an upload whose summary changed (`capture.ts:1296`)
- at a hook with a transcript, and at a rename or a move (`serve.ts:1542`, `serve.ts:1548`)
- once a backup pass (`serve.ts:1224`, every `BACKUP_MS`, 60 s)
- at the relay's first welcome (`serve.ts:590`)
- after a move, a restore and a purge (`move.ts:117`, `move.ts:833`, `resume.ts:331`, `purges.ts:75`)

Why only this Mac. The text changes only when a session's summary changes, and a summary changes only when a Claude Code or Codex transcript gains lines. A mod's history (`tool === 'mod'`) never records a summary. In that hour this Mac ran every busy agent. mac-studio ran none, and devbox ran only the totalrecall and oneclaude histories: its one pass outside the minute at 19:41:58Z named `totalrec, oneclaud`. All day only hour 15 shows the other two machines' indexes, at the 0.19.27 restarts. This Mac's index holds every session it ever ran, so each put is over 1 MiB and goes over HTTP.

Fix. The index becomes this machine's history `anyhost-index@<device>`, journaled as the Board is (`boardData`, `device.ts:21`): a local JSONL file, one line per changed session, appended. Its new lines go up inside the pass's batch, as every journaled file's do, and its compaction keeps the last line per session, as the journal compacts. Every `writeIndex` call site above appends the changed sessions' lines instead of putting the whole index. Readers read another machine's index history from its last read offset (`journalIn`, `chainOf`), instead of a whole object at each `stored`.

Precedent: Kafka's compacted topic keyed by session, which the journal already copies.

Expected: index Class A from 100 to 200 an hour to 0. Its lines ride in a batch the pass puts anyway. Class B falls too: a reader gets the new bytes, not 1 to 5 MiB.

Red test: "a pass that changes one session's last reply puts only its batch, and the other machine lists the new reply". `memoryRelay`, two machines. The laptop's session gains a line. The laptop's ops in that pass hold one put, under `batches/`, and the worker's `/agents` shows the new last reply. On origin the pass also puts `sessions/<laptop>/index.json`.

## VK, code parts: why a busy session puts a chunk each pass, and the fix

What puts the chunks. The 232 chunk puts of 19:30Z to 20:30Z came from 10 sessions (46, 41, 36, 36, 31 for the top five). Their keys are `chunks/<session>/<sha256>`, and the files are `anyhost:code/<session>/parts/<hash>`: the session's checkout, kept as git parts (`code.ts`).

Why each pass. `groupsOf` (`code.ts:420`) packs the checkout's files into groups of up to `LARGEST_GROUP`, 4 MiB. One changed file makes its group a new part. A part of `CHUNKED_FROM` (1 MiB) or more goes up as chunks (`codeFrames`, `capture.ts:1324`), and the changed region is a new chunk: one put or more per changed group per pass.

Fix. `LARGEST_GROUP` drops below `CHUNKED_FROM`, so a group's part is under 1 MiB and rides inside the batch as a code record. A file over `PART_LIMIT` (64 KiB) is already its own part, so only a single file of 1 MiB or more still goes as chunks, and only when that file changes.

Expected: chunk puts from about 230 an hour to the changes of single files over 1 MiB, near 0. The batch carries up to 1 MiB more per changed group, which R2 stores until the next compaction and bills as storage, not as requests.

Red test: "a session that changes one small file in a large checkout puts no chunk to R2". A checkout of 3 MiB in 300 files is captured, then one 10 KiB file changes and the next pass runs. That pass's ops hold no put under `chunks/`, and a restore replays the changed file. On origin the pass puts a chunk of the 4 MiB group.

## Order

1. The Dec 16 count of the 60 s pass.
2. VJ, so every later step is measured by the relay's own counter.
3. VK index, then VK code parts, each with its red test and an hour of `r2 PutObject` before and after.
