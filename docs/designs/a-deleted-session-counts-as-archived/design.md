# A deleted session closes its tab without anyhost's own tab code

## Request
Jordan asked for an open that always finishes, and the split accepted for it gives Herdr's tabs to cmod and the Herdr plugin:

> when I click open to a goddamn session - IT SHOULD FUCKING OPEN. EVEN IF I DON'T STAY FOCUSED AND LOOKING AT THE FUCKING LOADING BAR

anyhost can delete its own opener and tab code only once nothing else needs it. This design takes away one of the needs left: closing the tab of a deleted session.

## Related requests
> note: archiving the sesssion should also close the runner it has (arhciving is a sign I'm done with this session & we should open up its' resources; I should also be able to always restore it if I need to given our setup)
> <cite>Jordan, 11-14</cite>

> when I close/archive/delete a session I often get in the drag & drop state & the UI is trying to a) move the session or b) create a split from the session (that I just archived/deleted); that shoulndn't happen categoriclaly & needs a cleaner state machine
> <cite>Jordan, 11-20</cite>

## Problem
Jordan deletes a session and its tab has to go. cmod's Workspace holds the tabs and closes the ones `cmod/Archive` names, but anyhost names only archived sessions there. So for a deleted one, anyhost closes the tab itself, from terminal labels. That is one of three programs acting on one tab, and anyhost shipped 11 fixes for what that broke since 12-13. Today 113 sessions are deleted and 97 are purged, and cmod hears of none of them.

### Cause
`archivedNow` in `cli/src/serve.ts` keeps only the state `archived`. `closeEndedTabs` beside it uses `ENDED`, which is archived, deleted, and purged.

With it taken away: `archivedNow` reads `ENDED`, and the new test in `cli/tests/archive.test.ts` passes.

With it back: the same test waits 60 seconds for the `Change` of a deleted session and fails.

## Why
cmod hears of every session Jordan put away from one place, so anyhost's tab code can go.

## Goal
none

## Current state
A deleted session's tab closes, and only because anyhost closes it.

## Solution
`archived` lists deleted and purged sessions too, and `Change` tells when one is deleted and when it is restored. cmod's Workspace then closes a deleted session's tab as it closes an archived one's.

## User's perspective
Nothing looks different in Herdr. A deleted session's tab closes, and an open restores the session, as today.

## UX
none

## Architecture
```text
anyhost serve     computes each session's one state from the marks
  cmod/Archive
    archived()    - archived
                  + archived, deleted, and purged
    Change        + also on a delete and on a restore
cmod serve        hears it, closes the session's panes, and ends the session, as today
anyhost serve     closeEndedTabs still closes the tab too, until the opener is deleted
```

cmod ends a session that `Change` names and that still runs. anyhost ends a session it deletes today, so both ask for the same end. No session that is deleted or purged has a pane in the Workspace now, so the first start with this version closes none.

It refuses no Agent anything, and adds no wait: the list is the one `archived` reads today.

1. **One Precedent?** Yes, T3 Code's one state for each session, which both answers now read.
2. **Does it still hold?** Yes. It completes the split in which cmod holds the layout.
3. **First principles?** One fact, whether Jordan put a session away. The marks store it once.
4. **Does today's Architecture support it?** Yes. `ENDED` names these three states already.
5. **One simple call?** Yes, `archived`, with no option.

It adds, moves, and deletes no data and no file. It adds no Decision.

## anyhost, `/`
### Capabilities
None changes. It serves "A person can delete a session for all their machines."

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
T3 Code's sidebar, which computes one state for each session from its timestamps. No deviation.
### API
```diff
-- `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
+- `cmod/Archive`: archives and unarchives a session, lists the archived and deleted ones, and tells each change
 - `cmod/Sessions`: the sessions of the machines that are off
 - `cmod/Board`: the Boards of the machines that are off
 - `cmod/Devices`: the person's other machines, and cmod's messages to them
 - `cmod/Repository`: files kept in the person's R2
 - `anyhost/Machines`: lists, adds, removes, and starts sessions on machines
 - `anyhost/KeyValue`: small values that every machine has
 - `anyhost`: the command a person and an agent run
 - `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui
```
The methods and the event keep their names and their shapes.
### Depends on
- cmod 33.9.0 or later: `cmod/Database`, whose documents hold the marks, and `cmod/Sessions`, which runs the sessions
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: none

## Overlaps
Closing the tab of a session put away: cmod's Workspace owns it. anyhost's `closeEndedTabs` goes with anyhost's opener.

## Plan
1. `archivedNow` reads `ENDED`. cmod then closes a deleted session's tab.

## Verification
- `bun test --cwd cli ./tests/archive.test.ts`: a deleted session is in `archived` on two machines, and each is told of the delete and of the restore.
- `bun test --cwd cli ./tests/delete.test.ts`: a delete and an open that restores work as before.

## Done when
- `archived` lists a deleted session, and `Change` tells its delete and its restore. `bun test --cwd cli ./tests/archive.test.ts` shows it.

## Revisions
1. The first design.
