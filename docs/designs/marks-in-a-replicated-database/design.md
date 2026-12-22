# Pins, archives, and settings copy straight between machines

## Problem
Jordan pins, archives, settles, snoozes, tags, and names things all day on three machines, and expects each machine to show it. Every one of these is a rewrite of one file in Cloudflare R2, `shared.json`, so it stops when Cloudflare refuses the relay, as it did from 12-20 03:53Z to 12-21 00:00Z. cmod's Workspace archives the session of a closed pane, so a pane can't close in that time either.

Today `cli/src/shared.ts` reads `shared.json` through the relay, changes it, and puts all 121,694 bytes back with an etag. It holds marks on 1,097 sessions. `cli/src/keyvalue.ts` does the same for cmod-web-ui's drafts, picks, and sidebar in `state/cmod-web-ui.json`, with a second copy in `anyhost.db`.

Source: Jordan approved docs/plans/systems/anyhost.md on cmod's main, #th_fxw7zpeo2in4-il5: "anyhost's marks, pins, tags, rules, project names and preferences move into `mod:anyhost`", and it deletes `shared.json` and the key-value files in R2. `cmod/Archive` is agreed in #th_hf2ir2pfckqn-34ttpj.

## anyhost

### Capabilities
anyhost has no Capabilities.md, so the build adds it. Users are "a person" and "a mod author".
```diff
+ # Capabilities
+
+ - A person can list every session of all their machines.
+ - A person can continue a session on any of their machines.
+ - A person can move a session to another machine.
+ - A person can start a session on any of their machines.
+ - A person can fork a session at any message.
+ - A person can read and message a session on any of their machines.
+ - A person can sleep, wake, and restart a session.
+ - A person can add and remove a machine.
+ - A person can restore a session whose machine is gone.
```
One line stays tied to Cloudflare, because cmod keeps which tags a session has in the session's own metadata, and the other machines read that from the session lists in R2. No session has a tag today:
```diff
+ - A person can put tags on a session.
```
These lines hold today only while Cloudflare answers. After this they hold while it refuses:
```diff
+ - A person can pin, archive, settle, snooze, and delete a session once, for all their machines.
+ - A person can define tags once, for all their machines.
+ - A person can sort sessions into stages once, for all their machines.
+ - A person can set which sessions the list shows, with rules, once for all their machines.
+ - A person can name and order projects once, for all their machines.
+ - A person can set a preference once, for all their machines.
+ - A mod author can keep small values that every machine of the person has.
```
New:
```diff
+ - A mod author can archive a session, and hear when one is archived.
```

### Precedent
CouchDB, which anyhost's Sync copies already. A CouchDB application keeps one document per thing, writes it on top of the revision it read, and merges conflicting revisions itself. Our own Precedent is cmod's Workspace in `cli/src/workspace/workspace.ts`, which keeps `space/<id>` and `tab/<id>` documents this way.

Precedent.md changes:
```diff
- Marks, pins, tag names, rules, project names and preferences live in `shared.json` in R2,
- and every change is an intent applied to the newest copy with an etag, as Kubernetes'
- Server-Side Apply, so two machines never undo each other.
+ Marks, pins, tag names, rules, project names, preferences and `anyhost/KeyValue` are
+ documents of the replicated database `mod:anyhost`, written on top of the revision read.
+ Two machines that changed one document apart merge it value by value, the later one wins.
- `anyhost/KeyValue` copies iCloud's key-value store: [...] `state/<store>.json` with an etag
```
Deviation: each value carries the time it was set, and the merge picks the later <- a pin on one machine and an archive of the same session on another both count.

