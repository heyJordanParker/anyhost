# Computers ask each other, and R2 is the backup

## Problem
Jordan works on three computers. He wants each to do its own work at local speed, answer the others directly, and keep a small backup in R2. Today R2 is the hub: a relay in Cloudflare decides where a session runs, each session is stored there twice, 82 GB in all, and local work stopped for 20 hours on 20 December when the relay hit a daily limit.

> We have TWO sync systems here: 1. Peer to peer […] 2. R2 is the backup for data.
> I want a SIMPLE architecture that is wildly extensible.
> <cite>Jordan, #th_t2pzmc4hizny-3m4jpj</cite>

Source: #th_t2pzmc4hizny.

## The rule everything follows
**Data stays on the computer that made it, and work goes to the data.** Only small facts that every list needs are copied. R2 is read only when a computer is off or lost.

| Data | Lives on | Others get it by |
| --- | --- | --- |
| a conversation and its files | the session's home | asking the home |
| Board posts, session records, pins, archives, tags, preferences, the Workspace | every computer, 48 MB | copying |
| an agent's read marks and arrivals, 105,000 of the Board's 165,000 documents | the agent's home | nobody needs them |
| a full picture | the computer that posted it, a month | asking it |
| telemetry, the search index, waiting mail | the computer that wrote it | asking it |

## Network (anyhost)
### Capabilities
```diff
- A person can add a machine, and remove one.
+ A person can add any computer of their Tailscale network, and remove one.
```
### Precedent
**Tailscale**, used as it is. It finds computers, proves whose they are, links them directly, and forwards through its own DERP servers when no direct path exists. That is the fallback, so anyhost runs none.
### API changes
```diff
  cmod/Devices
    devices(), send(device, message), Change, Message
+   read(device: Device, file): a file's bytes, streamed over the same link
+   add(target), remove(device)
- anyhost/Machines, and the relay's tell, list, fork, statuses, claim
```
A removal is a mark in `mod:anyhost`. Both sides check it before they link. A rented computer joins as an ephemeral Tailscale node, and a mod of its own rents it.
### Depends on
Tailscale.

## Work on another computer (cmod: Extensions)
### Capabilities
None change. List, search, read, message, start, fork, and a terminal run on the computer that holds the session.
### Precedent
**VS Code's Remote Development**, kept: the work runs beside the files, and the window shows the answer.
### API changes
```diff
- anyhost's own cmod/Sessions and cmod/Board providers for computers that are on
```
One provider answers for each computer, so a session here and one elsewhere use the same call. A search asks every computer at once and merges the answers. An off computer is named in `skipped`, and never searched. Measured: the Mac Studio answers in 81 ms, devbox in 170.
### Depends on
Network.

## Shared facts (cmod: Store, anyhost: Sync)
### Capabilities
None change.
### Precedent
**CouchDB**, kept, with its replicator. Every write commits here first. A computer that was off catches up from its checkpoint.
### API changes
```diff
  cmod/Database: board
+   filter: an agent's r/ documents stay on its home  <- 17 of the Board's 78 MB
-   a/ documents, the files of posts
- shared.json, state/, key-value files, and Board copies in R2
```
### Depends on
Network.

## The Board and its pictures (cmod: Board)
The Board stays a copy of Slack, in the design of #th_cq5v5i5mgazq. Posts are shared facts. A picture opens from this computer, else from the one that posted it through `cmod/Devices.read`, else its small copy from R2. An app that opens it keeps nothing.

## Sessions and moves (cmod: Sessions, anyhost: Move)
### Capabilities
```diff
- A person can move a session to another machine.
+ A person can move a session to another machine, and it runs on where it is when the move fails.
+ A person can move a session off a machine that is off, from its last backup.
```
### Precedent
**Fly.io's platform**. Each server is the source of truth for what it runs, a move copies straight across, and the newer owner wins.
- Deviation: the old copy stops last, where Fly stops it first <- "why not NOT CLOSE THE SESSION AT ALL IF THE MIGRATION FAILS?"
- Deviation: turns the backup lacked become `<title> (conflicted copy from <machine>)` <- no turn is lost.
### API changes
```diff
+ cmod/Move: restore(session: Session, { from: Device | 'backup' }), backup(session)
```
| Step | Killed here |
| --- | --- |
| 1. The new home copies the session and its uncommitted code while it runs | staging is emptied by the next try |
| 2. At the turn's end the old home holds new prompts, and the last rows are copied | the old home takes prompts again after 30 s |
| 3. The new home imports, starts it, and says it is ready | the same id is imported again |
| 4. The record's `moves` goes up by one, with the new home | the record names one home at every moment |
| 5. The old home sends the held prompts on and ends its copy | it ends once it reads the record |

