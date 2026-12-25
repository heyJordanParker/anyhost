# You run and reach every session on any of your computers, and each session is one session

This is part 1 of [the one app](/Users/jordan/dotfiles/docs/designs/one-app-runs-your-agents/design.md). It holds the modules `sessions` and `computers`.

## Request

> we will start with sessions + session lifecycle management + the architecture around networking for sessions - both the centralized backend part and the per-machine workers;
> (Jordan, 12-25)

`sessions` holds the sessions and their lifecycle, and `computers` the network. The centralized backend part is crew server, and the per-machine worker is crew node.

> we will work on this design in parallel to & aligne to the big picture design, then start planning the next as we build it that part, and repeat until the full big picture design is done; I'll help with the orchestration & breaking down of things
> (Jordan, 12-25)

The Plan is cut into steps.

## Related requests

> a "MOVE" action should just MOVE the f*cking session. HOW we move the session is internal.
> (Jordan, 12-23)

> if the machine is offline, we STILL MOVE THE SESSION.
> (Jordan, 12-23)

His other words on these systems are in [related-requests.md](related-requests.md).

## Problem

Jordan runs his agents' sessions on several computers, all day. cmod starts, stops, and messages them. anyhost lists, moves, and reaches them on other computers. Each keeps its own state of the same session, and both know Claude Code.

One case: on 12-25 a session was moved to the Mac Studio and stayed on the MacBook. anyhost gave it to the Mac Studio, and cmod there refused to open it, because its own record still named the MacBook. About 90 of cmod's 273 fixes in one week were for a session's start, its end, or a message to it.

## Why

A session has one record and one owner, so opening, moving, and messaging it work the same on every computer, for any harness.

## Goal

> one app that does everything & has a server & client code

## Current state

A session's computer stands in anyhost's relay in Cloudflare and in cmod's record. Its state stands in cmod's record, Claude Code's list, herdr-core, and anyhost's list. With the relay out of reach, nobody can move a session.

## Solution

The computer that holds a session runs it and writes what it does. crew server knows every session, keeps what Jordan decides about each, and alone decides who takes a session over from a computer that is off. Computers call each other directly.

## User's perspective

- A move works on the first try, also from a computer that is off.
- After a move, the agent has its code.
- With crew server down, each computer opens, starts, and runs its own sessions.
- What stays: every Capability and every screen.

## UX

Jordan moves an agent from his closed MacBook to the Mac Studio. He asks for the move as today. The agent goes on with its conversation, at most about 5 minutes behind. Its first turn brings its own edits into the folder and names each file that stayed behind.

Changes against today, which he has not approved yet:

- **A move into a folder with no changes:** the agent brings its uncommitted code in with its first turn. Today anyhost writes it into the folder before the turn.
- **A move into a folder that has changes:** the agent has its code. Today anyhost leaves it out, and only a log says so.
- **A session younger than its first backup, on a computer that is off:** it says that no copy exists yet, and moves once that computer is on. Today it says "Kept here".
- **A computer whose network returns:** a session in a turn stands still for about 0.2 s, and for 1 s at most.

UX.md: none until he has answered.

## Architecture

```diff
- relay in Cloudflare       decides who holds a session
- anyhost on each computer  lists and moves sessions
- cmod on each computer     runs and messages sessions
+ crew server, one, on dev-nbg-1
+   writes: marks, takeovers
+   keeps to read: each session's row of the list
+ crew node, one per computer
+   writes: its sessions' records, messages, finished moves
+   keeps to read: each session's place
+ harness adapter, one per harness, inside the node
+   runs the process, reads its conversation
  R2: the backup, read when a computer is off
```

[map.html](map.html) draws the systems, a session's states, a move, and a computer's network.

An app calls the node beside it. That node answers itself, calls the node that holds the session directly, or reads the backup when that computer is off.

**Who writes what**

- **The holder writes** the session's state, title, conversation, and messages, a new session's first place, and an agent's main session.
- **crew server writes** the marks: pinned, archived, settled, snoozed, deleted, read, stage, and tags. A mark set while it is down waits on the node, with its time, and the later time wins.
- **A place is `{ session, computer, move }`,** and `move` counts the session's moves. The higher count wins everywhere.

**A move, a network that returns, and the code of a session** stand step by step in [moves.md](moves.md), with what was tried.

**The backup** is restic, every 5 minutes on each computer. It holds the newest version of each session and of its code, and [moves.md](moves.md) gives its limits and its cost. How long a session stays is decided in [its own design](/Users/jordan/Developer/anyhost/docs/designs/the-backup-keeps-what-a-role-says/design.md).

