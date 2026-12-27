# Releasing

`main` is the development branch and `release` the production branch. `main` takes only finished work, so a version is `main` whole. Pushing it as `release-<version>` and starting that branch's run releases it. A push to `main` releases nothing, and only a release moves `release`. The [CI workflow](../.github/workflows/ci.yml) tests the release branch on Linux, which the Mac you push from does not run, then runs `cmod publish`, which builds the `anyhost` program, attaches it to a GitHub release, and points the mod's marketplace at the new version. Claude Code then updates everyone who installed anyhost.

## Release a version

1. Start the release thread's branch on `main`:

   ```bash
   git switch --create <release thread id> origin/main
   ```

2. Raise `version` in `.claude-plugin/plugin.json` and in `package.json`, and add a `## [<version>] - <date>` section to `CHANGELOG.md` with what changed for the people who use anyhost, then run `cmod check .`, which refuses two versions that differ. All three go in one commit, `chore: release <version>`. `cmod publish` refuses a version without a section. The relay refuses an anyhost older than the newest one a machine connected with, so a linked checkout that ran an unreleased version leaves the machine refused once it is unlinked. The `anyhost` program prints the same version, because it reads that file when it is built. On a machine whose anyhost is `cmod link`ed to this checkout, run `cmod setup .` right after: cmod's link watch installs the program at the new version, while its setup record stays at the old one until setup runs, and the relay refuses the older program anyhost last connected with (4426), so the service restarts in a loop until then.
3. Run `bun install`, `bun install --cwd cli` and `bun install --cwd relay`, then the checks `.claude/CLAUDE.md` names for the parts the release changes.
4. Push the thread's branch. Once its CI run is green and the thread is accepted, bring it to `main`:

   ```bash
   git push origin <release thread id>:main
   ```

5. Push that commit as the release branch, and start its run, which releases it:

   ```bash
   git push origin <release thread id>:release-<version>
   gh workflow run ci.yml --ref release-<version>
   ```

   GitHub starts no run by itself here: the workflow ignores a push that changes nothing but `marketplace.json`, and a new branch at a commit GitHub already has changes nothing.

   When a job fails for a reason outside the code, start its run again: each step skips what is already done. A job whose tests failed stays red on that commit, so push the fix.

CI then:

1. runs, in parallel jobs, `bun run --cwd cli check`, `bun run --cwd relay check` and `cmod check .` on Linux, and the program's tests in 3 shards on Linux, four files at a time and four tests of each file `cli/bunfig.toml` lists at once, balanced by `cli/tests/timings.json`, after it starts the runner user's systemd, which runs each `hc run` in a scope;
2. cancels a run of the same branch that a newer push replaced, and releases only once every job passed. It fails when the branch is not named for its version or a newer version is released, and skips `cmod publish` when the tag `anyhost--v<version>` exists, which is pushed after the files;
3. installs the mod's and the relay's packages, and runs `cmod publish .`, which:
   - runs `cmod check .` and releases nothing it fails, so the relay's tests need Miniflare from `relay/node_modules` there too;
   - builds the mod's release from the committed files `package.json` `files` lists, bundles its hooks, and validates it with `claude plugin validate --strict`;
   - runs `bun run build` in `cli/` for every machine `package.json`'s `os` and `cpu` allow, which compiles `anyhost-darwin-arm64`, `anyhost-darwin-x64`, `anyhost-linux-arm64`, and `anyhost-linux-x64` with `bun build --compile`;
   - writes `SHA256SUMS` for the release archive and the program;
   - commits `.claude-plugin/marketplace.json`, which names the release archive and its sha256, as a second `release v<version>` commit, tags that commit `v<version>`, creates the GitHub release with every file attached and the version's changelog section as its notes, then pushes the `release` branch and the release branch;
4. commits `marketplace.json` to `main` as `chore: main lists anyhost <version>`, where Claude Code reads which version is newest.

## See what a release would hold

```bash
cmod publish --dry-run .
```

On the release branch, the dry run builds the release into a temporary folder and prints what it would release. It changes no tracked file and pushes nothing.

## Check a release

```bash
gh release view --repo heyJordanParker/anyhost
cmod update anyhost
anyhost --version
```
