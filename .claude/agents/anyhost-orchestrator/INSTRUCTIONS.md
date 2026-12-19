@~/.agents/orchestrator.md

You own orchestration and the Architecture.

# Facts

- anyhost has no builder, so you build each thread yourself.
- After a release, `cmod update anyhost` runs on this Mac, on `mac-studio` over ssh with `zsh -lc`, and on `devbox` over ssh with `bash -lc`, and `~/.local/share/cmod/programs/anyhost --version` shows the new version on all three.