**The five questions**

1. Yes, VMware vSphere, for sessions and their network. The deviations stand under `sessions`.
2. Yes. It replaces Fly.io for moves and Kubernetes for placement in anyhost's Precedent.md. GitLab stays the Precedent of the whole app, and restic that of the backup.
3. Four facts, each stored once: a session's record, its place, its marks, and a message.
4. No. Two projects each hold a session's place and state today, so both parts go.
5. Yes, under each module's API.

**Decision:** [sessions-copy-vsphere](decision.md), whole. It replaces anyhost's 0001 and 0003.

## sessions, `crew/sessions/`

### Capabilities

Every line of today moves here unchanged: Sessions of cmod, and Sessions, Order, and Agents of anyhost. The whole list is in [sessions-capabilities.md](sessions-capabilities.md).

### Precedent

VMware vSphere: vCenter is crew server, an ESXi host is crew node, a virtual machine is a session, vMotion is a move, and vSphere HA is a move off a computer that is off. systemd stays the Precedent for one session and its messages on its computer.

- Deviation: vSphere stops a second copy with a lock on storage both hosts reach. Our computers share no storage, so an old copy can run until its computer reaches crew server. A command that already reached the internet, such as a `git push`, can't be taken back.
- Deviation: crew server never restarts a session elsewhere by itself <- a sleeping MacBook looks like a dead one.

### API

Each call takes a session wherever it is. An app, the command, and an agent's tool make the same call.

```text
list, search, read, follow          find sessions, and read them
start, fork                         a new session, on any computer
send, answer                        a message, or the answer to its open question
open, sleep, restart, stop, end     its process
move                                to another computer
update, mark                        its title, model, effort, agent; Jordan's marks
compact, reload                     its conversation, its plugins
delete, restore
```

A harness adapter fills in the interface Harness. cmod's orchestrator writes it here, with the states of a session and of a message.

### Depends on

computers, and herdr-core, which keeps each session's terminal.

## computers, `crew/computers/`

### Capabilities

Every line of anyhost's Backup, Machines, and Mods moves here unchanged. The whole list is in [computers-capabilities.md](computers-capabilities.md).

### Precedent

VMware vSphere for the server and its computers, and restic for the backup.

### API

```text
list, add, invite, remove           computers
call                                a request to another computer, sent directly
backup, restore                     what a computer keeps in R2
put, take                           a session's code, as a git ref
```

### Depends on

git, restic, and R2.

## Related work

Decisions: cmod's [0001](/Users/jordan/Developer/cmod/docs/architecture/decisions/0001-systemd-is-the-precedent-for-sessions-and-messages.md) holds inside one computer, and anyhost's 0006 on the backup's size holds.
Designs: cmod's [one record](https://github.com/heyJordanParker/cmod/blob/628d02dc/docs/designs/one-record/design.md) gives a session's record and states. This design replaces [the design without a server](/Users/jordan/Developer/anyhost/docs/designs/sessions-live-on-their-computer/design.md).

## Overlaps

- Start, message, fork, move, and answer a session: cmod and anyhost both list them. Owner: sessions.
- Which computer holds a session: cmod's record and anyhost's relay. Owner: sessions, by the holder's last write.
- An agent's main session: sessions, and part 2 owns the rest of an agent.

## Plan

1. crew node runs new sessions on one computer, beside cmod.
2. crew server and direct calls: one list, and every call on any computer.
3. The backup, and moves with their code, also from a computer that is off.
4. Today's sessions change over, one computer after the other. A session that crew holds carries crew's id in cmod's `device` field, so cmod refuses to open it. crew answers cmod's calls for that id from the first day.
5. The relay, anyhost's program, and cmod's sessions are deleted.

Still open before the design goes to review: a pause of a session with a screen and a running command, the harness interface with the states of a session and a message, the upload's time, and a PHP# that can open a WebSocket and hold one for each computer.

Jordan decides whether the backup may hold the newest code.

## Verification

- A kill after each step of a move leaves one running copy, and each waiting message enters once.
- With crew server stopped, each computer opens, starts, and messages its own sessions.
- A computer is cut off, its session is taken over, and the network returns: the old copy ends, and its extra turns are a conflicted copy.
- A moved agent has its own edits, the folder is on the branch it was on, and no file of another session changed.
- A session of 5 minutes moves from a computer that is off.

## Done when

- Jordan approved the architecture.
- His sessions run on it, and `cmod sessions` and anyhost's program hold none.

## Revisions

- 1: the first design.
- 2: the drawings, and the line that keeps an agent on the folder's branch, tried.
