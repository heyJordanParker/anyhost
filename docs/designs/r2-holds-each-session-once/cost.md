# What R2 holds and asks, before and after

Part of [the design](design.md). Counted on 12-24 from every object in R2, the MacBook's database, and restic against a counting server.

## Size

| In R2, GB | 12-24 | After |
| --- | --- | --- |
| older store and leftovers | 71.5 | about 11 |
| the backup | 20.5 | about 16 |

The 16 are 8.5 for every session as it is, at most 1 for code, 0.7 for what was before a compaction, 2.2 for a week of changes, and 3.5 for the mods' data and databases. It grows with new sessions until infinity's backup sets when they end.

**The code**, measured on the MacBook on 12-26: 379 of 7,690 sessions have parts, 1.05 GB before compression with each part counted once. Three sessions are 0.84 of it. The same 1 GB is on its disk.

## Paid calls

| Paid calls a day | 12-24 | After |
| --- | --- | --- |
| rewrites | 8,100 | 0 |
| seals | 12,000 | 4,700 |
| snapshots | 7,800 | at most 3,460 |
| chunks and pictures | 2,100 | 2,100 |
| batches and the list | 7,100 | about 5,000 |
| not traced | 2,700 | 0 to 2,700 |

What makes each fall:

- **Rewrites** of old journals, 1,596 a day, end, because the store they tidy goes.
- **Seals:** a journal seals at most once an hour. Today it also seals after each 10 quiet minutes, 4,024 times a day. Its frames stay in the batches until then, so nothing is at risk for longer.
- **The list** of sessions, 6 MB, goes up at most once a minute for a new last message, not up to 8 times. A new, renamed, moved, or deleted session uploads it at once.

Reading the old sessions' code out once lists each journal, about 8,000 paid calls, spread over days inside the relay's limit.

After, that is 15,300 to 18,000 a day, or 458,000 to 540,000 a month. constructor adds about 124,000 in the same free million.
