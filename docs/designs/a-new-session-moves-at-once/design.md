# A session moves to another machine at once, however new it is

## Request
> we also need to make sure that our session moves work, because I'll be setting up a new machine soon & will want it to tkae over a lot of our work
> <cite>Jordan, 12-18</cite>

A move of a session that started minutes ago works, as a move of an older one does.

## Related requests
> we can move sessions is the capability
> if the machine is offline, we STILL MOVE THE SESSION.
>
> *I* can f*cking move sessions. I don't know and or care about if the session is coming from f*cking backup live or whatever. That shouldn't fukcing concern me & should stay f*cking internal.
> <cite>Jordan, 12-23</cite>

A move while a machine is off is not part of this design.

## Problem
Jordan starts a session and moves it to another machine within its first 15 minutes. anyhost prints "Kept here", though nobody pressed Keep it here, and the session stays. On 12-25 Herdr's agent tried it four times on two new test sessions of the MacBook, and none moved. On 12-18 the same happened to a session opened a minute before.

### Cause
A session is in no list and has no holder in the relay until its first upload, which runs every 900 seconds. The other machine takes a session as soon as the relay's row wants it there. It reads the lists first and asks for the claim after that. So it met a session that no machine lists, failed, and took its wish back. The machine that ran the session read that as a move the person called off, and printed "Kept here".

`move` now claims the session first, which was half of the fix. Version 0.33.1 had only that half, and a real move of a 2 second old session from the MacBook to the Mac Studio still ended with "Kept here". The Mac Studio logged "No machine lists the session" 0.3 seconds after the move began.

With it taken away: the other machine asks for the claim before it reads anything, hears that the first one still holds it, and waits. The test in `cli/tests/move.test.ts` moves the session once its turn ends.

With it back: the same test ends with "anyhost-a could not take the session: No machine lists the session".

## Why
A move works from a session's first minute, so Jordan never has to press it again.

## Goal
none

## Current state
A move of a session that is not uploaded yet always fails. Once it is uploaded, a move works.

## Solution
`move` claims the session for the machine that runs it, and only then asks for the other one. The other machine claims it before it reads the lists, so it waits until the first one lets go. A move that the other machine called off says why, and no longer that it was kept here.

## User's perspective
A move of a new session works on the first try. Nothing else changes.

## UX
A move that the other machine could not take says so with its reason, as a failed move already does. It said "Kept here", which is the line for Keep it here.

## Architecture
```text
move, on the machine that runs the session
+ claim             the relay's row names this machine as the holder
  want              the row names the machine it should run on
  upload, seal      every byte is in R2
  forget            the row names no holder, so the other machine may take it
other machine
+ claim             refused while the row names a holder, so it waits for the forget
  restore, run      reads the lists and R2 only once it holds the session
```

The claims row says who may take a session: a row with no holder means that its last one let it go. A session that never had a row reads the same, and `move` was the one step that let another machine see it. `start` on another machine already claims first.

It refuses no Agent anything.

1. **One Precedent?** Yes, Kubernetes' desired state, as Precedent.md says. A Pod is bound to a node before another one is asked for.
2. **Does it still hold?** Yes. The holder and the wanted machine stay the two values of one row.
3. **First principles?** One fact, which machine holds the session. The claims row stores it.
4. **Does today's Architecture support it?** Yes. `takeClaim` is the call every start and restore makes.
5. **One simple call?** Yes, `move`. The claim is inside it.

It adds, moves, and deletes no data and no file. It adds no Decision.

## anyhost, `/`
### Capabilities
None changes. "A person can move a session to another machine" becomes true for a new session.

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
Kubernetes' desired state, for where a session runs. No deviation.
### API
```text
- `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
- `cmod/Sessions`: the sessions of the machines that are off
- `cmod/Board`: the Boards of the machines that are off
- `cmod/Devices`: the person's other machines, and cmod's messages to them
- `cmod/Repository`: files kept in the person's R2
- `anyhost/Machines`: lists, adds, removes, and starts sessions on machines
- `anyhost/KeyValue`: small values that every machine has
- `anyhost`: the command a person and an agent run
- `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui
```
None changes.
### Depends on
- cmod 33.9.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: none

## Overlaps
none

## Plan
1. `move` claims the session before it asks for the other machine. A new session then moves.
2. The other machine claims the session before it reads the lists, and a move it calls off names its reason.

## Verification
- `bun test --cwd cli ./tests/move.test.ts`: a session that was never uploaded moves, and the other machine runs it with its messages. The six other moves work as before.
- `bun test --cwd cli ./tests/keep.test.ts`: Keep it here still keeps a session.
- A move of a new test session from the MacBook to the Mac Studio, once the release is out.

## Done when
- A session that nobody uploaded yet moves on the first try. `bun test --cwd cli ./tests/move.test.ts` shows it.

## Revisions
1. The first design.
2. The other machine claims first too, because a real move with 0.33.1 still failed.
