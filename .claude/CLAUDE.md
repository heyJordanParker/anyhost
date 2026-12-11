# WHY

anyhost keeps every Claude Code and Codex session of every machine the Architect works on in Cloudflare R2, lists every session on every machine, and resumes a session on any machine from R2 alone, so no dead or busy machine holds his history. Its Herdr pane is his one inbox of agents across all his machines.

# Facts

## The parts

- The repository root is a cmod mod. `src/mod.ts` defines it: Claude Code's hooks, the setup Step, the `anyhost serve` service and the agent tools in `src/agents.ts`. `node_modules/@cmodjs/core/docs/` documents the installed cmod.
- `cli/` is the `anyhost` program, TypeScript on Bun. `anyhost serve` runs once per machine as a cmod service and is the only process that owns state: `anyhost.db`, the uploads, the relay socket and every session terminal. The mod, commands and pane reach it through the socket `serve.sock`.
- `relay/` is a Cloudflare Worker with one Durable Object, the Pool, deployed into each person's own Cloudflare account (`connect.ts`). It routes messages between machines, keeps devices and claims in SQLite, and fronts the R2 bucket. `relay/protocol.ts` is the wire contract, and only `cli/src/relay.ts` opens the relay's socket and object routes.
- `herdr/anyhost/` is the Herdr app pane, gpui-kit JavaScript run in QuickJS: the inbox, projects, tab bar, Board and palette. Install copies it into the Herdr app's `mods/anyhost/` and sets its claude command to `cmod sessions start --attach`.
- cmod runs every Claude Code session in a herdr-core (`hc`) terminal of its own. A session's tab is another herdr-core terminal, labelled `anyhost.session=<id>`, that runs `cmod sessions attach <id>`.

## Commands

- CI runs these on Linux, as devbox runs:
  - `bun run --cwd cli check` type-checks the program.
  - `bun run --cwd relay check` type-checks the Worker against Cloudflare's types.
  - `bun run --cwd cli test` runs `cli/tests/`, each file in its own worker, slowest first per `cli/tests/timings.json`.
  - `cmod check .` type-checks, lints with oxlint and runs the mod's and the relay's tests.
- `bun run --cwd cli check` and `bun run --cwd cli test` first build `relay/dist/relay.js`, which the program embeds. The program's tests need `bun install --cwd relay` for Miniflare.
- `herdr-app check herdr/anyhost` loads the pane.
- In `cli/`, `bun test --timings tests/timings.json --update-timings ./tests` records each file's time, and `bun run coverage` line coverage.
- A release raises only `.claude-plugin/plugin.json`'s `version`. A push to `main` publishes `v<version>` once CI passes. `docs/releasing.md` holds the steps.

## Code

- The oxlint plugin `lint/anyhost.js` enforces the house rules: no comments, `env` on every `Bun.spawn` in `cli/src`, and in the pane the `UI` table's tokens and primitives and no action in a shared key.
- The pane has one design language: T3 Code's sidebar on the Herdr app's type scale, all in the `UI` table atop `herdr/anyhost/main.js`.
- `anyhost.db`'s shape changes only by a new step in `MIGRATIONS` in `capture.ts`.
- `ownerOf` in `transcript.ts` defines which files belong to a session. Nothing in a temp folder does.

## The models the Architecture copies

- Sessions follow Chrome's discarded tabs: cmod releases an idle session and reopens it in its tab on a key, an open or a message. anyhost tells cmod each running session's release policy (`setReleasePolicies` in `serve.ts`): a pinned one never, a snoozed, settled or archived one once no screen shows it (`LEFT_SCREEN_MS`), any other after 24 hours (`ANYHOST_STOP_MS`). Every 5 s it tells cmod which sessions a window shows. A session is asleep while it has a tab and cmod runs no process for it.
- The list and its states follow T3 Code's sidebar (`Sidebar.logic.ts`). A project is a remote (`checkoutOf`). `stateOf` in `shared.ts` computes every state on read from timestamps.
- A session's files live in R2 as a journal of zstd frames under `journals/<session>/`, as Litestream streams a database. Large files go up as `chunks/<session>/<sha256>`, deleted a day after a rewrite finds them unnamed (`sweepChunks`). `cmod/Repository` keeps cmod's files under `repositories/`, a file over `PART_BYTES` as one R2 multipart upload through the relay. Journals seal and compact as Kafka compacts a log (`rewriteJournal` in `capture.ts`).
- cmod's Board lives in its store as files. anyhost journals `board/` as this machine's own history `cmod-board@<device>` (`boardData` in `device.ts`), and `sessions/<session>/`, a session's threads and schedules, in that session's journal, so a move carries them (`ownerOf`). A program's `cmod/Sessions` `session` names the holder cmod fires a session's Board schedules on, and while the relay is unreachable it refuses with an error other than `NotHeld`, as a Kubernetes Lease goes unrenewed, so the schedules wait. For a machine that is off, anyhost answers `cmod/Board` reads from a copy of its `board/` and of the `sessions/<session>/` of each session it holds that the index marks `board`, placed in `boards/<device>` of the state folder from R2 once (`placeBoard` in `resume.ts`) and read with `cmod board --store`, which takes each query whole as `--cli-input-json`, and deletes that copy once the machine is back.
- A copy of a session another machine holds ends once its turn ends, as Dropbox's conflicted copy: a turn the Pool refused becomes a fork titled `<title> (conflicted copy from <machine>)` (`keepConflictedCopy` in `resume.ts`).
- Placement is Kubernetes' desired state. The Pool's claims row holds the holder (`device`), the machine the session should run on (`wanted`), a start's `spec` and the last `error`, and each program reconciles every session against it (`placeSession` in `move.ts`). Only the holder writes a journal: the Pool refuses a frame whose `holder` is another machine with 409.
- Marks, pins, tag names, rules, project names and preferences live in `shared.json` in R2. Every change is an intent applied to the newest copy with an etag (`updateObject` in `shared.ts`), as Kubernetes' Server-Side Apply. A mark holds until the person prompts the session or it waits for them. Only Restore clears Deleted.
- A session's parent is the one cmod records in its transcript when a task starts it, as Kubernetes' `ownerReferences`. The list follows each parent up to the agent at the top, and a fork you make, which has no parent, lists under its source's parent (`parentsOf` in `sessions.ts`). `start_agent` and `fork_agent` start a task through cmod on this machine, and a start or fork on another machine through anyhost, which starts it with `cmod sessions start --parent` (`startIn` in `move.ts`). cmod hands an ended session's mail to anyhost's `cmod/Sessions` `send`, which opens the session on the machine that holds it and hands the mail to cmod there (`mail` in `MoveHere`). Nothing types mail into a terminal.
- The pane's changes go through one queue, `anyhost.outbox`, as Replicache's pending mutations, and `anyhost list --wait <version>` answers the agents changed since, as a Kubernetes watch.
- Undo follows Gmail's Undo Send: an action with an undo toast waits in `anyhost.outbox` while the toast shows, and undo drops it unsent (`undoHeld`).
- `relocate` rewrites the writer's paths into this machine's, so a moved session reads as local.

