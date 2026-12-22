# A clone goes where real checkouts are

## Problem
It hits anyone who starts, or moves, a session to a computer that has no checkout of its project yet, for as long as that computer lists a session that left its checkout. It was seen once, on 22 December. How often it happens is unknown. The start is refused, and the person must clone the project by hand. Two starts of one project at once can also pick two places, so the person gets two checkouts of it, with work in each.

> git clone ... in /Users exited 128: fatal: could not create work tree dir: Permission denied

A start on such a computer picks a folder in two steps. Both trusted something other than the disk.

**It looks for a checkout of the project.** `findCheckout` in `cli/src/resume.ts` asks cmod which project each known folder holds. cmod answers its first question about a folder from the sessions it remembers there, looks at the disk only after that, and answers from the disk next time. `/Users/jordan/dent` was deleted, but a dent session had run in it:
1. The first start asked, and cmod said that `/Users/jordan/dent` is a checkout of dent. So that start cloned there, and ran.
2. The second start asked in the same second. cmod had looked by then, and said that the folder holds no project. So that start went on to the next step.

**It finds none, and picks a place for a new clone.** `checkoutsOf` takes the folder that all known checkouts share, and `knownCheckouts` reads them from the `sessions` table. One session had left its deleted dent folder for `/Users/jordan`, and still belongs to dent. So its row reads as "`/Users/jordan` is a checkout of dent", and the shared folder became `/Users`, where nobody may write.

I asked cmod about three folders of this Mac, on #time:2026-12-22T19:48Z:

| Folder | On the disk | First answer | Later answer |
| --- | --- | --- | --- |
| `/Users/jordan/Developer/boardproof` | gone | a checkout | none |
| `/Users/jordan/Developer/creator-income-blueprint/worktrees/schema-a` | gone | a checkout | none |
| `/Users/jordan/Developer/ai-ab-testing` | a checkout no session ran in | none | a checkout |

| Rows on mac-studio, 22 December | Real checkout |
| --- | --- |
| `/Users/jordan/Developer/anyhost` | yes |
| `/Users/jordan/Developer/dotfiles` | yes |
| `/Users/jordan/cmod` | yes |
| `/Users/jordan/dent` | no, deleted at the time |
| `/Users/jordan` | no |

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
- cmod's `repository` of a folder, which anyhost reads today. It will tell anyhost which project a checkout holds, and which folders macOS guards. It will no longer tell whether a checkout exists.

## Overlaps
none

## UX changes
none. A start that was refused works. The place of a clone, computed from the real rows and disks on 22 December:

| Computer | Known folders | Real checkouts | Place today | Place after |
| --- | --- | --- | --- | --- |
| Jordans-M2-MBP | 69 | 28 | `/Users/jordan` | `/Users/jordan` |
| Jordans-Mac-Studio | 5 | 4 | `/Users` | `/Users/jordan` |
| dev-nbg-1 | 8 | 8 | `/root` | `/root` |

## Architecture
1. **One Precedent?** Yes, the one in place.
2. **Whole Module?** Yes. A start, a restore, and a move all pick the place in `localFolder`.
3. **First principles?** One fact: which folders are checkouts now. Only the disk knows it. A session's row says where a session ran, and cmod's first answer says what it remembers.
4. **Does today's Architecture support it?** Yes. `checkoutHere` in `cli/src/code.ts` already asks Git whether a folder is the root of a checkout.

In `cli/src/resume.ts`, one list of real checkouts will feed both steps. It will hold the known folders that macOS does not guard, that exist, and whose root Git says they are.
- `checkoutsOf` will take the folder that the real checkouts share. With none, the clone goes to the home folder, as today.
- `findCheckout` will look only among the real checkouts, and the folders beside them. A deleted checkout can no longer be found.

Two starts at once will agree on the place:
- Both read the same rows and the same disk, and no answer depends on who asked first.
- A clone that finishes between them goes inside the shared folder, so the shared folder stays the same.
- The same place means one clone, because the second start waits for a clone that fills that place, as #th_mpklpdzadv2u built.

One case stays with cmod. A checkout that no session ever ran in, whose folder has another name than its project, gets no project in cmod's first answer. The first start then makes a second clone. #th_gjfu5xmwwxyc asks cmod to answer from the disk the first time.

| Rejected | Because |
| --- | --- |
| Drop the project from the row when the session leaves its checkout | the session would leave its project in the list |
| Ask cmod alone which folders are checkouts, as revision 1 said | its first answer names a deleted folder as one |
| Read the project from Git in anyhost too | anyhost would keep a second copy of cmod's rule for naming a project, and the two would drift |
| Refuse `/Users` as a place | the next wrong row gives another wrong folder |

## Verification
- `bun test --cwd cli ./tests/new.test.ts`: the stand-in cmod answers its first question about a folder from its sessions, and later ones from the disk, as cmod does. A computer lists a session in a real checkout, a session of the project in a deleted checkout elsewhere, and a session that left that checkout for the parent of the shared folder. Two starts of the project at once make one clone, beside the real checkout, and both sessions run in it. On today's code the two pick two places.

## Done when
- The test above passes in CI, and fails on today's code.
- On mac-studio, two `anyhost new` at once, of a project with no checkout there, make one clone inside the home folder and both sessions run in it, while the row above is still listed.

## Revisions
1. The first design.
2. After Jarvis's review: the cause of the first start's choice, one list of real checkouts read from the disk for both steps, and two starts that agree.
