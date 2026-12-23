# A session nobody holds has no row

## Problem
Jordan pressed a row in his Herdr list and got "No session ... on this computer." The session was a test that cmod had deleted. On 12-23 his Mac lists about 210 such rows: they have no file on its disk and no history in R2. Three of them, one with a parent and two without, were opened with `anyhost show`, and each failed. Source: #th_6pyam27agmpk.

> also I have fuckning sessions in my herdr inbox that I can't even fucking open?? what hte shit?
> <cite>Jordan, 12-23</cite>

## anyhost
### Capabilities
None changes. This one holds again: "A person can list every session of all their machines, with its roles."
### Precedent
**The Kubernetes informer**, which `Precedent.md` names for sessions: a list, then each change, and a new list drops what is gone. Today only the change drops something. One missed while `anyhost serve` was off, or sent before 0.32.4, leaves its row for good.
### API changes
None.
### Depends on
Nothing new.

## Overlaps
None.

## UX changes
```diff
  A session deleted before its first backup
- listed in Deleted, where opening it fails
+ gone from the list
```
The label "Deleted lists it, and opening it brings it back" is then true for every row in Deleted.

## Architecture
1. **One Precedent?** Yes.
2. **Does it still hold?** Yes. This closes a gap in it.
3. **First principles?** A row stands for a history somebody holds. With no history there is nothing to list.
4. **Does today's code support it?** Yes. The program already walks every session file at its start and each hour, and drops a row with no prompt and no file.

**The rule, in one function of `capture.ts`:** a session of this computer loses its row when all four hold.
- This computer has no transcript of it, and its `files` table names none.
- Its `journals` table counts no upload of it, no other computer holds it, and R2 holds no journal of it. That last one is the read `anyhost show` makes, and it decides. A holder alone proves nothing: the row Jordan pressed names this Mac as holder, with no history.
- It does not run here.
- It is not purged. A purged session keeps its row by design, and the row says that its history is gone.

The function runs in two places: after the walk of every file, once the relay has answered, and when cmod tells of a delete. The second replaces the mark Deleted for a session that nobody holds. `forgetUnstarted` stays, because it drops a row that never had a prompt before the next walk.

**The copy of the list in R2 follows.** `ownIndex` adds each session of that copy that the database here lacks, so a lost database loses no session. The function checks those too, and leaves out exactly the ones it dropped. Every other one stays, as today.

**Cost:** one query and a look at the disk for the rows with no journal, about 400 here, in a walk that already runs. R2 is asked once for each such row, and the program keeps the answer until it restarts. A read that fails drops nothing.

**Undo:** the next release. The rows hold no history, so none is lost.

## Verification
`cli/tests/cmod-sessions.test.ts`:
- A session with no file and no history, listed before the program starts, is gone after its start.
- A session cmod deletes before its first backup leaves the list. This replaces the test that lists it as Deleted.
- A session with its file here and no backup yet keeps its row. So does one with a backup and no file, and one that only the list in R2 still names.

## Done when
On each of the three computers, no row of `anyhost list --json` belongs to a session with no file there and no history in R2. A purged session does not count. On Jordans-M2-MBP the count is about 210 today, and 0 after.

## Revisions
1. First.
3. As built: a history that never uploaded a byte counts as none, and R2's answer is kept.
