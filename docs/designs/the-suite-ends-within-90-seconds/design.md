# The suite ends within 90 seconds

Board thread th_43mjsd3wmi73.

## Problem
The orchestrator of anyhost waits for the full suite before each push to `main`. That gate is the CI run of the land branch. On 12-23 it took 127 s from the first job's start to the last test's end, and Jordan's limit is 90 s. The slowest of its three test machines took 95 s.

Source: the project manager, #th_bt5x5gd4i6gh-46ecpj.

**One file limits it.** `cli/tests/snapshots.test.ts` runs its 10 tests one after another and takes 82 to 87 s. Every other file on that machine is done after 40 s. It is missing from the list of files whose tests run at once, and it has no recorded time, so it starts last.

## anyhost
### Capabilities
None change. All 305 tests stay, and none changes.
### Precedent
Bun's test runner, kept: `concurrentTestGlob` for the tests of one file, and `--timings` to place files on machines.
### API changes
None. In `cli/`:
```diff
  bunfig.toml, the files whose tests run at once
+ archive, keyvalue, machines, purges, running, shell, snapshots
  tests/timings.json
+ the times of every file, measured again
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
4. **Does today's Architecture support it?** Yes. 24 files run this way already.

More tests at once was the other choice, and it is dropped. With 8 processes of 8 tests the slowest machine took 94 s, and with 4 of 12 it took 102 s and two tests failed.

**This Mac:** the suite needs about 340 s of processor time, which is 28 s on 12 free cores. It took 617 s on 12-23, when other agents held a load of 285 to 367. The gate is CI, so no push waits for this Mac.

**Undo:** revert the commit.

## Verification
[Run 51310205745](https://github.com/heyJordanParker/anyhost/actions/runs/51310205745) ran the suite three times on CI's own machines. All 305 tests passed each time:

| Machine | Tests today | Tests after, three runs |
| --- | --- | --- |
| 1 | 47 s | 36, 37, 33 s |
| 2 | 60 s | 37, 43, 36 s |
| 3 | 95 s | 48, 42, 53 s |

With its setup, the slowest machine took 65 s.

## Done when
The CI run of this change's land branch ends its last test job within 90 s of its first job's start, with 305 tests passing.

## Revisions
1. The first design.
