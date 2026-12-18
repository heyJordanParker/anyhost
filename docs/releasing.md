# Releasing

`main` is the development branch and `release` the production branch. A push to `main` that raises the version releases it, and only that release moves `release`. The [CI workflow](../.github/workflows/ci.yml) tests the push on Linux, which the Mac you push from does not run, then runs `cmod publish`, which builds the `anyhost` program, attaches it to a GitHub release, and points the mod's marketplace at the new version. Claude Code then updates everyone who installed anyhost.

## Release a version

1. Raise `version` in `.claude-plugin/plugin.json`, in the release commit alone, which is pushed right away, as `npm version` and `cargo release` raise it. The relay refuses an anyhost older than the newest one a machine connected with, so a linked checkout that ran an unreleased version leaves the machine refused once it is unlinked. The `anyhost` program prints the same version, because it reads that file when it is built. On a machine whose anyhost is `cmod link`ed to this checkout, run `cmod setup .` right after: cmod's link watch installs the program at the new version, while its setup record stays at the old one until setup runs, and the relay refuses the older program anyhost last connected with (4426), so the service restarts in a loop until then.
2. Add a `## [<version>] - <date>` section to `CHANGELOG.md` with what changed for the people who use anyhost. `cmod publish` refuses a version without one.
3. Run, in this order, then commit:

   ```bash
   bun install
   bun install --cwd cli
   bun install --cwd relay
   bun run --cwd cli check
   bun run --cwd relay check
   bun test ./cli/tests
   cmod check .
   ```

   `bun run --cwd cli check` writes `relay/dist/relay.js`, the relay the program carries, which the program's tests need, and they run the relay with Miniflare from `relay/node_modules`. `cmod check .` runs the mod's and the relay's tests.
4. Land the commit through its own branch, named for its Board thread:

   ```bash
   git pull --rebase origin main
   git push origin HEAD:land/<thread id>
   ```

   CI runs every job on the land branch and releases nothing. Once that run is green, push the same commit to `main` and delete the land branch:

   ```bash
   git push origin origin/land/<thread id>:main
   git push origin --delete land/<thread id>
   ```

   A push to `main` that another landing beat is refused as non-fast-forward. Rebase on `main` and land again.

CI then:

1. runs, in parallel jobs, `bun run --cwd cli check`, `bun run --cwd relay check` and `cmod check .` on Linux, and the program's tests in 3 shards on Linux, four files at a time and four tests of each file `cli/bunfig.toml` lists at once, balanced by `cli/tests/timings.json`, after it starts the runner user's systemd, which runs each `hc run` in a scope;
2. cancels a run of the same branch that a newer push replaced, releases only once every job passed, and skips the release when the tag `v<version>` exists, so a push that keeps the version releases nothing;
3. installs the mod's and the relay's packages, and runs `cmod publish .`, which:
   - runs `cmod check .` and releases nothing it fails, so the relay's tests need Miniflare from `relay/node_modules` there too;
   - builds the mod's release from the committed files `package.json` `files` lists, bundles its hooks, and validates it with `claude plugin validate --strict`;
   - runs `bun run build` in `cli/` for every machine `package.json`'s `os` and `cpu` allow, which compiles `anyhost-darwin-arm64`, `anyhost-darwin-x64`, `anyhost-linux-arm64`, and `anyhost-linux-x64` with `bun build --compile`;
   - writes `SHA256SUMS` for the release archive and the program;
   - commits `.claude-plugin/marketplace.json`, which names the release archive and its sha256, as a second `release v<version>` commit, tags that commit `v<version>`, pushes it to `main` with the tag and the `release` branch, and creates the GitHub release with every file attached and the version's changelog section as its notes.

## Release from your Mac

With Bun, Claude Code, cmod, and `gh` logged in with push access:

```bash
cmod publish --dry-run .
```

The dry run builds the release into a temporary folder and prints what it would release. It changes no tracked file and pushes nothing. Then:

```bash
cmod publish .
```

## Check a release

```bash
gh release view --repo heyJordanParker/anyhost
cmod update anyhost
anyhost --version
```
