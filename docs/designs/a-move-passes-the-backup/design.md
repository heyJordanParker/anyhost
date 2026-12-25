# A move uploads its session at once, also while the backup is busy

## Request
> we also need to make sure that our session moves work, because I'll be setting up a new machine soon & will want it to tkae over a lot of our work
> <cite>Jordan, 12-18</cite>

A move no longer waits for the backup. Many moves at once upload one after another, and only behind each other.

## Related requests
> if the machine is offline, we STILL MOVE THE SESSION.
> <cite>Jordan, 12-23</cite>

A move while a machine is off is not part of this design.

## Problem
Jordan moves a session and waits for it to run on the other machine. On 12-25 the first move on the MacBook after an update took 13 minutes 24 seconds, for a session of 0.6 MB. 10 minutes 26 seconds of that went to its first upload. The second move, 12 minutes later, uploaded in 15 seconds in all.

### Cause
Every upload over 1 MB, every seal, and every rewrite of the backup runs in a process of its own, and those processes run one at a time in one line. A move's upload joins the end of that line. After a restart the line holds a job for each session that changed, and on 12-25 7,297 files waited.

A new session joins it however small it is. Its files include Claude Code's `history.jsonl`, which all sessions share and which holds 55 MB, so its first upload counts as large.

With it taken away: the move runs in a line of its own, and the new test in `cli/tests/move.test.ts` ends with "moved" while the backup of another session still runs.

With it back: the same test shows "uploading" for its whole 30 seconds and then fails.

## Why
A move takes the time its own session needs, so Jordan can move work to a new machine right after he set it up or updated it.

## Goal
none

## Current state
A move waits for each backup job that came before it, which took 10 minutes on 12-25.

## Solution
The uploads of moves get their own line. The backup keeps its line beside it.

## User's perspective
The first move after an update takes as long as a later one. The backup goes on during the move, and nothing he has goes away.

## UX
none

## Architecture
```text
anyhost serve
  background line    one job at a time: the backup's large uploads, seals, rewrites
+ moves' line        one job at a time: the upload of each session that moves
+ a move starts      takes its session's waiting job out of the background line
```

One line served two kinds of work: what a person waits for, and what nobody waits for. The boundary is now that question. The jobs stay one at a time in each line, because each one can hold about 100 MB of memory. So at most two run at once, also when Jordan moves fifty sessions together.

A job that already runs is not ended. A move of exactly that session waits for that one job.

A fork uploads through the same call, so it passes the backup too.

The upload keeps the backup's limits: a move already puts its batch outside the pass, as [Decision 0001](../../architecture/decisions/0001-r2-backup-interval.md) allows for a pass, and it puts no more batches than before.

It refuses no Agent anything. The wait it removes was 10 minutes 26 seconds. It adds one process while a move uploads.

1. **One Precedent?** Yes, PostgreSQL's autovacuum, which the jobs already copy. Its workers have a limit of their own, and a person's command never queues behind them for a slot.
2. **Does it still hold?** Yes. Each job is still a worker process that ends with its work.
3. **First principles?** One fact, whether a person waits for this session's upload. The move holds it while it uploads.
4. **Does today's Architecture support it?** Yes. A move already names its session when it asks for its upload.
5. **One simple call?** Yes. A move still makes one call, `flush`.

It adds, moves, and deletes no data and no file. It adds no Decision.

## anyhost, `/`
### Capabilities
None changes.

Sessions:

- A person can list every session of all their machines, with its roles.
- A person can see whether a session works, waits for them, or is done.
- A person can see what a working session does right now.
- A person can see which agent started a session.
- A person can see which session a fork came from.
- A person can see which sessions they have not read since their last turn.
- A person can read a session on any of their machines.
- A person can message a session on any of their machines.
- A person can answer a session's permission prompt on any of their machines.
- A person can put a session to sleep.
- A person can restart a session.
- A person can start a session on any of their machines.
- A person can pick the agent a new session runs as.
- A person can continue a session on any of their machines.
- A person can continue a session with the code it was working on.
- A person can show any session in the Herdr app.
- A person can open a session of another machine without moving it. (not built)
- A person can move a session to another machine.
- A person can stop a move and keep the session where it is.
- A person can keep the turn they typed into a session that another machine took over.
- A person can fork a session from any of its messages.

