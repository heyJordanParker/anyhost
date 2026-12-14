# The session store

anyhost serve rebuilds the whole session list from scratch for every reader: the pane's list, cmod's `cmod/Sessions` reads, the release policies, archive and purge decisions. A 120 s profile of 0.19.22 ([live-profile-0.19.22.json](live-profile-0.19.22.json)) puts over half of serve's JavaScript there:

| Cause | Samples of 6,718 |
|---|---|
| agentsOf's map over every session, `stateOf` 690 and `familyOf` 317 inside it (`sessions.ts` 176) | 2,015 |
| `ownIndex`: all 2,259 `sessions` rows, a `localeCompare` sort, an `existsSync` for each of 897 never-kept sessions (`capture.ts` 2186 to 2190, 2280) | 829 |
| `listingOf` hashes every Agent's JSON to find what changed (`sessions.ts` 101) | 382 |
| `listSessions` merges every machine's index (`sessions.ts` 50) | 299 |
| the listed filter (`sessions.ts` 160) | 287 |

`index_changed` already caches the built rows until a row changes (be99bb8, a materialized view). But a running session writes its row every few seconds, so the cache rebuilds all rows on almost every read.

## Precedent: the Kubernetes informer and indexer

The store copies client-go's shared informer: <https://pkg.go.dev/k8s.io/client-go/tools/cache>. Its reflector LISTs once, then WATCHes deltas keyed by object. Its indexer holds one object per key, and its handlers reconcile only the keys a delta names. It resyncs every key on a timer. A watch whose resourceVersion is older than the server keeps answers 410 Gone, and the reflector LISTs again.

```text
client-go                          anyhost
├── Reflector LIST               -> full read of `sessions` and transcript rows into the store
├── WATCH, deltas by key         -> `index_changes (session, changed)`, written by triggers
├── resourceVersion              -> `index_changed.changed`, the counter the triggers already move
├── 410 Gone                     -> cursor below `index_pruned.below`: full read
├── Indexer (ThreadSafeStore)    -> one IndexedSession and one Agent per session id
├── index by owner               -> children by parent, from `parentsOf`
├── EnqueueRequestForOwner       -> a session's change rebuilds its ancestors' Agents
├── RequeueAfter                 -> a session's Agent rebuilds once now passes its `changesAt`
├── resync period                -> full rebuild every RESYNC_MS (5 min)
└── handler's changed keys       -> the ids the store rebuilt, which `/agents?after=` sends
```

Departures, each with its reason:

- The watch is a table keyed by session, one row per session holding its last change, not an event log. Only a session's latest state matters to the list, so the table compacts by key and never grows with writes.
- No work queue and no workers. The store reconciles the named keys when a reader asks for the list. serve is one thread, and every reader already runs there.
- Another machine's index is one R2 object, so its delta is the whole object. When a machine's index read changes, the store compares that machine's entries one by one and enqueues the ids that differ. That happens on a pushed index change, not on a status change.
- The shared list (marks, pins, rules, names) is one object every Agent reads. A shared change enqueues every key, as an informer handler watching a ConfigMap every object depends on. Shared changes come from a person's action, a few times an hour.

## The watch: `index_changes`

`makeTables` adds, as it added `index_changed` in be99bb8:

```sql
create table if not exists index_changes (session text primary key, changed integer not null)
create table if not exists index_pruned (below integer not null)
```

Beside each trigger in `INDEX_CHANGES`, a second trigger upserts the session it touched (`new.id`, `old.id`, `new.session` or `old.session`) with the current `changed`. SQLite does not order two triggers on one event, so a reader reads `changed >= cursor`, which re-reads at most the rows of its own read, and misses none.

GAP LU, who deletes its rows and when:

- A session's row is replaced, never added again, so the table holds at most one row per session id the database ever held. Today that is 2,259 rows plus the ids of purged sessions.
- The full read deletes the rows of sessions that are in neither `sessions` nor `files`, and only rows with `changed` below the counter it read. In the same transaction it sets `index_pruned.below` to that counter.
- A reader whose cursor is below `index_pruned.below` may have missed a deletion, so it does a full read, as a reflector LISTs on 410 Gone.
- After serve restarts, the store is empty and has no cursor, so its first read is a full read. A second process on the same database, such as a test's own Capture, has its own cursor and follows the same rule.

## The store

`ownIndex` keeps its built entries in a Map by id and its cursor. A read:

1. If it has no cursor, or the cursor is below `index_pruned.below`, or RESYNC_MS passed since its last full read: a full read, as today. It sets the cursor and prunes.
2. Otherwise it reads `select session from index_changes where changed >= cursor`. It re-reads only those `sessions` rows, their board files and their transcript rows, and replaces their entries. Every other entry keeps its object.
3. A never-kept session's `existsSync` runs when its rows change and at each full read, not on every read. A never-kept transcript deleted outside the watcher shows as deleted within RESYNC_MS, not at once.
4. The order is `lastActivity` compared as strings, not `localeCompare`. They are ISO times.

`agentsOf` becomes a store of Agents with the same signature. For each session it keeps the Agent and the inputs it was built from: the IndexedSession object, its status and since, its terminal and runner, its shown time, the shared list object, and its parent. A read rebuilds:

- every session whose input differs by identity or value,
- the ancestors of each rebuilt session, because `turnStartedAt`, `askedAt` and `isFamilyBusy` read the family,
- every session whose `changesAt` is now past,
- every session, when the shared list object or the devices changed, or at resync.

Every other session keeps the Agent object it had. The store returns the agents, the ids it rebuilt and the ids it removed. `listNow` sends `changesSince` from those ids, so `listingOf`, `isSameListing` and the `rest` hash go. The `listings` map keeps, per version, the ids that changed after it, which is what `/agents?after=<version>` diffs.

## GAP LV: the result against the bar

The bar: JavaScript at or under 4.6% of a core in a 120 s `/debug/profile`, started at least 5 minutes after serve restarts, and serve's total CPU over the same window, both measured as the 0.19.22 profile was.

Expected from the 0.19.22 profile:

| Cause | Now | After |
|---|---|---|
| per-session map | 2,015 | the Agents of the 1 to 3 sessions a status change touches, plus a compare per session: about 200 |
| ownIndex | 829 | the changed rows: about 50 |
| listingOf | 382 | 0 |
| listSessions and the filter | 586 | rebuilt only when an index or holder object changes: about 100 |
| everything else | 2,906 | 2,906 |
| total | 6,718 (5.6%) | about 3,350 (2.8%) |

Serve's total CPU over the window would fall from 10.2% by the same 2.8% of a core, to about 7.4%. The garbage collector's share also falls, since the store stops allocating 2,259 Agents per read.

If the store does not reach 4.6%, the next causes in the same profile:

- code capture's git processes and SHA-256 of patches: 290 here and 1,700 in the 0.19.20 profile, so it depends on how many agents edit code
- `stringify` and `parse` outside the list: 407 and 173 self
- `__scanSync` from `transcript.ts` 429: 141

## Red tests

- `capture.test.ts`: "a list after one session's write reads only that session's row". Red today: the read rebuilds every row.
- `capture.test.ts`: "a list after the program starts again, or after another process pruned past its cursor, reads every row once and misses no change". It writes changes through a second Capture while the first is closed, and prunes through the second while the first holds an old cursor.
- `sessions.test.ts`: "a list after one session's status changes rebuilds only that session and its family, and every other session keeps the Agent it had".
- The `/agents?after=` tests stay green, as the proof that `changesSince` stays right without the hash.
