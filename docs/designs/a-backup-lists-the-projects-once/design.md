# Jordan never has to quit anyhost for its memory

## Request
12-26:
> check what's going on with my performance; I had to quit anyhost (8 gigs of ram), ollama, and restart tht one bloaty thing that OSX has to remove our memory pressure

**8 gigs of ram:** the memory macOS counts for the process `anyhost serve`. macOS recorded a peak of 8,468 MB. This design ends that peak.

## Related requests
12-26:
> I do NOT want to hear any more excuses that "the mac is overloaded". Shit should be fast & not accumulate.

The peak also costs processor time, which goes with it.

## Problem
Jordan works beside about 40 Claude Code sessions, and anyhost takes 8 GB of his Mac's 64 within minutes of its start. It falls back to under 1 GB a minute later, and comes back with the next start or hourly check. He quit it by hand on 12-26.

### Cause
1. Jordan quit anyhost because its server held 8 GB. The server's own memory report, taken during the first backup after a start, shows 7,746 MB, with 2,063,040 errors, 12.6 million promises, and 96,027 file handles in it.
2. Each error is a folder that doesn't exist. `filesOf` in `cli/src/transcript.ts` looks for one session in every folder of `~/.claude/projects`. The MacBook has 941 of them. The backup asked for 2,443 sessions at once, which makes 2.3 million lookups.
3. 2,391 of those sessions have no transcript, only files such as hook settings, so the backup never records them. Each check of all files, at a start and every hour, finds them new and asks again.

**Root cause:** the upload of each session finds its files alone, though one backup holds thousands of sessions. Nobody decided what a backup reads once for all of them.
**Also causes:** the backup that read the whole prompt history once for each prompted session, 1.2 GB for 15 of them. `linesOf` in `cli/src/capture.ts` ended that. Searched in the designs of all projects and on the Board.
**Proof:** the same lookup for 200 sessions on the MacBook's folders takes 627 MB and 4.9 processor seconds. With one listing for all of them it takes 29 MB and 0.2. All 2,443 take 49 MB and 0.4.
**Decided by:** anyhost's orchestrator.

## Why
The Mac keeps its memory for the work on it.

## Goal
none

## Current state
A backup after a start, or after the hourly check, takes up to 8 GB and tens of processor seconds.

## Solution
A backup lists the project folders once, and every session in it finds its files in that list.

## Ways
| What he wants | One list for each backup | A limit on sessions at once | A record for each session with no transcript |
| --- | --- | --- | --- |
| anyhost never takes 8 GB | yes | yes | no |
| "Shit should be fast" | yes | no | yes |
| Every session is backed up, as today | yes | yes | yes |

The limit keeps all 2.3 million lookups: 200 sessions alone cost 4.9 processor seconds. The record helps from the second check on, and the first one on a computer still does every lookup.

## User's perspective
Nothing looks different. The backup after a start no longer fills the Mac's memory, and ends sooner.

## UX
none

## Architecture
```text
before
  a backup of N sessions, on a computer with P project folders
    isHeavyUpload    each session looks in all P folders
    uploadSessions   each session looks in all P folders again

after
  a backup of N sessions, on a computer with P project folders
  + projectEntriesOnce   lists the P folders, when the first session asks
    isHeavyUpload        each session takes its entries from that list
    uploadSessions       each session takes its entries from the same list
```

The list lives as long as its backup, and nothing stores it. A transcript that appears after the list was made is heard by the file watch, as any new file is, and goes up with the next backup. It refuses no Agent anything.

1. **One Precedent?** Yes. restic scans a folder once for each snapshot.
2. **Does it still hold?** Yes, no Module's Precedent changes.
3. **First principles?** One fact: which project folder holds which session. The disk stores it, and a backup reads it once.
4. **Does today's Architecture support it?** Yes. A backup is already one call for all its sessions.
5. **One simple call?** Yes. `uploadSessions` makes the list itself when its caller has none.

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
restic, as `Precedent.md` says for the backup in R2. No deviation.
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
- cmod 36.0.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: none

Other projects: none

## Overlaps
none

## Verification
- `bun cli/timed.ts bun test --cwd cli ./tests/capture.test.ts`: a backup of 300 sessions with no transcript, on a computer with 150 project folders, grows by less than 40 MB. It grows by 7, and by 167 without the change.
- On the MacBook, `footprint` of the server through its first 20 minutes stays under 1.5 GB.

## Done when
- The recorded peak of the server after a start, its first backup, and an hourly check on the MacBook is under 1.5 GB.

## Revisions
- 1: the first.
