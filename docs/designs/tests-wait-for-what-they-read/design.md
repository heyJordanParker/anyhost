# Tests wait for the thing they read next

Board thread th_jepeqzh6dzdo.

## Problem
anyhost's orchestrator needs each release to pass its first CI run. Since 2026-12-17, 20 CI runs ended on a failed test, and three more passed only on a rerun. Most of those tests raced the program on right code. A rerun takes about 4 minutes, and every release until the causes go can meet one.

I read the log of each failed run and repeated the failures. Six causes are still in the code:

| Test that failed | Runs | Cause | How I know |
| --- | --- | --- | --- |
| `anyhost fork`, and "the program's start stats every captured file" | 6 | The test's upload check says yes once the program asks the relay to commit, before the relay did | Both fail each time when I delay the commit by 4 s, with CI's own errors |
| `anyhost show` | 1 | **A bug in anyhost.** It ends the new session | It fails each time when herdr-core's event is late, on all five commands, as in CI |
| "while a move fills a new checkout" | 1 | The stand-in herdr-core gives two terminals one address when two start at once | Repeated 1 time in 12 on this Mac. The stand-in counts the terminals, then writes the next one |
| "a machine of the same tailnet linked directly" | 1 | The test frees a port, and another program takes it | The run's log: `Is port 33921 in use?` |
| "a service older than the anyhost this machine last connected with" | 2 | The test stops receiving the program's log | Repeated 2 times in 120 on CI's Linux. The program answered that it was refused, and the test had only the log's first lines |
| "carries its pinned and resting marks" | 2 | The test waits for one session's mark, then reads three | The runs' errors: the third mark is missing or early |

**The bug in anyhost:** an agent starts a session and shows it at once. herdr-core has not told anyhost of the new terminal yet, so anyhost takes the session for one outside herdr-core, as in tmux. It ends the session to open it again, finds nothing to restore, and fails. The new agent is gone.

Source: hit by me in the releases 0.30.2, 0.30.3 and 0.32.0.

## anyhost
### Capabilities
None changes. `A person can start a session on any of their machines.` holds again when the session is shown at once.
### Precedent
Playwright's web-first assertions: a test waits until the thing it checks is true, and never reads once after waiting for something else. No deviation.
### API changes
None.
### Depends on
As today.

## Overlaps
None. cmod says which terminal runs a session, and herdr-core says when that terminal exists.

## UX changes
None.

## Architecture
1. **One Precedent?** Yes, Playwright.
2. **Does it still hold?** Yes. The program's own Precedents do not change.
3. **First principles?** A reader may use a fact only once the part that owns it has it: the relay its commits, herdr-core its terminals, the log its lines.
4. **Does today's code support it?** Six places do not, and each is fixed where the fact is made. No test gets a longer limit or a retry.

| Place | Change |
| --- | --- |
| `runnerNow` in `cli/src/serve.ts` | When cmod names a terminal herdr-core has not told of, it waits for herdr-core, up to the 60 s an open waits today |
| `cli/tests/memory.ts` | The test relay records a commit once the relay answered it, and the upload check reads that |
| The stand-in herdr-core in `cli/tests/program.ts` | It takes each address with `mkdir`, which only one of two can win |
| The ports in `cli/tests/program.ts` | Each test process has its own ports, below the ones Linux and macOS hand out |
| `serveOn` in `cli/tests/program.ts` | The program writes its log to a file, and the test reads the file |
| `terminals.test.ts` | It waits for each session's mark |

A session in tmux still gets its answer at once, because cmod names no terminal for it.

**Undo:** revert the commit, or publish the version before with a higher number. No stored data changes.

**Not covered:** "the program snapshots a session as it changes" timed out once, on 2026-12-22, and I do not know why. That test and the code it ran were replaced since, and the new one has not failed in CI.

## Verification
- `tell.test.ts`: `anyhost show` of a session cmod just started waits for herdr-core and leaves the session running. It fails before the change.
- The fork test and the start test pass with the commit delayed by 4 s. Both fail before the change.

## Done when
On CI's Linux, each test in the table passes 20 of 20 runs, four at once. The old-service test's file passes 240 of 240, six at once. It failed 2 of 120 before.

## Revisions
1. The first design.