## The limits the code is shaped around

- Cloudflare's Free plan allows 100,000 Worker requests a day, then answers 429 `error code: 1027` until 00:00 UTC (`isDailyLimit` in `relay.ts`). Journal rewrites stop for the day at `REWRITE_OPS_PER_DAY`.
- The Pool's SQLite allows 5,000,000 rows read a day free, so the `claims` op reads only the rows under a prefix.
- R2's free tier allows 1,000,000 Class A requests a month, so the option `uploadEvery` defaults to 5 seconds.
- The Pool counts a socket alive only while it heard from it within `LIVE_MS`, because Cloudflare keeps a sleeping machine's half-open socket listed.
- A ping answered by `setWebSocketAutoResponse` never wakes the Pool, so its alarm, every `LIVE_MS` while two or more machines connect, finds a silent socket and sends `presence`.
- Bun 1.4.4's `fs.watch` on macOS registers its FSEventStream on the calling thread, which freezes when fseventsd hangs (Bun issue #43870). So each watch runs in its own process (`WATCHER` in `serve.ts`).
- macOS refuses a unix socket path over 104 bytes, so tests keep `XDG_STATE_HOME` short.
- cmod's `sessions list --running` is the program's one source of the sessions that run here and their status, read only through `runningHere` in `device.ts`. A read takes about 0.4 s, so the list shows the last read, refreshed on each cmod `Change` event, hook and terminal change, and a decision reads fresh through `here.running()`.
- workerd delivers the Pool's close of a hibernated socket that never sent a frame only on eviction (workerd issue #7566), so sockets ping as they open and the relay's tests bind `LIVE_MS` to 3 s.
- The Herdr app cuts a render off after 50 ms and an event after 500 ms (`Budgets` in gpui-kit's `sandbox.rs`), with no `catch` or `finally`. So a render only draws a model built in a task (`computeModel`), the pane holds no flag across an `await`, and builds cards one step per `sync` (`building`).
- Herdr's shared state cuts object keys at a NUL, so pane keys carry none.
- anyhost changes the Herdr app's layout only with its commands. A closed pane's space goes to the pane before it.

## Tests

- `cli/tests/times.ts`, which `cli/bunfig.toml` preloads, shortens the program's waits for every test and every program a test starts, through `ANYHOST_*_MS` variables such as `ANYHOST_LIVE_MS`, which `memoryRelay` hands the Pool as `LIVE_MS`.
- Tests take `test` from `cli/tests/test.ts`, whose `whenTestEnds` cleans up each test. Files in `concurrentTestGlob` (`cli/bunfig.toml`) run 4 tests at once, `test.serial` for one that changes process-wide state. A file that times its own thread stays off it.
- Every process a test starts goes through `spawnForTest` and every folder comes from `temporaryFolder`, both in `cli/tests/program.ts`. A file fails when it leaves a process behind (`processesLeftBehind`).
- Tests run against `memoryRelay` in `cli/tests/memory.ts`, the real Worker and Pool in Miniflare, a fake herdr-core (`fakeHc`) and a stand-in cmod for its `sessions` commands (`CMOD_SESSIONS_PL` in `cli/tests/program.ts`), so no test reaches a real relay or herdr-core. `connect.test.ts` stands in for Cloudflare with the bucket `anyhost-test`, never `anyhost`.
- A test changes a session's status with `runningOn`'s `status`, which also posts the hook, because the program reads cmod again on a hook.
- Bun 1.4.4's `mock.module` leaks into the other test files of a run, so no test uses it.
- A look at the pane runs its own Herdr app: `env HERDR_APP_HOME=/tmp/<short> HC_SESSION=test-<name> XDG_STATE_HOME=/tmp/<short> HOME=/tmp/<short>/home herdr-app`, with the pane, the layout and a stand-in `<home>/.local/share/cmod/programs/anyhost`. `hc server stop` there ends its herdr-core.
