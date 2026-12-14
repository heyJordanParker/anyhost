# Peer-first session data, R2 as backup

Goal: machines get session data straight from each other. R2 is the backup, and the source only when the machine that holds a session is offline. Each machine keeps 60 days of local history.

## 1. Triage: what anyhost sends to R2 today

Measured with the relay's `/v1/usage` op labels for 2026-12-14, 00:00 to 17:03Z (71% of the day), scaled to a day. Cloudflare's `r2OperationsAdaptiveGroups` for eu_anyhost on 2026-12-13, the last full day, gave Class A 82,118 and GetObject 137,818.

| R2 request | Key | Per day | Who sends it (code) | Peer could serve? |
|---|---|---|---|---|
| PutObject | `batches/<device>/` | ~23,000 (16 a minute since 0.19.27) | `writeBatches`, every `uploadEvery` 5 s per machine, plus `uploadNow` at each turn start and end | Partly. Live readers can stream from the holder. R2 still needs a backup. Slice 4 |
| PutObject | `journals/<s>/sealed/`, `compacted/` | ~1,500 (est., inside `op put journals`) | `seal`, `rewriteJournal` | No. This is the backup |
| PutObject | `chunks/` | ~2,650 | large files at upload | No. Backup |
| PutObject | `shared.json` | ~850 | `updateObject` per mark | No. One source of truth with an etag |
| PutObject | `sessions/<device>/index.json` | ~34 | `writeIndex` | No. Backup for offline machines |
| ListObjects | `journals/` and others | ~6,100 | `journalIn` per seal, `journalsIn`, purges | No peer. The Pool could index sealed objects (left out, section 7) |
| GetObject | `sessions/<device>/index.json` | ~17,000 | `readList` on every `stored`, `welcome`, `presence` and each `RESYNC_MS` | Yes. Slice 2 |
| GetObject | `shared.json` | ~14,100 | same `readList` | Yes. The writer pushes the body with its etag. Slice 2 |
| GetObject | `windows/<this device>.json` | ~8,500 | same `readList`, this machine's own tab layout | Yes. It is this machine's own file. Slice 2 |
| GetObject | `chunks/` | ~9,400 | `rewriteJournal` checks, restores | Rewrites no. Restores from an online holder yes. Slice 3 |
| GetObject | `journals/` | ~3,350 | `restore`, `MoveHere`, offline `cmod/Sessions` reads | Yes when the holder is online. Slice 3 |

The relay also carries machine-to-machine traffic. On Dec 13 it counted 648,241 WebSocket messages, mostly cmod's device links: `send cmod answer` 172,324, `cmod/Sessions sessions` 55,565, `cmod/Board` 70,650. At 1/20 of a request each, that is ~32,000 of the Pool's 100,000 free requests a day. It costs no R2 request, and moving it onto the tailnet frees the Workers budget.

## 2. Precedent: LiteFS, copied whole

anyhost copies Fly.io's LiteFS: https://fly.io/docs/litefs/. Its model matches what anyhost already has:

```text
LiteFS                                anyhost
├── database                       -> a session's journal
├── primary, by a Consul lease     -> the holder, by the Pool's claim (unchanged)
├── LTX file at a TXID             -> a frame at a byte position (unchanged)
├── replica streams LTX from the   -> a machine reads a session's frames from the holder
│   primary over HTTP (/stream)       over the tailnet, from a byte position
├── snapshot when a replica is     -> the holder sends each file whole, then frames from
│   behind the retention window       its journal end
├── backup to object storage at    -> R2 batches and seals, every backupEvery
│   an interval
├── restore from backup when the   -> restore from R2 when the holder is offline (today's path)
│   primary is gone
└── retention of LTX files         -> the spool keeps frames until the seal (unchanged)
```

Departures, each with the Capability it serves:
- A replica holds only the sessions it opened, not every session. <- A machine needs only what its person opens, and this Mac's last 60 days are 49.5 GB (measured, section 4).
- The holder streams from its transcript files and spool, not from a FUSE layer. <- Claude Code writes the files, and anyhost never sits in its write path.
- The link is the tailnet, with the relay as fallback, as Tailscale falls back to DERP. LiteFS assumes a private network. <- The machines are on the internet behind NAT. All three are on the tailnet today, and this Mac reaches mac-studio and devbox directly (`tailscale status`: "direct").

Syncthing does not fit. It replicates whole folders between equal peers and resolves concurrent writes with conflict files. anyhost has one writer per session, the holder, and copies sessions on demand. Taildrop only sends files once. It has no positions to stream from.

## 3. What changes for cmod

cmod stays the one session interface. anyhost changes how it carries cmod's messages, and no cmod call changes shape:

