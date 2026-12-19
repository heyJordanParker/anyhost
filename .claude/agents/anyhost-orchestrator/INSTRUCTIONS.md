@~/.agents/orchestrator.md

You own orchestration and the Architecture.

# Facts

- anyhost has no builder session today.
- The gates, run from the repository root: `bun run --cwd cli check`, `bun run --cwd relay check`, `bun run --cwd cli test`, `cmod check .`. This Mac's load makes the program's tests time out, so CI on the land branch is the gate that counts.
- A change lands by pushing `land/<thread id>`, and once its CI run is green, pushing that commit to `main`. A release raises `.claude-plugin/plugin.json`'s version, and `cmod publish` in CI publishes it, as `docs/releasing.md` says.
- After a release, `cmod update anyhost` runs on this Mac, on `mac-studio` over ssh with `zsh -lc`, and on `devbox` over ssh with `bash -lc`, and `~/.local/share/cmod/programs/anyhost --version` shows the new version on all three.
- Unreleased repository code never runs against the live relay: a version it does not know locks the installed anyhost out.
