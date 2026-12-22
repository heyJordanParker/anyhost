# Sessions live on their computer, and R2 is the backup

## Problem
Jordan works on three computers. He expects local speed, computers that copy straight to each other, and R2 as a backup only. anyhost copies nine systems for that, so each session is carried three ways and stored in R2 twice, 82 GB in all. A move needs the relay, which refused everything for 20 hours on 20 December.

> Make sure the SYSTEM design has a precedent for the sync and tracks from first principles.
> We store way too much in R2.
> <cite>Jordan, #th_el4skzers5g6-3j60pj, #th_ofzlchejknpd-3jvipj</cite>

Source: #th_t2pzmc4hizny.

## anyhost

### Capabilities
```diff
- - A person can move a session to another machine.
+ - A person can move a session to another machine, with no Cloudflare while both are on.
+ - A person can move a session off a machine that is off, from its last backup.
```
All others stay. Step 4 changes who can add a machine, below.

### Precedent
**Fly.io's platform**, whole. Precedent.md's lines on sync, storage, journals, backup, placement, network and moves go.
```text
a worker is the source of truth for its Machines   -> a session's home, for that session
Corrosion: SQLite, server to server, last write    -> cmod/Database: sessions, board, mod:anyhost
  of each value wins, no vote
the WireGuard mesh between all servers             -> Tailscale
migration: stop, clone straight across, start      -> restore(session, { from: Device })
volume snapshots, in storage outside               -> restic snapshots in R2
host down: a new Machine from the snapshot         -> restore(session, { from: 'backup' })
```
- Deviation: a move copies everything before it starts, where Fly starts first <- a session is megabytes, not a disk.
- Deviation: turns the backup lacked become a conflicted copy <- no turn is lost.
- Deviation: snapshots every 15 minutes, kept 30 days, where Fly's are daily, kept 5 <- Jordan chose both.

### API changes
```diff
+ - `cmod/Move`: brings a session's files to this machine, and tells when its last backup was
- - `cmod/Repository`: files kept in the person's R2
```
`restore`, `backup` and `isOnline` are as cmod's `one-session-record.md` revision 12 names them.

### Depends on
- cmod's session record. Its Plan already gives it title, parent and metadata. A list also needs the project and the last turn's time in it, and a record for each older transcript.
- `cmod/Database`, Tailscale, restic, and R2 for the backup.

## Overlaps
- A session's home: cmod's record keeps it. The relay's claims table goes.
- A session's files: its home's disk keeps them. The journals and code copies go.

## UX changes
The move window is approved, in #th_d6ejx74gt74p. Until step 4, nothing else changes. Step 4 waits for Jordan:
```diff
  Set up the backup
- approve Cloudflare's page, and anyhost installs a Worker
+ make one R2 key on Cloudflare's page and paste it, once for all computers
  Add a computer
- any computer that ssh reaches, or an invite link
+ any computer in your Tailscale network
```

## Architecture
1. **One Precedent?** Fly.io, with three deviations. restic and Tailscale are parts it runs on, as Fly runs on WireGuard.
2. **Whole Module?** Yes. Lists and sidebar keep theirs.
3. **First principles?** Five facts, below.
4. **Does today's Architecture support it?** No. R2 is the hub today, and that goes.

### The facts
| Fact | Kept in | Written by |
| --- | --- | --- |
| a conversation | its home's disk | its home |
| its home, title, parent, metadata | cmod's record | its home, or the new home in a move |
| pins, archives, tags, names, preferences | `mod:anyhost` | any computer |
| Jordan's computers, and which are on | Tailscale | Tailscale |
| the backup of a disk | R2 | that computer |

The rest is worked out. A list comes from the two databases on this computer. A session of another computer is read from its home, or from the backup when that is off.

### Backup
Each computer takes one snapshot every 15 minutes when a file changed: `restic backup --host <device> --group-by host`. It holds:
- `~/.claude/projects`, without `subagents/`
- each mod's data folder, without folders marked by `CACHEDIR.TAG`, restic's `--exclude-caches`
- an export of `sessions` and `mod:anyhost`

No session has an export, a pipe or a tag of its own. Snapshots stay: every hour for a day, every day for 30 days, and always the newest of each computer.

**Cost, counted against a stand-in bucket with 5,000 files:** 10 Class A calls a snapshot, however many files changed. So at most 88,000 a month for three computers, of 1,000,000 free. Today a snapshot costs 21 to 26, and about 400 run an hour.

**Size, from 16 samples of each kind of file:** about 11 GB, and 12.85 GB is in the new backup now. Of the 11 GB, 5 are messages from before a compaction, 4.6 are transcripts, and 1.6 are tool results. So R2 costs about 0.05 USD a month past the free 10 GB, against 1.30 USD for today's 82.