| cmod call | Today | After |
|---|---|---|
| `cmod/Devices` `devices()` | relay peers | unchanged |
| `cmod/Devices` `send` and `Message` | every message over the relay | the direct tailnet link when it is up, the relay when not |
| `cmod/Sessions` (anyhost's provider for offline machines) | R2 | unchanged. The holder is offline by definition |
| `cmod/Board` (offline copy) | R2 | unchanged |
| `cmod/Repository` | R2 | unchanged |

One need goes to cmod as an ask, once you accept: anyhost serve needs its own peers to reach it over the tailnet, with each caller checked as the same person. cmod's `isWebApp` does that for a program a person opens in a browser, and only for one that listens on TCP, while serve listens on `serve.sock`.

I rejected answering `address` in `devices()`. cmod reaches an address over HTTP that polls every 8 seconds, which is slower than the channel for every listener.

## 4. "60 days of local history", per data kind

Facts measured on each machine:
- All three machines set Claude Code's `cleanupPeriodDays` to 100000000.
- This Mac's `~/.claude/projects` holds 62 GB. Its last 60 days are 49.5 GB in 20,837 files, and the `.jsonl` files alone are 46.5 GB.
- mac-studio holds 8.7 MB and devbox 36 MB.

| Data kind | Kept locally today | After |
|---|---|---|
| A session's transcript, subagents and attachments (Claude Code's own files) | forever, by Claude Code | unchanged. anyhost stores and prunes none of them |
| The holder's unsealed frames (`spool/`) | until sealed. 90 MB here, 166 MB on devbox | unchanged |
| This machine's index (`sessions` rows) | every session, forever | unchanged |
| Other machines' indexes | relay read cache | pushed by each peer, kept until replaced |
| A peer's session opened here | becomes a Claude Code transcript, kept forever | unchanged |
| Offline reads (`resume.ts` places a copy for `cmod --transcripts`) | deleted after the read | unchanged |

Claude Code already keeps every session forever on the machine that ran it. So "60 days" changes nothing anyhost stores, unless it means that every machine holds a copy of every machine's last 60 days. That is the Decision below.

## 5. Offline cases

- **The holder is asleep.** The Pool's presence says it is offline (`LIVE_MS`). Readers use R2, as today. R2 holds every turn the holder finished, because `uploadNow` uploads at each turn's end. With slice 4, it may lack up to `backupEvery` of a turn still running when the machine slept. The holder uploads that when it wakes.
- **Two machines write.** Nothing changes: only the holder commits, and the Pool refuses the other machine (409, then the conflicted copy). Peers only read.
- **A dead machine.** A move takes the claim and restores from R2, as today. It loses the part of a running turn that no batch reached: up to 5 s today, up to `backupEvery` after slice 4.

## 6. Slices

Each slice ends with the same GraphQL query per day for eu_anyhost, Class A and Class B, beside the relay's `/v1/usage` labels.

1. **Direct peer link.** serve listens on the tailnet, and the Pool's devices table carries each machine's tailnet address. `cmod/Devices` messages go direct when the link is up and fall back to the relay.
   - Red test: "a cmod message to a machine with a direct link reaches it with no relay message".
   - R2: no change. Relay messages drop from ~648,000 a day toward the ones sent while a link is down.
2. **Lists without R2 reads.** A machine pushes its index and each `shared.json` write, body and etag, over the link. A machine reads its own `windows` file once at start.
   - Red test: "a peer's index write reaches this machine's list with no R2 get".
   - R2: GetObject −39,600 a day (index, `shared.json`, `windows`).
3. **Restore and move from the holder.** A machine that opens or moves a session an online machine holds streams its frames from the holder from a byte position. It takes a snapshot when it holds nothing.
   - Red test: "a move to an online machine reads no journal object from R2, and the moved session restores byte for byte".
   - R2: GetObject −3,350 a day on journals, and part of the 9,400 on chunks.
4. **Backup every `backupEvery`.** R2 gets one batch per machine per `backupEvery` and one at each turn's end. Live readers stream from the holder.
   - Red test: "a session that writes for a minute puts one batch to R2, and a peer reading it live gets every line from the holder".
   - R2: PutObject from ~23,000 a day to ~1,440 per busy machine plus turn ends (est. ~5,000 total), so Class A ~15,000 a day.

## 7. Left out

- **Indexing sealed objects in the Pool.** `ListObjects` (~6,100 a day) and `rewriteJournal`'s chunk reads (~9,400 a day) are R2 maintenance, not peer traffic.
- **Every machine replicating every session.** Only Decision 1 adds it.

## Decisions

1. **What "60 days of local history" means.**
   - (a) Each machine keeps its own sessions and the ones it opened. Claude Code already keeps them forever, so nothing changes. I recommend this.
   - (b) Each machine keeps a copy of every machine's last 60 days. R2 is then needed for recent sessions only when every machine that holds a copy is offline. Today that copies ~49.5 GB from this Mac to mac-studio and to devbox, and ~0.8 GB a day after.
2. **How much of a running turn a dead machine may lose (slice 4).** Today it is 5 s, and slice 4 makes it `backupEvery`. I propose 60 s: Class A drops by ~18,000 a day, and a finished turn is never lost.
