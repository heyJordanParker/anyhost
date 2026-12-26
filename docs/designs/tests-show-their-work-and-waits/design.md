# anyhost's tests show their work and their waits, whatever else the computer does

## Request

12-26:
> I want to time everything in processor seconds, not clock seconds. In all proejcts.

**Processor second:** one second that one processor core spends on a program. **Time everything:** the command that runs anyhost's tests prints one clock time from Bun. This design prints the run's processor seconds and its waits below it, on the Mac and in CI.

> Get all agents to see where they time various things in actual seconds (particularly for development feedback) & get them to traige & start threads for approval on how to fix those.

**Development feedback:** the tests are what each agent waits for before a push.

> I do NOT want to hear any more excuses that "the mac is overloaded". Shit should be fast & not accumulate. When agents use that excuse, they skip any performance work or half-ass it.

**The excuse:** the new line holds no time that other programs caused.

> oh, and I will review anything from Dent and php#; you review the rest & finish it without bothering me (just report after)

**Review:** Jarvis reviews this design.

## Related requests

12-23:
> One, don't add hard checks for test suites. taht is a HACK.

The new line fails nothing.

## Problem

An agent runs a test file and reads its time to judge a change. On 12-26 `cmod-sessions.test.ts` read 10 seconds alone and 65 beside three other files, with the same tests. The agent can't tell slow tests from a busy Mac, so slow tests stay.

A test's own limit has the same fault. A correct test of 1.3 processor seconds took 20 seconds by the clock on the busy Mac, and its limit of 30 stopped it in 4 of 15 runs.

### Cause

1. The agent compares two times and can't use them. Both are Bun's clock seconds.
2. `cli/package.json`, `ci.yml`, and `CLAUDE.md` start `bun test` directly, so nothing else is printed.
3. The shared way to time work gives a stopped test a second run with 2 minutes. Here each test writes its own limit, which wins over the one on the command line, so a second run stops at the same limit.

**Root cause:** the tests use Bun's clock as their only measure. No decision said what a test run reports.
**Also causes:** tests that proved an order by the clock, which `tests-prove-order-without-the-clock` ended.
**Proof:** the runs under Architecture. The same file read 9.2 and 17.7 seconds by the clock, and 16.6 and 16.5 of work.
**Decided by:** anyhost's orchestrator.

## Why

An agent sees whether its change made the tests work more or wait more. It also sees a test that hangs: on its first day this line showed 106 seconds of waits in a file, and the cause was a bug in anyhost.

## Goal

"Shit should be fast & not accumulate."

## Current state

A run ends with Bun's line, such as `Ran 12 tests across 1 file. [131.44s]`.

## Solution

Every command that runs anyhost's tests runs under a small timer, which prints one line after Bun's: `18.7 seconds: 16.6 of work, 2.1 of waits`. An agent can run a stopped test once more, alone, with 2 minutes. CI gives no failed test a second run.

## User's perspective

An agent compares two runs by their work and waits. To find a slow file, it runs that file alone. No test goes away, and nothing fails for its time.

## UX

none

## Architecture

```diff
+ cli/timed.ts                  copied from constructor, runs any command and prints its line
  package.json, test
-   bun test
+   bun cli/timed.ts bun test
  cli/package.json, test and coverage
-   bun test ...
+   bun timed.ts bun test ...
  .github/workflows/ci.yml, job mod
-   cmod check .
+   bun cli/timed.ts cmod check .
  .github/workflows/ci.yml, job release
-   cmod publish .
+   bun cli/timed.ts cmod publish .
  .github/workflows/ci.yml, jobs mod and program
+   a second attempt stops before the tests when they failed on this commit
  .claude/CLAUDE.md
+   cli/timed.ts before each test command it names
  cli/tests/test.ts
+   ANYHOST_TEST_LIMIT_MS raises the limit of each test that has a shorter one
```

**Work:** the processor seconds of the command and of every program it started, killed ones included.
**Waits:** the time in which none of them ran or queued for a processor.

What it showed on 12-26 for `cmod-sessions.test.ts`:

- devbox, alone, at a load of 2: 9.2 seconds by the clock, 16.6 of work, 2.1 of waits.
- devbox, beside three other files: 17.7 by the clock, 16.5 of work, 3.6 of waits.
- Linux's own count for both runs was 17.6 and 17.8. It includes the timer.