### API changes
anyhost has no Module.md, so the build adds it with today's Public API: the `anyhost` commands, `anyhost/Machines`, `anyhost/KeyValue`, `cmod/Devices`, `cmod/Repository`, `cmod/Sessions`, and `cmod/Board`. This work changes one line. `anyhost/KeyValue` keeps its methods and its event.
```diff
+ - `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
```

### Depends on
- cmod 33.6.0 or later: `cmod/Database` with `style: 'all_docs'`, and `cmod/Archive`'s types. plugin.json asks for `>=29.0.0` today.
- The relay no longer carries any of these values. A purge still needs it, because it deletes from R2.

## Overlaps
- `shared.ts` and `keyvalue.ts` both keep small values in step across machines. One file, `documents.ts`, owns that now, and both others keep only what the values mean.
- Archiving when a pane closes: cmod's Workspace calls `cmod/Archive`, and anyhost's `archiveQuits` and `archiveClosed` watch for it too. The Workspace owns it. The two watchers go in their own thread, after Herdr draws the Workspace (#th_37kyfauy3a2k), because today's Herdr closes panes without asking the Workspace.

## UX changes
none. Each control stays as it is, and it now works while Cloudflare refuses the relay.

## Architecture
1. **One Precedent?** Yes, CouchDB for the records and for how they copy. The one deviation is above.
2. **Does the Precedent hold for the whole Module after this?** Yes. It removes two lines that copied Kubernetes' Server-Side Apply and iCloud, and gives their work to the Sync line.
3. **From first principles?** Each value is set by a person at one time, on one machine. Store the value and that time once per thing. Work out the rest: a session's state, whether a pin still has its place in the order, and whether a stage still exists.
4. **Does today's Architecture support it?** Sync already copies every replicated database between machines, and `board` runs on it. It lacks one part: it copies only the winning revision, so a third machine never gets the losing one. This work adds that.

### The documents
Every body is a map of named values, `{ "<name>": { "value": ..., "at": "<ISO time>" } }`.

| Document | Values |
| --- | --- |
| `session/<session id>` | `archived`, `settled`, `snoozed`, `deleted`, `purgeAsked`, `purged`, `pinned`, `visited`, `stage` |
| `project/<project key>` | `name`, `worktrees` |
| `order` | `projects`, `pins` |
| `tags` | one per tag id |
| `lists` | `stages`, `rules` |
| `settings` | `settleAfterDays`, `purgeAfterDays`, `lastMachine` |
| `machines` | the ssh name of each machine, by its device id |
| `preferences` | one per preference that is a single value |
| `preference/<key>` | one per entry of a preference that is a map |
| `state/<store>/<key>` | `value`, for `anyhost/KeyValue` |

### Reading and writing them
- `documents.ts` keeps every document in memory. It reads `changes` from sequence 0 when serve starts, then from the last sequence on each `Change` and after a reconnect. serve lists no session before the first read ends.
- `shared.ts` works out the same `Shared` value the list reads today from those documents, so `stateOf`, the rules, and the sidebar stay as they are.
- A write is one `put` of one document on top of the revision it read. A settle that also unpins and wakes the session is one `put`, because all three are in `session/<id>`. `ConflictError` reads again and applies the change again.
- `at` is now, or 1 ms after the value it replaces when that is later, so a write always beats what the person saw.
- A cleared value is stored as `null` with its time. No document is deleted, because CouchDB lets a live revision win over a deleted one, which would undo a clear.
- **Conflicts:** a document with several leaves reads as their merge: for each name the later `at` wins, and equal times take the larger JSON text, so every machine answers the same. No machine writes because it saw a conflict. The next write by a person stores the merge and ends the losing leaves, as the Workspace's `drop` does.
- An entry in `order.pins` counts only for a session that is pinned, and pinned no later than the order was set. So a session pinned again goes to the top, as today. A `stage` the `lists` document no longer has reads as none.
- The two orders are one value each. Two machines that reorder while cut off from each other end with the later order.
- The database keeps 100 revisions of a document, as the Workspace does.

### Sync
`sync.ts` asks `changes` with `style: 'all_docs'`, offers every leaf to `revsDiff`, and gets each missing one. It gains one answer: `isCurrent(database, machines)`, true when every named machine is linked and its last pull finished with none waiting.

### Purges
A purge deletes a subagent's history for good, so it must not act on old marks. Today it reads `shared.json` live. After this, an aged session is purged only while `isCurrent('mod:anyhost', <every machine not removed>)`. A machine that is off for a week delays those purges and loses nothing. A session a person deleted is purged at once, as today.

### cmod/Archive
- `archive` and `unarchive` write `session/<id>`. They need no relay.
- `archived` answers the sessions whose state is archived, never each one with the mark. A session prompted after its archive is back in the inbox, and cmod ends every session `archived` names.
- `Change` is told on every machine when a session's `archived` value changes, its own or a copied one, and when a prompt brings an archived session back.
- cmod ends an archived session that still runs. Today it is only marked resting.

### Backup
`shared.json` in R2 outlives the loss of every machine, and a replicated database does not. So the 15 minute snapshot pass also snapshots `mod:anyhost`, under the name `database@mod:anyhost`, on a machine that wrote to it since its last snapshot. It keeps them as long as a session's. It uses `backup.snapshot` and `backup.restore` as they are.

### The first start on each machine
1. Create `mod:anyhost`, replicated.
2. When this machine has not imported yet, merge in the copy of `shared.json` and of each `state/*.json` that it holds in `anyhost.db`, by the same rule as a conflict. A value with no time of its own takes the newest time in its file. Then set `imported` with `putLocal`, which never leaves the machine.
3. A machine that holds no such copy loads the newest snapshot instead. `bulkDocs` skips each revision it already has.

Machines update one after another. A machine on the old version still writes `shared.json`, and brings those marks along when it updates itself. Until then it does not see the updated machines' marks.

Undo: `shared.json` stays in R2 as it was, so the previous version reads it again. Marks set since the update are then missing. The files are deleted from R2 once Done when passes, in this thread.

### What goes
- `updateShared`, `sharedOf`, `SHARED_KEY`, and each place in `serve.ts` that watches that key.
- The `throughRelay` gate on pin, organize, visit, settle, snooze, project name, and settings. A tag put on a session keeps its own path through cmod's metadata.
- `keyvalue.ts`'s push and pull, and the `key_values` table, by a step in `MIGRATIONS` that runs after the import.
- `markOldDeletesOnce`, `oldDeletes`, `withOldDeletes`, and `tidyWindows`' half that empties the preferences. Each was a one-time move, and each has run.

`windows/<device>.json` stays until Herdr's first write to the Workspace has read it, as agreed in #th_hf2ir2pfckqn-34ttpj. The claims table goes with Move, #th_7vku54julwhu.

### Speed
Measured with cmod's own store on this Mac at a load of 150, with 1,100 documents: a `put` takes 0.34 ms at the median and 1.3 ms at the 95th percentile, reading one change 0.8 ms, and the whole read at start 171 ms. A pin today waits for a read and a 121 KB put to Cloudflare.

## Verification
- **Records:** `bun test --cwd cli ./tests/documents.test.ts`. Two machines cut off from each other pin and archive one session, and tag another. After they link, both show all three. A third machine that was off answers the same. A cleared snooze stays cleared.
- **Sync:** `bun test --cwd cli ./tests/sync.test.ts`. A losing revision reaches a third machine through the second.
- **No relay:** `bun test --cwd cli ./tests/marks.test.ts`. Two serve programs run with a relay that refuses every call. A pin, an archive, a tag, a rule, a project name, a preference, and an `anyhost/KeyValue` value set on one show on the other.
- **Import:** the same file starts two machines whose copies of `shared.json` differ. Both end with the newer mark of each session, and a second start imports nothing.
- **Purges:** `bun test --cwd cli ./tests/purges.test.ts`. An aged subagent stays while one machine is off, and goes once that machine is copied.
- **Archive:** `bun test --cwd cli ./tests/archive.test.ts`. `archive` succeeds with the relay refused, `archived` leaves out a session prompted since, and the second machine tells `Change`.
- **Backup:** `bun test --cwd cli ./tests/snapshots.test.ts`. A new machine with no other machine on and no `shared.json` shows the pins from the snapshot.

## Done when
- With the relay refusing every call, a pin, an archive, a tag, a rule, a project name, and a preference set on one machine each show on another: the "No relay" check passes in CI.
- On Jordan's machines, a pin set with `anyhost pin` on Jordans-M2-MBP shows in `anyhost list --json` on mac-studio, and mac-studio's log says it copied documents of `mod:anyhost` from Jordans-M2-MBP.
- An archive through `cmod/Archive` succeeds: `cmod workspace close` of a test session's pane archives it, and mac-studio lists it as archived.
- Before and after the update, `anyhost list --json` on Jordans-M2-MBP gives the same state, pin, tags, and stage for every session that had no turn in between, and the same orders and preferences.
- `shared.json` and `state/` are gone from R2.

## Revisions
1. The first design.
