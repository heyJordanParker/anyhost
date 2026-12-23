# Computers ask each other, and R2 is the backup

## Problem
Jordan wants local speed, three computers that answer each other directly, and a small backup in R2. Today R2 is the hub: a relay in Cloudflare decides where a session runs, R2 stores 82 GB, and work stopped for 20 hours at a daily limit.

> I want a SIMPLE architecture that is wildly extensible.
> <cite>Jordan, #th_t2pzmc4hizny-3m4jpj</cite>

### The rule everything follows
**Data stays on the computer that made it, and work goes to the data.** Only small facts every list needs are copied. R2 is read only when a computer is out of reach.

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
**Tailscale**, as it is. It finds computers, proves whose they are, links them directly, and falls back to its own servers. One whose Tailscale is stuck works on, shows as "not reachable", and catches up after. **Its messages, which the relay carries today, are lost.**
### API changes
```diff
  cmod/Devices
    devices(), send(device, message), Change, Message
+   read(device: Device, file): a file's bytes, streamed over the same link
+   add(target), remove(device)
- anyhost/Machines, and the relay's tell, list, fork, statuses, claim
```
A removal is a mark in `mod:anyhost` both sides check.
### Depends on
Tailscale.

## Work on another computer (cmod: Extensions)
### Capabilities
None change.
### Precedent
**VS Code's Remote Development**: list, search, read, message, start, fork, and a terminal run beside the files.
### API changes
```diff
- anyhost's own cmod/Sessions and cmod/Board providers for computers that are on
```
One provider answers for each computer. A search asks all at once, and names an off one in `skipped`.
### Depends on
Network.

## Shared facts (cmod: Store, anyhost: Sync)
### Capabilities
None change.
### Precedent
**CouchDB**, kept. Every write commits here first. Inboxes are copied, so a moved agent finds its own.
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
+ A person can move a session off an unreachable machine, from its last backup.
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

The old home holds while the new one reports progress, however slow. It cancels after 30 s with no report, or a failed start. Then it refuses a late "ready".

**With the home not reachable**, it is off, or at work with Tailscale stuck. An agent that runs has internet, so the new home asks through R2.
1. Each home has one file, `moves/<device>`, changed only with R2's `If-Match`, so of two writes at once one wins. The new home asks there. While a computer is missing, the others read theirs every minute.
2. **A home at work answers** "after this turn", again each minute, and the window shows that its agent works, with Cancel. At the turn's end it holds, backs up the last rows, and writes "yours".
3. **With no word for 2 minutes**, the new home writes "taken", then the record, and starts from the backup.
4. A session that starts, or whose clock jumped 2 minutes, reads its file before its next prompt or tool call, 5 s at most. A taken session stops.

It runs twice only if the old home reaches Claude but not R2, or for the answer or command it slept in. The window says so, and names what stays behind: uncommitted code, and past 7 days unused its tool output. Once the old home returns, the new one takes that output by row id: one conversation, whole. The old copy ends.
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
+   words: true  each row with its id and link: prompts, replies, what a tool was asked
```
| Kept | For | Size in R2 |
| --- | --- | --- |
| the words of every session, deleted ones too, without subagents, in `words/<session>.zst` | good, or its role's time | 0.84 GB |
| all that a resume reads: conversation, plan, tasks, checkpoints | 7 days after its last use, newest version | 2.1 GB |
| the shared facts, mods' data without caches | old versions 30 days | 0.04 GB of mods' data |
| small pictures | their post's life | 0.9 GB a year |

- **3 GB now, of 10 free**, measured here.
- **When:** every 15 minutes, if something changed. Three computers make 7,500 Class A calls a day, 33,000 are free.
- **Deleting a session** keeps its words <- "My agents stay available forever". `anyhost purge` removes them.
- **A role sets how long its sessions stay**, with `backup.keep`. Jordan agreed to 30 days for agents, words too, once he approves the roles (#th_fxw7zpeo2in4-gwj). Until #th_lfnxpnuxglkf, none leaves. Who started one decides nothing.

**He decides: words, or whole.** On 20 December he wanted "full history, forever", on 22 December "way below" the free limits.

| Past 7 days unused, R2 keeps | Now | More a month | Past 10 GB | Cost in a year |
| --- | --- | --- | --- | --- |
| **words**, so a lost disk takes tool output and pictures (recommended) | 3 GB | 0.6 GB, or 0.4 once agents' go after 30 days | in 12 months, or 18 | 0 |
| everything | 10 GB | 2 to 4 GB | at once | 0.40 to 0.90 USD a month, growing |

R2 takes 0.0185 USD per GB a month past 10. Agents' sessions are 0.2 GB of the words a month.

The cut empties a row of tool output, pictures, signatures, and any attachment but a prompt typed during a turn (`queued_command`). Tested: a compacted session continued, and output put back by row id gave the original rows.
### Depends on
R2, restic, `cmod/Sessions`.

## Overlaps
Where a session lives: cmod's record, not claims.

## UX changes
```diff
  Read a session of a computer that is off
- up to a minute old, whole
+ up to 15 minutes old. Past 7 days unused: its words, without tool output
  Continue a session after its disk is lost, or open a deleted one
- whole
+ past 7 days unused, or deleted: its words, without tool output
  Move a session off a computer that is not reachable
- through the relay, if only Tailscale is stuck
+ waits for its turn to end. Silent for 2 minutes: warns that it may still run there
  Set up the backup
- approve Cloudflare's page, and anyhost installs a Worker
+ paste one R2 key, once for all computers
  Add a computer
- ssh, or an invite link
+ any computer in Tailscale
```

## Architecture
1. **One Precedent each?** Yes.
2. **Do they still hold?** Yes.
3. **First principles?** Yes.
4. **Does today's code support it?** Calls and facts do.

### Order
One release each.
1. **Backup**, sessions only in R2 included. Reads of R2 use it.
2. **The old copies of sessions unused for 7 days go**, once 50 random ones read back and Jordan saw the list. A move of one uploads it again.
3. **One provider.** anyhost's messages leave the relay.
4. **Move**, after cmod's sleep test. cmod's window ships. Claims and the last old copies go.
5. **The relay goes.**

## Verification
- `network.test.ts`: with no relay, two computers search, read, and stream a file. A removed one is refused.
- `move.test.ts`: a kill after each step, and a start of 90 s, leave one running copy. A home at work with no Tailscale hands over through R2. One that starts or wakes to "taken" runs nothing.
- `backup.test.ts`: a lost disk gives back every session's words, and a resume of one used today.

## Done when
- With the relay refused, a search on Jordans-M2-MBP finds a word said on mac-studio, and a session moves there and back.
- With mac-studio off, one of its sessions continues here.
- R2 holds under 4 GB, at under 8,000 Class A calls a day.

## Revisions
1. to 8. Work goes to the data.
14. The cut keeps each row.
15. The sizes are measured: 2.1 GB of recent sessions, 0.84 GB of words, 0.04 GB of mods' data.
