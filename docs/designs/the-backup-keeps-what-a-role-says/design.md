# Everything you plan is backed up, for as long as you say

## Request

12-25:
> backup: 90d is WAY nicer
> backup: forever
> or whatever

The line is `backup: 90d`.

> also half of this proposal is completely oblivious to the strategic changes we're making; this needs to properly be reshaped

The backup is one part with one call. It holds for one app or several, for any harness, and wherever the Board is. What only today's sync needs is out of it.

> one thing to consider is that we're moving a lot of my orchestration & ideation to our board & that is becoming the critical thing to preserve

The Board stays whole and forever. Anyone who owns data names it to the backup, so nothing is forgotten again.

> cto                      <- every session you open yourself
> no, that's unnecessary

No role and no agent stays forever unless he writes it.

> we should still be able to define the retention per role and per agent in their frontmatter (agents override roles if there's conflict)

The agent's line wins.

[requests.md](requests.md) holds his posts of 12-19 to 12-23, each with the part that does it.

## Related requests

In [requests.md](requests.md). The ones that shape this most:

> 2. R2 is the backup for data. it can have a delay & it doesn't need to be perfectly realtime. Losing a turn or two is not a big deal. It should be compressed & eveyrthing should stay way below the daily limits AND free limits of R2.

> backups are f*cking backups. they don't store partial data. THEY BACK UP.

> I want a SIMPLE architecture that is wildly extensible.

## Problem

Jordan can lose his plans, and pays for a store that is mostly junk. The backup held a list of what to save. When the Board moved, the list was wrong, and for five days no post reached R2. It leaves out each session unused for 7 days. Those stand only in a second store, in a format of its own, so that store can't go. R2 holds 92 GB.

One case: on 12-25 he asked how his Board is preserved, and it was not.

## Why

He can lose any computer, or have a wrong change copied to all of them, and go on with his plans.

## Goal

"R2 is the backup for data."

## Current state

- Every database of cmod is in the backup, since 0.32.6.
- A session is in it for 7 days after its last turn.
- Idle sessions stay in the old store for good.

## Solution

Whoever owns data hands the backup its name, its files, and until when to keep them. Sessions take how long from one line in their role or agent.

## User's perspective

- He writes nothing. The Board stays forever, and a session 30 days after its last turn.
- One line changes that for a role or an agent.
- He gives up a session's backup within a week after those days, his own too. Its files stay on its computer. When that computer is off or lost, he can't open the session from another one, where R2 still holds it today.
- Of the sessions from before the change, those that ran as `cto` or with no agent stay, 5,000 of 5,547. Some hold plans that are on no Board, the rest are tests and agents' work, and nothing on record tells which. The ones of builders and other named agents leave after 30 days. A line he writes, or a delete, reaches all of them.

## UX

He opens `~/.agents/roles/builder.md` and writes `backup: none`. The next snapshot names no builder's session, and within 7 days none is in R2. No UX.md changes.

## Architecture

```diff
  who owns data                    until
+   cmod's databases, the Board    no end
+   a mod's data                   no end, while the mod has it
+   sessions                       its last turn, plus the days of its line, else 30
        |  keeps(name, files, until)
        v
  backup     restic, every 15 minutes, on each computer
        v
  R2         only what the backup wrote
```

**The fault today:** the backup knows what a session, a mod, and a database is. So each new kind of data has to be taught to it, and one was missed.

**The boundary:** an owner knows what its data is and how long it matters. The backup knows files, days, and R2.

- **Until** is a date, or none. The owner works it out, so the backup counts nothing. The newest version stays until then, and an older one 7 days, for every owner alike. So one snapshot holds everything, with one rule to forget.
- **What the one app takes over:** the one call, the line, and every snapshot in R2, because restic reads them from any language. The code around restic is about 400 lines of TypeScript, and is written again in PHP#.
- **What changes there:** who owns the data. A sessions part that knows OpenCode hands over other files.
- **Pictures** inside a session's conversation are part of it, 11% of its size, and stay, because a backup holds no partial data. The Board's full pictures stay out, as he decided.
- **What stays out:** copies of code, which git holds, and Claude Code's built-in subagents.
- **The line** is a number of days as `90d`, `forever`, or `none`. [policy.md](policy.md) holds two roles, a wrong value, and an agent whose file is gone.
- **What the call means in each case** is in [snapshots.md](snapshots.md).

### What this does not touch

The move, the network, and the old copies a move reads belong to the design of the one app. Until that ships, R2 keeps 11 GB of them, and their calls stay near the free limit. This design removes the copies of sessions unused for a day. When he moves such a session from a computer that is off, the move reads it from the backup and works as today.

### Cost

The backup itself is at most 15 GB. It makes one snapshot where three kinds are made today, so at most 3,500 paid calls a day, 11% of the free million a month. R2 as a whole goes from 92 GB to about 26, and to about 15 with the one app. [cost.md](cost.md) holds each number with its source.

### The five questions

1. **One Precedent?** restic, whole: paths, tags, `forget`, `prune`.
2. **Does it still hold?** Yes, in the one app too.
3. **First principles?** A thing stays as long as nothing else holds it. Plans are on the Board, so it stays. How an agent got there is only in its session, and matters while the work is fresh.
4. **Does today's Architecture support it?** `backup.ts` does. The lists in `snapshots.ts` go to their owners.
5. **One simple call?** Yes, one.

### Decision, `0007-whoever-owns-data-says-how-long-the-backup-keeps-it`

The backup takes a name, files, and until when, and knows no kind of data. The Board is forever, a session 30 days unless its agent or role says otherwise. Rejected: a list inside the backup, because the Board was missed by one.

## anyhost, `cli`

### Capabilities

```diff
- - A person can set how long the backup keeps the sessions of a role or an agent. (not built)
+ - A person can set how long the backup keeps the sessions of a role or an agent.
```

Every other line stays.

### Precedent

restic, whole.

### API

```diff
+ backup: <days>d | forever | none        a setting of a role or an agent
+ keeps(name, files, until)               inside anyhost, for each owner of data
```

Every other call stays.

### Depends on

cmod as it is, for a role's settings, and restic.

## Related work

Decisions: [0001](../../architecture/decisions/0001-r2-backup-interval.md) and [0006](../../architecture/decisions/0006-the-backup-may-pass-the-free-10-gb.md) stay.
Designs: [the-board-is-in-the-backup](../the-board-is-in-the-backup/design.md) is the first owner that hands over its data.

## Overlaps

- **How roles join:** cmod owns it.
- **Reading a session from its computer or the backup:** the sessions' part of the one app owns the one command, and the backup answers it.

## Plan

1. **The 508 sessions that only R2 has** are placed on the Mac Studio.
2. **The one call,** with the databases, the mods' data, and every session whole.
3. **The line** in roles and agents.
4. **50 sessions read back,** and he gets the list of what leaves R2.
5. **After his yes,** the copies of idle sessions leave.

## Verification

`bun test --cwd cli ./tests/snapshots.test.ts`, each red first:

- A new owner's files are in the next snapshot, with no change in the backup's code.
- A session idle for 8 days restores byte for byte, and moves from a computer that is off.
- A mod's data unchanged for 40 days is still in the newest snapshot.
- `backup: 90d` is in the snapshot of day 90 and in none after day 97, `none` never goes in, and `forever` stays.
- A file an owner still names and that is gone holds back the cleanup, and doctor names it.
- The agent's line wins over its role's. A wrong value deletes nothing, and `anyhost doctor` names it.
- One snapshot makes at most 4 lists and 5 puts.

## Done when

- 50 random idle sessions read back from R2 equal their files by `sha256`.
- R2 holds no old copy of a session unused for a day, and under 30 GB in all.
- The backup's own calls stay under 150,000 a month.

## Revisions

- 9: the call has one meaning for every owner, so one snapshot and one rule take the place of three. The sort of old sessions is out of every file.
- 8: when the days start, what of it is written again in PHP#, pictures, old builders' sessions leave, and a move between this and the one app.
- 7: shaped again. The backup knows no kind of data, the line is one word, and the move's store is left to the one app. Refused in 6: it tuned what the one app removes.
- 1 to 6: retention on top of both stores.
