# A snapshot lists only the locks

## Problem
It hits Jordan's Cloudflare bill, with every snapshot of every session. R2 bills a list as a Class A call, and a million calls past the free million cost $4.50. Lists went from about 550 to 8,932 an hour with 0.29.0, by Cloudflare's own count.

restic starts anew for each snapshot, so it lists the whole backup each time. R2 answers 1,000 names a call. I counted the calls of one snapshot against a bucket in memory, and the files of the real backup in restic's cache on Jordans-M2-MBP, on #time:2026-12-22T21:16Z:

| What restic lists | Files | List calls a snapshot |
| --- | --- | --- |
| `snapshots/` | 5,644 | 6 |
| `index/` | 1,508 | 2 |
| `locks/`, before and after its own | few | 2 |
| `keys/` | 1 | 1 |

So a snapshot makes 11 list calls today. Each 1,000 snapshots kept add one, and so does each 1,000 index files.

Source: #th_l3snkq4hhrto.

## anyhost

### Capabilities
No line changes.

### Precedent
No line changes. The backup stays restic's repository, with restic's own locks.

### API changes
none

### Depends on
No change.

## Overlaps
none

## UX changes
none

## Architecture
1. **One Precedent?** Yes, restic. Its lock says who may remove files: a snapshot takes a shared lock, and `forget` and `prune` take the lock alone.
2. **Whole Module?** Yes. All of restic's calls pass through `answerRestic` in `cli/src/backup.ts`.
3. **First principles?** A list changes only when a file is added or removed. A missed addition costs nothing but a little storage. A missed removal loses a session, because restic then counts on data that is gone.
4. **Does today's Architecture support it?** Yes. anyhost already answers restic itself, and restic runs unchanged.

`answerRestic` will keep the names in `keys/`, `snapshots/` and `index/` in memory, for snapshots only:
- **This computer's additions** go into the kept names as they are written.
- **Another computer's additions** are not seen until the next removal. restic then stores a part twice that it could have shared, and the next `prune` removes one.
- **Removals** always count. A computer writes a new value to `backup/removed` before it removes its first file under a lock. A snapshot reads that object each time restic asks for a list, and lists R2 again when the value is new. A read is a Class B call, and 10 million a month are free.

A removal cannot slip in between, because restic asks for `index/` only once it holds its shared lock, and no computer removes a file while one is held.

`forget`, `prune`, `restore`, and the read of the newest snapshots will still list R2 each time. They need every name, and run a few times a day.

A computer that still runs 0.30.3 removes files without the new value. `forget` and `prune` run once a day on each computer, and all three are updated within minutes of the release. After the update I restart nothing else, because each updated program starts with nothing in memory.

| Rejected | Because |
| --- | --- |
| Keep the lists for a fixed time | a removal in that time loses a session |
| Let the relay keep the names | it forgets its memory whenever it sleeps, and its database allows 5,000,000 rows read a day |
| One backup per computer | sessions move between computers, and each would be stored again |
| Fewer snapshots | Jordan set 15 minutes |

A snapshot will make 2 list calls instead of 11, however many are kept. Its 5 to 6 writes stay.

## Verification
- `bun test --cwd cli ./tests/snapshots.test.ts`:
  - A computer's second snapshot lists only `locks/`, twice, also after another computer added a snapshot. On today's code it lists five times.
  - Another computer removes data after this one listed the backup. This one then snapshots the same data, and it restores byte for byte. Without `backup/removed`, that restore fails with "not found in repository".
- On the real backup, after the release: `restic check` passes, and Cloudflare's hourly count of lists falls.

## Done when
- With the 5,644 snapshots in the real backup, one snapshot makes 2 list calls. Today it makes 11.
- The two tests above pass in CI.

## Revisions
1. The first design.
