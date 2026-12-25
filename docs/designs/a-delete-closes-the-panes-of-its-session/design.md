# A delete closes the panes of its session through cmod's Workspace

## Request
Jordan asked for an open that always finishes, and the split accepted for it gives Herdr's tabs to cmod and the Herdr plugin:

> when I click open to a goddamn session - IT SHOULD FUCKING OPEN. EVEN IF I DON'T STAY FOCUSED AND LOOKING AT THE FUCKING LOADING BAR

anyhost can delete its own opener and tab code only once nothing else needs it. This design takes away one of the needs left: closing the tab of a deleted session.

## Related requests
> note: archiving the sesssion should also close the runner it has (arhciving is a sign I'm done with this session & we should open up its' resources; I should also be able to always restore it if I need to given our setup)
> <cite>Jordan, 11-14</cite>

> when I close/archive/delete a session I often get in the drag & drop state & the UI is trying to a) move the session or b) create a split from the session (that I just archived/deleted); that shoulndn't happen categoriclaly & needs a cleaner state machine
> <cite>Jordan, 11-20</cite>

> why do I see a deleted session in the main session list? how did this session get deleted in the first place? I haven't deleted a session & don't even know how to delete
> <cite>Jordan, 11-11</cite>

On 12-01 he gave the two states separate purposes: an archive says "I'm done here", and "a trash or something like that" is for an agent when "I'm not using this & I don't care about it". So a delete is never told as an archive.

## Problem
Jordan deletes a session and its tab has to go. cmod's Workspace holds the tabs, but a delete never tells it. So anyhost closes the tab itself, from terminal labels. That is one of three programs acting on one tab, and anyhost shipped 11 fixes for what that broke since 12-13.

### Cause
`deleteSession` in `cli/src/serve.ts` marks the session deleted and ends its process, and makes no call to `cmod/Workspace`.

With it taken away: `deleteSession` closes the session's panes, and the new test in `cli/tests/archive.test.ts` passes.

With it back: the same test finds no pane closed, and fails.

## Why
The Workspace hears of a delete from the delete itself, so anyhost's code that closes tabs can go.

## Goal
none

## Current state
A deleted session's tab closes, and only because anyhost closes it.

## Solution
A delete asks cmod's Workspace to close each pane that shows the session, with the `close` operation every app uses. `cmod/Archive` stays as it is: it lists archived sessions only, and tells only archives.

## User's perspective
Nothing looks different. A deleted session's tab closes, and an open restores the session, as today. No list changes, because no program is told anything new about archived sessions.

## UX
none

## Architecture
```text
before
  a delete, from any app
    anyhost serve   writes the Deleted mark, ends the process
    anyhost serve   closes the tab, found by terminal labels

after
  a delete, from any app
    anyhost serve   writes the Deleted mark, ends the process
  +   cmod/Workspace  get, then change { close, panes }
  +     cmod serve    takes the panes out of the one layout of all computers
    anyhost serve   still closes the tab by labels too, until that code is deleted
```

`deleteSession` is the one path of every delete: Herdr, the web app, the command, an agent's tool, and `cmod sessions delete`, which anyhost hears as `cmod/Sessions`' `deleted`. The layout is one for all computers, so the computer that deletes asks once, and no other has to hear of it.

`close` archives a session no other pane shows, before the pane leaves. So a deleted session that had a pane also gets an Archived mark. The Deleted mark outranks it, so the session never enters `archived`, and an open restores it to the inbox, because a restore is newer than that Archived mark. The test covers both.

A session purged by age had no terminal on screen, which `purgeRefusal` checks, so only a delete needs this.

When cmod can't close the panes, the delete answers with the reason. The mark stays, and a second delete closes them. It refuses no Agent anything.

1. **One Precedent?** Yes. cmod's Workspace copies tmux, where a program that ends a window's work asks the server to close it.
2. **Does it still hold?** Yes. T3 Code gives a session one state, and Archived and Deleted stay two.
3. **First principles?** Two facts: that Jordan deleted the session, which the marks store, and which panes show it, which the Workspace stores.
4. **Does today's Architecture support it?** Yes. The Workspace has the call, and every delete has one path.
5. **One simple call?** Yes, `delete`. The panes are closed inside it.

It adds, moves, and deletes no data and no file. It adds no Decision.

## anyhost, `/`
### Capabilities
None changes. It serves "A person can delete a session for all their machines." "A mod author can archive a session, and hear when one is archived" stays exact: that author hears no delete.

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
None changes. cmod serve is the only program in our projects that reads `cmod/Archive`, and it hears what it hears today.
### Depends on
- cmod 33.9.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: none

## Overlaps
Closing the tab of a deleted session: cmod's Workspace owns it. anyhost's `closeEndedTabs` goes in its own work, with anyhost's opener.

## Plan
1. `deleteSession` closes the panes that show its session. cmod then takes them out of the layout.

## Verification
- `bun test --cwd cli ./tests/archive.test.ts`: a delete closes the pane of its session and no other, `archived` never lists it, no `Change` tells it, and an open restores it out of Archived.
- `bun test --cwd cli ./tests/delete.test.ts`: a delete, a restore, and a subagent's delete work as before.

## Done when
- A delete closes the panes of its session in cmod's Workspace, and `cmod/Archive` never names that session. `bun test --cwd cli ./tests/archive.test.ts` shows it.

## Revisions
1. The first design.
2. Archived and Deleted stay two states. The delete closes the panes itself, and `cmod/Archive` no longer changes.
