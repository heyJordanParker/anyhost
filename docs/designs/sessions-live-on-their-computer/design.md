# Computers ask each other, and R2 is the backup

## Problem
Jordan works on three computers. He wants local work at local speed, computers that answer each other directly, and a small backup in R2. Today R2 is the hub: a relay in Cloudflare decides where a session runs, each session is stored twice, 82 GB in all, and work stopped for 20 hours on 20 December at the relay's daily limit.

> We have TWO sync systems here: 1. Peer to peer […] 2. R2 is the backup for data.
> I want a SIMPLE architecture that is wildly extensible.
> <cite>Jordan, #th_t2pzmc4hizny-3m4jpj</cite>

### The rule everything follows
**Data stays on the computer that made it, and work goes to the data.** Only small facts every list needs are copied. R2 is read only when a computer is off or lost.

| Data | Lives on | Others get it by |
| --- | --- | --- |
| a conversation and its files | the session's home | asking the home |
| Board posts, session records, pins, archives, tags, preferences, agents' inboxes, the Workspace | every computer, 66 MB | copying |
| a full picture | the computer that posted it, a month | asking it |
| telemetry, the search index, waiting mail | the computer that wrote it | asking it |

## Network (anyhost)
### Capabilities
```diff
- A person can add a machine, and remove one.
+ A person can add any computer of their Tailscale network, and remove one.
```
### Precedent
**Tailscale**, used as it is. It finds computers, proves whose they are, links them directly, and falls back to its own DERP servers, so anyhost runs none. A computer whose Tailscale is stuck works alone, shows as off, and catches up after. **Today the relay carries its messages. That is lost.**
### API changes
```diff
  cmod/Devices
    devices(), send(device, message), Change, Message
+   read(device: Device, file): a file's bytes, streamed over the same link
+   add(target), remove(device)
- anyhost/Machines, and the relay's tell, list, fork, statuses, claim
```
A removal is a mark in `mod:anyhost`. Both sides check it. A rented computer joins as an ephemeral Tailscale node.
### Depends on
Tailscale.

## Work on another computer (cmod: Extensions)
### Capabilities
None change.
### Precedent
**VS Code's Remote Development**, kept: list, search, read, message, start, fork, and a terminal run beside the files.
### API changes
```diff
- anyhost's own cmod/Sessions and cmod/Board providers for computers that are on
```
One provider answers for each computer. A search asks all at once, merges the answers, and names an off computer in `skipped`. Measured: the Mac Studio answers in 81 ms, devbox in 170.
### Depends on
Network.

## Shared facts (cmod: Store, anyhost: Sync)
### Capabilities
None change.
### Precedent
**CouchDB**, kept, with its replicator. Every write commits here first. A computer that was off catches up from its checkpoint. Inboxes stay copied, so a moved agent finds its own on the new home.
### API changes
```diff
- cmod/Database: board's a/ documents, the files of posts
- shared.json, state/, key-value files, and Board copies in R2
```
### Depends on
Network.

