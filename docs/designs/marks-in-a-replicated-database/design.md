# Pins, archives, and settings copy straight between machines

## Problem
Jordan pins, archives, snoozes, tags, and names things all day on three machines, and expects each to show it. Each change rewrites `shared.json` in Cloudflare R2, so none works while Cloudflare refuses the relay, as for most of 12-20. cmod-web-ui's drafts, picks, and sidebar travel so in `state/`.

Source: docs/plans/systems/anyhost.md on cmod's main, which Jordan approved, #th_fxw7zpeo2in4-il5, and #th_hf2ir2pfckqn-34ttpj for `cmod/Archive`.

## anyhost

### Capabilities
anyhost has no Capabilities.md, so the build adds it.
```diff
+ - A person can list, read, message, sleep, and restart every session of all their machines.
+ - A person can start, continue, move, or fork a session on any of their machines.
+ - A person can add and remove a machine, and restore a session whose machine is gone.
+ - A person can put tags on a session.
```
Those stay. These need Cloudflare today, and will not:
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
CouchDB, which Sync copies already. An application merges conflicts itself, as cmod's Workspace does.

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
- The relay, only for a purge.

## Overlaps
- `shared.ts` and `keyvalue.ts` both copy small values. `documents.ts` will own that.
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
  Pin, archive or name something while only some machines have the update
- every machine shows it
+ only machines on the same version show it, until the last one updates
  Go back to the version before this one
