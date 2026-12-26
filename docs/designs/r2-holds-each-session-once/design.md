# R2 holds each session once, and stops growing past what your computers hold

## Request

12-19:
> YES THIS NEEDS FUCKIGN CLEANING UP, WE DON'T HAVE A FUKIGN 100 GIGS OF STORED DATA, THIS IS FUKCING WASTE
> AND OUR WRITES ARE OUT OF FUKCING CONTROL & I ALREADY FUCKING REQUESTED YOU TO FIGURE IT THE FUCK OUT SO WE DON'T GO OVER THE FREE FUCKING TIER WIHT SOME FUCKING SPARE ROOM

- **100 gigs:** anyhost's share was 92.0 GB on 12-24. About 66 GB of it are second copies, and they leave.
- **Writes:** about 40,000 paid calls a day fall to between 16,500 and 19,000.
- **Not met here:** about 26 GB stay, 11 of them old copies a move still reads. He allowed more than 10 GB on 12-23. The 11 leave once moves go from computer to computer in infinity.

## Related requests

12-22:
> Do this carefully. We store way too much in R2.

> 43 gigs is still absurd. 99% of he sessions are on my machine and they don’t take that much space here. Something is wildly off and you’re half assing your checks

12-23:
> backups are f*cking backups. they don't store partial data. THEY BACK UP.

> Yes, we can go over 10GB.
>
> But I call bullshit on your 6.5gb of sessions. There's a TON of junk and subagent work in those files.

12-25, on the old sessions he kept:
> AFTER that is done & I'm satisfied, THEN we can clean those up & not worry about them

12-26:
> there was another proposal in anyhost on this. And we ended up with a FAR smaller number. And a ton of new isntructions from me. This seems misaligned & poorly orchestrated.

So how long a session stays is no part of this design. infinity's backup owns it, junk included. No session leaves R2 here. Only a second copy of it does.

## Problem

Jordan pays for R2, and most of it is the same sessions stored twice, in two formats. On 12-24 it held 92.0 GB: 20.5 in the backup, 71.5 in the older store and its leftovers. Cloudflare charged him $13 in December.

One case: three sessions hold 13.1 GB in the older store. 6.5 GB of that are copies of built programs in php-sharp's folder.

### Cause

1. The older store can't be deleted, because it is the only place in R2 with a session unused for 7 days.
2. The backup leaves those sessions out: `RESUMABLE_DAYS = 7` in `cli/src/snapshots.ts`, and it also leaves out what was before a compaction.

**Root cause:** the backup was decided as an addition for the sessions in use, and the older store kept the rest. So R2 has two owners of one fact, a session's history.
**Also causes:** two formats to fix in parallel, which the architecture review counted among the four causes of most fixes.
**Proof:** the file above, and the count of every object in R2 on 12-24.
**Decided by:** anyhost's orchestrator.

## Why

He stops paying for copies, and one backup is enough to trust, because it holds everything.

## Goal

"R2 is the backup for data."

## Current state

- A session used in the last 7 days is in R2 twice.
- An older one is there only in the older store.
- 508 sessions stand on no computer, only in the older store, 0.39 GB.

## Solution

The backup holds every session whole. Then the older store lets go of each session unused for a day.

## User's perspective

- Every session he can open today still opens, with its computer on or off. None gets an end.
- R2 goes from 92 GB to about 26.
- A session unused for a day opens up to 1.5 seconds slower on dev-nbg-1 while its own computer is off, and under 1 second slower on the Mac Studio.

## UX

none

## Architecture

```diff
  a session's history in R2
-   used in the last 7 days    the backup, and the older store
-   unused for longer          the older store only
+   every session              the backup
+   used in the last day       the older store too, because a move reads it
```

**The fault today:** two stores own one history. **The boundary after:** the backup owns it, and the older store is the working copy of a move.

- **What goes in:** each session's conversation, plan, tasks, tool output, and what was before a compaction. Claude Code's built-in subagents and copies of code stay out, as today.
- **One snapshot** of all of them every 15 minutes when one changed. restic stores only new parts. Two runs over 50,000 files, one changed between them, took 4.5 s of processor time for the second, on the MacBook at a load of 160.
- **An older version** of a file stays 7 days, as today. A conversation that is gone from the disk by accident holds back the cleanup, and `anyhost doctor` names it. A purged one does not.
- **A read** takes the session's files out of the newest snapshot that holds them. Today `restore` finds only the single-session snapshots of 12-22, tagged `session=<id>`. It reads the common snapshot instead.
- **The 508 sessions** are placed on the Mac Studio first, as `anyhost resume` places one.
- **What leaves:** the journal and chunks of a session unused for a day, once a snapshot newer than its last use holds it. Also 3.4 GB of batches of dropped Codex sessions, and the 5,522 single-session snapshots of 12-22.
- **Nothing leaves early:** R2 can't undo a delete. So first every session has its snapshot, 50 random ones read back equal, and he said yes to the list.
- **Rewrites of old journals** end, 1,596 a day, because the store they tidy goes.

### Cost

| In R2, GB | 12-24 | After |
| --- | --- | --- |
| older store and leftovers | 71.5 | about 11 |
| the backup | 20.5 | about 15 |

The 15 are 8.5 for every session as it is, 0.7 for what was before a compaction, 2.2 for a week of changes, and 3.5 for the mods' data and databases. It grows with new sessions until infinity's backup sets when they end.

### The five questions

1. **One Precedent?** restic, whole.
2. **Does it still hold?** Yes.
3. **First principles?** One history, stored once, apart from the working copy of a move.
4. **Does today's Architecture support it?** Yes. The 7-day filter goes, and `restore` reads the common snapshot.
5. **One simple call?** None is added.

## anyhost, `cli`

### Capabilities

No line changes. "A person can set how long the backup keeps the sessions of a role or an agent" stays `(not built)` and is infinity's.

### Precedent

restic, whole.

### API

No call changes.

### Depends on

restic, and the relay, which carries the backup to R2, as today.

## Related work

Decisions: [0001](../../architecture/decisions/0001-r2-backup-interval.md) and [0006](../../architecture/decisions/0006-the-backup-may-pass-the-free-10-gb.md) stay.
Designs: it replaces `the-backup-keeps-what-a-role-says`, whose retention went to infinity.
Other projects: infinity's backup takes over later, and ends this one only once it holds each session in it.

## Overlaps

How long a session stays: infinity's backup owns it.

## Verification

`bun test --cwd cli ./tests/snapshots.test.ts`, each red first:

- A session idle for 8 days, with a compaction, restores byte for byte on another machine, and moves from a machine that is off.
- A conversation deleted from the disk by hand is still restored after 8 days, and doctor names it. A purged one is not.
- A session's older copy goes only when a snapshot newer than its last use holds it.

## Done when

- 50 random idle sessions read back from R2 equal their files by `sha256`.
- R2 holds no older copy of a session unused for a day, and under 30 GB in all.
- anyhost's paid calls are under 19,000 a day in Cloudflare's count.

## Revisions

- 1: cut from `the-backup-keeps-what-a-role-says`, refused because it and infinity's design both asked him how long a session stays.
