# anyhost serve keeps one session store, as a Kubernetes informer does

## Problem

anyhost serve costs CPU in two processes:

1. cmod serve, because anyhost reads `cmod/Sessions` `session` for every `status` and `running` Change (`refreshSession` in `serve.ts`).
   - cmod counted 1,187 of these reads from anyhost in 10 minutes, 12:30:28Z to 12:40:28Z. That is 68 to 181 a minute, the largest single caller (`/tmp/reply-composites/evidence-cpu/breakdown.txt`).
   - The reads exist because serve's program connection hears every Change with no payload. `programConnection.listen` in cmod sends `listeningOf(name, 'on', event, [], undefined)`, so no matcher, and cmod builds a payload only for a listener whose matcher names the part (cmod `core/docs/session.md`, the `Change` line).
2. cmod serve again, in bursts, because anyhost tells `Change { session, part: 'running' }` with no data for every session another machine holds, on every relay `presence` event (`relay.on('presence', ...)` in `serve.ts`, added in 0d7588d).
   - A presence event comes for each other machine at every welcome, so at every serve start and every relay reconnect, and whenever a link goes up or down. Most of them change no session: the machine was connected before and is connected after.
   - Mac Studio holds 23 sessions and devbox 27, so one reconnect tells about 50 Changes. Every Claude Code session's inbox mod then reads each of them back.
   - cmod measured it on 20.19.0: 5,731 `getSession` calls and 23.7 s of cmod CPU in the minute of serve's start at 13:21:03Z, and 2,761 calls and 9.9 s in the minute of the relay reconnects at 13:23:39Z and 13:24:05Z (`/tmp/reply-composites/evidence-cpu/w2/`).
3. anyhost serve itself, because each status Change rebuilds the whole agent list.
   - The path is `runningFound`, `runningChanged`, `releasePoliciesNow`, `setReleasePolicies`, `listedAgents`, `agentsOf`. It walks all 1,788 sessions to read the state and pin of the ~20 running ones.
   - The shell's publish also rebuilds the whole list, at most once a second (`publishChanges`, `LIST_EVERY_MS`).

## Measurements

The bench is [bench.test.ts](bench.test.ts) in this folder. To run it, copy it into `cli/tests/` and run `command bun test --timeout 1800000 cli/tests/bench.test.ts` from the repository root, with `BENCH_SESSIONS`, `BENCH_CHANGES`, `BENCH_SHELL=1`, `BENCH_PACE_MS`, `BENCH_WRITE_MS` and `BENCH_WARM_S` picking the run. [profile-inspector.ts](profile-inspector.ts) records a profile through `BENCH_INSPECT`. It runs serve from source against `memoryRelay` and the stand-in cmod, with 1,800 sessions, 20 of them running, and a shell subscriber that answers `ready` like the pane.

| Run | serve CPU |
|---|---|
| burst, 1,500 Changes | 11.1 ms a Change |
| burst, 5,000 Changes | 5.8 ms a Change |
| 300 sessions, 500 Changes | 2.0 ms a Change |
| live minute: 117 Changes and 96 transcript writes, after a 150 s warm-up (3 runs) | 4.0%, 3.2%, 3.8% of a core |
| idle minute after the warm-up | 0.1% |

A WebKit ScriptProfiler profile of the burst ([bench-burst-profile.json.gz](bench-burst-profile.json.gz), 6,715 samples) puts `agentsOf` under 49% of the samples.

A temporary counter showed that 500 Changes made 250 `agentsOf` calls, all from `setReleasePolicies`. The `isReleasing` guard drops about half of them.

On the MacBook, serve (0.19.18, pid 73119) used 10.0%, 8.9%, 9.7%, 9.6% and 8.6% of a core in five minutes from 12:48Z. Live traffic was 115.6 status Changes and 96 transcript writes a minute.

The bench reproduces 3.2 to 4.0% of that 8.6 to 10%.

### The live profile

0.19.20 serves `GET /debug/profile?seconds=<n>`, JavaScriptCore's sampling profiler on the running program, as Go's pprof serves a server. A 120 s profile on this Mac, from 13:34Z on 0.19.20 ([live-profile.json](live-profile.json)), holds 8,719 samples at 1 ms. That is 7.3% of a core of JavaScript. The rest of serve's 8.6 to 10% is the garbage collector and Bun's own threads. [map-profile.ts](map-profile.ts) maps the program's minified frames to source lines through a source map of the same build ([live-profile-mapped.txt](live-profile-mapped.txt)).

