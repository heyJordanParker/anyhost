# A start through anyhost names its agent

Board thread th_zfv6p3m2bees.

## Problem
An agent that starts another with anyhost's `start_agent` tool, and New session in the Herdr sidebar, which runs `anyhost new`, cannot say which agent the session runs. It runs the computer's default, today `cto`, the agent of Jordan's own sessions. So an agent's session reads as his. Agents called `start_agent` 14 times in the 30 days to 2026-12-23 on his Mac, the last on 2026-12-12.

The roles design in th_ys6znqhp2d73 removes that default. From then on New session loses `cto`, unless it can name it. That design waits for this one.

Source: found while checking th_ys6znqhp2d73.

## anyhost
### Capabilities
None changes. This completes `A person can start a session on any of their machines.`, which today starts it as one agent only.
### Precedent
cmod's own start, which anyhost passes each start to: `cmod sessions start --agent-type <type>`, and `agentType` in a mod's `sessions.start`. The names stay the same. No deviation.
### API changes
```diff
- anyhost new <machine> <folder> [prompt] [--json]
+ anyhost new <machine> <folder> [prompt] [--agent-type <type>] [--json]

  start_agent { folder, machine?, title, prompt, model?, effort?
+   agentType?   the agent it runs as; left out, the computer's default
  }
```
`Module.md` stays as it is.
### Depends on
`cmod sessions start` and a mod's `sessions.start`, which both take the agent today.

## Overlaps
None. cmod decides what a named agent is. cmod-herdr-ui decides that New session names `cto`, in its own thread. anyhost never picks an agent.

## UX changes
None.

## Architecture
1. **One Precedent?** Yes, cmod's start.
2. **Does it still hold?** Yes.
3. **First principles?** One fact, the agent's name, goes from the caller to cmod on the computer that runs the session. cmod keeps it, and anyhost stores nothing new.
4. **Does today's code support it?** Yes. A start's `Task` holds `agentType`, `startIn` hands it to cmod, and another computer gets the whole `Task`. The `anyhost/Machines` start uses this path already. Only three places leave the agent out:

| Place | Change |
| --- | --- |
| `anyhost new` in `cli/src/main.ts` | reads `--agent-type` and sends it to `/new` |
| `/new` in `cli/src/serve.ts` | puts the agent in the `Task`, also for a start with no parent |
| `start_agent` in `src/agents.ts` | takes `agentType`, for this computer and another |

The second place matters for the sidebar. Today `/new` drops the whole `Task` when no agent asked for the start, and New session has no parent.

**An agent that does not exist:** cmod answers a session id for it, and no session was listed when I tried it. `anyhost new` waits until the session runs, so it fails with that reason in place of an id. `start_agent` for this computer answers what cmod answers.

**Undo:** publish the version before with a higher number. No stored data changes.

## Verification
Each of these fails before the change:
- `new.test.ts`: `anyhost new --agent-type planner`, with no parent, makes the other computer run `cmod sessions start` with `--agent-type planner`. The same command for this computer does too.
- `mod.test.ts`: `start_agent` with `agentType` starts the session here as that agent, and for another computer sends it to `/new`.

A start with no agent sends cmod no `--agent-type`, as today.

## Done when
Before the release:
- both tests above pass, and each fails without the change
- `cmod sessions start --agent-type explorer`, the command anyhost runs, starts a session here that `cmod sessions list --json` lists with `agentType` `explorer`

## Revisions
1. The first design.
2. Each check in Done when passes before the release.
