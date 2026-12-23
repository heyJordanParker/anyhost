# A version is released from its own branch

Board thread th_amuc4okbcwuv. The flow it serves is the accepted design of th_7wrxokhn4x22, in dotfiles.

## Problem
anyhost's orchestrator releases every fix that people who run anyhost get. GitHub releases anyhost only from `main`, where work is pushed before it is checked. A version therefore ships unchecked work, or holds a finished fix back until everything else is done. On 22 December nine versions went out, and two had a release thread.

Source: the accepted design of th_7wrxokhn4x22, from Jordan in th_2k3r5e42hgiz-3iy7pj on checks that run after a release.

## anyhost
### Capabilities
None change. `Capabilities.md` lists what anyhost does for a person, and this changes how it is released.
### Precedent
GitLab Flow's release branches, which `collaboration.md` names for every project. rulebook (th_tjvhqbyg533o) and cmod-claude-code (th_nupdznt3u7ex) release this way, with the same deploy key and `cmod publish`. Deviation: none.
### API changes
None in `Module.md`. `.github/workflows/ci.yml`:
```diff
- the release job runs on a push to `main`
+ the release job runs on a push to `release-*`, after every test passed there, one release at a time
+ fails when the branch is not named `release-<its version>`, or a newer version is released
- skips a version whose tag `v<version>` exists
+ skips `cmod publish` when `anyhost--v<version>` exists, the tag pushed after the files
+ then puts the version commit and `marketplace.json` on `main`, in one commit
+ a push that changes only `marketplace.json` starts no run
```
`docs/releasing.md` and the release Facts in `.claude/CLAUDE.md` say the same.
### Depends on
Nothing new. `cmod publish` pushes to the branch it runs on.

## Overlaps
None. The shared check decides whether a version may go out. This workflow sends it.

## UX changes
None.

## Architecture
1. **One Precedent?** Yes, GitLab Flow.
2. **Does it still hold?** Yes. `main` is the development branch, and `release` holds what Users run.
3. **First principles?** A release needs the list of commits it holds. Its branch is that list, and git stores it.
4. **Does today's Architecture support it?** Yes, with no change to `cmod publish`.

**One way to release.** A push to `main` releases nothing. When everything on `main` is finished, the same steps release it all.

**A release:** cut `release-<version>` at the last version's tag, `git cherry-pick` each finished thread's commits, oldest first, raise the version and its changelog section in one commit, and push the branch.

**`main` lists the version last.** Claude Code reads `marketplace.json` on `main`, which changes only after the files are on GitHub. The version commit goes with it, so a program built from `main` prints the newest version. The relay refuses an older one.

**A stopped release finishes when its run starts again.** Each step skips what is done.

**The first release branch** starts at a tag whose workflow knows only `main`, so it also picks this commit.

**Undo:** revert this commit, and a raised version on `main` releases again.

## Verification
The two changed steps ran from `ci.yml` itself on a scratch clone, with `cmod publish` replaced by the commits, tags, and pushes it makes:

| Case | Result |
| --- | --- |
| a fix picked onto 0.30.3, with an unfinished commit on `main` | the version holds the fix and not the unfinished commit, and `main` lists 0.30.4 with its changelog |
| the same run again | skips the publish, and `main` stays as it is |
| a branch named for another version | fails |
| a version older than the newest | fails |

The real `cmod publish` runs from a release branch with the next finished fix. Nothing pushed since 0.30.3 changes what Users install.

## Done when
- a push to `main` starts no release job: `gh run view <run> --json jobs` shows it skipped
- a finished fix is published from `release-<version>` while `main` holds an unfinished commit, and `git merge-base --is-ancestor <unfinished commit> v<version>` fails
- `marketplace.json` on `main` names that version, and `anyhost --version` shows it on all three computers

## Revisions
1. The first design.
