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
All others stay. Step 4 changes who can add a machine.

### Precedent
**Fly.io's platform**, whole. Precedent.md's first line, "one established system for each of its parts", goes, with its lines on sync, storage, journals, backup, placement, network and moves.
```text
a worker is the source of truth for its Machines  -> a session's home, for that session
Corrosion: SQLite, server to server               -> cmod/Database: sessions, board, mod:anyhost
the biggest col_version wins, no clock, no vote   -> the record with the higher `moves` wins
the WireGuard mesh between all servers            -> Tailscale
migration: stop, clone straight across, start     -> restore(session, { from: Device })
volume snapshots, in storage outside              -> restic snapshots in R2
host down: a new Machine from the snapshot        -> restore(session, { from: 'backup' })
```
- Deviation: a move copies everything before it starts, where Fly starts first <- a session is megabytes.
- Deviation: turns the backup lacked become a conflicted copy <- no turn is lost.
- Deviation: snapshots every 15 minutes, kept 30 days, where Fly's are daily, kept 5 <- Jordan chose both.

### API changes
```diff
+ - `cmod/Move`: brings a session's files to this machine, and tells when its last backup was
- - `cmod/Repository`: files kept in the person's R2
```
`restore`, `backup` and `isOnline` are as cmod's `one-session-record.md` revision 12 names them.

### Depends on
- cmod, which agreed in #th_t2pzmc4hizny-3ls2pj. Step 2 needs `export` to read a session from a named folder. Step 3 needs the record to hold the repository and last turn, and a record for each older transcript.
- `cmod/Database`, Tailscale, restic, and R2 for the backup.

## Overlaps
- A session's home: cmod's record keeps it. The relay's claims table goes.
- A session's files: its home's disk keeps them. The journals and code copies go.

## UX changes
The move window is approved, in #th_d6ejx74gt74p. These two wait for Jordan:
```diff
  Read a session of a computer that is off
- up to a minute old, or its last snapshot since 0.29.0
+ always its last snapshot, up to 15 minutes old, open in about 5 seconds

  Set up the backup (step 4)
- approve Cloudflare's page, and anyhost installs a Worker
+ make one R2 key on Cloudflare's page and paste it, once for all computers
  Add a computer (step 4)
- any computer that ssh reaches, or an invite link
+ any computer in your Tailscale network
```

## Architecture
1. **One Precedent?** Fly.io, with three deviations. restic and Tailscale are parts it runs on.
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

A list comes from the two databases on this computer. A session of another computer is read from its home, or from the backup when that is off.

### Backup
Each computer takes one snapshot every 15 minutes: `restic backup --host <device> --group-by host`. It holds:
- `~/.claude/projects`, without `subagents/`
- each mod's data folder, without folders marked by `CACHEDIR.TAG`
- every `cmod/Database`, the Board's included, as lines in the order they changed, and the Board's attached files

**How long a session stays:**
- Until cmod's `sessions` database marks it deleted. So Jordan's stay forever.
- A session deleted in cmod leaves R2 the same day, as Jordan asked on 19 December.
- One whose role names a time, `backup.keep`, leaves that long after its last turn, and its file stays on disk. No role names one until Jordan answers #th_lfnxpnuxglkf.
- A file gone with no delete is put back from its newest snapshot, and `anyhost doctor` names it, so its cause gets found.

**The daily pass:** the first computer to find `prunedAt` in `mod:anyhost` over a day old writes it and runs the pass. It puts lost files back, takes sessions out with one `restic rewrite --forget --exclude`, forgets all but each hour of a day and each day of 30, and prunes. If two start, restic's lock makes one wait, and it repeats nothing harmful.

**Cost, counted against a stand-in bucket:** 12 Class A calls a snapshot, and up to 560 a day for the pass. That is 121,000 a month for three computers, of 1,000,000 free. Today a snapshot costs 21 to 26, and about 400 run an hour.

**Size, from samples:** about 11 GB, plus under 0.5 GB for the databases. So R2 costs about 0.05 USD a month past the free 10 GB, against 1.30 USD for today's 82.

