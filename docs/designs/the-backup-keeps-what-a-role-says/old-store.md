# What leaves the old store

Part of [the design](design.md).

A session's journal and chunks go once it is unused for a day and a snapshot newer than its last use holds it. So do 3.4 GB of batches of the Codex sessions dropped on 12-21, and 5,522 restic snapshots of single sessions from 12-22, which nothing forgets.

`restore` in `resume.ts` places the snapshot's files when a session has no journal, with the same path rewriting. A session used again uploads its journal anew.

Five sessions are always in use, and their old copies hold 1.8 to 68 GB unpacked, too big to compact on this Mac's disk, so their compaction is held since 12-22. Once a snapshot holds one, its old copy goes between two turns, and `captureAgainFrom` uploads its files from byte 0. The hold ends with it.

R2 can't undo a delete. So none runs before each session has its snapshot, 50 random ones read back equal, and he said yes to the list.
