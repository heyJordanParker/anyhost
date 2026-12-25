# What is in restic

Part of [the design](design.md).

| Snapshot, per device | Taken | Leaves |
| --- | --- | --- |
| `sessions`: used in the last 7 days | every 15 minutes, when one changed | as today |
| `backup=<days>d`: such sessions used since the one before | once a day | after that many days |
| `backup=forever`: every such session on the device, those from before the change included | once a day | after 30 days, when 30 newer ones hold the same |
| `only-in-r2`: 508 sessions whose files no device has | once, from their journals, one snapshot per policy | once he deletes one, or writes a line that sends it away |
| the mods' data | as today | as today |
| cmod's databases, the Board among them | every 15 minutes, by [its own design](../the-board-is-in-the-backup/design.md) | the log holds every entry, so none leaves |

A device forgets only its own snapshots, so those of a lost device stay. When a `forever` session's files are gone and nobody deleted or moved it, nothing is forgotten and `anyhost doctor` names it.

A session is whole in each: its conversation, its plan, tasks, tool output, checkpoints, and what was before a compaction, which today's snapshot leaves out. Claude Code's built-in subagents stay out.
