# Tests wait for the thing they read next

Board thread th_jepeqzh6dzdo.

## Problem
anyhost's orchestrator needs each release to pass its first CI run. From 2026-12-17 to 2026-12-23, 33 CI runs ended on a failed test, and 31 of them ran right code. A rerun takes about 4 minutes, and every release until the causes go can meet one.

I read the log of each of the 33 runs. The first table holds what this design fixes. "Runs" counts the runs a test failed in.

| Test that failed | Runs | Cause | How I know |
| --- | --- | --- | --- |
| `anyhost fork` | 3 | The test waits for the session's upload, then the fork looks the session up in anyhost's list. The list gets it from a second job that runs beside the upload and first asks cmod for the folder's repository | It fails each time when cmod answers that 4 s late, with CI's own error, and passes with the fix |
| "the program's start stats every captured file" | 4 | The test's upload check says yes once anyhost asks the relay to commit, before the relay did | It fails each time when the commit is 4 s late, with CI's own error, and passes with the fix |
| `anyhost show`, `anyhost tell` | 2 | **A bug in anyhost**, described below | `show` fails each time when herdr-core's event is late, as in CI. `tell` failed with the answer the same lookup gives |
| "while a move fills a new checkout" | 1 | The stand-in herdr-core gives two terminals one address when two start at once | Repeated 1 time in 12 on this Mac. It counts the terminals, then writes the next one |
| "a machine of the same tailnet linked directly" | 1 | The test frees a port, and another program takes it | The run's log: `Is port 33921 in use?` |
| "a service older than the anyhost this machine last connected with" | 4 | **A bug in Bun 1.4.4** ([33261](https://github.com/oven-sh/bun/issues/33261)): while `expect().rejects` waits in one test, Bun drops the output and the exits of processes other tests started. Another test of this file uses it | Its file failed 4 of 200 on CI's Linux, 0 of 700 without that one `.rejects`, and 0 of 700 with it on Bun 1.5.0. A test of 20 lines failed 193 of 200 on 1.4.4 and 0 of 200 on 1.5.0 |
| "carries its pinned and resting marks" | 2 | The test waits for one session's mark, then reads three | The runs' errors: the third mark is missing or early |
| "a machine whose relay is down sets and reads at once" | 1 | The test starts to listen for the value after it set it. The value no longer goes through the relay, so it can arrive first, and the test waits for a second one | It fails each time when the test listens 1.5 s later, with CI's own error, and failed 2 times in 120 on CI's Linux |

The second table holds what is closed already:

| Test that failed | Runs | What closed it |
| --- | --- | --- |
| "a machine of the same tailnet linked directly", while it still connected to a relay | 4 | c80b0c7 |
| "waits past the hold for input an MCP server asked for" | 3 | 10b94aa. The test never told its cmod of the change |
| "the backup pass asks only this machine's cmod" | 3 | 8e55124 |
| "two machines setting two keys" | 2 | ef1c6d1, a bug in anyhost |
| `JSON Parse error` between two tests | 2 | b55cfc9 |
| "snapshots each mod's data folder" | 1 | 7849f98. The test's restore met the program's lock |
| "the program snapshots a session as it changes" | 1 | Not known. The test and the code it ran are gone since 7849f98 |
| "tells cmod when to release it" | 1 | Not known. The test is gone since 54ac8f5 |

The last two of the 33 runs were right to fail. Two hook tests failed on an unfinished step of the marks work, and the database test on a version its change had not raised.

**The bug in anyhost:** an agent starts a session, and shows it or tells it something at once. herdr-core has not told anyhost of the new terminal yet, so anyhost takes the session for one outside herdr-core, as in tmux. `show` ends the session to open it again, finds nothing to restore, and fails. The new agent is gone. `tell` refuses the message.

Source: hit by me in the releases 0.30.2, 0.30.3 and 0.32.0.

## anyhost
### Capabilities
None changes. `A person can start a session on any of their machines.` holds again when the session is shown at once: anyhost never ends a session because herdr-core is late.
### Precedent
Playwright's web-first assertions: a test waits until the thing it checks is true, and never reads once after waiting for something else. No deviation.
### API changes
None.
### Depends on
Bun 1.5.0 in place of 1.4.4, which the released program is compiled with too.

## Overlaps
None. cmod says which terminal runs a session, and herdr-core says when that terminal exists.

## UX changes
None.

## Architecture
1. **One Precedent?** Yes, Playwright.
2. **Does it still hold?** Yes. The program's own Precedents do not change.
3. **First principles?** A reader may use a fact only once the part that owns it has it: the relay its commits, anyhost's list its sessions, herdr-core its terminals.
4. **Does today's code support it?** Eight places do not, and each is fixed where the fact is made. No test gets a longer limit or a retry.

| Place | Change |
| --- | --- |
| `runnerNow` in `cli/src/serve.ts` | When cmod names a terminal herdr-core has not told of, it waits for herdr-core, up to the 60 s an open waits today. After 60 s the command fails and names the terminal, and the session runs on. The next `show` finds it once herdr-core told |
| The fork test in `history.test.ts` | It waits until anyhost lists the session, the list the fork reads |
| `cli/tests/memory.ts` | The test relay records a commit once the relay answered it, and the upload check reads that |
| The stand-in herdr-core in `cli/tests/program.ts` | It takes each address with `mkdir`, which only one of two can win |
| The ports in `cli/tests/program.ts` | Each test process has its own ports, below the ones Linux and macOS hand out |
| The Bun version in `.github/workflows/ci.yml` | 1.5.0 in all three jobs, so the tests run on the Bun that compiles the program. 24 lines of the tests use `.rejects` or `.resolves`, and each can drop events on 1.4.4 |
| `terminals.test.ts` | It waits for each session's mark |
| `keyvalue.test.ts` | It listens before it sets the value, and the relay stays down to the end |

A session in tmux still gets its answer at once, because cmod names no terminal for it.

**Undo:** revert the commit, or publish the version before with a higher number. No stored data changes.

## Verification
Each fails before the change and passes after it:
- `tell.test.ts`: `anyhost show` of a session cmod just started waits for herdr-core, and leaves the session running in it.
- `tell.test.ts`: `anyhost show` of a session whose terminal herdr-core never tells of fails with the reason, and leaves the session running.
- The relay-down test, listening 1.5 s late.
- The fork test with cmod's repository answer 4 s late, and the start test with the commit 4 s late.
- The whole suite passes 3 of 3 on Bun 1.5.0, and the program compiled with it starts.

## Done when
On CI's Linux, with four at once, each test in the first table passes 120 of 120 runs, and so do the MCP test and the two-keys test. A test that still failed 1 time in 30 would pass that by luck less than 2 times in 100. The old-service test's file passes 240 of 240, six at once, because it failed 4 of 200 before.

All of it holds on the fix branch: [the run](https://github.com/heyJordanParker/anyhost/actions/runs/51269178469) passed every loop above, and the whole suite 3 of 3.

## Revisions
1. The first design.
2. The fork test's cause was wrong: it still failed 2 of 20 on the first fix. A session whose terminal stays unknown runs on after the 60 s. Every failed run since 2026-12-17 is counted, with what closed it. The old-service test's cause was wrong too: it is Bun's, so Bun changes and the test does not. The proof is 120 runs, not 20.