+ marks set since the update are gone. The older ones are back
```
One step updates all three machines, so the third lasts minutes.

## Architecture
1. **One Precedent?** CouchDB, with the deviation above.
2. **Does it hold for the whole Module?** Yes.
3. **From first principles?** Store each value a person sets once, with its time. Work out the rest.
4. **Does today's Architecture support it?** Sync copies only winning revisions, so a third machine never gets a losing one. This work fixes that.

### The documents
Every body maps names to `{ "value": ..., "at": "<ISO time>" }`.
- `session/<id>`: `archived`, `settled`, `snoozed`, `deleted`, `purgeAsked`, `purged`, `pinned`, `visited`, `stage`
- `project/<key>`: `name`, `worktrees`
- `order`: `projects`, `pins`
- `lists`: `stages`, `rules`
- `tags`: one per tag id
- `imported`: each machine that brought in its `shared.json`, by device id
- `settings`: `settleAfterDays`, `purgeAfterDays`, `lastMachine`
- `machines`: each machine's ssh name
- `preferences`, and `preference/<key>` for one that is a map
- `state/<store>/<key>`: `value`, for `anyhost/KeyValue`

### Reading and writing them
- `documents.ts` keeps every document in memory, and `shared.ts` builds the same `Shared` value from it, so all that reads it stays as it is.
- A write is one `put` on the revision it read. On `ConflictError` it reads and applies again. With 1,100 documents a `put` took 0.34 ms, and reading all 171 ms.
- `at` is now, or 1 ms after the value it replaces when that is later.
- A cleared value is `null` with its time. No document is deleted, because a live revision wins over a deleted one, which would undo a clear.
- **Conflicts:** a document with several leaves reads as their merge: for each name the later `at` wins, and equal times take the larger JSON text. Reading one writes nothing. The next write stores the merge and ends the losing leaves.
- `order.pins` counts only for a session pinned before it was set.

### Every state, and a kill at each step
| State | Kept in | Written | After a kill or a restart |
| --- | --- | --- | --- |
| A value | its document | one `put` | set or not set, never half |
| The copy in memory | serve, with the last sequence it read | by one reader, from `changes` | read from 0 before serve lists or writes |
| How far a pull got | `putLocal`, per source | after each batch is stored | the batch is asked again, with none missing |
| This machine imported | `imported`, a value per machine | last, after every merge | the import runs again, to the same values |
| How far the backup got | `putLocal`, a sequence | after restic stored it, with the sequence read before it | the snapshot is taken again |
| An aged purge began | `purgeAsked` on its session | before the first delete | the next pass finishes it |
| A purge ended | `purged` on its session | after the last delete | the deletes run again and find nothing |

A `Change` during a read makes the one reader read once more. A reconnect makes it read from 0 into a new copy, which replaces the old one when whole. A write answers once the copy holds it.

### Sync
`sync.ts` asks `changes` with `style: 'all_docs'`, offers every leaf to `revsDiff`, and gets each missing one.

### Purges
A purge can't be undone, so an aged one must not act on old marks. A pass with one due will:
1. Pull `mod:anyhost` from every machine not removed, and wait for each pull to end.
2. Stop when one is off, a pull fails, or `imported` lacks one. Nothing is remembered.
3. Work out again what is due, set `purgeAsked`, then delete.

One a person asked for skips 1 and 2.

### cmod/Archive
- `archive` and `unarchive` write `session/<id>`.
- `archived` answers the sessions whose state is archived, never each one with the mark, because cmod ends each one it names and one prompted since is back in the inbox.
- `Change` is told on every machine when that answer changes. One told while serve is down is lost, so cmod reads `archived` when the provider connects.

### Backup
A database does not outlive its machines, as `shared.json` does. So the 15 minute pass also snapshots `mod:anyhost`, as `database@mod:anyhost@<device>`, when `changes` has any after the backup's sequence.

### The first start on each machine
1. Create `mod:anyhost`, replicated, with 100 revisions kept.
2. When `imported` lacks this machine, merge in `shared.json` and each `state/*.json` as a conflict would, from R2, or from its copy in `anyhost.db` while Cloudflare refuses. A value with no time takes the newest time in its file. Then set `imported`.
3. When there is neither, load each machine's newest snapshot instead. `bulkDocs` skips each revision it has.

The old version purges on `shared.json`, so the release sets `anyhost purge --after never` before the first update, and 30 after the last.

Undo: release the old code, which reads `shared.json` again. The files leave R2 only once all else in Done when passes.

### What goes
- `updateShared`, `SHARED_KEY`, and the `throughRelay` gate on these writes, except a session's own tags, which are in its cmod metadata.
- `keyvalue.ts`'s push and pull, and in the next release the `key_values` table.
- `markOldDeletesOnce`, which has run.

## Verification
Each is run with `bun test --cwd cli ./tests/<file>`:
- `documents.test.ts`: two machines, apart, pin and archive one session. Linked, both show both. No `Change` in a reconnect is lost.
- `sync.test.ts`: a losing revision reaches a third machine through the second.
- `marks.test.ts`: with a relay that refuses every call, each kind of value set on one machine shows on another. An import killed halfway finishes at the next start.
- `purges.test.ts`: an aged subagent stays while a machine is off, not imported, or failing its pull, also after a restart. A purge killed after its first delete finishes.
- `archive.test.ts`: `archived` leaves out a session prompted since.
- `snapshots.test.ts`: a new machine, alone, shows the pins.

## Done when
- With the relay refused, `marks.test.ts` passes in CI.
- Each of these set on Jordans-M2-MBP shows in `anyhost list --json` on mac-studio, and so does its undo, while `shared.json` in R2 keeps its etag: a pin (`anyhost pin`), an archive (`anyhost archive`), a project name (`anyhost project-name`), and a tag, a rule and a preference (`anyhost organize`).
- In cmod-web-ui at 127.0.0.1:47380, driven with agent-browser, a draft typed, a Skill picked, and a sidebar section added on Jordans-M2-MBP show on mac-studio, with a screenshot of each.
- `cmod/Archive`'s `archive`, called on Jordans-M2-MBP for a test session, lists it as archived on mac-studio.
- `anyhost list --json` gives the same states, pins, orders and preferences before and after the update.
- `shared.json` and `state/` are gone from R2.

## Revisions
1. The first design.
2. Shorter.
3. UX changes and states listed, a purge pulls first, each value checked on real machines.
