# A clone appears only when it is finished

## Problem
It hits anyone who starts a session on a computer that has no checkout of the project yet, when the clone is slow or hangs. It was seen once, and holds until it is fixed. The session runs in a half-made clone, then its folder is deleted under it, and anything written there is lost.

anyhost clones straight into the final folder, and takes any folder there for a finished checkout:
1. The first start's clone hung, because the command that gives git its password never returned.
2. The caller gave up after 30 seconds. The start stayed wanted, and nothing said so, so it was asked for again.
3. The next starts found the folder and ran in it.
4. At anyhost's 10 minute limit git deleted the folder. The password command stayed running.

### Why the password command hung
It would hang again for every private repository. git on mac-studio runs `~/.config/git/github-askpass`, which runs `op read`. `op` first opens the settings of the 1Password app, and macOS never answers that to a program a background service started, as anyhost is.

| `github-askpass` on mac-studio, 22 December | Result |
| --- | --- |
| over ssh | the password, in 1.5 s |
| from a background service | nothing, twice, until stopped at 10 s and at 25 s |
| from a background service, with `OP_LOAD_DESKTOP_APP_SETTINGS=false` | the password, in 2 s |

The same command has also hung in a Homebrew update there since 11 December. That file is the computer's own setup, so the dotfiles orchestrator owns its one-line fix, in the thread this design's thread names. anyhost sets no 1Password variable.

Source: #th_fjiho3janvzr-3ddppj, on #th_mpklpdzadv2u.

## anyhost

### Capabilities
No line changes. The work gives this one back:
```diff
  - A person can start a session on any of their machines.
  - A person can list every session of all their machines.
  - A person can read a session on any of their machines.
  - A person can message a session on any of their machines.
  - A person can put a session to sleep, and restart it.
  - A person can continue a session on any of their machines.
  - A person can move a session to another machine.
  - A person can fork a session.
  - A person can add a machine, and remove one.
  - A person can restore a session whose machine is gone.
  - A person can put tags on a session.
  - A person can pin, archive, settle, snooze, stage, and delete a session for all their machines, with no Cloudflare.
  - A person can define tags, stages, list rules, project names, orders, and preferences for all their machines, with no Cloudflare.
  - A mod author can keep small values that every machine of the person has, with no Cloudflare.
  - A mod author can archive a session, and hear when one is archived.
```

### Precedent
A new line in Precedent.md:
```diff
+ - A checkout anyhost makes copies how pnpm puts a package in place: made in a temporary
+   folder beside its place, filled there, then renamed, so anyhost never leaves a half-made
+   checkout in a project's place.
```
Read in pnpm's `importIndexedDir`, which stages, renames, and deletes the stage on a failure.

Deviation: pnpm overwrites what is in place, and anyhost keeps it <- a checkout holds the person's own work.

### API changes
none

### Depends on
- git, and the person's own git login.
- The fix of `github-askpass` on mac-studio, for the check there. The code builds without it.

## Overlaps
none

## UX changes
One text changes. A start still needs one request, however long its clone takes, and still runs when the clone is there.

A healthy clone takes this long:

| Repository | mac-studio, load 5 | Jordans-M2-MBP, load near 100 |
| --- | --- | --- |
| anyhost | 1 s | not timed |
| dent | 13 s | 28 s |
| php-sharp | over 55 s, stopped there | 294 s |

| The person | Today | Will see |
| --- | --- | --- |
| starts a session from an app, and the clone takes under 25 s | the session | the same |
| starts one from an app, and the clone takes longer | after 30 s, "passed its 30 s deadline". The session starts later, and nothing says so | after 25 s, the text below. The session starts later, with its prompt |
| starts it again while the clone runs | a session in a half-made folder | a second session, in the whole checkout once it is there. The text told them not to |
| runs `anyhost new` in a terminal, or an agent uses `start_agent` | it waits until the session runs | the same |

> mac-studio is still getting dent ready. Session 1a2b3c4d starts there by itself once it is, so do not start it again. If it is not listed in 30 minutes, its start failed.

25 s, because cmod stops a call to anyhost at 30 s and shows its own error. The text comes as the call's error, as today's does, because an app opens the session a start answers with, and this one does not run yet.

## Architecture
1. **One Precedent?** pnpm, with the deviation above.
2. **Whole Module?** Yes. A start, a restore, and a move each make a checkout, and all three will go through one function.
3. **First principles?** One fact: whether a checkout is finished. The folder in its place says so.
4. **Does today's Architecture support it?** No. git makes the folder first and fills it after. The clone changes, and no caller works around it.

In `cli/src/code.ts`:
- A new `placeCheckout(root, fill)` will make `.<name>.anyhost-<random>` beside the final folder, run `fill` in it, and rename it into place. It deletes that folder when `fill` fails. The rename is on one disk, so it is one step.
- **A start or a restore** fills it with the clone and its remote.
- **A move** clones with no files checked out, then fetches the session's commits, moves the branches, and writes its files. All of that will run in the temporary folder, `check` included, and the rename comes last. What anyhost remembers of the session's code is kept by the checkout's path, so it is written after the rename.
- A move into a checkout that is already there changes it in place, as today.
- `placeCheckout` keeps each running fill by its final folder. A second caller waits for it and shares its result, a failure too. All of them run inside `anyhost serve`, one process.
- When another program put a checkout there meanwhile, the rename fails, and the caller uses the one that is there.
- `cloneAtBranch` loses its delete of the final folder, which no failed clone will touch any more.
- `run` will end every process git started when its limit passes, found by parent with `processes()` from `claude.ts`. Today only git itself is ended.
- `readRemote` will not try its second address after the limit passed, so one clone ends within 10 minutes.

In `cli/src/serve.ts`:
- `start` of `anyhost/Machines`, and `start` and `startTask` of `cmod/Sessions`, will reject with the text above when `startNew` has not answered after 25 s. The start stays wanted, so it runs. `POST /new`, which `anyhost new` and `start_agent` use, keeps waiting.

| A kill of anyhost during | Leaves |
| --- | --- |
| the clone or the fill | a hidden temporary folder, which nothing reads, and no folder in place |
| the rename | the finished checkout, or none |

The start stays wanted, so anyhost clones again when it is back, and the session starts. The limit stays 10 minutes. A password command that hangs again fails the clone then, with no session in it.

## Verification
- `bun test --cwd cli ./tests/new.test.ts`: with a clone held past 25 s, a start through `anyhost/Machines` is told its session starts by itself, `anyhost new` keeps waiting, and no session runs. Once the clone is let go, each of the two sessions runs once, with its prompt, in the whole checkout, and `anyhost new` exits 0.
- `bun test --cwd cli ./tests/code.test.ts`: a clone past its limit leaves no folder and no process it started. A folder that was there keeps its files.
- `bun test --cwd cli ./tests/move.test.ts`: while a move fills a new checkout, no folder is in its place. A start there waits, then finds the moved session's commits and files.

## Done when
- The tests above pass in CI, and fail on today's code.
- On mac-studio, once its password command is fixed, `anyhost new` in dent, a private repository it has no checkout of, runs its session in a whole checkout: `git status` there is clean and names the branch.

## Revisions
1. The first design.
2. The cause of the hang and its owner. A start that is not ready in 25 s says so and never runs later. A move fills its checkout before it is in place.
3. No start is refused or withdrawn for a slow clone. It runs once the clone is there, and an app is told so at 25 s. A terminal waits as today. Clone times.
