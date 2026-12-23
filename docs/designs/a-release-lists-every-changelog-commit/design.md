# A release lists every changelog commit

Board thread th_tvvitptysebx.

## Problem
anyhost's orchestrator releases each finished change. After the files are published, the release copies the version and its changelog section to `main`, where every computer reads which version is newest. The step copies only the newest commit that changed `CHANGELOG.md`. Version 0.32.0 had two, so the copy met a conflict and `main` kept 0.31.0. It happened once, in one of the two releases made from a release branch. Until someone lists the version by hand, no computer gets it.

Source: the release of 0.32.0 in th_t6r7mzvxrquz, whose CI run 51239438118 failed at this step.

## anyhost
### Capabilities
None change.
### Precedent
GitLab Flow's release branches, as the accepted design of th_amuc4okbcwuv has them. Deviation: none.
### API changes
None in `Module.md`. The last step of the release job in `.github/workflows/ci.yml`:
```diff
- git cherry-pick --no-commit "$(git log -1 --format=%H "$released" -- CHANGELOG.md)"
+ last=$(git describe --tags --abbrev=0 --match 'v*' --exclude "v$version" "$released")
+ git log --reverse --format=%H "$last..$released" -- CHANGELOG.md | xargs git cherry-pick --no-commit
```
### Depends on
Nothing new.

## Overlaps
None.

## UX changes
None.

## Architecture
1. **One Precedent?** Yes, GitLab Flow.
2. **Does it still hold?** Yes.
3. **First principles?** A release is every commit since the version before it. The step read one of them.
4. **Does today's Architecture support it?** Yes. The release branch is cut at the last version's tag, so the range is already in git.

Refusing a second changelog commit was the other choice. It is dropped, because a late fix picked onto a release branch brings its own changelog line, and the refusal would make its author rewrite the version commit.

**Undo:** revert the commit.

## Verification
The step ran from `ci.yml`, old and new, on scratch copies of the last two releases, each with `main` as it was then:

| Release | Today's step | The new step |
| --- | --- | --- |
| 0.32.0, two changelog commits | conflict, `main` keeps 0.31.0 | `main` lists 0.32.0, its changelog equal to the release's |
| 0.31.0, one changelog commit | `main` lists 0.31.0 | the same |
| either one, run again | 0.31.0: nothing changes | nothing changes |

## Done when
The last column of the table holds when the step is run from the `ci.yml` on `main`.

## Revisions
1. The first design.