With the home off, step 1 reads the backup and step 2 is skipped. The window names what stays behind: uncommitted code. The old home reads the record when it returns, and acts as after any move.
### Depends on
Network, shared facts, Backup.

## Backup (anyhost)
### Capabilities
```diff
- A person can restore a session whose machine is gone.
+ A person can read every conversation, and continue it, after its computer is lost.
+ A person can bring back a deleted session for 30 days.
```
### Precedent
**restic**, whole. No other system shares a decision with it.
### API changes
```diff
- cmod/Repository
  cmod/Sessions.export
+   words: true  prompts, replies, and tool calls, with no tool output and no pictures
```
| Kept | For | Size in R2 |
| --- | --- | --- |
| the words of every session, his and agents' | good | 0.8 GB |
| all that a resume reads, for sessions used in the last 7 days: conversation, plan, task list, checkpoints | until 7 days pass, newest version only | 1.4 GB |
| the shared facts, mods' data folders without what their `CACHEDIR.TAG` marks | old versions 30 days | under 0.5 GB |
| small pictures | their post's life | 0.9 GB a year |

- **Under 3 GB now, of 10 free.** Sizes are sampled from this Mac, which holds nearly all sessions.
- **When:** every 15 minutes, only if something changed. At 24 Class A calls each and 560 for the daily prune, this Mac makes 86,000 a month, of 1,000,000 free.
- **Words are a file per session**, `words/<session>.zst`, that only grows. It outlives the transcript, so a transcript deleted by accident loses no words. That is a second local copy of 2% of the data.
- **Deleting a session** deletes its words file. Old snapshots keep it 30 days.
- **A role can shorten this** with `backup.keep`. No role does until #th_lfnxpnuxglkf.
- **What a lost disk costs:** tool output and pictures older than 7 days.

Tested: a session of 1.8 MB kept as 67 KB of words continued, quoted its last reply, and named an earlier request.
### Depends on
R2 with one key, restic, `cmod/Sessions`.

## Overlaps
- Where a session lives: cmod's record. The relay's claims go.
- Who is on: Tailscale. The relay's device list goes.

## UX changes
```diff
  Read a session of a computer that is off
- up to a minute old, whole
+ up to 15 minutes old. Past 7 days unused: its words, without tool output
  Set up the backup
- approve Cloudflare's page, and anyhost installs a Worker
+ paste one R2 key, once for all computers
  Add a computer
- ssh, or an invite link
+ any computer in Tailscale
```

## Architecture
1. **One Precedent each?** Yes. Each system above decides things no other one does.
2. **Do they still hold?** Yes. Move takes Fly.io in place of Dropbox.
3. **First principles?** The rule and its table.
4. **Does today's code support it?** Calls and shared facts do. The relay, claims, journals, batches, chunks, and per-session snapshots do not, and are deleted.

**To extend it**, a mod provides an interface, and every computer can call it. It needs no code for the network, the copies, or the backup.

### Order
One release each. Each deletes what it replaces.
1. **Backup.** Words of every session, those only in R2 included, then the 7-day files. Old copies stay.
2. **One provider.** anyhost's messages leave the relay.
3. **Move.** Claims go. cmod's window ships.
4. **R2 is emptied, and the relay goes**, once every session's words are in a snapshot, 50 random ones read back, and Jordan saw the list.

## Verification
- `network.test.ts`: with no relay, two computers search, read, and stream a file. A removed one is refused.
- `move.test.ts`: a kill after each step leaves one running copy.
- `backup.test.ts`: a lost disk gives back every session's words, and a resume of one used today. A snapshot makes at most 24 Class A calls.

## Done when
- With the relay refused, a search on Jordans-M2-MBP finds a word said on mac-studio, and a session moves there and back.
- With mac-studio off, one of its sessions opens, and continues here.
- R2 holds under 5 GB, at under 5,000 Class A calls a day.

## Revisions
1. to 4. One system for sync, move, and backup, 11.5 GB.
5. From Jordan's two systems: work goes to the data, the backup keeps words, and a failed move ends nothing.
