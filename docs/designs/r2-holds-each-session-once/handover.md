# How the older store hands a session to the backup

Part of [the design](design.md).

## Who holds the history

The byte count of a journal never starts at 0 again. The relay's Pool keeps the end of each sealed journal, and would drop a new frame below it. So a key in R2 says where a journal starts, and the relay needs no change:

- `journals/<session>/backup/<byte>` says the backup holds the history up to that byte. Its body names the computer and the session's manifest. A restore reads the backup while this key exists.
- `journals/<session>/from/<byte>` says the journal is whole again from that byte.

## What the backup holds for each session

- its files, where Claude Code keeps them
- a manifest in anyhost's state folder, `backup/sessions/<session>.json`, which lists those files and the newest code record
- the code record and its parts, `backup/code/<sha256>`, each part once for all sessions

## When a journal may go

All of these hold:

- the session is unused for a day, or too big to tidy
- the table `kept_code` holds its newest code at the journal's last byte, or it has none
- the table `backed_up` says a finished snapshot holds the session up to that byte
- its transcript is on the disk, unchanged since its last upload

A session whose transcript is gone from the disk before its journal went keeps its journal. The MacBook has 1,635 of these.

## When the session is used again

`journals.let_go` goes from 1 to 2, and the session uploads whole from its last byte. At the first seal with every file and the code in it, `from/` is written, `backup/` is deleted, and `let_go` is 0.
