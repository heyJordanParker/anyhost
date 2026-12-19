# WHY

anyhost keeps every Claude Code and Codex session of every machine the Architect works on in Cloudflare R2, lists every session on every machine, and resumes a session on any machine from R2 alone, so no dead or busy machine holds his history. cmod-herdr-ui's Herdr pane draws it as his one inbox of agents on all his machines.

# Facts

## The parts

- The repository root is a cmod mod. `src/mod.ts` defines it: Claude Code's hooks, the setup Step, the `anyhost serve` service and the agent tools in `src/agents.ts`. `node_modules/@cmodjs/core/docs/` documents the installed cmod.
- `cli/` is the `anyhost` program, TypeScript on Bun. `anyhost serve`, a cmod service, alone owns state: `anyhost.db`, uploads, the relay socket and session terminals. Others reach it through `serve.sock`.
- `relay/` is a Cloudflare Worker with one Durable Object, the Pool, deployed into each person's Cloudflare account (`connect.ts`). It routes messages, keeps devices and claims in SQLite, and fronts R2. `relay/protocol.ts` is the wire contract, opened only by `cli/src/relay.ts`.
- Install sets the Herdr app's claude command to `cmod sessions start --attach`, and takes out the pane, layout and keys releases before 0.21.0 placed (`installHerdr` in `herdr.ts`).
- cmod runs every Claude Code session in a herdr-core (`hc`) terminal of its own. A session's tab is another herdr-core terminal, labelled `anyhost.session=<id>`, that runs `cmod sessions attach <id>` while the session runs.

## Commands

- CI runs these on Linux, as devbox runs:
  - `bun run --cwd cli check` type-checks the program.
  - `bun run --cwd relay check` type-checks the Worker against Cloudflare's types.
  - `bun run --cwd cli test` runs `cli/tests/`, each file in its own worker, slowest first per `cli/tests/timings.json`.
  - `cmod check .` type-checks, lints with oxlint and runs the mod's and the relay's tests.
- `bun run --cwd cli check` and `bun run --cwd cli test` first build `relay/dist/relay.js`, which the program embeds. The program's tests need `bun install --cwd relay` for Miniflare.
- `main` is the development branch and `release` the production branch, which only `cmod publish` in CI moves. A builder rebases on `main`, pushes `land/<thread id>`, and once its CI run is green pushes that commit to `main`, because `main`'s ruleset refuses a commit without green `mod` and `program` checks. Only a deploy key bypasses it: the release job checks out with the write key in `RELEASE_DEPLOY_KEY`, so `cmod publish` pushes its marketplace commit, since GitHub lets no app bypass a ruleset on a personal account.
- A release raises only `.claude-plugin/plugin.json`'s `version`. A push to `main` publishes `v<version>` once CI passes. `docs/releasing.md` holds the steps.

## Code

- The oxlint plugin `lint/anyhost.js` enforces the house rules: no comments and `env` on every `Bun.spawn` in `cli/src`.
- `anyhost.db` changes shape only by a new step in `MIGRATIONS` (`capture.ts`).
- `ownerOf` in `transcript.ts` defines which files belong to a session. Nothing in a temp folder does.

## The models the Architecture copies

