# The suite ends within 90 seconds

Board thread th_43mjsd3wmi73.

## Problem
Before each push to `main`, the orchestrator of anyhost waits for the full suite twice: once on this Mac, and once in CI on the land branch. Jordan's limit is 90 s. On 12-23 the CI run took 127 s. On this Mac `cmod check .` took 142 s and the program's 305 tests took 462 s, at a load of 285 to 367 from other agents.

Source: the project manager, #th_bt5x5gd4i6gh-46ecpj.

**Three things cause the wait:**

1. **One file limits CI.** `cli/tests/snapshots.test.ts` runs its 10 tests one after another and takes 82 to 87 s. Every other file on that machine is done after 40 s. It is missing from the list of files whose tests run at once, and it has no recorded time, so it starts last.
2. **An agent runs here what CI runs again.** `CLAUDE.md` asks for `cmod check .` after a change to the mod, though 52 of its 79 tests are the relay's. It asks for all 305 tests after a migration or a change to the protocol.
3. **CI runs each commit twice.** The land branch and `main` get the same commit, and each starts its own four machines. Each of the 9 commits that passed on both did so.

## anyhost
### Capabilities
None change. All tests stay, and none changes.
### Precedent
Bun's test runner, kept: `concurrentTestGlob` for the tests of one file, and `--timings` to place files on machines.
### API changes
None. In `cli/`, `ci.yml`, and `CLAUDE.md`:
```diff
  cli/bunfig.toml, the files whose tests run at once
+ archive, keyvalue, machines, purges, running, shell, snapshots
  cli/tests/timings.json
+ the times of every file, measured again
  .github/workflows/ci.yml
- a push to main, land/** or release-*
+ a push to land/** or release-*
  CLAUDE.md, before the push to land/<thread id>
- the mod: cmod check .
+ the mod: bun test ./tests/mod.test.ts
- a migration or the protocol: also all of cli/tests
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
3. **First principles?** Each commit needs every test once, before it is on `main`.
4. **Does today's Architecture support it?** Yes. `main`'s ruleset already refuses a commit whose land run is not green.

**Each push still runs every test and check once, before `main`:** `cmod check .`, the types, the relay's tests, and all 305 of the program. Only the repeats go.

**The relay's own slowness** ends in #th_t2pzmc4hizny, which deletes it with its tests.

More tests at once was another choice. With 8 processes of 8 tests the slowest machine took 94 s, and with 4 of 12 it took 102 s and two tests failed.

**What this does not promise:** GitHub sometimes starts a machine late. In 3 of the last 16 green runs one started 66 to 169 s after the first, while 4 to 9 runs of all projects ran at once. Why is not known. Half as many machines for each commit makes it rarer.

**Undo:** revert the commit.

## Verification
[Run 51310205745](https://github.com/heyJordanParker/anyhost/actions/runs/51310205745) ran the program's 305 tests three times on CI's machines, and all passed each time:

| Machine | Tests today | Tests after, three runs |
| --- | --- | --- |
| 1 | 47 s | 36, 37, 33 s |
| 2 | 60 s | 37, 43, 36 s |
| 3 | 95 s | 48, 42, 53 s |

With its setup, the slowest took 65 s. On this Mac the mod's 27 tests took 7 and 9 s, at a load of 195 and 329.

## Done when
- The land run of this change ends each test job within 90 s of that job's start, with every test passing.
- The push of the same commit to `main` starts no run.
- What `CLAUDE.md` asks an agent to run here for a change to the mod takes under 90 s.

## Revisions
1. The first design.
2. A corrected count of files.
3. This Mac, and no second run of what CI runs.
4. The mod's check, one CI run for each commit, and the late machines. No change to how many cores the tests use.
