# A clone goes where real checkouts are

## Problem
It hits anyone who starts, or moves, a session to a computer that has no checkout of its project yet, for as long as that computer lists a session that left its checkout. It was seen once, on 22 December. How often it happens is unknown. The start is refused, and the person must clone the project by hand.

> git clone ... in /Users exited 128: fatal: could not create work tree dir: Permission denied

anyhost clones a new project into the folder that all its known checkouts share:
1. A session ran in `/Users/jordan/dent` on mac-studio. That folder was deleted, and the session went on in `/Users/jordan`.
2. The session still belongs to dent, so its row in the `sessions` table names dent as the project and `/Users/jordan` as the folder, with no folder inside the project.
3. `knownCheckouts` in `cli/src/resume.ts` reads that row as "`/Users/jordan` is a checkout of dent".
4. So the folder all checkouts share became `/Users`, where nobody may write.

anyhost already asks cmod whether a known folder is a real checkout before it runs a session in it. It does not ask before it picks the place of a clone.

| Rows on mac-studio, 22 December | Real checkout |
| --- | --- |
| `/Users/jordan/Developer/anyhost` | yes |
| `/Users/jordan/Developer/dotfiles` | yes |
| `/Users/jordan/cmod` | yes |
| `/Users/jordan/dent` | no, deleted at the time |
| `/Users/jordan` | no |

Not explained: a first start in the same second chose `/Users/jordan`, and worked. The change does not rest on it.

Source: #th_3bvmk6wyomgb.

## anyhost

### Capabilities
No line changes. The work gives this one back:
```diff
  - A person can start a session on any of their machines.
```

### Precedent
No line changes. The place of a clone stays the folder the computer's checkouts share, and the home folder when they share none.

### API changes
none

### Depends on
- cmod's `repository` of a folder, which anyhost reads for the same question today.

## Overlaps
none

## UX changes
none. A start that was refused works.

## Architecture
1. **One Precedent?** Yes, the one in place.
2. **Whole Module?** Yes. A start, a restore, and a move all pick the place in `localFolder`.
3. **First principles?** One fact: which folders are checkouts. The disk says so, through cmod. A session's row says only where a session ran.
4. **Does today's Architecture support it?** Yes. `findCheckout` asks cmod about each known folder already.

In `cli/src/resume.ts`, `checkoutsOf` will count only the folders that cmod names as the root of a checkout. A deleted checkout, and a folder a session moved on to, no longer count. With none left, the clone goes to the home folder, as today.

| Rejected | Because |
| --- | --- |
| Drop the project from the row when the session leaves its checkout | the session would leave its project in the list |
| Refuse `/Users` as a place | the next wrong row gives another wrong folder |

## Verification
- `bun test --cwd cli ./tests/new.test.ts`: a computer lists one session in a real checkout, and one session of a project whose folder is the parent of that checkout's parent. A start of a third project clones beside the real checkout, and its session runs. On today's code it clones in the wrong folder.

## Done when
- The test above passes in CI, and fails on today's code.
- On mac-studio, `anyhost new` of a project with no checkout there clones inside the home folder and the session runs, while the row above is still listed.

## Revisions
1. The first design.