**Why the timer stands in `cli/`:** `cmod check` refuses a `bin/` folder at the root of a mod, because claude.ai and Cowork refuse such a mod.

**A test that CI stops is a failed test.** A CI machine runs one job and nothing else, so no other program slowed the test. On 12-26 CI stopped a test at 20 seconds, and the cause was a write that Bun's file watch lost on Linux. On 11-21 it was a wait in `anyhost new` that never ended.

1. The agent runs that test alone with `ANYHOST_TEST_LIMIT_MS=120000`.
2. It finds what the test waited for, and pushes a fix. A test that is only slow gets a longer limit in that fix.
3. CI can't pass the old commit by a second attempt. Each job asks GitHub whether its test step failed in an earlier attempt of the run, and stops if it did. A job that failed before its tests, such as at a download, can still run again.

So a release branch can't publish a version over a test that failed once in the jobs `mod` or `program`. The release job runs only after both passed. `cmod publish` repeats the mod's check there, and that job keeps its second attempt, because it also fails when GitHub or a download does.

**What it costs:** two looks at the list of programs a second.

**What stays:** `cli/tests/timings.json` holds Bun's clock times. Bun spreads the files over CI's machines by them, and no agent reads them. Tests keep their limits, so a test that hangs is still seen soon.

**No line for each file of a whole run:** Bun runs four files at once in shared workers, so a program can't be given to one file. An agent that needs one file's numbers runs that file.

1. **One Precedent?** Yes, POSIX `time`, as constructor's `bin/timed` copies it.
2. **Does it still hold?** Yes. Bun's test runner stays as it is.
3. **First principles?** A run has two facts: how much it worked and how long it waited.
4. **Does today's Architecture support it?** Yes. The timer goes in front of the command.
5. **One simple call?** `bun cli/timed.ts <command>`.

Decision it adds, `0009-tests-report-work-and-waits.md`:

> Agents judge anyhost's tests by their time, on computers that run many other programs. So a run reports the processor seconds of all the programs it starts, plus the time in which they wait for anything but a processor. Rejected: Bun's clock time as the measure, because the load of other programs decides it, and a check that fails a slow run.
>
> The CI jobs that test a commit pass no failed test by a second attempt, because its machines run nothing else, so a test stopped there waited for something that comes only sometimes. Rejected: a second attempt with a longer limit, because a fast pass hides that bug and publishes the version. The release job repeats the mod's check on a commit that passed it, and may run again, because it also fails when GitHub or a download does.

## anyhost, `cli` and `relay`

### Capabilities

none

### Precedent

Bun's test runner, as today, and POSIX `time` for the timer. The deviation from `time` is constructor's: waits stand beside the work, and the clock is left out.

### API

none

### Depends on

nothing new

## Related work

Decisions: [0008](../../architecture/decisions/0008-tests-never-judge-by-the-clock.md) keeps the clock out of the tests themselves.
Designs: [the suite ends within 90 seconds](../the-suite-ends-within-90-seconds/design.md) shares CI's jobs.
Other projects: dotfiles says how every project counts work and waits. constructor wrote the timer. If one command for every project ships, this copy is deleted for it.

## Overlaps

The timer stands in constructor too, until every project shares one.

## Verification

- `bun cli/timed.ts false` prints the line and exits 1.
- One test file, alone and beside three others, differs by under 20 percent in work.
- `ANYHOST_TEST_LIMIT_MS=120000` before a test file lets a test with a limit of 30 seconds run past it.
- `cmod check .` accepts the layout.
- The CI run's logs show the line in the job `mod` and in each shard of `program`.
- The question each job asks GitHub names the failed step for the shard that failed in the run of 12-26, and nothing for a shard that passed.

## Done when

- `bun run test`, `test` and `coverage` in `cli/`, the relay's and the mod's test commands in `CLAUDE.md`, and CI's jobs `mod`, `program`, and `release` end with a line of work and waits.
- An agent can run a test stopped by its limit again with 2 minutes, with no edit.
- A second attempt of a CI job whose tests failed stays red.

## Revisions

- 1: the first design.
- 2: the timer moved to `cli/`, The CI jobs that test a commit pass no failed test by a second attempt, and the root's `test`, `coverage`, and the release job are timed too.
