# A role or an agent says how long the backup keeps its sessions

## Request

12-25:
> one thing to consider is that we're moving a lot of my orchestration & ideation to our board & that is becoming the critical thing to preserve
> individual agent sessions are slowly & steadily stopping to store states & ideas while I work at a higher level of abstraction

Sessions get 30 days, and the Board stays forever, by [its own design](../the-board-is-in-the-backup/design.md).

> cto                      <- every session you open yourself
> no, that's unnecessary

No role and no agent keeps its sessions forever unless he writes it.

> it does but we didnt' have the board being used properly on Sunday

He takes back "agents that I started need full history, forever". The sessions from before the change stay, because their plans are on no Board.

> we should still be able to define the retention per role and per agent in their frontmatter (agents override roles if there's conflict)

`backup: { keep }`, in a role or an agent. The agent's line wins.

> also we need to make our roles actually work like multiple inheritance with agents – their frontmatter would get combined and overriden by the actual agent
> ie. role 1 defines field 1 as test, role 2 defines files 1 as test 2, agent gets both
> fields should have types.

cmod joins roles, so this is asked of cmod. Here `keep` has a type, and when an agent gets two values from its roles, the longest one holds.

> update your proposal according to this & without blocking for the new format for agents to store shit

This waits for nothing cmod still has to build.

[requests.md](requests.md) holds his posts of 12-22 and 12-23, each with the part that does it. Two of them are not fully met: about 26 GB stay until the move no longer reads the old store, and paid calls fall to 62 to 69% of the free million.

## Related requests

In [requests.md](requests.md), with "agents that I started need full history, forever", which he took back on 12-25.

## Problem

Jordan pays for a store that is mostly junk. On 12-24 R2 holds 91.96 GB for anyhost and takes 39,887 paid calls a day, more than the free 33,000. restic holds only the last 7 days, so the old store can't go. Nothing lets a session leave, so a test that answers "ok" stays as long as his planning did.

One case: Cloudflare charged him $13 in December.

## Why

His recent work survives a lost disk, and finished work no longer fills the backup.

## Goal

"R2 is the backup for data."

## Current state

- `snapshots.ts` takes one restic snapshot per device every 15 minutes, of what a resume reads of the sessions used in the last 7 days.
- `capture.ts` also writes every session to R2 in anyhost's own format, `journals/` and `chunks/`. A move reads that one, and so does a read with no newer snapshot.

## Solution

Every session goes into restic whole, and leaves 30 days after its last turn unless its role or agent says otherwise. Then the old copy of each session unused for a day leaves R2.

## User's perspective

- He writes nothing. One line in a role or an agent changes how long its sessions stay.
- He gives up the backup of a session 30 days after its last turn, his own too. Its files stay on their device. When that device is off or lost, he can't open the session from another one, where R2 still holds it today.
- A session from before the change stays, unless he deletes it or writes a line for its role or agent.
- He makes no key. Moving a session works as today. Reading one unused for a day, whose device is off, is as fast on the Mac Studio as now, and up to 1.5 seconds slower on dev-nbg-1. [cost.md](cost.md) holds the times.
- A session he deletes in his list keeps its files, so he can bring it back. One whose files were deleted leaves R2 30 days later, not never.

## UX

He opens a role, such as `~/.agents/roles/builder.md`, and writes `backup: { keep: none }` at its top. Within a day the backup follows it. No UX.md changes.

## Architecture

```diff
  anyhost serve, on each device
    capture.ts     writes journals/ and chunks/, which a move reads
+                  none for a session unused for a day
-                  rewrites every old journal by the newest rules
    snapshots.ts   decides what goes into a snapshot, and which one leaves
+                  one a day for each policy
    backup.ts      runs restic, through the relay
+                  keeps restic's config and key in memory, as they never change
+ policy.ts        a session's policy, from its agent and roles
```

**The fault today:** two stores keep the same sessions, and neither knows which one matters.

**The boundary:** cmod knows what a session is, and anyhost what the backup holds.

### What is in restic

Each session is whole, without Claude Code's built-in subagents. Each device takes `sessions` every 15 minutes as today, and one snapshot a day for each policy. [snapshots.md](snapshots.md) says when each one is taken and forgotten.

### The policy

```yaml
backup: { keep: 30d }    # days, forever, or none
```

The agent's own line wins over its roles', and no line means `30d`. [policy.md](policy.md) says what holds for two roles, for a value with a mistake, and for an agent whose file is gone.

### Sessions from before the change

They hold plans that are on no Board, and nothing on record tells those from a test. So for those 5,547, no line means `forever`. A line he writes covers them too, and a deleted one leaves 30 days later, as any other. They are 8.5 GB as they are now, and 0.7 GB from before a compaction. Agents' work and tests are about 1.4 GB of it. No session changes its agent, and no list has to be checked by hand.

### What leaves the old store

A session's old copy goes once it is unused for a day and a newer snapshot holds it, and none before the read-back and his yes to the list. [old-store.md](old-store.md) holds each step.

### Cost

R2 goes from 92.0 GB to about 26, and paid calls from 39,887 a day to between 16,500 and 19,000. [cost.md](cost.md) holds each number with its source, and how long a read takes.

### The five questions

1. **One Precedent?** restic: tags, `forget`, and `prune`.
2. **Does it still hold?** Yes. The journals stay for moves.
3. **First principles?** A thing stays as long as nothing else holds it. Decisions are on the Board and in the repositories, which stay. How an agent got there is only in its session, and matters while the work is fresh. Two facts: how long, in cmod, and which files a session has, on the disk.
4. **Does today's Architecture support it?** Yes. Only the policy is new.
5. **One simple call?** The line is the whole API.

### Decision, `0007-an-agents-role-decides-its-backup`

The backup keeps a session as long as `backup: { keep }` of its agent or role says. With no line it is 30 days, because plans and decisions are on the Board, which stays forever. Rejected: forever for the sessions a person started, because they no longer hold what nothing else does.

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

cmod 35.0.0 for a role's settings, restic, and the relay. It waits for no change in cmod.

## Related work

Decisions: [0001](../../architecture/decisions/0001-r2-backup-interval.md) stays until the move changes. [0006](../../architecture/decisions/0006-the-backup-may-pass-the-free-10-gb.md) allows more than 10 GB.

Designs: [the-board-is-in-the-backup](../the-board-is-in-the-backup/design.md) keeps the Board, and ships first. [sessions-live-on-their-computer, revision 50](https://github.com/heyJordanParker/anyhost/blob/6b09d6d/docs/designs/sessions-live-on-their-computer/design.md) holds this backup beside the network and the move.

## Overlaps

- **A session's agent and roles,** and how two roles join: cmod owns them.
- **A subagent's files on the devices:** `anyhost purge --after`, unchanged.

## Plan

1. **Each session is in a snapshot whole,** and the paid calls fall. `sessions` holds the history before a compaction too.
2. **50 sessions read back,** and he gets the list of what leaves R2.
3. **After his yes,** the rows marked 0 in cost.md leave R2.

## Verification

`bun test --cwd cli ./tests/snapshots.test.ts`, each red first:

- An idle session with no journal restores byte for byte.
- A `30d` one leaves restic on day 31 and stays on the disk. A `forever` one stays.
- An agent's own line wins over its role's. A line with a value of no known type deletes nothing, and doctor names it.
- A session from before the change stays after 31 days, leaves once its agent gets `keep: none`, and leaves 30 days after its files were deleted.
- A session with no snapshot keeps its journal, and one used again uploads it.
- With 600 snapshots kept, one snapshot makes at most 4 lists and 5 puts.
- A session busy for 3 hours is sealed at most 3 times.

## Done when

- 50 random idle sessions from restic equal their files by `sha256`.
- Every key under `journals/` and `chunks/` is of a session used in the last day, or of a mod's data.
- The bucket holds under 30 GB.
- Cloudflare counts under 700,000 paid calls in 30 days for the whole account, constructor included.
- On the Mac Studio, 6 idle sessions of this Mac each read from restic in under 1 second.

## Revisions

- 6: a line and a delete reach the sessions from before the change too. Wrong in 5: they never left.
- 5: after his answer of 12-25. No role or agent stays forever, the Board does, in its own design. The sort of old sessions is gone: all of them stay, for about 1.4 GB more.
- 4: his 43 GB words, the three big sessions, and a read timed on the computers that would do it.
- 1 to 3: refused, because what leaves R2, the paid calls, and the slower read were not shown.