## The Board and its pictures (cmod: Board)
### Capabilities
None change.
### Precedent
**Slack**, kept (#th_cq5v5i5mgazq). A picture opens from this computer, else from the one that posted it, else its small copy from R2.
### API changes
None. It calls `cmod/Devices.read`.
### Depends on
Network, shared facts, Backup.

## Sessions and moves (cmod: Sessions, anyhost: Move)
### Capabilities
```diff
- A person can move a session to another machine.
+ A person can move a session to another machine, and it runs on where it is when the move fails.
+ A person can move a session off a machine that is off, from its last backup.
```
### Precedent
**Fly.io's platform**. Each server is the source of truth for what it runs, and a move copies straight across.
- Deviation: the old copy stops last, where Fly stops it first <- "why not NOT CLOSE THE SESSION AT ALL IF THE MIGRATION FAILS?"
- Deviation: turns the backup lacked become `<title> (conflicted copy from <machine>)` <- no turn is lost.
### API changes
```diff
+ cmod/Move: restore(session: Session, { from: Device | 'backup' }), backup(session)
```
| Step | Killed, or slow, here |
| --- | --- |
| 1. The new home copies the session and its uncommitted code while it runs | the next try empties staging |
| 2. At the turn's end the old home holds new prompts, and the last rows are copied | the old home cancels |
| 3. The new home imports, starts it with no turn, and says it is ready | the old home cancels |
| 4. **Only the old home** writes the new home in the record, with `moves` one higher | unwritten: it cancels. Written: the move is done |
| 5. The new home reads that and takes prompts. The old one sends it the held ones and ends its copy | each acts once it reads the record |

The old home holds while the new one reports progress, however slow the start. It cancels when 30 s pass with no report, or the start fails. After a cancel it takes prompts and answers a late "ready" with no, and the new home drops its copy. One computer decides, so two never run it.

**With the home off**, the new home reads the backup and writes the record itself. The window names what stays behind: uncommitted code, and for a session unused for 7 days its tool output. When the old home returns, the new one takes that output from it by row id, so he has **one conversation, whole**, the new turns included. The old copy then ends.
### Depends on
Network, shared facts, Backup.

## Backup (anyhost)
### Capabilities
```diff
- A person can restore a session whose machine is gone.
+ A person can read every conversation, and continue it, after its computer is lost.
```
### Precedent
**restic**, whole.
### API changes
```diff
- cmod/Repository
  cmod/Sessions.export
+   words: true  every row with its id, tool output and pictures cut
```
| Kept | For | Size in R2 |
| --- | --- | --- |
| the words of every session, deleted ones too, without subagents | good | 0.8 GB |
| all that a resume reads, for sessions used in the last 7 days: conversation, plan, task list, checkpoints | until 7 days pass, newest version only | 1.4 GB |
| the shared facts, mods' data folders without what their `CACHEDIR.TAG` marks | old versions 30 days | under 0.5 GB |
| small pictures | their post's life | 0.9 GB a year |

- **Under 3 GB now, of 10 free**, sampled from this Mac, which holds nearly all sessions. At last month's pace, words add up to 0.7 GB a month, so it passes 10 GB in about ten months.
- **When:** every 15 minutes, only if something changed. At 24 Class A calls each and one 560-call prune a day for all, three busy computers make 7,500 a day, of 33,000 free.
- **Words are a file per session**, `words/<session>.zst`, that only grows. It outlives the transcript.
- **Deleting a session** keeps its words <- "My agents stay available forever". `anyhost purge` removes them, and old snapshots drop them in 30 days.
- **`backup.keep` sets this** per role and per who started it. It is 7 days for all until #th_lfnxpnuxglkf.
- **What a lost disk costs:** tool output and pictures of sessions unused for 7 days, his own too.
- **This conflicts with his words of 20 December**: "agents that I started need full history, forever". Whole, they take up to 6.5 GB now and 2 to 4 GB more a month, so R2 passes 10 GB within two months. On 22 December he asked for "way below" the free limits. He decides. The other answer is `keep: forever` for his own.

Tested: a 1.8 MB session cut to 0.38 MB kept all 398 rows, continued, and refilled by id.
### Depends on
R2, restic, `cmod/Sessions`.

## Overlaps
- Where a session lives: cmod's record, not the relay's claims.
- Who is on: Tailscale, not the relay's device list.

## UX changes
```diff
  Read a session of a computer that is off
- up to a minute old, whole
+ up to 15 minutes old. Past 7 days unused: its words, without tool output
  Continue a session after its disk is lost, or open a deleted one
- whole
+ past 7 days unused, or deleted: its words, without tool output
  Set up the backup
- approve Cloudflare's page, and anyhost installs a Worker
+ paste one R2 key, once for all computers
  Add a computer
- ssh, or an invite link
+ any computer in Tailscale
```

## Architecture
1. **One Precedent each?** Yes.
2. **Do they still hold?** Yes. Move takes Fly.io, not Dropbox.
3. **First principles?** The rule above.
4. **Does today's code support it?** Calls and shared facts do. The relay, claims, journals, and per-session snapshots do not, and go.

**To extend it**, a mod provides an interface, and every computer can call it.

### Order
One release each. Each deletes what it replaces.
1. **Backup.** Words of every session, those only in R2 included, then the 7-day files. Reads of R2 use it.
2. **The old copies of sessions unused for 7 days go**, once 50 random ones read back and Jordan saw the list. A move of one journals it again first.
3. **One provider.** anyhost's messages leave the relay.
4. **Move.** cmod's window ships. Claims and the last old copies go, since today's move reads them until then.
5. **The relay goes.**

## Verification
- `network.test.ts`: with no relay, two computers search, read, and stream a file. A removed one is refused.
- `move.test.ts`: a kill after each step, and a start of 90 s, leave one running copy. A late "ready" is refused. An off home's return makes the conversation whole.
- `backup.test.ts`: a lost disk gives back every session's words, and a resume of one used today.

## Done when
- With the relay refused, a search on Jordans-M2-MBP finds a word said on mac-studio, and a session moves there and back.
- With mac-studio off, one of its sessions opens, and continues here.
- R2 holds under 4 GB, at under 8,000 Class A calls a day.

## Revisions
1. to 4. One system for sync, move, and backup.
5. Work goes to the data, and the backup keeps words.
6. The old home alone decides a move, words refill, inboxes move, and old copies go second.
