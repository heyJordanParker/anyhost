# Each change anyhost makes to a session names who makes it

## Request
Jordan, 12-23:

> Why the f*ck can agents follow shit for me?

cmod answers it with accounts: each call that changes something names who makes it. This design does anyhost's part for sessions.

## Related requests
Jordan, 12-22:

> The testing user is something I requested specifically. It's not optional. We want a proper user system.

cmod builds the test user, and refuses it every change to a session before anyhost is asked.

## Problem
Jordan's sessions get mail from his other computers, and he starts sessions there. anyhost makes both changes in cmod without an account. The next major version of cmod refuses them, so the mail would never arrive and no session would start. Nobody has hit that yet, because cmod 36.0.0 still takes a change that names nobody.

### Cause
`cmod()` in `cli/src/device.ts` runs each `cmod sessions` command from a service, which has no session and no terminal, so cmod finds no account. `cli/src/serve.ts` also calls `cmod/Sessions` `update` and `send` without one.

With it taken away: `cli/tests/cmod-sessions.test.ts` passes, and each `update` and `send` holds its account.

With it back: the same three tests fail, because no account is there.

## Why
Mail and starts between Jordan's computers go on once cmod names every caller, and none of anyhost's own changes is made in his name.

## Goal
none

## Current state
Jordan messages and starts sessions on any of his computers. cmod can't tell who asked for the change.

## Solution
Mail names whoever sent it. Every other change is anyhost's own, as `app+anyhost`.

## User's perspective
Every action does what it does today. A message Jordan typed still reaches the session as his, and an agent's as that agent's.

## UX
none

## Architecture
```text
anyhost serve   ~ cmod sessions start, open, end, release, update   CMOD_AS=app+anyhost
                ~ cmod/Sessions.update, a session's repository      as app+anyhost
                ~ cmod/Sessions.send, mail from another computer:
                    the account it names                            as that account
                    'person', from cmod 36.0.1 and older            as person, by type
                    a session in `from`                             as person+<session>
                    nobody                                          as app+anyhost
the mod         ~ start and send of @cmodjs/core 36                 as the agent's session
cmod serve      checks the account of each change
```

`cmod()` sets `CMOD_AS` in one place, so a new command names its account too. A command that runs in an agent's session still counts as that session, because cmod reads the session first.

The computer that holds the session works the account out, so mail from an older anyhost names one too.

A start on another computer is `app+anyhost`, also when Jordan pressed it, because the program on that computer runs it. cmod checks the account of a start and stores none. The agent that asked stands in `--parent`, as today.

It refuses no Agent anything.

1. **One Precedent?** Yes, GitHub's accounts, which cmod copies.
2. **Does it still hold?** Yes. The Precedent of anyhost does not change.
3. **First principles?** One fact, who makes the change. The caller names it, and anyhost stores nothing.
4. **Does today's Architecture support it?** Yes. Every command runs through `cmod()`, and mail already holds its sender.
5. **One simple call?** Yes, each change keeps its one call.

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
GitHub's accounts, as in cmod: an app acts under its own name. No deviation.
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

`send` of `cmod/Sessions` also takes an account in `as`:
```diff
- send(session, { type, text, as?: 'person', from?, replyTo? })
+ send(session, { type, text, as?: { account, by? } | 'person', from?, replyTo? })
```
### Depends on
- cmod 36.0.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

cmod was 33.9.0 or later before. 36.0.0 is the first version that takes an account.

## Related work
Decisions: none

Designs: `docs/designs/a-board-read-names-its-account/design.md` did the same for reads of the Board. cmod's `docs/designs/accounts/design.md` brings the accounts.

## Overlaps
none. cmod owns the accounts, and anyhost passes them on.

## Plan
1. Each change names its account, and the mod is built with `@cmodjs/core` 36. Mail and starts between computers then work with cmod 36.0.0 and with the version that refuses a change without an account.

## Verification
- `bun test --cwd cli ./tests/cmod-sessions.test.ts`: mail reaches cmod under the account of its sender, and the repository under `app+anyhost`.
- `bun test --cwd cli ./tests/machines.test.ts`: a start on another computer runs as `app+anyhost`.
- `bun test --cwd cli ./tests/marks.test.ts`: a tag on a session is written as `app+anyhost`.

## Done when
- `git grep -nE "'cmod/Sessions', '(send|update|start|end|abort|open|release|delete|visit)'" -- cli/src src` shows no call without `as`, `git grep "Bun.spawn(\[await cmodPath" -- cli/src` shows no other command that changes a session, and the whole suite passes in CI.

## Revisions
1. The first design.
