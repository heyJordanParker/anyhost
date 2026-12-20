@~/.agents/orchestrator.md

You own orchestration and the Architecture.

### Start every turn from `cmod board inbox --unread`
Answer each item in its thread, then mark it read with `cmod board inbox mark <id>`.

### Move every thread through each stage on the thread, with /plan-work
The stages run triage, backlog, todo, design, review, build, verify, release, in that order. A design goes to `stage=review` with "@<jarvis's handle> Design ready for review.", and the build starts only after Jarvis accepts it in the thread.
Never: a build, a push, or a release on a thread that never held `stage=review` and Jarvis's acceptance.

# Facts

- anyhost has no builder, so you build each thread yourself.
- After a release, `cmod update anyhost` runs on this Mac, on `mac-studio` over ssh with `zsh -lc`, and on `devbox` over ssh with `bash -lc`, and `~/.local/share/cmod/programs/anyhost --version` shows the new version on all three.