| Cause | Input that drives it | Samples | Share of JS |
|---|---|---|---|
| `agentsOf` rebuilds every session (`sessions.ts` 151 to 221: `stateOf`, family, rules, `ownIndex` and `listSessions` reading the whole index) | each status Change (release policies) and each shell publish, at most once a second | about 2,300 | 26% |
| code capture spawns git and hashes patches (`code.ts`: `run`, `git`, `patchesOf`, `sha256`) | agents editing code in the repositories of running sessions | about 1,700 | 20% |
| the backup pass's `changedFiles` query scans every file of every journal (`capture.ts` 1396 to 1400) | the backup loop, once a minute: 146,284 `files` rows, with no index on `mtime` | about 680 | 8% |
| reading child processes' output streams (`pull`, `onReadableStreamToBytesFulfilled`) | git and cmod child processes | about 550 | 6% |
| `listingOf` hashes every agent's JSON (`sessions.ts` 101) | each list build, to find what changed | about 250 | 3% |
| `claims.ts` 108 query | relay claim reads | about 80 | 1% |

The relay peers, the pane's `/shown` posts and the 75 herdr-core events a minute (66 of them `status`) cost little themselves. They reach the CPU through the list rebuilds they trigger.

## Precedent

The design follows the Kubernetes informer, whole. It LISTs once at start into one shared store, then applies each WATCH event to the one object the event names. Every controller reads the store and never lists again. A relist happens only when the watch says it missed events.

| Kubernetes | anyhost |
|---|---|
| API server | cmod's `cmod/Sessions`, R2 marks in `shared.json`, the capture index |
| LIST at start | the listener's `initial` Changes, then `onSynced`, and `agentsOf` once at start |
| WATCH event with its object | a `cmod/Sessions` `Change` with its payload, a capture index row change, a `shared.json` change |
| shared informer store | one `Map<session, Agent>` in serve |
| controllers reading the store | `setReleasePolicies`, the shell publish, `/agents` |
| relist when the watch breaks | `onMissed`, then cmod's initial Changes again |

## Design

1. **Change payloads, no reads.** serve will listen to `cmod/Sessions` `Change` with a part matcher for `status`, `running`, `indexed` and `release`, as the next section sets out, and apply each payload to the session's `runningNow` entry:
   - `status` replaces `process`, `waitingFor`, `contextPercent`, `lastTurn` and `openCall`.
   - `running` and `indexed` replace the session's `data`, which holds `device`, `parent` and `release`.
   - `release` replaces `release`.
   `refreshSession` and its `session` read go away. A Change with no payload, from an older `cmod serve`, still means one `session` read, as cmod's docs specify.
2. **One session store.** serve will keep `agents: Map<string, Agent>`, built by `agentsOf` once at start. Each event patches only the sessions it names, and rebuilds only their family's `isFamilyBusy`:
   - a cmod Change: that session
   - a capture index change: the sessions whose rows changed, which `index_changed` will record by id
   - a `shared.json` change: the sessions whose marks differ from the store's copy
   - a `/shown` post: the sessions whose shown time changed
   - a relay `listed` message: the sessions in that message
3. **Readers read the store.** `setReleasePolicies` reads the ~20 running entries. The shell publish sends the entries patched since its last publish, and `/agents` answers the store.
4. **The backup pass reads only recent files.** `capture.ts` `MIGRATIONS` will add an index on `files (mtime)`, so the per-minute `changedFiles` reads the rows written since the last pass, not all 146,284. The full sweep every `SWEEP_ALL_MS` stays as it is.
5. **The listing hash goes.** The store knows which sessions each event patched, so `listingOf`'s JSON hash of every agent is not needed to find them.
6. **The full rebuilds that stay, and why.** A change to a whole-list input still rebuilds: `settleAfterDays`, `rules`, a machine joining or leaving, and a relist. Each one changes how every session is placed, and each comes from a person's setting or a machine, a few times a day at most.

## No event lost, with cmod's listen as both LIST and WATCH

cmod's accepted listen API is `listen(name, event, listener, { matcher, initial, onMissed, onSynced })`. cmod releases the matcher in 20.19.1 at about 16:45Z, and `initial`, `onMissed` and `onSynced` after it. The build waits on that second release.

