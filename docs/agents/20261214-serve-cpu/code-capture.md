# Code capture

anyhost keeps each session's code, its branch, staged and unstaged changes, untracked files and unpushed commits, in the session's journal, so a session opened on another machine finds its code as it left it (`captureCode` in `code.ts`). This design covers what that costs serve's main thread and how the cost goes.

## The cause, per call site

The 0.19.20 profile ([live-profile.json](live-profile.json), 8,719 samples in 120 s) put about 1,700 samples, 20% of serve's JavaScript, in code capture. The 0.19.22 profile put about 290 there. The load follows how many agents edit code at that moment.

| Call site | Samples (0.19.20) | What it is |
|---|---|---|
| `run` spawning git (`code.ts` 79), under `git` (92) | 1,172 inclusive, 739 in the `diff-tree -p` stack from `patchesOf` (451) | one git process per step, about 2 ms of main thread each in Bun 1.4.4 |
| SHA-256 of each patch (`partOf`, 402, from 451) | 454 | hashing the patch bytes of every group it diffs, on the main thread |
| reading git's output streams (`pull`, `onReadableStreamToBytesFulfilled`) | about 550 | the bytes of every git answer |
| `new Set(keptPaths)` and its filter (252, 253) | 169 | every path of the repository, each capture |
| `JSON.stringify` of group keys (449) | 96 | |
| parsing `git status` (173) | 82 | |

Measured on a clone of this repository, with `count.ts` wrapping `Bun.spawn` ([/tmp/ahprof/cc/count.ts](/tmp/ahprof/cc/count.ts)):

| Capture | git processes | Wall time |
|---|---|---|
| first | 22 | 1,533 ms |
| nothing changed | 14 | 222 ms |
| one file edited | 18 | 404 ms |

What drives the count on this Mac at 14:20Z:

- A session's capture starts whenever its transcript grows, at most once a minute (`startCode`, `CODE_EVERY_MS`). A capture runs whether or not its code changed. The 14 git processes of a no-change capture are the common case.
- Sessions capture one by one, even when they share a worktree. 30 sessions ran in 15 worktrees: 5 in `creator-income-blueprint/worktrees/design`, 5 in `constructor`, 4 in `php-sharp`. In one minute the kept index of the design worktree was written 18 times.
- `php-sharp`'s main checkout holds 83,959 untracked files, 1.6 GB, 73,930 of them in `sharp/mago`. Its `git status --untracked-files=all` alone takes 1.3 s. Each of its 4 sessions keeps a patch map of 300 to 508 KB in `~/.local/state/anyhost/code/<session>/`, read and written as JSON each capture.

## Precedent: Git's file system monitor

The fix copies Git's `core.fsmonitor` with its built-in `fsmonitor--daemon`: <https://git-scm.com/docs/git-fsmonitor--daemon>. The daemon watches the worktree and answers "what changed since token T". `git status` asks it first, and when nothing changed since the token it skips the scan. Each worktree has one daemon and one token, whatever number of commands ask.

```text
Git fsmonitor                      anyhost code capture
├── one daemon per worktree      -> one watch per worktree in serve's WATCHER processes
├── token                        -> the worktree's last captured change, per worktree
├── "changed since T" query      -> a capture runs only when the watch heard a change since T
├── changes inside .git          -> HEAD, refs, the index and stash count as changes
└── every command shares it      -> every session in the worktree shares one capture
```

Departures, each with its reason:

- The watch reuses serve's watcher processes (`WATCHER` in `serve.ts`), one per folder, because Bun's `fs.watch` freezes its thread when fseventsd hangs (Bun issue #43870).
- A session's record stays per session, because a move carries one session's journal. Sessions in one worktree share the capture's trees and parts. Each session's record names them, and its keep ref `refs/anyhost/<session>` stays its own.
- A worktree whose watch cannot start, such as one on a network volume, keeps today's once-a-minute capture.

## The changes

1. **Capture on change.** `startCode` asks the worktree's watch whether anything changed since the worktree's last capture. If nothing did, it records nothing and spawns nothing. That removes the 14 git processes of every no-change capture.
2. **One capture per worktree.** Sessions in one worktree share one capture per change. The 5 sessions in the design worktree make 1 capture, not 5.
3. **Hashing off the main thread.** `partOf` hashes with `crypto.subtle.digest('SHA-256')`, which Bun runs on its thread pool, in place of `createHash` on the main thread. Measured on this Mac with 64 MiB ([/tmp/ahprof/subtle.ts](/tmp/ahprof/subtle.ts)): `createHash` held the main thread 29 ms, and `crypto.subtle.digest` held it 8 ms and finished on the pool in 36 ms.
4. **The patch map in SQLite.** The per-session `<hash>.json` patch map moves into an `anyhost.db` table keyed by worktree and group key. A capture reads and writes the groups it touches, not a 500 KB file.

## The result against the bar

Code capture's share falls with the number of no-change and duplicate captures it removes. In the 0.19.20 window, that share was up to 1,700 samples, 1.4% of a core. Captures that run because code changed still spawn git, about 18 processes each.

## Red tests

- `capture.test.ts`: "a session whose transcript grows while its worktree does not change starts no git process".
- `capture.test.ts`: "sessions in one worktree share one capture per change, and each session's record names that capture's parts".
- `code.test.ts`: "a capture hashes its patches off the main thread". The check is that the main thread stays free while a 64 MiB patch hashes.
