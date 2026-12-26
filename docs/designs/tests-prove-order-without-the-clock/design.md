# anyhost's tests pass and fail the same on a busy computer

## Request

12-26:
> I want to time everything in processor seconds, not clock seconds. In all proejcts.

**Time everything:** nine tests here time something. None of them measures how fast code runs. Each reads the clock to prove an order or to prove that a wait ends. Processor seconds can't prove either, so these tests stop reading a clock at all.

> Get all agents to see where they time various things in actual seconds (particularly for development feedback) & get them to traige & start threads for approval on how to fix those.

**Development feedback:** a test that fails for the load sends an agent to look for a bug that is not there.

> I do NOT want to hear any more excuses that "the mac is overloaded". Shit should be fast & not accumulate. When agents use that excuse, they skip any performance work or half-ass it.

**The excuse:** after this, no test here fails because of the load, so a red test always means wrong code.

> oh, and I will review anything from Dent and php#; you review the rest & finish it without bothering me (just report after)

**Review:** Jarvis reviews this design.

## Related requests

none on these tests.

## Problem

An agent checks a release and a test fails on code the release does not touch. On 12-26 the check of 0.34.1 failed on the MacBook, because two answers came 69 ms apart where the test allows 50. The agent read the failure, ran the check again, and lost about 10 minutes.

### Cause

1. A test in `relay/relay.test.ts` notes the clock when a write and a takeover each answer, and expects the write first, give or take 50 ms. On a busy Mac the test's own process hears an answer late.
2. The clock stood in for the order of two events in the relay, which the relay itself can show.

**Root cause:** tests here may prove an order, or the end of a wait, by reading the clock. No decision said otherwise.
**Also causes:** nothing else found in anyhost's designs or its test files.
**Proof:** the failed run above, and the same test passing 6 times out of 6 at once without the clock.
**Decided by:** anyhost's orchestrator.

## Why

A red test means a bug, so nobody runs a check twice.

## Goal

"Shit should be fast & not accumulate."

## Current state

Nine tests compare readings of the clock. Each can fail with correct code.

## Solution

A test proves an order by what the system holds at that moment, and proves that a wait ends by its result. Timers that the test can own run on a clock the test moves.

## User's perspective

An agent trusts a red test. No test goes away, and each still fails on the bug its name describes.

## UX

none

## Architecture

```diff
  relay/relay.test.ts, two takeovers during a write
-   the write answered before the takeover, within 50 ms
+   once the takeover answered, the relay already holds the written object
  cli/tests/capture.test.ts, a failed upload is tried again
-   sleeps 3.2 s, and rounds the clock at each try
+   moves its own clock, as upload.test.ts does
  cli/tests/ new, watcher, restart, takeover, connect
-   the end came within 2 to 40 s
+   the end came, with the state or the error the name describes
  cli/tests/memory.ts, eventLoopDuring
-   the longest stall in ms, which no test reads
+   how often a timer ran during the work
```

**What the limits of 2 to 40 seconds proved:** that the wait ends by itself. The result each test already checks proves that too. A wait that never ends still fails at the limit of the test itself.

**Cost:** the suite waits 3.2 seconds less in `capture.test.ts`.

1. **One Precedent?** Yes, the fake timers of Bun's test runner, which `upload.test.ts` already uses.
2. **Does it still hold?** Yes.
3. **First principles?** An order is a fact about state, so the state shows it.
4. **Does today's Architecture support it?** Yes. The relay answers a `get` at any time.
5. **One simple call?** None is added.

Decision it adds, `0008-tests-never-judge-by-the-clock.md`:

> A test has to give one answer for one version of the code, at any load. It proves an order by what the system holds, and the end of a wait by its result. A timer it owns runs on Bun's fake clock. Rejected: a limit in milliseconds or seconds inside a test, because the load of other programs decides it.

## anyhost, `cli` and `relay`

### Capabilities

none

### Precedent

Bun's test runner, as today.

### API

none

### Depends on

nothing new

## Related work

`tests-wait-for-what-they-read` and `0005-tests-never-wait-inside-a-matcher.md` stay.

## Overlaps

The limit of 60 seconds on each test, and the time the suite prints, are in the task on the suite's time, which waits for the shared way to time work.

## Verification

- `bun test ./relay/relay.test.ts` passes 10 times in a row, six at once.
- With the line that makes a takeover wait taken out of `relay/pool.ts`, the test of the takeover fails.
- `bun test` passes for each of the seven changed files of `cli/tests/`.

## Done when

- No test compares two readings of the clock to pass, apart from one that waits for at least a set time.
- The relay's tests pass 10 times in a row beside five other runs of them.

## Revisions

- 1: the first design.
