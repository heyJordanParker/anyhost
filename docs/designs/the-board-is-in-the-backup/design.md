# The Board is in the backup again

## Request

12-25:
> one thing to consider is that we're moving a lot of my orchestration & ideation to our board & that is becoming the critical thing to preserve

Every entry of the Board goes to R2 every 15 minutes, and none of them leaves.

## Related requests

12-22:
> we don't need full rez images in R2

The Board's 1,344 small pictures, 35 MB, are in R2 already, through `cmod/Repository`. Nothing here touches them.

12-23:
> backups are f*cking backups. they don't store partial data. THEY BACK UP.

## Problem

Jordan plans on the Board, with about 200 posts a day from 12-22 to 12-24. Since 12-20 no entry of it reached R2. Four computers hold it, and each copies every change of the others, a wrong one too: on 12-25 one computer added 1,462 wrong task entries, and nothing could take the Board back.

### Cause

cmod moved the Board from files in `~/.local/share/cmod/board` into the database `board` of `cmod.sqlite`. anyhost backs up mods' folders and one database, `mod:anyhost`.
With it taken away: the test under Verification passes, and the Board comes back on a new computer.
With it back: the same test finds no `board` in any snapshot.

## Why

Jordan can lose every computer, or have a wrong change copied to all of them, and still have his plans.

## Goal

"R2 is the backup for data."

## Current state

`marks.ts` writes `mod:anyhost` whole to a file every 15 minutes, and `snapshots.ts` gives it to restic. A new computer reads it back once.

## Solution

Every database of cmod goes to restic the same way, as a log that only grows by what changed.

## User's perspective

Nothing looks different. A new computer that is alone gets the Board back, with every post, edit, and task.

## UX

None.

## Architecture

```diff
  cmod serve           holds every database, and answers `databases` and `changes`
  anyhost serve, on each device
-   marks.ts           writes `mod:anyhost` whole, and restores it
+   databases.ts       appends each database's changes to its log, and restores the logs
    snapshots.ts       gives them to restic every 15 minutes, with the tag `databases`
    backup.ts          runs restic, through the relay
```

**The fault today:** the backup knew one database by name, so a new one was left out with no word. It now asks cmod which databases there are.

**The boundary:** cmod owns the databases, and anyhost reads them only through `cmod/Database`.

- **The log** is `backup/databases/<database>/<n>.jsonl`. Each line holds up to 500 documents and the sequence it reaches, so a program that starts again goes on from the last whole line.
- **A document that changes all day** would grow its log forever, so a log starts over at 10 times the database's documents. The Board's entries never change, so its log holds every one.
- **A new computer** restores `mod:anyhost` first, so project names show at once. The others follow, and a restore that a crash cut off goes on at the next start.
- **A database that is not replicated** is backed up, and restored on no other computer.

**Cost, measured on the MacBook's live databases:** the Board's log is 184 MB on disk and 44 MB in restic, and its first write took under a minute. A snapshot after a change took 2.1 seconds, 1 of processor time. It takes the place of the snapshot of `mod:anyhost`, so R2 gets no more snapshots than today at its busiest.

### The five questions

1. **One Precedent?** Yes, CouchDB's couchbackup: `_changes`, read into a file of JSON lines, and written back in bulk.
2. **Does it still hold?** Yes. Sync copies CouchDB's replicator already.
3. **First principles?** One fact: how far the log reaches. It is in the log's last line.
4. **Does today's Architecture support it?** Yes, `cmod/Database` answers all it needs.
5. **One simple call?** No call is added.

## anyhost, `cli`

### Capabilities

```diff
  - A person can restore a mod's data whose machine is gone.
+ - A person can restore the Board when every machine that held it is gone.
```

### Precedent

restic for the backup, and couchbackup for the databases in it, in `Precedent.md`.

### API

Unchanged.

### Depends on

`cmod/Database`, as today.

## Related work

Decisions: [0006](../../architecture/decisions/0006-the-backup-may-pass-the-free-10-gb.md) allows the size.
Designs: [marks-in-a-replicated-database](../marks-in-a-replicated-database/design.md) made the backup of `mod:anyhost` that this one takes the place of.

## Overlaps

None.

## Plan

1. The logs and their snapshot, with the restore on a new computer.

## Verification

`bun test --cwd cli ./tests/databases.test.ts` and the same for `snapshots.test.ts`:

- A new computer that is alone gets the whole Board, with a post written after the first snapshot. Red on the code before.
- A program that starts again adds only what changed, and a line a crash cut off loses nothing else.
- Two versions of one document made apart both come back.
- One document changed 200 times keeps its log small.

## Done when

- The four tests above pass.
- After the release, the newest `databases` snapshot of the MacBook, read back from R2, holds every entry of `board`, `sessions`, and `workspace` the MacBook had when it was taken.

## Revisions

- 1: the first design.
