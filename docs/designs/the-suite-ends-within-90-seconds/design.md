# The suite ends within 90 seconds

Board thread th_43mjsd3wmi73.

## Problem
The orchestrator of anyhost waits for the full suite before each push to `main`. That gate is the CI run of the land branch. On 12-23 it took 127 s from the first job's start to the last test's end, and Jordan's limit is 90 s. The slowest of its three test machines took 95 s.

On this Mac all four parts took 617 s, one after another, while other agents held a load of 285 to 367. `CLAUDE.md` makes an agent run `cmod check .` here for a change to the mod, and all 305 tests here for a change to the protocol or a migration. CI then runs the same tests again.

Source: the project manager, #th_bt5x5gd4i6gh-46ecpj.

**In CI one file limits it.** `cli/tests/snapshots.test.ts` runs its 10 tests one after another and takes 82 to 87 s. Every other file on that machine is done after 40 s. It is missing from the list of files whose tests run at once, and it has no recorded time, so it starts last.

**On this Mac two things limit it.** The tests use 4 of its 12 cores, and the four parts run one after another. In `cmod check .` the 52 tests of the relay take 47 s of the 54 s its tests need. They run one after another on one relay, and with 8 at once 12 of them fail.

## anyhost
### Capabilities
None change. All 305 tests stay, and none changes.
### Precedent
Bun's test runner, kept: `concurrentTestGlob` for the tests of one file, and `--timings` to place files on machines.
### API changes
None. In `cli/` and `CLAUDE.md`:
```diff
  bunfig.toml, the files whose tests run at once
+ archive, keyvalue, machines, purges, running, shell, snapshots
  tests/timings.json
+ the times of every file, measured again
  package.json, the test script
- --parallel=4
+ --parallel, one test process per core
  tests/program.ts, the longest wait for a move to end
- 30 s
+ 60 s, which a passing test never reaches
  CLAUDE.md
- a migration or a change to the protocol: also run all of cli/tests here
+ push to land/<thread id>. CI runs all of it, in 65 s
```
None of the seven files changes the environment or a timer of its process, so their tests share nothing.
### Depends on
Nothing new.

## Overlaps
None.

## UX changes
None.

## Architecture
1. **One Precedent?** Yes, Bun's test runner.
2. **Does it still hold?** Yes.
3. **First principles?** The tests mostly wait, so the tests of one file can wait together.
4. **Does today's Architecture support it?** Yes. 20 files run this way already.

More tests at once was the other choice, and it is dropped. With 8 processes of 8 tests the slowest machine took 94 s, and with 4 of 12 it took 102 s and two tests failed.

**Each push still runs every test once, before it reaches `main`.** Only the second run of the same tests on this Mac goes. An agent runs here the files that cover its change, as today.

**The relay is the root of what stays slow here.** Its tests, and the copy of it that each program test starts, are most of the suite's work. #th_t2pzmc4hizny deletes the relay, and those tests go with it.

**Undo:** revert the commit.

## Verification
[Run 51310205745](https://github.com/heyJordanParker/anyhost/actions/runs/51310205745) ran the suite three times on CI's own machines. All 305 tests passed each time:

| Machine | Tests today | Tests after, three runs |
| --- | --- | --- |
| 1 | 47 s | 36, 37, 33 s |
| 2 | 60 s | 37, 43, 36 s |
| 3 | 95 s | 48, 42, 53 s |

With its setup, the slowest machine took 65 s.

On this Mac, at a load of 230 to 314 from other agents:

| Run | Before | After |
| --- | --- | --- |
| all four parts | 617 s | 203 s, started together |
| the program's 305 tests | 462 s | 190 and 201 s |

One and two tests failed there. Each waited 30 to 58 s for a process that got no processor time. All of them pass in CI. No run on this Mac was under 90 s at that load, so this design does not claim one.

## Done when
No agent waits over 90 s for the full suite before a push, on any change: the CI run of this change's land branch ends its last test job within 90 s of its first job's start, with 305 tests passing.

## Revisions
1. The first design.
2. A corrected count of files.
3. This Mac: every core, and no second run of what CI runs.