### The files already gone
1,831 sessions have no file on any computer. Agents deleted them: totalrecall's agent alone ran `cmod sessions delete` on 1,112 on 19 December. 1,203 are copies totalrecall made of agents' sessions or children of agents, 546 ran in temporary folders, and 55 are tests. Of the other 27, cmod marks 3 deleted and 5 were always empty. **19 go back to this Mac's disk**, his "claude code mod manager" among them. The rest leave with the old copies.

### Move
cmod's record owns the steps. anyhost carries files.

1. **The home is on:** the new home reads `cmod sessions export` and the uncommitted code from it, over the direct link, into a staging folder. It checks length and hash, places the code, then imports. No answer for 30 s fails the move, and the session starts on its old home.
2. **The home is off:** its newest snapshot fills the staging folder, and `export` reads it there. There is no code in it, so a note tells the agent which computer holds its changes.
3. **The home comes back:** it waits for nothing, so sessions start there with no network too. Once it hears a record with higher `moves`, cmod ends its copy. Turns the backup lacked become `<title> (conflicted copy from <machine>)`.

A move places code only into a missing folder, by a clone, or onto a checkout with no changes and no other running session. Otherwise the note says so.

### What a kill leaves
| Killed after | What is left |
| --- | --- |
| a snapshot began | unnamed parts, which the next prune deletes |
| the daily pass began | its lock. That computer's next `restic unlock` removes it, another's after 30 minutes. Snapshots wait meanwhile |
| a file is staged | staging is emptied by the next try |
| the code is placed | the session starts on its old home, and a retry places the same code |
| the import | the same id is imported again |

### The relay's jobs after step 4
| Job | Who does it |
| --- | --- |
| messages, prompts, forks and starts | cmod's messages, on the direct link |
| who is on, and which computers are his | Tailscale |
| who holds a session | cmod's record |
| adding a computer, and removing it | ssh installs anyhost, a removal is a mark in `mod:anyhost` |
| reading and writing R2 | restic, with the R2 key |

### Order
One release each, sent while every computer is on.
1. **Backup.** The 19 go back, each computer takes its first snapshot, and the pass over sessions goes. Until then the old backup still uploads each minute. #th_ofzlchejknpd
2. **Files go straight across, and R2 is emptied.** Today's moves and restores are all that still read the old copies. They switch to `restore`, behind today's doors, so this waits for no window. Then `shared.json`, `state/`, journals, batches, chunks and code copies go, with their code. Before that, every session in the list is in a snapshot, and 50 picked at random plus Jordan's 20 newest restore byte for byte. The list of what goes is posted first. #th_7vku54julwhu
3. **cmod's window and record.** The claims table goes.
4. **The relay goes,** once Jordan agrees.

Threads this replaces: #th_l3snkq4hhrto, #th_o2o5xm33q77g, #th_zfjbi7mpc6cl, #th_da7prv4vcakn, #th_oz76c7o6m76z, #th_rprnokcilxcr.

## Verification
- `backup.test.ts`: with 160 snapshots, one more makes at most 12 Class A calls. A killed pass leaves the next snapshot whole. A deleted session is in no snapshot, and a lost file is back.
- `move.test.ts`: with the relay refused, a session moves with its messages and uncommitted change. With its home stopped, it comes from the snapshot, and the newer turn is a conflicted copy later. After each kill above, both computers list it once.

## Done when
- With the relay refused, a session moves from Jordans-M2-MBP to mac-studio and to devbox, on a test build.
- With Jordans-M2-MBP off, one of its sessions continues on mac-studio, and opens to read within 5 s.
- R2 holds only the backup, under 13 GB, at under 5,000 Class A calls a day.
- After step 4, no Worker runs in Jordan's account for anyhost.

## Revisions
1. First.
2. Old pins files named.
3. One system for a move, R2 emptied at step 2, the Board backed up, the daily pass counted.
4. cmod's answers in. A delete is read from cmod's mark. 19 go back, not 27.
