# Pins, archives, and settings copy straight between machines

## Problem
Jordan pins, archives, snoozes, tags, and names things all day on three machines, and expects each to show it. Each change rewrites `shared.json` in Cloudflare R2, so none works while Cloudflare refuses us, as on 12-20. cmod-web-ui's drafts, picks, and sidebar travel so in `state/`.

Source: docs/plans/systems/anyhost.md on cmod's main, which Jordan approved, #th_fxw7zpeo2in4-il5, and #th_hf2ir2pfckqn-34ttpj for `cmod/Archive`.

## anyhost

### Capabilities
The build adds Capabilities.md.
```diff
+ - A person can list, read, message, sleep, and restart every session of all their machines.
+ - A person can start, continue, move, or fork a session on any of their machines.
+ - A person can add and remove a machine, and restore a session whose machine is gone.
+ - A person can put tags on a session.
```
Those stay. These will not need Cloudflare:
```diff
+ - A person can pin, archive, settle, snooze, stage, and delete a session for all their machines.
+ - A person can define tags, stages, list rules, project names, orders, and preferences for them.
+ - A mod author can keep small values that every machine of the person has.
```
New, for the Workspace:
```diff
+ - A mod author can archive a session, and hear when one is archived.
```

### Precedent
CouchDB, which Sync copies already. An application merges conflicts itself.

Precedent.md loses its `shared.json` and iCloud lines:
```diff
+ Marks, pins, tag names, rules, project names, preferences and `anyhost/KeyValue` are
+ documents of the replicated database `mod:anyhost`. Changes made apart merge
+ value by value, and the later one wins.
```
Deviation: each value carries its time <- a pin and an archive of one session, made apart, both count.

### API changes
The build adds Module.md. `anyhost/KeyValue` stays as it is.
```diff
+ - `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
```

### Depends on
- cmod 33.6.0 or later: `cmod/Database` with `style: 'all_docs'`, and `cmod/Archive`'s types.
- The relay, only for a purge and the import.

## Overlaps
- `shared.ts` and `keyvalue.ts` both copy values. `documents.ts` will own that.
- The Workspace owns archiving a closed pane's session. anyhost's `archiveClosed` goes once Herdr draws the Workspace, #th_37kyfauy3a2k.

## UX changes
anyhost has no UX.md. Jordan sees these change:
```diff
  Archive a session that runs
- its process ends 5 minutes after it leaves every screen
+ its process ends at once, on whichever machine runs it, once cmod's Workspace ships
  Leave a subagent settled or archived for 30 days
- its history is deleted, whichever machines are on
+ its history stays until every machine is on, so a closed laptop keeps them all
  Pin, archive or name something during this one update, which takes minutes
- it is saved
+ it is not saved, and the list shows the marks from before
  Go back to the version before this one
