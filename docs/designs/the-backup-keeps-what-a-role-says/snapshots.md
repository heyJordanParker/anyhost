# What is in restic

Part of [the design](design.md).

| Snapshot, per device | Taken | Leaves |
| --- | --- | --- |
| `sessions`: used in the last 7 days | every 15 minutes, when one changed | as today |
| `keep=forever`: every such session on the device | once a day | after 30 days, when 30 newer ones hold the same |
| `keep=30d`: such sessions used since the one before | once a day | after 30 days |
| `only-in-r2`: 508 sessions whose files no device has | once, from their journals | never |
| the mods' data and the database | as today | as today |

A device forgets only its own snapshots, so those of a lost device stay. When a `forever` session's files are gone and nobody deleted or moved it, nothing is forgotten and `anyhost doctor` names it.

A session is whole in each: its conversation, its plan, tasks, tool output, checkpoints, and what was before a compaction, which today's snapshot leaves out. Claude Code's built-in subagents stay out.
