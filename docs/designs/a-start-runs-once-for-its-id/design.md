# A session starts once on another machine, also when the first answer was lost

## Request
The review of the web app that Jordan asked for on 12-25 found this fault, and the web app's orchestrator asked anyhost for its part:

> have our web agent review its implicit state machines & explicit state machines & design this cleanly; this has been VERY dodgy

This design does anyhost's part of "design this cleanly": a start that the web app sends again under one id starts one session.

## Related requests
none

## Problem
Jordan starts a session on another machine from the web app. The app or its server restarts before the answer comes back, so the app can't tell whether the session started. He presses Return again, and a second session starts on the same prompt. The web app's orchestrator reproduced it in a test browser: one lost answer, two Returns, two starts. How often Jordan has hit it is unknown.

### Cause
`start` of `anyhost/Machines` picks a new session id on each call and takes none from its caller. So two calls for one session look like two sessions.

With it taken away: `start` takes `id`, and three calls with one id run one session. The new test in `cli/tests/machines.test.ts` passes.

With it back: the same test gets three ids and three sessions, and fails.

A second cause shows once the id is passed on. A session that sleeps has no process, so the third call starts it again. With the claim read below taken away, the test counts two starts, and fails.

## Why
Jordan can press Return again after a restart and still has one session on his prompt.

## Goal
none

## Current state
A second call of `start` always starts a second session.

## Solution
`start` takes the caller's `id`. A start whose id a machine already holds answers that session and starts nothing.

## User's perspective
A new session on another machine starts once, however often the app sends it. Every caller that gives no id gets what it gets today.

## UX
none

## Architecture
```text
web app            keeps the id with the prompt it has not seen answered
  start(machine, folder, prompt, { id })
anyhost serve      + reads who holds the id
                   + held: answers the session, and starts nothing
                   not held: asks the relay to place it, as today
relay              one claims row for each session id
other machine      starts the session under that id with cmod, as today
```

The claims row already says which machine holds each session, and `startNew` did not read it. The read sits in `startNew`, so a start through cmod for a machine that is off gets it too. That start already takes an id.

A row that still holds a start's spec is a start under way. A second call then waits for the same row, and both calls get the one session.

It refuses no Agent anything.

1. **One Precedent?** Yes, cmod's `sessions.start`.
2. **Does it still hold?** Yes. Placement stays Kubernetes' desired state, where one name is one object.
3. **First principles?** One fact, which machine holds a session id. The claims row stores it once, and whether a start is a repeat is worked out from it.
4. **Does today's Architecture support it?** Yes. The row, the id in `startNew`, and `--id` on the other machine all exist.
5. **One simple call?** Yes, `start`, with one more option.

It adds, moves, and deletes no data and no file. It adds no Decision.

## anyhost, `/`
### Capabilities
None changes. It completes "A mod author can start a session on a machine, and move one."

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
cmod's `sessions.start`: "a start whose id already runs or has a conversation answers that session and starts nothing, so a caller that records the id first can retry". No deviation.
### API
The names of the Public API stay as they are:


- `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
- `cmod/Sessions`: the sessions of the machines that are off
- `cmod/Board`: the Boards of the machines that are off
- `cmod/Devices`: the person's other machines, and cmod's messages to them
- `cmod/Repository`: files kept in the person's R2
- `anyhost/Machines`: lists, adds, removes, and starts sessions on machines
- `anyhost/KeyValue`: small values that every machine has
- `anyhost`: the command a person and an agent run
- `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui

One call of `anyhost/Machines` changes:
```diff
  machines()  candidates()  adding()  add(target)  invite()  remove(machine)
- start(machine, folder, prompt?, { agentType? })
+ start(machine, folder, prompt?, { agentType?, id? })
  move(session, machine)
```
### Depends on
- cmod 33.9.0 or later: `cmod/Database`, whose documents hold the marks, and `cmod/Sessions`, which runs the sessions
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: [a start names its agent](../a-start-names-its-agent/design.md) put `agentType` into the same options.

## Overlaps
none. The web app keeps the id until it has the answer. cmod decides a repeated id on the machine that runs the session, and anyhost decides it across machines.

## Plan
1. `start` takes `id`, and `startNew` reads the claim first. A mod author can then send a start again.

## Verification
- `bun test --cwd cli ./tests/machines.test.ts`: two starts at once and a third once the session sleeps answer the same session, and one session ran.
- `bun test --cwd cli ./tests/new.test.ts`: starts with no id work as before.

## Done when
- `start` called again with one `id` answers the same session, and one session runs. `bun test --cwd cli ./tests/machines.test.ts` shows it.

## Revisions
2. The relay is named by its file.
1. The first design.