+ marks and drafts since the update are gone. The older ones are back
```
The last holds until the next release. From then on, going back keeps every mark.

## Architecture
1. **One Precedent?** CouchDB, with the deviation above.
2. **Whole Module?** Yes.
3. **First principles?** Store each value a person sets once, with its time.
4. **Does today's Architecture support it?** Sync copies only winning revisions, so a third machine never gets a losing one. This work fixes that.

### The documents
Every body maps names to `{ "value": ..., "at": "<ISO time>" }`.
- `session/<id>`: `archived`, `settled`, `snoozed`, `deleted`, `purgeAsked`, `purged`, `pinned`, `visited`, `stage`
- `project/<key>`: `name`, `worktrees`
- `order`: `projects`, `pins`
- `lists`: `stages`, `rules`
- `tags`: one per tag id
- `imported`: `shared`, once R2's files are in
- `settings`: `settleAfterDays`, `purgeAfterDays`, `lastMachine`
- `machines`: each machine's ssh name
- `preferences`, and `preference/<key>` for one that is a map
- `state/<store>/<key>`: `value`, for `anyhost/KeyValue`

### Reading and writing them
- `documents.ts` keeps every document in memory, and `shared.ts` builds the same `Shared` value from it, so its readers stay as they are.
- A write is one `put` on the revision it read. On `ConflictError` it reads and applies again. At 1,100 documents a `put` took 0.34 ms.
- `at` is now, or 1 ms after the value it replaces when that is later.
- A cleared value is `null` with its time. No document is deleted, because a live revision beats a deleted one.
- **Conflicts:** a document with several leaves reads as their merge: for each name the later `at` wins, and equal times take the larger JSON text. The next write stores the merge and ends the losing leaves.
- `order.pins` counts only for a session pinned before it was set.

### Every state, and a kill at each step
| State | Kept in | Written | After a kill or a restart |
| --- | --- | --- | --- |
| A value | its document | one `put` | set or not set, never half |
| The copy in memory | serve, with the last sequence it read | by one reader, from `changes` | read from 0 before serve lists or writes |
| How far a pull got | `putLocal`, per source | after each batch is stored | the batch is asked again, with none missing |
| R2's files are in | `imported` | last, after every merge | the import runs again, to the same values |
| How far the backup got | `putLocal`, a sequence | after restic stored it, with the sequence read before it | the snapshot is taken again |
| An aged purge began | `purgeAsked` on its session | before the first delete | the next pass finishes it |
| A purge ended | `purged` on its session | after the last delete | the deletes run again and find nothing |

A `Change` during a read makes the one reader read once more. A reconnect makes it read from 0 into a new copy, then swaps it in.

### Sync
`sync.ts` asks `changes` with `style: 'all_docs'`, offers every leaf to `revsDiff`, and gets each missing one.

### Purges
An aged purge must not act on old marks. A pass with one due will:
1. Pull `mod:anyhost` from every machine not removed, and wait for each pull to end.
2. Stop when one is off, a pull fails, or `imported` is unset.
3. Work out what is due again, set `purgeAsked`, then delete.

One a person asked for skips 1 and 2.

### cmod/Archive
- `archive` and `unarchive` write `session/<id>`.
- `archived` answers the sessions whose state is archived, without one prompted since, because cmod ends each one it names.
- `Change` is told on every machine when that answer changes. cmod reads `archived` when the provider connects, for one missed.

### Backup
A database dies with its machines, so the 15 minute pass also snapshots `mod:anyhost`, as `database@mod:anyhost@<device>`, when `changes` has any after the backup's sequence.

### The first start on each machine
1. Create `mod:anyhost`, replicated, with 100 revisions kept.
2. When it is empty, load each machine's newest snapshot of it, if R2 has any. `bulkDocs` skips each revision it has.
3. Merge in this machine's `key_values` rows, which carry times and removals.
4. When `imported` is unset, merge in `shared.json` and each `state/*.json`, then set it. A value with no time takes the newest time in its file.

Step 4 reads R2 only, never the copy in `anyhost.db`, which can hold a removed pin. Until `imported` is set, here or by Sync, the list shows that copy, stores none of it, and a change to a mark fails with the relay's own message.

### The release
A machine is **cut off** when `url` in its `relay.json` names a closed port and its service has restarted.
1. Start only with every machine on and the relay answering.
2. Cut off all three. No old version can now change `shared.json` or purge, so the file is final and `purgeAfterDays` stays as set.
3. Update all three, then put each `url` back.

Undo: cut off all three, release the old code, put each `url` back. It reads `shared.json`, which stays in R2 until #th_oz76c7o6m76z, a release later. A later try uses a new database name, so it imports afresh.

### What goes
- `updateShared`, `SHARED_KEY`, and the `throughRelay` gate on these writes, except a session's own tags, which are in its cmod metadata.
- `keyvalue.ts`'s push and pull. The `key_values` table goes with R2's files.
- `markOldDeletesOnce`, which has run.

## Verification
Each is run with `bun test --cwd cli ./tests/<file>`:
- `documents.test.ts`: a pin and an archive made apart both show once linked. No `Change` in a reconnect is lost.
- `sync.test.ts`: a losing revision reaches a third machine through the second.
- `marks.test.ts`: with every relay call refused, each kind of value shows on the other machine. An import killed halfway finishes at the next start. A pin gone from R2 but kept in `anyhost.db` stays gone.
- `purges.test.ts`: an aged subagent stays while a machine is off or failing its pull, or before the import, also after a restart. A killed purge finishes.
- `archive.test.ts`: `archived` leaves out a session prompted since.
- `snapshots.test.ts`: a new machine, alone, shows the pins.

## Done when
- With the relay refused, `marks.test.ts` passes in CI.
- With Jordans-M2-MBP and mac-studio both cut off (`anyhost doctor` says so), each of these set on Jordans-M2-MBP shows on mac-studio, and so does its undo:
  - in `anyhost list --json`: a pin (`anyhost pin`), an archive (`anyhost archive`), a project name (`anyhost project-name`), and a tag, a rule and a preference (`anyhost organize`)
  - in cmod-web-ui at 127.0.0.1:47380, with a screenshot: a draft typed, a Skill picked, and a sidebar section added
  - a test session archived through `cmod/Archive`
- `anyhost list --json` gives the same states, pins, orders, preferences and `purgeAfterDays` before and after the update.

## Revisions
1. The first design, and 2, shorter.
3. UX and states listed, a purge pulls first.
4. Import from R2 only, a release that cuts machines off, real checks with no relay.
