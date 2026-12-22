# A failed export ends its snapshot

## Problem
It hits Jordan, whose newest turns on a computer have no snapshot until anyhost restarts. On Jordans-M2-MBP no session with its transcript there got one from #time:2026-12-22T20:20Z to #time:2026-12-22T21:19Z. Seen once. How often it happens is unknown.

A snapshot reads a named pipe that `cmod sessions export` writes, through a line of shell in `cli/src/snapshots.ts`. The shell starts the export and `cat` at once. When the export fails, the line opens and closes the pipe once, so that `cat` stops waiting. An export that fails before `cat` has opened the pipe does this too early. `cat` then waits for a writer that never comes.

The 30-minute limit of a snapshot ends the shell, but `cat` still holds restic's input, so restic waits on. anyhost takes one such snapshot at a time, so all others wait too.

Source: #th_o2o5xm33q77g.

## anyhost

### Capabilities
No line changes.

### Precedent
No line changes.

### API changes
none

### Depends on
No change.

## Overlaps
none

## UX changes
none

## Architecture
1. **One Precedent?** Yes, restic's `--stdin-from-command`, which fails a snapshot whose command fails.
2. **Whole Module?** Yes. This line is the only place that reads the pipe.
3. **First principles?** A reader ends when the last writer closes. So a writer must be open before the reader starts, and close when the export ends, however it ends.
4. **Does today's Architecture support it?** Yes.

The shell will open both ends of the pipe itself before it starts anything. `cat` gets the end that reads, already open, so it never waits for a writer. The shell will close the end that writes once the export has ended, and answer the export's exit code.

| Rejected | Because |
| --- | --- |
| Write the export to a file first | an export reached 528 MB, and the disk of Jordans-M2-MBP is 89% full |
| End the whole process group at the limit | all snapshots would still stop for 30 minutes |

## Verification
- `bun test --cwd cli ./tests/snapshots.test.ts`: a `cat` that starts 0.3 s late, and an export that fails at once. The snapshot fails within the test's 15 s, and leaves no snapshot. The old line, run the same way, still waited after 5 s, when I ended it.
- The new line gave all 3,000,000 bytes of a working export, and the exit code 3 of a failing one, in `sh`, `bash` and `dash`.

## Done when
- The test above passes in CI on Linux, and fails on today's code.

## Revisions
1. The first design.