Order:

- A person can pin a session for all their machines.
- A person can archive a session for all their machines.
- A person can settle a session for all their machines.
- A person can set after how many idle days a session settles.
- A person can snooze a session for all their machines.
- A person can mark a session read or unread for all their machines.
- A person can put a session in a stage for all their machines.
- A person can define the stages.
- A person can put tags on a session.
- A person can define tags, each with a name and a color.
- A person can define rules for where a session lists, how it opens, and whether it notifies them.
- A person can name a project for all their machines.
- A person can order their projects, pins, and worktrees for all their machines.
- A person can keep the preferences of their session list on all their machines.
- A person can see a thread they settled or archived in T3 Code settled or archived here.
- A person can delete a session for all their machines.
- A person can bring back a session they deleted.
- A person can set after how many days a finished subagent's history is deleted.
- A person can see which subagents' histories are deleted next.

Backup:

- A person can restore a session whose machine is gone.
- A person can restore a mod's data whose machine is gone.
- A person can restore the Board when every machine that held it is gone.
- A person can set how often their sessions are backed up.
- A person can set how long the backup keeps the sessions of a role or an agent. (not built)
- A person can keep the backup in their own Cloudflare account.

Machines:

- A person can list their machines, and see which are connected.
- A person can add a machine.
- A person can invite a machine that SSH does not reach.
- A person can remove a machine.
- A person can set the folder a missing repository is cloned into.
- A person can read the Board of any of their machines.
- A person can check what is wrong with anyhost on a machine, and how to fix it.
- A person can start Claude Code from the Herdr app as a session anyhost lists.

Agents:

- An agent can list the agents of every machine, and the ones it started.
- An agent can start an agent on any machine, with its task, title, model, and effort.
- An agent can message an agent on any machine.
- An agent can read an agent's screen or its messages on any machine.
- An agent can answer another agent's permission prompt.
- An agent can hear that an agent it started waits for an answer.
- An agent can put an agent to sleep, and restart it.
- An agent can show an agent on the person's screen.
- An agent can open an agent on its own machine.
- An agent can move an agent to another machine.
- An agent can fork an agent onto a new task.
- An agent can archive, settle, snooze, and delete an agent.
- An agent can list, add, and remove machines.

Mods:

- A mod author can keep small values that every machine of the person has.
- A mod author can keep files in the person's backup.
- A mod author can keep a database that every machine of the person has.
- A mod author can archive a session, and hear when one is archived.
- A mod author can list, add, invite, and remove the person's machines, and hear when they change.
- A mod author can start a session on a machine, and move one.
- A mod author can follow the person's session list as it changes.
### Precedent
PostgreSQL's autovacuum for the jobs. No deviation.
### API
- `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
- `cmod/Sessions`: the sessions of the machines that are off
- `cmod/Board`: the Boards of the machines that are off
- `cmod/Devices`: the person's other machines, and cmod's messages to them
- `cmod/Repository`: files kept in the person's R2
- `anyhost/Machines`: lists, adds, removes, and starts sessions on machines
- `anyhost/KeyValue`: small values that every machine has
- `anyhost`: the command a person and an agent run
- `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui

None changes.
### Depends on
- cmod 33.9.0 or later: `cmod/Database`, `cmod/Sessions`, and `cmod/Workspace`
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: [0001](../../architecture/decisions/0001-r2-backup-interval.md) sets how often the backup writes, which stays.

Designs: [a new session moves at once](../a-new-session-moves-at-once/design.md) made the first move of a new session possible, and this one makes it fast.

## Overlaps
none

## Plan
1. The uploads of moves run in their own line. A move right after a restart then takes the time its session needs.

## Verification
- `bun test --cwd cli ./tests/move.test.ts`: a move ends while the backup of a large session is still held, and the seven other moves work as before.
- `bun test --cwd cli ./tests/keep.test.ts ./tests/takeover.test.ts ./tests/upload.test.ts`: keeping a session, losing it to another machine, and the backup's interval work as before.
- A move of a new test session, 6 minutes after the release restarts anyhost on the MacBook. Its log shows how long the upload took.

## Done when
- A move passes a busy backup. `bun test --cwd cli ./tests/move.test.ts` shows it.

## Revisions
1. The first design.
