# What is in restic

Part of [the design](design.md).

| Snapshot, per device | Taken | Leaves |
| --- | --- | --- |
| `sessions`: used in the last 7 days | every 15 minutes, when one changed | as today |
| `keep=<days>d`: such sessions used since the one before | once a day | after that many days |
| `keep=forever`: every such session on the device, when a line asks for it | once a day | after 30 days, when 30 newer ones hold the same |
| `before-policy`: every session of the device from before the change, and once 508 whose files no device has, from their journals | once | never |
| the mods' data | as today | as today |
| cmod's databases, the Board among them | every 15 minutes, by [its own design](../the-board-is-in-the-backup/design.md) | the log holds every entry, so none leaves |

A device forgets only its own snapshots, so those of a lost device stay. When a `forever` session's files are gone and nobody deleted or moved it, nothing is forgotten and `anyhost doctor` names it.

A session is whole in each: its conversation, its plan, tasks, tool output, checkpoints, and what was before a compaction, which today's snapshot leaves out. Claude Code's built-in subagents stay out.
