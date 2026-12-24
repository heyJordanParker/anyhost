# A role or an agent says how long the backup keeps its sessions

## Request

12-23:
> Yes, we can go over 10GB.

`forever` sessions stay whole, also past 10 GB.

> But I call bullshit on your 6.5gb of sessions. There's a TON of junk and subagent work in those files.

Agents' work and tests leave after 30 days. The old ones are sorted once.

> And, again, I want CONFIGURABLE backup policies. Ones we can tweak with roles, specific agents, etc.
> We should be able to use frontmatter here. Or in our role files (our role files should suport frontmatter like all of our prompts). And so on.

One line in the frontmatter of a role or an agent.

12-22:
> Do this carefully. We store way too much in R2.

The old copy of each session unused for 7 days leaves R2, after a read-back and his yes to the list.

## Related requests

12-20:
> i.e. agents that I started need full history, forever

> make it 30 days & sure
> but this waits until I see & approve HOW we classify agents. I don't want a started by label to fucking control this. [...] Likely we'll use the roles for that.

> I don't give two shits for builtin subagents.

12-22:
> we can do every 15 minutes then; 30 even if it exponentially reduces the overhead

12-23:
> backups are f*cking backups. they don't store partial data. THEY BACK UP.

## Problem

Jordan wants his own sessions backed up whole, and pays for a store that is mostly junk. R2 holds about 70 GB for anyhost. The restic backup beside it holds only the sessions of the last 7 days, so the old store can't go. Nothing lets him say which sessions matter, so a test that answers "ok" stays as long as his planning.

One case: Cloudflare charged him $13 in December, and he asked why.

## Why

His planning survives a lost disk, and nothing else fills the backup.

## Goal

"R2 is the backup for data."

## Current state

- `snapshots.ts` takes one restic snapshot per device every 15 minutes, of what a resume reads of the sessions used in the last 7 days.
- `capture.ts` also writes every session to R2 in anyhost's own format, `journals/` and `chunks/`. A move reads that one, and so does a read with no newer snapshot.
- A purged subagent leaves both. All else stays in the journals for good.

## Solution

Every session goes into restic whole, and its role or agent says how long it stays. Then the old copy of each session unused for 7 days leaves R2.

## User's perspective

- He writes one line in a role or an agent, and the backup follows it.
- He gives up the backup of agents' work 30 days after its last turn. Its files stay on their device.
- Reading, moving, and opening a session work as today, also when its device is off.
- He makes no key. The backup uses the relay until the relay goes.

## UX

He opens `~/.agents/roles/orchestrator.md` and writes `backup: { keep: forever }` at its top. Within a day the backup follows it.

One side effect he did not ask for: an old session that is sorted shows its new agent in his lists, `engineer` or `cto`. No UX.md changes.

## Architecture

```diff
  anyhost serve, on each device
    capture.ts     writes journals/ and chunks/, which a move reads
+                  none for a session unused for 7 days
    snapshots.ts   decides what goes into a snapshot, and which one leaves
-                  the last 7 days alone
+                  every session, by its policy
    backup.ts      runs restic, through the relay
+ policy.ts        a session's policy, from its agent and roles
  cmod             owns a session's agent, its roles, and their settings
```

**The fault today:** two stores keep the same sessions, and neither knows which one matters.

**The boundary:** cmod knows what a session is, and anyhost what the backup holds.

### What is in restic

| Snapshot | Taken | Leaves |
| --- | --- | --- |
| `sessions`, one per device: those of the last 7 days | every 15 minutes, when one changed | as today |
| `session=<id>`: all files of one session | once it is unused for 7 days, and after each later use | as its policy says |
| a session only R2 has | once, from its journal | never |
| the mods' data and the database | as today | as today |

A session is whole in both: its conversation, also before each compaction, its plan, tasks, tool output, and checkpoints. Claude Code's built-in subagents stay out. A deleted session keeps its snapshot as its policy says, and a purged one loses it.

### The policy

```yaml
backup: { keep: 30d }    # or forever, or none
```