It is a Kubernetes reflector in one call, so serve will run no separate LIST for running sessions:

1. serve calls `listen('cmod/Sessions', 'Change', apply, { matcher: { part: ['status', 'running', 'indexed', 'release'] }, initial: true, onMissed: forget, onSynced: synced })` once, at connect.
2. **initial** is the LIST. cmod tells this listener alone one Change carrying `data` for each session, then calls `onSynced`. `apply` fills the store from them. Until `onSynced`, serve keeps its last store and runs no release policy, as a controller waits for `HasSynced`.
3. **WATCH.** Every later Change patches the one session it names. A `status` payload replaces its five fields. A `running`, `indexed` or `release` payload replaces the session's data.
4. **onMissed** is the `410 Gone`. cmod calls it after a cmod serve restart or a buffer overflow, then sends the initial Changes again, with no partial replay. `forget` marks the store unsynced, and the next `onSynced` replaces it whole. No event can fall between a LIST and its WATCH, because cmod orders the initial Changes and the later ones on one stream for this listener.
5. The backup loop's list once a minute (`refreshRunning`) goes. Its only job was to heal a silent drop, and onMissed now says when one happened.
6. The P1 parent column takes the same stream: `indexed` and `running` data carry `parent`. Its 365-day LIST at connect becomes the initial Changes too.

Why this is needed, proved from cmod's code today:

- On a reconnect, `connect()` resends each listener with `after: cursor` (`interfaceListeners.send` in cmod `core/src/runtime/interfaces.ts`).
- cmod then replays the kept events whose cursor is newer (`replay`, `keptEvents = 500`) and says nothing about older ones.
- A restarted cmod serve numbers its cursors from the start again, so an `after` from before the restart replays nothing, silently.
- serve's `connect().then` callback runs once per program start, not once per reconnect, so serve does not list again either.

## What anyhost tells cmod instead of presence Changes

A Kubernetes watch event carries its object, and an object that did not change makes no event. serve will follow both rules for the sessions other machines hold:

1. serve keeps each machine's last known `connected`. A `presence` event that does not flip it tells nothing.
2. When it flips, serve tells `Change { session, part: 'running', data }` for that machine's held sessions, with `data` being the session as serve's own `cmod/Sessions` `session` answers it. A listener then reads nothing back.

## What cmod must provide

- serve, a program, must be able to listen to a `cmod/Sessions` `Change` for named parts, so it receives the payloads cmod already builds for session code.
- `release` must reach a listener without a read. cmod 20.19.0 has the `release` part.
- `initial`, `onMissed` and `onSynced` on the program listener, in the cmod release after 20.19.1.
- A provider's own `tell` of a `Change` must pass its `data` through to listeners, so anyhost's Changes for other machines' sessions need no read.

## Bars, red today

| Bar | Today | After |
|---|---|---|
| cmod `session` reads from anyhost on the MacBook, 10 minutes | 1,187 | 0 |
| cmod `getSession` calls caused by one relay reconnect | about 50 Changes, each read back by every session (2,761 calls in that minute) | 0 Changes when no machine's `connected` flipped |
| bench: CPU per status Change at 1,800 sessions | 5.8 to 11.1 ms | under 1 ms |
| bench: serve CPU over a live minute, 1,800 sessions, 116 Changes, 96 writes, shell connected | 3.2 to 4.0% | under 1% |
| The MacBook: serve CPU, five one-minute samples | 8.6 to 10.0% | under 6.5% |
| The MacBook: `changedFiles` rows read per backup pass | 146,284 | the rows written since the last pass |

Code capture, 20% of the JavaScript, stays outside this design. It is real work: it follows the agents' edits. Its cost per capture, a git process per step and a SHA-256 of each patch on the main thread, needs its own profile and design. The under-6.5% bar is the arithmetic of this design alone. The store, the index and the listing hash remove about 37% of the 7.3% of JavaScript, 2.7% of a core, from the 8.6 to 10% today. Code capture's 20% is the next cut after that.

Red tests:

- `cli/tests/running.test.ts`: 20 status Changes with payloads make 0 `session` reads.
- `cli/tests/running.test.ts`: a relay reconnect, with every other machine still connected, tells 0 `running` Changes. A machine going offline tells one per held session, each with `data`.
- `cli/tests/running.test.ts`: after `onMissed`, the store follows the initial Changes, and a session gone from them leaves the store.
