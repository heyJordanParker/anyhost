# What R2 holds and asks, before and after

Measured on 12-24 for [the design](design.md).

## What R2 holds, on all three devices

Every object listed on 12-24, in GB. "After" is an estimate from restic's own sizes.

| | Today | After |
| --- | --- | --- |
| Old store: sessions unused for 7 days | 38.9 | 0 |
| unused for 1 to 7 days | 6.6 | 0 |
| used in the last day, 13.1 of it in 3 sessions | 19.4 | about 8 |
| of the other devices, or of none | 1.1 | under 0.7 |
| mods' data and Boards | 2.1 | 2.1 |
| batches of Codex sessions, dropped on 12-21 | 3.4 | 0 |
| restic | 20.5 | about 15 |
| **All** | **92.0** | **about 26** |

restic holds 5,522 snapshots of single sessions from 12-22, which nothing forgets. They leave too. The 11 GB left of the old store go with the move's own design.

### The three sessions with 13.1 GB

The orchestrators of php-sharp and dent, and php-sharp's `speed` builder. Read from their journals, record by record:

| In their 13.1 GB | GB |
| --- | --- |
| copies of code: the changes in php-sharp's folder held built programs, so each copy was up to 467 MB, and 12-10 and 12-11 made most of them | 6.5 |
| Claude Code's built-in subagents, no longer copied since 12-20 | 1.3 |
| the conversations, each rewrite of them kept, and what was before a compaction | 3.5 |
| the journals | 1.3 |
| chunks no record names | 0.5 |

The newest copy of that code is 0.4 MB for one session and 2.5 MB at most for another. The files these sessions need take about 2 GB, so about 11 leave.

### What restic's 15 GB are

| | GB |
| --- | --- |
| every session as it is now: 3.7 used in the last 7 days, 4.8 older | 8.5 |
| what was before a compaction, 31 GB on the disk, by a dry run | 0.7 |
| what changed in the last 7 days, kept every hour and day | 2.2 |
| the mods' data and the database, 30 days | 3.5 |

The 7 GB he read in revision 50 were the first line alone, without the sessions that leave after 30 days.

## How long a read takes

Six idle sessions of this Mac, 0.3 to 1.8 MB, read on the computers that would do it when this Mac is off:

| | Old store | restic as it runs today | restic with its config and key in memory |
| --- | --- | --- | --- |
| Mac Studio | 0.3 to 1.0 s | 1.1 to 1.4 s | 0.6 to 0.7 s |
| dev-nbg-1 | 0.5 to 1.6 s | 2.3 to 4.0 s | 1.3 to 3.1 s |

The 7 to 14 seconds of revision 3 were this Mac reading its own backup at a load of 163 on 12 processors. With this Mac off, it is not the one that reads.

## Paid calls a day

Counted on this Mac from 12-24's objects and database, and by restic against a counting server. Cloudflare counted 22,416 lists and 17,471 puts.

| Source | Today | After | What changes |
| --- | --- | --- | --- |
| Rewrites of old journals, 1,596 | 6,400 lists, 1,700 puts | 0 | `rewriteNext` goes. It began on 12-19 and 12-20 with new rules, before the snapshots |
| Seals, 4,024 | 8,000 lists, 4,000 puts | 3,100 and 1,600 | at most one an hour for a session, not one per 10 quiet minutes |
| Snapshots, about 500 | 5,300 lists, 2,500 puts | at most 1,540 lists, 1,920 puts | one kind and not three, so at most 384 a day, each with 4 lists and 5 puts |
| Chunks and pictures | 2,100 puts | 2,100 | |
| Batches, and the 6 MB list of sessions | the other 7,100 puts | about 5,000 | the list is written once a minute, not 8 times |
| Not traced | 2,700 lists | 0 to 2,700 | |

That is about 16,500 to 19,000 a day, so 495,000 to 570,000 a month. constructor adds about 124,000 in the same free million.

**Filling restic** takes one snapshot per policy, not one per session. At most 7.8 GB in about 700 uploads, so about 800 paid calls once, not 110,000.

## The relay's limit

It answers 100,000 requests a day, and used 39,300 on 12-24. A WebSocket message counts 1/20, and an upload over 1 MB counts one.

- **The fill:** about 700, once.
- **Each day:** fewer than today. About 20,000 paid calls less cross it, and so do most of the 6 MB uploads.
- **Not again as on 12-22:** this Mac then took 5,392 snapshots, one per session. No snapshot is per session now.
- **Its database rows,** the limit of 12-20 and 12-21: restic's puts, gets, lists, and deletes name no session, so the Pool reads and writes no row for them. Fewer seals and no rewrites read fewer.
