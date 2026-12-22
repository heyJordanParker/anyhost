# A clone appears only when it is finished

## Problem
It hits anyone who starts a session on a computer that has no checkout of the project yet, when the clone is slow or hangs. It was seen once, and holds until it is fixed. The session runs in a half-made clone, then its folder is deleted under it, and anything written there is lost.

anyhost clones straight into the final folder, and takes any folder there for a finished checkout:
1. The first start's clone hung, because the command that gives git its password never returned.
2. The second start found the folder and ran in it.
3. At anyhost's 10 minute limit git deleted the folder. The password command stayed running.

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
+ - A clone copies how pnpm puts a package in place: made in a temporary folder beside its
+   place, then renamed there once whole, so a folder in place is always finished.
```
Read in pnpm's `importIndexedDir`, which stages, renames, and deletes the stage on a failure.

Deviation: pnpm overwrites what is in place, and anyhost keeps it <- a checkout holds the person's own work.

### API changes
none

### Depends on
- git, and the person's own git login.

## Overlaps
none

## UX changes
none. A second start will wait for the clone the first one began, then run in it.

## Architecture
1. **One Precedent?** pnpm, with the deviation above.
2. **Whole Module?** Yes. Restores and moves clone through the same function.
3. **First principles?** One fact: whether a checkout is finished. The folder in its place says so.
4. **Does today's Architecture support it?** No. git makes the folder first and fills it after. The clone changes, and no caller works around it.

All of it is in `cli/src/code.ts`:
- `cloneRemote` will clone into a new folder beside the final one, `.<name>.anyhost-<random>`, set its remote, then rename it into place. It deletes that folder when the clone fails. The rename is on one disk, so it is one step.
- A clone already running for the same folder is shared: `cloneRemote` keeps each running clone by its folder, and a second caller waits for it. Both starts run inside `anyhost serve`, one process.
- When another program put a checkout there meanwhile, the rename fails, and the start uses the one that is there. An empty folder there is replaced, as today.
- `cloneAtBranch` loses its delete of the final folder, which no failed clone will touch any more.
- `run` will end every process git started when its limit passes, found by parent with `processes()` from `claude.ts`. Today only git itself is ended.

| A kill of anyhost during | Leaves |
| --- | --- |
| the clone | a hidden temporary folder, which nothing reads, and no folder in place |
| the rename | the finished checkout, or none |

The next start clones again. The limit stays 10 minutes.

## Verification
- `bun test --cwd cli ./tests/new.test.ts`: with a clone that hangs, a second start waits and does not run. Once the clone goes on, both sessions run in the whole checkout.
- `bun test --cwd cli ./tests/code.test.ts`: a clone past its limit leaves no folder and no process it started. A folder that was there keeps its files.

## Done when
- Both tests above pass in CI, and fail on today's code.
- On mac-studio, `anyhost new` in a project it has no checkout of runs its session in a whole checkout: `git status` there is clean and names the branch.

## Revisions
1. The first design.