**How long a session stays:**
- A session stays while its file is on its home's disk. So Jordan's stay forever.
- A session whose role names a time, `backup.keep`, leaves that long after its last turn. The daily pass runs `restic rewrite --forget --exclude <its files>`, which takes it out of every snapshot, and later snapshots exclude it. Its file stays on disk. No role names a time until Jordan answers #th_lfnxpnuxglkf.
- A purge leaves the same way.
- **A file that vanished:** each day, before old snapshots go, a session whose record names this home, with no file and no purge, is put back from the newest snapshot that holds it (`restic find`). So a deleted file is never a deleted session.

### Move
cmod's record owns the steps. anyhost carries files.

1. **The home is on:** the new home reads `cmod sessions export` and the uncommitted code from it, over the direct link, into a staging folder. It checks length and hash, places the code, then imports. No answer for 30 s fails the move, and the session starts on its old home.
2. **The home is off:** the staging folder is filled from its newest snapshot, and a cut last line is dropped. There is no code in it, so a note tells the agent which computer holds its changes.
3. **The home comes back:** it pulls the `sessions` database before cmod starts any session. The move's write is later, so it wins, and this computer is no longer the home. cmod ends the session there. Turns the backup lacked become `<title> (conflicted copy from <machine>)`, listed on that computer.

A move places code only into a missing folder, by a clone, or onto a checkout with no changes of its own and no other running session. Otherwise it changes nothing there, and the note says so.

`backup` answers the time of the home's newest snapshot, read once as that computer goes off.

### What a kill leaves
| Killed after | What is left |
| --- | --- |
| a snapshot began | restic's unnamed parts, which the daily prune deletes |
| a file is staged | staging is emptied by the next try |
| the code is placed | the session starts on its old home, and a retry places the same code |
| the import | the same id is imported again |
| a rewrite | the old snapshots, and the next day repeats it |

### The relay's jobs, and who does each after step 4
| Job | After |
| --- | --- |
| messages, prompts, forks and starts on another computer | cmod's messages, on the direct link |
| who is on | Tailscale |
| who holds a session, and where it should run | cmod's record |
| adding a computer, and removing it | Tailscale names Jordan's computers, ssh installs anyhost, and a removal is a mark in `mod:anyhost` |
| reading and writing R2 | restic, with the R2 key |

Computers with no direct path are linked by Tailscale's own relays. A Cloudflare login has no right to make an R2 key, so a person makes it. It goes to the other computers over the direct link.

### Order
Each step is one release, sent only while every computer is on, so two versions never run beside each other.
1. **Backup.** The 1,484 sessions with no file on Jordans-M2-MBP, only an old copy in R2, are first put back on its disk. Each computer takes its first whole snapshot. Then `snapshots.ts`'s pass over sessions goes. #th_ofzlchejknpd
2. **Move.** `restore`, `backup` and `isOnline`, then cmod's window. 0.31.0 is not published. #th_7vku54julwhu
3. **The old copies stop.** `shared.json`, `state/`, journals, batches, chunks, claims, code copies and their code go from `capture.ts`, `claims.ts`, `code.ts`, `move.ts` and `relay/`. **R2 is emptied of all but the backup only after** every session in the list is in a snapshot, 50 picked at random restore byte for byte, and Jordan's 20 newest do too. The list of what goes is posted first.
4. **The relay goes,** once Jordan agrees to the two changes above.

Threads this replaces, closed on acceptance: #th_l3snkq4hhrto, #th_o2o5xm33q77g, #th_zfjbi7mpc6cl, #th_da7prv4vcakn, #th_oz76c7o6m76z, #th_rprnokcilxcr.

## Verification
With `bun test --cwd cli ./tests/<file>`:
- `backup.test.ts`: with 1,500 snapshots taken, one more makes at most 12 Class A calls. A killed snapshot leaves the next one whole.
- `backup.test.ts`: a session past its time is in no snapshot, and one with no time is in all. A deleted file is back after the daily pass.
- `move.test.ts`: with the relay refused, a session moves with its messages and uncommitted change. With its home stopped, it comes from the snapshot, and the newer turn is a conflicted copy later.
- `move.test.ts`: both computers list the session once, on its new home, after each kill above.

## Done when
- With the relay refused, a session moves from Jordans-M2-MBP to mac-studio and to devbox, before any release, on a test build.
- With Jordans-M2-MBP's anyhost, cmod and Tailscale stopped, one of its sessions continues on mac-studio.
- R2 holds only the backup, under 13 GB, and Cloudflare counts under 5,000 Class A calls a day for it.
- After step 4, no Worker runs in Jordan's account for anyhost.

## Revisions
1. First.
