# Pins, archives, and settings copy straight between machines

## Problem
Jordan pins, archives, settles, snoozes, tags, and names things all day on three machines, and expects each machine to show it. Each one rewrites a file in Cloudflare R2, `shared.json`, so it stops when Cloudflare refuses the relay, as it did for most of 12-20. cmod's Workspace archives a closed pane's session, so a pane can't close then either.

`cli/src/shared.ts` rewrites all 121,694 bytes each time. `cli/src/keyvalue.ts` does the same for cmod-web-ui's drafts, picks, and sidebar in `state/`.

Source: Jordan approved docs/plans/systems/anyhost.md on cmod's main, #th_fxw7zpeo2in4-il5. It moves these into `mod:anyhost` and deletes both kinds of file. `cmod/Archive` is agreed in #th_hf2ir2pfckqn-34ttpj.

## anyhost

### Capabilities
anyhost has no Capabilities.md, so the build adds it.
```diff
+ - A person can list, read, message, sleep, and restart every session of all their machines.
+ - A person can start, continue, move, or fork a session on any of their machines.
+ - A person can add and remove a machine.
+ - A person can restore a session whose machine is gone.
+ - A person can put tags on a session.
```
Those stay as they are. A session's own tags are in its cmod metadata. These hold today only while Cloudflare answers, and will hold without it:
```diff
+ - A person can pin, archive, settle, snooze, stage, and delete a session for all their machines.
+ - A person can define tags, stages, and list rules for all their machines.
+ - A person can name and order projects, and set preferences, for all their machines.
+ - A mod author can keep small values that every machine of the person has.
```
New, for the Workspace:
```diff
+ - A mod author can archive a session, and hear when one is archived.
```

### Precedent
CouchDB, which Sync copies already. An application keeps one document per thing and merges conflicting revisions itself, as cmod's Workspace does.

Precedent.md loses its lines on `shared.json` and iCloud's key-value store, and gains:
```diff
+ Marks, pins, tag names, rules, project names, preferences and `anyhost/KeyValue` are
+ documents of the replicated database `mod:anyhost`. Changes made apart merge
+ value by value, and the later one wins.
```
Deviation: each value carries the time it was set <- a pin on one machine and an archive of the same session on another both count.

