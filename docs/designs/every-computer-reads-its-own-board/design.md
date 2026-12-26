# A list of the sessions waits for no Board of another computer

## Request
12-22:
> make sure that your entire app is F*CKING FAST

**your entire app:** cmod, with every app and agent that reads its sessions. Each of those reads waits for anyhost's Board. This design ends that wait.

## Related requests
12-26, about the Mac:
> I do NOT want to hear any more excuses that "the mac is overloaded". Shit should be fast & not accumulate.

## Problem
Jordan opens the web app or Herdr, and an agent looks for a session. On 12-26 at 16:01 UTC, 23 lists and reads of sessions on his Mac took 3 to 11 seconds. At 16:10 UTC he opened a thread in the web app and got its empty outline with "Try again".

### Cause
1. A list of the sessions, and a read of one, shows the task each agent holds, so cmod asks the Board for the claimed tasks.
2. For that list cmod also asks each mod that provides a Board, and waits up to 10 seconds. On this Mac that is only anyhost.
3. anyhost answers with the Boards of the computers that are off, from copies it takes from R2. All four computers were on, so the answer was empty, and cmod still waited for it.

**Root cause:** anyhost's decision of 12-11 to provide the Board of an off computer from R2. Then each computer held only its own Board. Since 12-20 every computer holds the whole Board, and anyhost itself copies it. The older way stayed.
**Also causes:** the slow lists of threads and tasks on the Board in the same minutes.
**Proof:** six waits ended between 10.01 and 10.20 seconds, and the wait for a mod's Board is the only limit of 10 seconds on that path. The new test in `cli/tests/board.test.ts` fails on today's code, because anyhost offers `cmod/Board`, and passes without it.
**Not found:** what kept anyhost from answering for 10 seconds. An answer of its server that does no work took 1.4 ms in the middle of 1,535 tries, and up to 1.5 seconds while the Mac was at its busiest.
**Decided by:** anyhost's orchestrator for the solution, and Jarvis for the deletion.

## Why
Jordan and his agents get the list of sessions, and the lists of the Board, as soon as cmod has them.

## Goal
none

## Current state
Each list of sessions, threads, or tasks asks anyhost too, and waits for it.

## Solution
anyhost offers no Board. cmod reads the posts of every computer, also of one that is off, from the Board it holds itself.

## Ways
| What he wants, and what Users have | Delete anyhost's Board | Offer it only while a computer is off | A shorter wait in cmod |
| --- | --- | --- | --- |
| "make sure that your entire app is F*CKING FAST" | yes | no | no |
| A person can read the Board of any of their machines | yes | yes | yes |

- **Offered only while a computer is off:** each list waits again as soon as one sleeps, and the answer holds only files from before 12-20.
- **A shorter wait:** each list still waits, up to the new limit, for an answer with nothing in it.

**Every computer holds the whole Board.** I counted the Board's entries made before 12-26 16:10 UTC in the database of each computer, by the computer that wrote them. All four computers gave the same numbers:

| Written on | Entries on each of the four |
| --- | --- |
| Jordan's MacBook | 357,853 |
| boxy | 16,054 |
| the Mac Studio | 8,557 |
| dev-nbg-1 | 787 |

## User's perspective
Lists of sessions, threads, and tasks no longer wait for anyhost. Every post stays readable, whichever computer is off.

A post made on a computer in the moment before it goes off, and not copied yet, shows once it is back. That is so today too, because the copies in R2 that anyhost read hold no post since 12-20.

## UX
none

## Architecture
```text
before
  cmod serve      holds the whole Board, and asks every provider of cmod/Board for more
    anyhost serve   takes the Board files of each computer that is off from R2,
                    keeps them in boards/<computer>, and runs `cmod board --store` on them

after
  cmod serve      holds the whole Board, and answers from it
    anyhost serve   copies the Board between the computers through cmod/Database, as today
```

**The fault today:** two systems answer for the same posts. The posts of all computers belong to cmod's database `board`, and anyhost copies that database and reads nothing from it.

It refuses no Agent anything.

1. **One Precedent?** Yes, CouchDB: each node answers from its own copy, and the replicator only copies.
2. **Does it still hold?** Yes. The line on the Board in `Precedent.md` changes with it.
3. **First principles?** One fact, the Board, held whole on each computer. Nothing else has to answer for it.
4. **Does today's Architecture support it?** Yes, since 12-20.
5. **One simple call?** Yes. The three calls `thread`, `threads`, and `tasksList` of anyhost go.

**What it deletes:**

- `provide('cmod/Board')` in `cli/src/serve.ts`, with the copies it placed and forgot
- `placeBoard` and its helpers in `cli/src/resume.ts`
- the mark `board` of a session in the list, which only this used
- the folder `~/.local/state/anyhost/boards`, deleted by hand on each computer after the update. It is empty on the MacBook and dev-nbg-1, holds an empty folder on the Mac Studio, and one copied file on boxy.

**What stays:** the backup of the database `board` and its restore, and the Board files from before 12-20 in R2. It adds no data and no Decision.

## anyhost, `/`
### Capabilities
None changes. It keeps "A person can read the Board of any of their machines."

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
CouchDB's replicator, as `Precedent.md` says for sync. Its line on the Board changes:
```diff
- - cmod's Board travels with its machine and sessions: [...] and answers Board reads
-   for a machine that is off from its copy in `boards/<device>`.
+ - cmod's Board is one of cmod's replicated databases, so every machine holds all of
+   it, and anyhost answers no read of it. [...]
```
### API
```diff
  - `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
  - `cmod/Sessions`: the sessions of the machines that are off
- - `cmod/Board`: the Boards of the machines that are off
  - `cmod/Devices`: the person's other machines, and cmod's messages to them
  - `cmod/Repository`: files kept in the person's R2
  - `anyhost/Machines`: lists, adds, removes, and starts sessions on machines
  - `anyhost/KeyValue`: small values that every machine has
  - `anyhost`: the command a person and an agent run
  - `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui
```
### Depends on
- cmod 36.0.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: [a-board-read-names-its-account](../a-board-read-names-its-account/design.md) named the caller of the reads that go. [the-board-is-in-the-backup](../the-board-is-in-the-backup/design.md) backs up and restores the Board, and stays as it is.

Other projects: cmod needs no change.

## Overlaps
The Board had two owners for the posts of a computer that is off. cmod owns them now.

## Verification
- `bun cli/timed.ts bun test --cwd cli ./tests/board.test.ts`: anyhost offers cmod no Board. It fails on 0.34.5.
- `bun cli/timed.ts bun test --cwd cli ./tests/databases.test.ts`: a new computer still gets the Board from the backup.

## Done when
- After the release, `grep "claimed tasks [0-9]\{4,\} ms" ~/.local/share/cmod/services/cmod/cmod.log` on the MacBook names no new line, right after it and 30 minutes later, while three lists of every session run each time.

## Revisions
- 1: the first.
