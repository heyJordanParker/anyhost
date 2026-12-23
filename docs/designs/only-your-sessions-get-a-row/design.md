# Only your sessions get a row

Board thread th_lluv4auzgwdi.

## Problem
Jordan opens the sidebar in Herdr to find his own sessions. On 12-23 it held 14 open rows of tests that agents started, and about 100 more in Settled. The Agents list of the browser app has the same rule.

> I want to see MY sessions, not AGENT sessions in the UI.
> <cite>Jordan, 11-25</cite>

> HOW?
> <cite>Jordan, 12-23, #th_lluv4auzgwdi-48s4pj</cite>

> find why we have branching in our processes. this is duplicated logic
>
> also cmod should not know or care about claude code.
> <cite>Jordan, 12-23, #th_lluv4auzgwdi-49iopj</cite>

Three causes, each read in the code and in the data of this Mac:

1. **The starter is lost.** cmod has three ways to find it, and `cmod sessions start` uses the weakest: it reads `CLAUDE_CODE_SESSION_ID` alone. A script of dotfiles unset that variable, and its six "walk test" sessions have no starter.
2. **A session whose starter works in another repository gets a row.** That rule came on 12-19 for three project agents that jarvis started. 134 sessions pass it today, and three of them are project agents.
3. **A deleted session can stay.** anyhost drops a delete from cmod when the session has no journal in R2 yet. Three rows of 12-23 are of sessions that no computer holds.

## The rule
**A session with no starter has its own row. Every other session is under its starter.**

| Session | Starter in cmod | Row |
| --- | --- | --- |
| one Jordan starts | none | its own |
| a project's agent | none, removed once with `cmod sessions update <session> --parent ''` | its own |
| a test, in any repository | the agent | under that agent |

## anyhost
### Capabilities
None change. This one is met again: "A person can list every session of all their machines, with its roles."
### Precedent
Kubernetes' `ownerReferences`, kept: an object with no owner stands on its own, and removing the reference makes it one. anyhost kept the first owner it saw for ever, which Kubernetes does not.
### API changes
None in `Module.md`. In the code:
```diff
  recordParent, for a session that runs here
- keeps the old parent when cmod names none
+ keeps what cmod names, none included
  a delete heard from cmod
- marks the session deleted when it has a journal
+ marks it deleted when it is listed
```
A session that stopped keeps its last parent, as today.
### Depends on
Nothing new.

## cmod
### Capabilities
None change. This one is met again: a session started by another session's process, through any command, belongs to that session.
### Precedent
As its own files say.
### API changes
None. Inside, one way to find a starter replaces three:
```diff
- cmod sessions start    reads CLAUDE_CODE_SESSION_ID
- the cmod plugin        walks up from the new Claude Code, and reads Claude Code's own files and environment
- cmod serve             walks up from the new process, over the sessions it knows
+ cmod serve             walks up from the process that asks, over the sessions it knows
```
The start command sends its own process id. A session that appeared without a start command is walked from its own process. `--parent` still wins.

**Why there are three:** each one fixed a single way of starting. The variable served the start command, whose new session is a child of cmod and not of the agent. The walk in the plugin came on 12-07 for a session another program starts, and the same walk came to cmod serve on 12-13. On 12-14 the plugin's walk also learned to read the environment, because tmux and tuistory cut the chain of processes. Nobody asked what all of them need, which is the process that asked.

**Claude Code leaves this code.** Only cmod-claude-code can read which session a Claude Code process carries in its environment, so it tells cmod that when it registers the session. cmod reads no file and no variable of Claude Code for it.
### Depends on
Nothing new.

## cmod-herdr-ui and cmod-web-ui
### Capabilities
None change.
### Precedent
T3 Code's sidebar, kept.
### API changes
None. The rule on the repository goes from each: `isOwnAgent` in cmod-herdr-ui, and its copy in `cli/src/shared/agents.ts` of cmod-web-ui.
### Depends on
The anyhost release that follows a removed starter. Before it, the three project agents would lose their rows.

## Overlaps
- **Who started a session:** cmod owns it. anyhost copies it for the computers that are off.
- **How a starter is found:** three places in cmod do it. cmod serve alone keeps it.
- **Which session has a row:** both apps had a rule of their own. Now both read the parent, and no rule is left.

## UX changes
None that Jordan did not ask for. The tests leave his list and stand under their agents.

## Architecture
1. **One Precedent?** Yes, for the owner of a session.
2. **Does it still hold?** Yes.
3. **First principles?** One fact decides a row: who started the session. cmod stores it once. A role can not decide it, because 22 settled tests hold the orchestrator role.
4. **Does today's Architecture support it?** Yes. The starter, its removal, and the walk are in cmod already.

**Time:** the walk runs once for each start, and reads one process table. The list does no new work.

### Order
1. anyhost follows cmod's starter and every delete, and is released.
2. cmod finds every starter in one place, and cmod-claude-code tells it what a Claude Code process carries.
3. Both apps drop their rule.
4. `/create-orchestrator` removes the starter of a new project agent. The rows that no rule can sort are deleted once by the agent that made them.

**Not covered:** four sessions titled "x" were typed into Claude Code in a terminal at 08:16 to 08:20 UTC, with no starter recorded. cmod's part has to find what ran that terminal.

**Undo:** revert each commit. A removed starter stays removed.

## Verification
- `list.test.ts`: a running session whose starter cmod removed lists with no parent. One that stopped keeps its parent.
- `cmod-sessions.test.ts`: a session with no journal lists as Deleted once cmod deletes it.
- On this Mac, `anyhost list --json` names no parent for the three project agents.

## Done when
- A test started from a script with the variable unset, in another repository, has no row in Herdr or in the browser app.
- Each project's agent has its row.
- The 14 rows are gone from the open list.

## Revisions
1. The first design.
2. One way to find a starter in cmod, in place of three, and none of it knows Claude Code.
3. The dates of the three ways.
