# How the backup keeps what an owner names

Part of [the design](design.md).

**`keeps(name, files, until)` has one meaning:** the newest version of these files stays in R2 until that date, or for good with no date. An older version stays 7 days.

- **One snapshot** on each computer, every 15 minutes when something changed, of every file an owner names. restic skips what did not change.
- **One rule to forget:** a snapshot goes after 7 days. Of the last day one an hour stays, and one a day before that.
- **An owner stops naming its files at the date.** So they leave R2 within 7 days after it, and a person can undo a mistake until then.
- **A file that an owner still names and that is gone from the disk** holds back the cleanup, and `anyhost doctor` names the file. So the backup never loses what only it has left.
- **A computer forgets only its own snapshots.** Those of a lost computer stay until a person removes that computer.

## What each owner names

| Owner | Files | Until |
| --- | --- | --- |
| cmod's databases | the log of each, which holds every entry it ever had | no date |
| a mod | its data folder | no date, while the mod is installed |
| the sessions | a conversation, its plan, tasks, tool output, checkpoints, and what was before a compaction | its last turn plus the days of its line |

The databases' logs keep the Board's older entries, because an edit or a delete is an entry of its own.

**508 sessions stand only in R2,** 0.39 GB, because their computers are gone. Before the change they are placed on the Mac Studio, as `anyhost resume` places one, and are sessions like any other from then on.