- **`30d`** counts from the last turn. **`none`** never goes in.
- **An agent's own line wins** over its roles', as cmod joins every setting.
- **No line means `30d`,** also for a session of no agent.
- **`forever`** stands in the roles `orchestrator` and `architect`, and in the agents `cto`, `jarvis`, and `project-manager`.
- **An agent whose file is gone** keeps the policy last read for it. Its sessions stay when none was read.

The daily cleanup reads it, so a changed line covers old sessions too.

### Old sessions, once

Counted on 12-23, and again before he sees the list. The starter is read for this one sort only.

| Old sessions | Count | Becomes |
| --- | --- | --- |
| `cto` or no agent, started by an agent or a script, nobody typed after the first prompt | 2,837 | `engineer`, so `30d` |
| no agent on record, all others | 1,205 | `cto`, so `forever` |
| `cto`, all others | 920 | unchanged |
| another agent | 585 | unchanged |

Where the typing is unclear, the session stays. After his yes, `cmod sessions update <session> --agent-type` writes it.

### The old store

A session's journal and chunks go once it is unused for 7 days and its own snapshot is in restic. On this Mac that is 16,336 of 33,153 chunks. The rest goes with the move's own design.

- `restore` in `resume.ts` places the snapshot's files when a session has no journal, with the same path rewriting.
- A session used again uploads its journal anew.

R2 can't undo a delete. So none runs before each such session has its snapshot, 50 random ones read back equal, and he said yes to the list.

### Cost

- **Storage:** all sessions take about 7 GB by a sample, 5.5 GB for good and 1.4 GB of agents' work.
- **Filling it:** about 20 paid calls for each old session, so about 110,000 once. At 20 sessions every 15 minutes it takes about three days.
- **After it:** about 9,000 calls a day for three devices.
- **On the Mac:** restic runs at the lowest priority on one core, as today, and reads an idle session once.

### The five questions

1. **One Precedent?** restic: tags, `forget`, and `prune`.
2. **Does it still hold?** Yes. The journals stay for moves.
3. **First principles?** Two facts: how long an agent's sessions matter, which cmod stores, and which files a session has, which the disk holds.
4. **Does today's Architecture support it?** Yes. Only the policy is new.
5. **One simple call?** The line is the whole API.

### Decision, `0007-an-agents-role-decides-its-backup`

The backup keeps a session as long as `backup: { keep }` of its agent or role says. Rejected: deciding by who started it, because an agent can start work that matters. Rejected: one rule for all, because most sessions are agents' work.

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

restic, whole. In `Precedent.md`, the line on storage says that a journal holds the last 7 days.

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

Designs: [sessions-live-on-their-computer, revision 50](https://github.com/heyJordanParker/anyhost/blob/6b09d6d/docs/designs/sessions-live-on-their-computer/design.md) holds this backup beside the network and the move. Here the R2 key waits until the relay goes.

## Overlaps

- **A session's agent and roles:** cmod owns them.
- **A subagent's files on the devices:** `anyhost purge --after`, unchanged.
- **A backup of the server:** it comes with the server.

## Plan

1. **Each idle session gets its snapshot.** The backup is then whole.
2. **The five lines** go into the roles and agents, by each file's owner.
3. **50 sessions read back,** and he gets two lists: the sort, and what leaves R2.
4. **After his yes,** the sort is written, `forget` follows the policy, and the idle journals go.

## Verification

`bun test --cwd cli ./tests/snapshots.test.ts`, each red first:

- An idle session with no journal restores byte for byte.
- A `30d` one leaves restic on day 31 and stays on the disk. A `forever` one stays.
- An agent's own line wins. An agent whose file is gone loses no session.
- A session with no snapshot keeps its journal, and one used again uploads it.

## Done when

- 50 random idle sessions from restic equal their files by `sha256`.
- Every key under `journals/` and `chunks/` is of a session used in the last 7 days, or of a mod's data.
- Cloudflare counts under 700,000 paid calls for anyhost in 30 days.

## Revisions

- 1: the backup of revision 50, built without the move, the list, or the relay.