### API changes
The build adds Module.md with today's Public API, and this work adds one line. `anyhost/KeyValue` keeps its methods and its event.
```diff
+ - `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
```

### Depends on
- cmod 33.6.0 or later: `cmod/Database` with `style: 'all_docs'`, and `cmod/Archive`'s types. plugin.json asks for `>=29.0.0` today.
- The relay, only for a purge, which deletes from R2.

## Overlaps
- `shared.ts` and `keyvalue.ts` both copy small values between machines. `documents.ts` owns that now.
- Archiving a closed pane's session: the Workspace owns it. anyhost's `archiveQuits` and `archiveClosed` go in their own thread once Herdr draws the Workspace (#th_37kyfauy3a2k), because today's Herdr closes panes without it.

## UX changes
none

## Architecture
1. **One Precedent?** Yes, CouchDB, with the one deviation above.
2. **Does it hold for the whole Module after this?** Yes, for all that Sync carries.
3. **From first principles?** Store each value a person sets, and its time, once per thing. Work out the rest, such as a session's state.
4. **Does today's Architecture support it?** Sync already copies `board` this way, but only each winning revision, so a third machine never gets the losing one. This work fixes that.

### The documents
Every body is a map of named values, `{ "<name>": { "value": ..., "at": "<ISO time>" } }`.
- `session/<id>`: `archived`, `settled`, `snoozed`, `deleted`, `purgeAsked`, `purged`, `pinned`, `visited`, `stage`
- `project/<key>`: `name`, `worktrees`
- `order`: `projects`, `pins`
- `lists`: `stages`, `rules`
- `tags`: one per tag id
- `settings`: `settleAfterDays`, `purgeAfterDays`, `lastMachine`
- `machines`: each machine's ssh name, by device id
- `preferences`, and `preference/<key>` for a preference that is a map, with one value per entry
- `state/<store>/<key>`: `value`, for `anyhost/KeyValue`

### Reading and writing them
- `documents.ts` keeps every document in memory. It reads all `changes` when serve starts, before it lists a session, then the new ones on each `Change` and after a reconnect.
- `shared.ts` builds the same `Shared` value from them, so `stateOf`, the rules, and the sidebar stay as they are.
- A write is one `put` of one document on top of the revision it read. A settle that also unpins is one `put`. On `ConflictError` it reads and applies again. In a store of 1,100 documents on this Mac, a `put` took 0.34 ms at the median and the read at start 171 ms.
- `at` is now, or 1 ms after the value it replaces when that is later.
- A cleared value is stored as `null` with its time. No document is deleted, because CouchDB lets a live revision win over a deleted one, which would undo a clear.
- **Conflicts:** a document with several leaves reads as their merge: for each name the later `at` wins, and equal times take the larger JSON text, so every machine answers the same. Seeing a conflict writes nothing. A person's next write stores the merge and ends the losing leaves, as the Workspace's `drop` does.
- An entry in `order.pins` counts only for a session that is pinned, and pinned no later than the order was set. A session pinned again goes to the top, as today. A `stage` the `lists` document no longer has reads as none.
- Each order is one value, so of two orders made apart the later one stays.
- The database keeps 100 revisions of a document, as the Workspace does.

### Sync
`sync.ts` asks `changes` with `style: 'all_docs'`, offers every leaf to `revsDiff`, and gets each missing one. It gains `isCurrent(database, machines)`: every named machine is linked, and its last pull finished with none waiting.

### Purges
A purge deletes a subagent's history for good, so it must not act on old marks. An aged session is purged only while `isCurrent('mod:anyhost', <every machine not removed>)`. A machine that is off delays those purges. A session a person deleted is purged at once, as today.

### cmod/Archive
- `archive` and `unarchive` write `session/<id>`.
- `archived` answers the sessions whose state is archived, never each one with the mark. cmod ends every session it names, and one prompted after its archive is back in the inbox.
- `Change` is told on every machine when a session's `archived` value changes, its own or a copied one, and when a prompt brings an archived session back.
- cmod ends an archived session that still runs. Today anyhost only marks it resting.

### Backup
`shared.json` in R2 outlives every machine, and a replicated database does not. So the 15 minute snapshot pass also snapshots `mod:anyhost`, under the name `database@mod:anyhost`, on a machine that wrote to it since its last snapshot.

### The first start on each machine
1. Create `mod:anyhost`, replicated.
2. When this machine has not imported yet, merge in `shared.json` and each `state/*.json` as a conflict would. It reads them from R2, or takes its copy in `anyhost.db` while Cloudflare refuses. A value with no time of its own takes the newest time in its file. Then set `imported` with `putLocal`, which never leaves the machine.
3. When there is neither, it loads the newest snapshot instead. `bulkDocs` skips each revision it already has.

A machine still on the old version brings its marks along when it updates. Until then neither side sees the other's new marks.

Undo: a release of the old code reads `shared.json` again, without the marks set since. The files leave R2 only once every other Done when line passes.

### What goes
- `updateShared`, `sharedOf`, `SHARED_KEY`, and what `serve.ts` does when that key changes.
- The `throughRelay` gate on these writes, except a session's own tags.
- `keyvalue.ts`'s push and pull, and the `key_values` table, by a step in `MIGRATIONS` after the import.
- `markOldDeletesOnce`, `oldDeletes`, `withOldDeletes`, and `tidyWindows`' preferences half, one-time moves that have run.

`windows/<device>.json` stays until Herdr's first write to the Workspace has read it (#th_hf2ir2pfckqn-34ttpj). The claims table goes with Move, #th_7vku54julwhu.

## Verification
Each is a file of `cli/tests`, run with `bun test --cwd cli ./tests/<file>`:
- `documents.test.ts`: two machines cut off from each other pin and archive one session. After they link, both show both, and so does a third that was off. A cleared snooze stays cleared.
- `sync.test.ts`: a losing revision reaches a third machine through the second.
- `marks.test.ts`: two serve programs run with a relay that refuses every call. Each kind of value set on one shows on the other. A second start imports nothing.
- `purges.test.ts`: an aged subagent stays while one machine is off, and goes once that machine is copied.
- `archive.test.ts`: `archive` works with the relay refused, `archived` leaves out a session prompted since, and the second machine tells `Change`.
- `snapshots.test.ts`: a new machine, alone and with no `shared.json`, shows the pins from the snapshot.

## Done when
- With the relay refusing every call, each of these values set on one machine shows on another: `marks.test.ts` passes in CI.
- A pin set with `anyhost pin` on Jordans-M2-MBP shows in `anyhost list --json` on mac-studio.
- An archive through `cmod/Archive` succeeds: `cmod workspace close` of a test session's pane archives it, and mac-studio lists it as archived.
- `anyhost list --json` gives the same state and pin before and after the update for every session with no turn in between, and the same orders and preferences.
- `shared.json` and `state/` are gone from R2.

## Revisions
1. The first design.
