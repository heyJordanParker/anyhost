# A role or an agent says how long the backup keeps its sessions

## Request

12-23:
> Yes, we can go over 10GB.

`forever` sessions stay whole, also past 10 GB.

> But I call bullshit on your 6.5gb of sessions. There's a TON of junk and subagent work in those files.

Agents' work and tests leave after 30 days. The old ones are sorted once.

> And, again, I want CONFIGURABLE backup policies. Ones we can tweak with roles, specific agents, etc.
> We should be able to use frontmatter here. Or in our role files (our role files should suport frontmatter like all of our prompts). And so on.

One line in a role or an agent.

12-22:
> Do this carefully. We store way too much in R2.

About 52 of 92 GB leave, after a read-back and his yes to the list.

> eveyrthing should stay way below the daily limits AND free limits of R2.

Paid calls fall from about 40,000 to about 17,000 a day.

## Related requests

12-20:
> i.e. agents that I started need full history, forever

> make it 30 days & sure
> but this waits until I see & approve HOW we classify agents. I don't want a started by label to fucking control this. [...] Likely we'll use the roles for that.

> I don't give two shits for builtin subagents.

12-19:
> remove from Cloudflare any session that was deleted.

12-22:
> we can do every 15 minutes then; 30 even if it exponentially reduces the overhead

12-23:
> backups are f*cking backups. they don't store partial data. THEY BACK UP.

## Problem

Jordan pays for a store that is mostly junk. On 12-24 R2 holds 91.96 GB for anyhost and takes 39,887 paid calls a day, more than the free 33,000. restic holds only the last 7 days, so the old store can't go. Nothing lets him say which sessions matter, so a test that answers "ok" stays as long as his planning.

One case: Cloudflare charged him $13 in December, and he asked why.

## Why

His planning survives a lost disk, and nothing else fills the backup.

## Goal

"R2 is the backup for data."

## Current state

- `snapshots.ts` takes one restic snapshot per device every 15 minutes, of what a resume reads of the sessions used in the last 7 days.
- `capture.ts` also writes every session to R2 in anyhost's own format, `journals/` and `chunks/`. A move reads that one, and so does a read with no newer snapshot.

## Solution

Every session goes into restic whole, for as long as its role or agent says. Then the old copy of each session unused for a day leaves R2.

## User's perspective

- He writes one line in a role or an agent, and the backup follows it.
- He gives up the backup of agents' work 30 days after its last turn. Its files stay on their device.
- He makes no key. Reading, moving, and opening a session work as today, but for one unused for a day, whose device is off, it took 7 to 14 seconds on this busy Mac, and not 0.3 to 2.5. About 3 are the calls, and up to 4.4 opening restic's key.
- A session he deletes in his list keeps its files, so he can bring it back as today. One whose files were deleted leaves R2 30 days later, not never.

## UX

He opens `~/.agents/roles/orchestrator.md` and writes `backup: { keep: forever }` at its top. Within a day the backup follows it.

He did not ask for that slower read, nor that a sorted old session shows its new agent in his lists. No UX.md changes.

## Architecture

```diff
  anyhost serve, on each device
    capture.ts     writes journals/ and chunks/, which a move reads
+                  none for a session unused for a day
-                  rewrites every old journal by the newest rules
    snapshots.ts   decides what goes into a snapshot, and which one leaves
+                  one a day for each policy
    backup.ts      runs restic, through the relay
+ policy.ts        a session's policy, from its agent and roles
```

**The fault today:** two stores keep the same sessions, and neither knows which one matters.

**The boundary:** cmod knows what a session is, and anyhost what the backup holds.

### What is in restic

| Snapshot, per device | Taken | Leaves |
| --- | --- | --- |
| `sessions`: used in the last 7 days | every 15 minutes, when one changed | as today |
| `keep=forever`: every such session on the device | once a day | after 30 days, when 30 newer ones hold the same |
| `keep=30d`: such sessions used since the one before | once a day | after 30 days |
| `only-in-r2`: 508 sessions whose files no device has | once, from their journals | never |
| the mods' data and the database | as today | as today |

A device forgets only its own snapshots, so those of a lost device stay. When a `forever` session's files are gone and nobody deleted or moved it, nothing is forgotten and `anyhost doctor` names it.

A session is whole in each: its conversation, its plan, tasks, tool output, checkpoints, and what was before a compaction, which today's snapshot leaves out. Claude Code's built-in subagents stay out.

### The policy

```yaml
backup: { keep: 30d }    # or forever, or none
```

- **`30d`** counts from the last turn. **`none`** never goes in.
- **An agent's own line wins** over its roles', as cmod joins every setting.
- **No line means `30d`,** also for a session of no agent.
- **`forever`** stands in the roles `orchestrator` and `architect`, and in the agents `cto`, `jarvis`, and `project-manager`.
- **An agent whose file is gone** keeps the policy last read for it, or `forever`.

