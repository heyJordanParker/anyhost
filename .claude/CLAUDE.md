# WHY

anyhost keeps every Claude Code session of every machine the Architect works on in Cloudflare R2, lists every session on every machine, and resumes a session on any machine from R2 alone, so no dead or busy machine holds his history. cmod-herdr-ui's Herdr pane draws it as his one inbox of agents on all his machines.

@../Module.md
@../Capabilities.md
@../UX.md
@../Precedent.md

# Facts

## The parts

- The repository root is a cmod mod: Claude Code's hooks, the setup Step, the `anyhost serve` service and the agent tools. `node_modules/@cmodjs/core/docs/` documents the installed cmod.
- `cli/` is the `anyhost` program, TypeScript on Bun. `anyhost serve`, a cmod service, owns state: `anyhost.db`, uploads, the relay socket and session terminals. Others reach it through `serve.sock`, and a few commands of `cli/src/main.ts`, such as `resume`, open `anyhost.db` and a relay socket of their own through `connected()`.
- `relay/` is a Cloudflare Worker with one Durable Object, the Pool, deployed into each person's own Cloudflare account. It routes messages, keeps devices and claims in SQLite, and fronts R2. `relay/protocol.ts` is the wire contract. `cli/src/relay.ts` speaks its socket, and `connect.ts` and `doctor.ts` call its health and join addresses.
- Install sets the Herdr app's claude command to `cmod sessions start --attach`.
- cmod runs every Claude Code session in a herdr-core terminal of its own. A session's tab is another herdr-core terminal, labelled `anyhost.session=<id>`, that runs `cmod sessions attach <id>` while the session runs.
- anyhost changes the Herdr app's layout only with its commands. A closed pane's space goes to the pane before it.

## Commands

- The program's tests need `relay/dist/relay.js`, which `bun run --cwd cli check` builds, and `bun install --cwd relay` for Miniflare.
- `main` is the development branch and `release` the production branch, which only `cmod publish` in CI moves. `main`'s ruleset refuses a commit without green `mod` and `program` checks, so a thread is built on a branch named after it, which CI runs, and `main` takes that branch once the run is green and the thread is accepted. After a rebase, CI runs again first. The release job alone bypasses the ruleset, with the deploy key `RELEASE_DEPLOY_KEY`, because GitHub lets no app bypass a ruleset on a personal account.
- A version is released by pushing `release-<version>`, which is `main` whole, as `docs/releasing.md` says. A push to `main` releases nothing.
- Unreleased repository code never runs against the live relay: a version it does not know locks the installed anyhost out.

### Run the checks of the part you changed, then push the thread's branch
CI on the thread's branch is the gate. It runs every check and every test once on Linux, as devbox runs, so none of them runs whole on a Mac.
- `cli/`: `bun run --cwd cli check` type-checks the program, and `bun cli/timed.ts bun test --cwd cli ./tests/<name>.test.ts` runs one test file. Run the files that cover the change.
- `relay/`: `bun run --cwd relay check` type-checks the Worker against Cloudflare's types, and `bun cli/timed.ts bun test ./relay/relay.test.ts` runs its tests.
- `src/`, `hooks/`, `setup/`, `types/` and `tests/`: `bun cli/timed.ts bun test ./tests/mod.test.ts` runs the mod's tests. CI's `cmod check .` also type-checks and lints them.

### Validate a release, then let it go out
anyhost's one User is the Architect, and a release reaches every machine he works on at once, so a bug fix goes out as soon as this round passes:
- On the release branch, `cmod publish --dry-run .` builds the release and prints what it holds.
- `gh workflow run ci.yml --ref release-<version>` starts the run that tests every part on Linux and publishes only once all of them passed.
- Once it published, `cmod update anyhost`, then `anyhost --version` and `anyhost doctor`, on this Mac, on `mac-studio` and on `devbox`, show the new version and a check beside each part. A part without one is a fault of the release, filed with /triage.

## Code

- A new table, index or trigger of `anyhost.db` goes in `makeTables`, and a change to one that exists is a new step in `MIGRATIONS`.
- No file in a temp folder belongs to a session, and a session with no parent in a temp folder stays off the list.
- All file watches run together in one process apart from `anyhost serve`, as `docs/architecture/decisions/0002-file-watches-run-in-their-own-process.md` says.
- Each relay socket pings as it opens, as `docs/architecture/decisions/0003-relay-sockets-ping-as-they-open.md` says.

## The limits the code is shaped around

- Cloudflare's Free plan allows 100,000 Worker requests a day, then answers 429, and 100,000 Pool requests, a WebSocket message counting 1/20, then fails each Pool call. So a machine sends at most 2 of cmod's messages a second through the relay after a burst of 6,000, lists follow pushed messages with a slow re-read, and journal rewrites stop at a daily budget.
- The Pool's SQLite allows 5,000,000 rows read a day free, so a claims read reads only the rows under a prefix.
- R2's free tier allows 10 GB and 1,000,000 Class A requests a month, so a machine puts one batch a minute, as `docs/architecture/decisions/0001-r2-backup-interval.md` says.
- The Pool counts a socket alive only if heard recently, because Cloudflare lists a sleeping machine's half-open socket. An auto-answered ping never wakes the Pool, so its alarm sends `presence` for silent sockets.
- `cmod()` kills a read unanswered in 30 s. A write or a wait passes `deadlineMs: Infinity`.
- macOS refuses a unix socket path over 104 bytes, so tests keep `XDG_STATE_HOME` short.

## Tests

- Tests run against `memoryRelay`, the real Worker and Pool in Miniflare, a fake herdr-core and a stand-in cmod for its `sessions` commands. `connect.test.ts` stands in for Cloudflare and never reaches the real one.
- Tests take `test` from `cli/tests/test.ts`, start every process that outlives a call through `spawnForTest` and take every folder from `temporaryFolder`.
- `cli/tests/run-folder.ts`, which both `bunfig.toml` files preload, gives each run one folder as `TMPDIR` and deletes it at the end. The next run stops the programs of a run that was stopped, and deletes its folder. macOS's `mktemp` ignores `TMPDIR`, so no test runs it without a path.
- `cli/tests/times.ts` shortens the program's waits through `ANYHOST_*_MS` variables. The tests of a file in `concurrentTestGlob` run at once, 4 at a time under `bun run --cwd cli test`, and `test.serial` runs one that changes process-wide state.
- A test changes a session's status with `runningOn`'s `status`, which also posts the hook the program reads cmod on.
- Prove an order or a wait in a test by an event, never by the clock, as `docs/architecture/decisions/0008-tests-never-judge-by-the-clock.md` says.
- A test run ends with its work and its waits, as `docs/architecture/decisions/0009-tests-report-work-and-waits.md` says. `ANYHOST_TEST_LIMIT_MS=120000` gives a test that its limit stopped its second run, alone and by hand. CI runs no failed test again.
- No test uses `mock.module`, as `docs/architecture/decisions/0004-tests-never-mock-modules.md` says.
