# What R2 holds and asks, before and after

Measured on 12-24 for [the design](design.md).

## What R2 holds, on all three devices

Every object listed on 12-24, in GB. "After" is an estimate from restic's own sizes.

| | Today | After |
| --- | --- | --- |
| Old store: sessions unused for 7 days | 38.9 | 0 |
| unused for 1 to 7 days | 6.6 | 0 |
| used in the last day, 13.1 of it in 3 sessions | 19.4 | 19.4 |
| of the other devices, or of none | 1.1 | under 0.7 |
| mods' data and Boards | 2.1 | 2.1 |
| batches of Codex sessions, dropped on 12-21 | 3.4 | 0 |
| restic | 20.5 | 16 to 18 |
| **All** | **92.0** | **about 40** |

restic holds 5,522 snapshots of single sessions from 12-22, which nothing forgets. They leave too. The 22 GB left of the old store go with the move's own design.

## Paid calls a day

Counted on this Mac from 12-24's objects and database, and by restic against a counting server. Cloudflare counted 22,416 lists and 17,471 puts.

| Source | Today | After | What changes |
| --- | --- | --- | --- |
| Rewrites of old journals, 1,596 | 6,400 lists, 1,700 puts | 0 | `rewriteNext` goes. It began on 12-19 and 12-20 with new rules, before the snapshots |
| Seals, 4,024 | 8,000 lists, 4,000 puts | 3,100 and 1,600 | at most one an hour for a session, not one per 10 quiet minutes |
| Snapshots, about 500 | 5,300 lists, 2,500 puts | 2,500 and 2,500 | each lists 1 page of snapshots, not 6 |
| Chunks and pictures | 2,100 puts | 2,100 | |
| Batches, and the 6 MB list of sessions | the other 7,100 puts | about 5,000 | the list is written once a minute, not 8 times |
| Not traced | 2,700 lists | 0 to 2,700 | |

That is about 17,000 to 19,500 a day, so 510,000 to 585,000 a month. constructor adds about 124,000 in the same free million.

**Filling restic** takes one snapshot per policy, not one per session. At most 7.8 GB in about 700 uploads, so about 800 paid calls once, not 110,000.

## The relay's limit

It answers 100,000 requests a day, and used 39,300 on 12-24. A WebSocket message counts 1/20, and an upload over 1 MB counts one.

- **The fill:** about 700, once.
- **Each day:** fewer than today. About 20,000 paid calls less cross it, and so do most of the 6 MB uploads.
- **Not again as on 12-22:** this Mac then took 5,392 snapshots, one per session. No snapshot is per session now.
- **Its database rows,** the limit of 12-20 and 12-21: restic's puts, gets, lists, and deletes name no session, so the Pool reads and writes no row for them. Fewer seals and no rewrites read fewer.