It is read each day, so a changed line covers old sessions too.

### Old sessions, once

Agents and test scripts ran as `cto`, so 4,042 of the 5,547 old sessions get their agent once, by [old-sessions.md](old-sessions.md): 2,837 become `engineer`, and 1,205 become `cto`.

### What leaves the old store

A session's journal and chunks go once it is unused for a day and a snapshot newer than its last use holds it. So do 3.4 GB of batches of the Codex sessions dropped on 12-21, and 5,522 restic snapshots of single sessions from 12-22, which nothing forgets.

`restore` in `resume.ts` places the snapshot's files when a session has no journal, with the same path rewriting. A session used again uploads its journal anew.

R2 can't undo a delete. So none runs before each session has its snapshot, 50 random ones read back equal, and he said yes to the list.

### Cost

Each number and its source is in [cost.md](cost.md).

| | Today | After |
| --- | --- | --- |
| R2, all three devices | 92.0 GB | about 40: 22 old store, 16 to 18 restic |
| Paid calls a day | 39,887 | 17,000 to 19,500 |
| Paid calls a month, with constructor's 124,000 | over 1,000,000 | 634,000 to 709,000 |
| The relay's requests a day, of 100,000 | 39,300 | fewer, plus 700 once to fill restic |

`rewriteNext` goes, a session is sealed at most once an hour, the 6 MB list of a device's sessions is written once a minute, and no snapshot is per session.

### The five questions

1. **One Precedent?** restic: tags, `forget`, and `prune`.
2. **Does it still hold?** Yes. The journals stay for moves.
3. **First principles?** Two facts: how long an agent's sessions matter, in cmod, and which files a session has, on the disk.
4. **Does today's Architecture support it?** Yes. Only the policy is new.
5. **One simple call?** The line is the whole API.

### Decision, `0007-an-agents-role-decides-its-backup`

The backup keeps a session as long as `backup: { keep }` of its agent or role says. Rejected: who started it, because an agent can start work that matters, and one rule for all, because most sessions are agents' work.

## anyhost, `cli`

### Capabilities

Every other line of `Capabilities.md` stays.

```diff
  - A person can restore a session whose machine is gone.
- - A person can set how long the backup keeps the sessions of a role or an agent. (not built)
+ - A person can set how long the backup keeps the sessions of a role or an agent.
  - A person can bring back a session they deleted.
```

### Precedent

restic, whole. In `Precedent.md`, the line on storage says that a journal holds the sessions used in the last day.

### API

```diff
  cmod/Archive, cmod/Sessions, cmod/Board, cmod/Devices, cmod/Repository
  anyhost/Machines, anyhost/KeyValue
  anyhost, serve.sock
+ backup: { keep: <days>d | forever | none }, a setting of a role or an agent
```

### Depends on

cmod 35.0.0 for a role's settings, restic, and the relay.

## Related work

Decisions: [0001](../../architecture/decisions/0001-r2-backup-interval.md) stays until the move changes. [0006](../../architecture/decisions/0006-the-backup-may-pass-the-free-10-gb.md) allows more than 10 GB.

Designs: [sessions-live-on-their-computer, revision 50](https://github.com/heyJordanParker/anyhost/blob/6b09d6d/docs/designs/sessions-live-on-their-computer/design.md) holds this backup beside the network and the move.

## Overlaps

- **A session's agent and roles:** cmod owns them.
- **A subagent's files on the devices:** `anyhost purge --after`, unchanged.

## Plan

1. **Each session is in a snapshot whole,** and the paid calls fall. `sessions` holds the history before a compaction too.
2. **The five lines** go into the roles and agents, by each file's owner.
3. **50 sessions read back,** and he gets two lists: the sort, and what leaves R2.
4. **After his yes,** the sort is written, and the rows marked 0 above leave R2.

## Verification

`bun test --cwd cli ./tests/snapshots.test.ts`, each red first:

- An idle session with no journal restores byte for byte.
- A `30d` one leaves restic on day 31 and stays on the disk. A `forever` one stays.
- An agent's own line wins. An agent whose file is gone loses no session.
- A session with no snapshot keeps its journal, and one used again uploads it.
- With 600 snapshots kept, one snapshot makes at most 5 lists and 5 puts.
- A session busy for 3 hours is sealed at most 3 times.

## Done when

- 50 random idle sessions from restic equal their files by `sha256`.
- Every key under `journals/` and `chunks/` is of a session used in the last day, or of a mod's data.
- The bucket holds under 45 GB.
- Cloudflare counts under 700,000 paid calls for anyhost in 30 days.

## Revisions

- 3: the measured time of the slower read.
- 2: what leaves and what stays in R2, each source of paid calls, and the relay's limit. One snapshot a day per policy. Refused in 1: none of the three was shown.
- 1: the backup of revision 50, built without the move, the list, or the relay.