- Sessions follow Chrome's discarded tabs: a release ends the session's process and keeps its tab. cmod's release policy alone decides when a process ends: anyhost writes none, and clears one an earlier anyhost wrote (`clearReleasePolicies` in `serve.ts`). A session with no process lists idle until anyhost's settings put it to sleep (`asleepAt` in `shared.ts`). A released session's attach tab shows cmod's Released view, and Enter, a message or an open runs it there again. anyhost closes the tab only once the session is archived, deleted or held by another machine (`closeEndedTabs`).
- The list and its states follow T3 Code's sidebar (`Sidebar.logic.ts`). A project is cmod's repository (`placedIn`). `stateOf` in `shared.ts` computes every state on read from timestamps.
- A session's files live in R2 as a journal of zstd frames, as WarpStream stores a log: a pass puts one `batches/<device>/` object, the Pool indexes it (`writeBatches`), a seal writes `journals/<session>/`. Large files go up as `chunks/<session>/<sha256>`, deleted a day after a rewrite finds them unnamed (`sweepChunks`). `cmod/Repository` keeps cmod's files under `repositories/`, large ones as R2 multipart uploads. Journals seal and compact as Kafka compacts a log (`rewriteJournal` in `capture.ts`). A restore fetches only the chunks of each file's last bytes, and places `summarized.jsonl` after the session opens (`restore`).
- cmod's Board lives in its store as files. anyhost journals `board/` as this machine's history `cmod-board@<device>` (`boardData` in `device.ts`), and `sessions/<session>/` in that session's journal, so a move carries them. While the relay is unreachable, `cmod/Sessions` `session` refuses with an error other than `NotHeld`, as an unrenewed Kubernetes Lease, so Board schedules wait. For a machine that is off, anyhost answers `cmod/Board` reads from a copy in `boards/<device>` (`placeBoard` in `resume.ts`).
- A copy of a session another machine holds ends once its turn ends, as Dropbox's conflicted copy: a turn the Pool refused becomes a fork titled `<title> (conflicted copy from <machine>)` (`keepConflictedCopy` in `resume.ts`).
- Placement is Kubernetes' desired state. The Pool's claims row holds the holder (`device`), the machine the session should run on (`wanted`), a start's `spec` and the last `error`, and each program reconciles every session against it (`placeSession` in `move.ts`). Only the holder writes a journal: the Pool refuses a frame whose `holder` is another machine with 409.
- Marks, pins, tag names, rules, project names and preferences live in `shared.json` in R2. Every change is an intent applied to the newest copy with an etag (`updateObject` in `shared.ts`), as Kubernetes' Server-Side Apply. A mark holds until the person prompts the session or it waits for them. Only Restore clears Deleted.
- A session's parent is the one cmod records in its transcript, or names while it runs (`recordParent`), as Kubernetes' `ownerReferences`. The list follows each parent up to the agent at the top, and a fork you make, which has no parent, lists under its source's parent (`parentsOf` in `sessions.ts`). A session with no parent in a temp folder stays off the list. A start on another machine runs `cmod sessions start --parent` there (`startIn` in `move.ts`). cmod hands an ended session's mail to anyhost's `cmod/Sessions` `send`, which hands it to cmod on the holder (`mail` in `MoveHere`).
- The sidebar copies T3 Code's shell: serve streams open and newest settled sessions to cmod-herdr-ui's pane over a WebSocket (`serveShell`), each patch once the pane is ready. Changes go through `anyhost.outbox`.
- `anyhost/KeyValue` follows iCloud's key-value store: a write lands in `anyhost.db`'s `key_values` first, then in `state/<store>.json` with an etag, and the later write of a key wins (`keyvalue.ts`).
- Undo follows Gmail's Undo Send: an action with an undo toast waits in `anyhost.outbox` until the toast hides, and undo drops it (`undoHeld`).
- `relocate` rewrites the writer's paths into this machine's, so a moved session reads as local.

## The limits the code is shaped around

- Cloudflare's Free plan allows a day 100,000 Worker requests, then answers 429 (`isDailyLimit` in `relay.ts`), and 100,000 Pool requests, a WebSocket message counting 1/20, then fails each Pool call (`poolLimitOf`). So a machine sends cmod at most `CMOD_PER_SECOND`, lists follow pushed messages, re-reading every `RESYNC_MS`, and journal rewrites stop daily at `REWRITE_OPS_PER_DAY`.
- The Pool's SQLite allows 5,000,000 rows read a day free, so the `claims` op reads only the rows under a prefix.
- R2's free tier allows 1,000,000 Class A requests a month, so a machine puts one batch per `uploadEvery` (60 s).
- The Pool counts a socket alive only if heard within `LIVE_MS`, as Cloudflare lists a sleeping machine's half-open socket. An auto-answered ping never wakes the Pool, so its alarm sends `presence` for silent sockets.
- Bun 1.4.4's `fs.watch` on macOS freezes its thread when fseventsd hangs (Bun issue #43870), so each watch runs in its own process (`WATCHER` in `serve.ts`).
- macOS refuses a unix socket path over 104 bytes, so tests keep `XDG_STATE_HOME` short.
- Running sessions follow a Kubernetes informer (`runningReader` in `device.ts`): cmod's initial list on connect, then each `Change`'s own data, with no read. A decision lists anew (`here.running()`).
- `cmod()` kills a read unanswered in 30 s. A write or a wait passes `deadlineMs: Infinity`.
- workerd closes a hibernated socket that never sent a frame only on eviction (workerd issue #7566), so sockets ping as they open.
- anyhost changes the Herdr app's layout only with its commands. A closed pane's space goes to the pane before it.

## Tests

- `cli/tests/times.ts`, preloaded by `cli/bunfig.toml`, shortens the program's waits in tests through `ANYHOST_*_MS` variables, and `memoryRelay` hands the Pool `ANYHOST_LIVE_MS` as `LIVE_MS`.
- Tests take `test` from `cli/tests/test.ts` (`whenTestEnds` cleans up). Files in `concurrentTestGlob` (`cli/bunfig.toml`) run 4 at once, `test.serial` for one that changes process-wide state.
- Every process a test starts goes through `spawnForTest` and every folder comes from `temporaryFolder`, both in `cli/tests/program.ts`. A file fails when it leaves a process behind (`processesLeftBehind`).
- Tests run against `memoryRelay` in `cli/tests/memory.ts`, the real Worker and Pool in Miniflare, a fake herdr-core (`fakeHc`) and a stand-in cmod for its `sessions` commands (`cli/tests/standin.ts`). `connect.test.ts` stands in for Cloudflare with the bucket `anyhost-test`, never `anyhost`.
- A test changes a session's status with `runningOn`'s `status`, which also posts the hook the program reads cmod on.
- Bun 1.4.4's `mock.module` leaks into the other test files of a run, so no test uses it.
