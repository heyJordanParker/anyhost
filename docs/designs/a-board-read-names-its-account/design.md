# The Board of a computer that is off is read by an account, never by a missing name

## Request
Jordan, 12-23:

> Why the f*ck can agents follow shit for me?

cmod answers it with accounts: each Board call names who makes it. This design does anyhost's part, the Board of a computer that is off.

## Related requests
Jordan, 12-22:

> The testing user is something I requested specifically. It's not optional. We want a proper user system.

cmod builds the test user. It writes nothing through anyhost, because anyhost only reads a Board.

## Problem
anyhost offers `cmod/Board` for each computer that is off. Its reads take a session id or `null` as their caller, and `null` counts as Jordan. The next major version of cmod refuses a caller without an account, so the Boards of computers that are off would stop showing. Nobody has hit that yet, because cmod 36.0.0 still sends the old form.

### Cause
`boardRead` in `cli/src/serve.ts` puts its caller into `CLAUDE_CODE_SESSION_ID` as it is. An account is an object, so cmod gets the text `[object Object]` as the session.

With it taken away: `callerEnv` reads the account, and `cli/tests/board.test.ts` passes.

With it back: the same test records `[object Object]` for all four reads, and fails.

## Why
Jordan keeps the Boards of his computers that are off once cmod names every caller, and none of those reads is made in his name.

## Goal
none

## Current state
Jordan and his agents read the Board of a computer that is off. A read with no session is made as Jordan.

## Solution
A read takes the account of its caller. An agent's session reads as that session. Every other read is anyhost's own, as `app+anyhost`.

## User's perspective
Every read answers what it answers today. An app reads what its person sees, so nothing leaves the lists.

## UX
none

## Architecture
```text
cmod serve      asks each provider of cmod/Board, and names the caller
anyhost serve   ~ thread, threads, tasksList take { account }, and the old id or null
                  person+<session>  -> CLAUDE_CODE_SESSION_ID=<session>
                  any other         -> CMOD_AS=app+anyhost
cmod board      reads the copy of the Board with --store, as that account
```

anyhost still takes a session id and `null`, because cmod 36.0.0 turns an account back into one before it asks a provider. A computer may run any cmod from 33.9.0. One before 36.0.0 does not read `CMOD_AS`, and reads as it does today.

It refuses no Agent anything.

1. **One Precedent?** Yes, GitHub's accounts, which cmod's Board copies.
2. **Does it still hold?** Yes. The Precedent of anyhost does not change.
3. **First principles?** One fact, who reads. The caller names it, and anyhost stores nothing.
4. **Does today's Architecture support it?** Yes. The caller is the first argument of each read already.
5. **One simple call?** Yes, each read keeps its one call.

It adds, moves, and deletes no data and no file. It adds no Decision.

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
GitHub's accounts, as in cmod's Board: an app acts under its own name. No deviation.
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

The three reads of `cmod/Board` change their first argument:
```diff
- thread(session | null, id, range?)
+ thread({ account }, id, range?)
- threads(session | null, query?)
+ threads({ account }, query?)
- tasksList(session | null, query?)
+ tasksList({ account }, query?)
```
### Depends on
- cmod 33.9.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- the relay, `relay/protocol.ts`: reaches a machine with no direct link, and fronts R2

## Related work
Decisions: none

Designs: cmod's `docs/designs/accounts/design.md` brings the accounts. This is anyhost's part of its second step.

## Overlaps
none. cmod owns the accounts, and anyhost passes them on.

## Plan
1. The three reads take an account. The Board of a computer that is off then works with cmod 36.0.0 and with the version that refuses `null`.

## Verification
- `bun test --cwd cli ./tests/board.test.ts`: an agent's read reaches cmod as its session, and a press of Jordan's and anyhost's own reads as `app+anyhost`.
- `CMOD_AS=app+anyhost cmod board read --store <a Board copy> --device <its computer> --json` on cmod 36.0.0 answers, and does not refuse.

## Done when
- `git grep "'cmod/Board'" -- cli src hooks setup tests` shows no call with `null` or `'person'` as its caller, and the whole suite passes in CI.

## Revisions
1. The first design.
