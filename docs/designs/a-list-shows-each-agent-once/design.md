# A list shows each agent once

## Problem
totalrecall runs many copies of one agent, such as Jarvis. Jordan was promised one Jarvis everywhere in th_5vhp6shbvruq, and cmod 33.9.0 brought it to cmod's own lists. anyhost's list, which Herdr's sidebar draws, broke at that release: each new copy counts as an agent Jarvis started.

Measured on Jordans-M2-MBP on 12-23:

- 201 copies started since the update are listed as agents of their own.
- The sidebar counts 153 of them under Jarvis, and 46 under the project manager.
- Before the update a copy at work had a row of its own too, folded under its agent, and only the count left it out.

The cause: anyhost learned which session is a copy from `branches`, a field on cmod's list rows. cmod 33.9.0 took it off, because outside an agent only the agent is seen.

Source: th_c3trhacvqylu, on Jordan's words that th_5vhp6shbvruq holds.

## anyhost
### Capabilities
None changes. This repairs `A person can list every session of all their machines, with its roles.`
### Precedent
Cloudflare's list of Durable Objects, which cmod already copies for this: one object is one row, however many requests run in it.
### API changes
`serve.sock`, for cmod-herdr-ui: a list holds no copy, so its rows lose the field `instance`.
### Depends on
```diff
- cmod 33.6.0 or later
+ cmod 33.9.0 or later
```

## Overlaps
None. cmod owns which session is a copy, and of which agent. anyhost keeps cmod's answer beside the session, because it lists sessions of computers that are off.

## UX changes
Herdr's sidebar and `anyhost list` show no copy, as Jordan was told in th_5vhp6shbvruq. The agent's row shows the work of its copies, because cmod reports it there. cmod-herdr-ui changes nothing: it reads a missing `instance` as empty.

## Architecture
1. **One Precedent:** yes, cmod's own for the same rule.
2. **It holds for the whole Module:** yes. Every list follows the one rule.
3. **From first principles:** one fact is needed, which agent a copy belongs to. cmod holds it.
4. **Today's code supports it:** yes. anyhost already asks cmod for each new session once, for its repository, with `cmod/Sessions.session(id)`. That answer holds `instance`, and anyhost drops it.

What changes in `cli/src/`:

| Where | Today | It will |
| --- | --- | --- |
| `serve.ts`, the read of a new session | keeps the repository | keep `instance` too |
| `serve.ts`, once cmod is connected | nothing | ask once for each fork with no `instance`, which finds the copies already listed |
| `serve.ts`, `GET /agents` and the sidebar's feed | give every session | leave out each session with an `instance` |
| `main.ts`, `anyhost list` with no program running | gives every session | leave them out too |
| `serve.ts`, `device.ts` | read `branches` from cmod's list | read it no more |
| `shell.ts` | folds a copy under its agent | lose that code |
| `serve.ts`, the marks it gives cmod | lend a copy its agent's pin | give each session its own |
| `sessions.ts` | lends a copy its agent's marks | keep that, because a purge reads it: a copy of a pinned agent is never purged for its age |
| `sessions.ts`, a session's parent | names the copy that started it | name the copy's agent |

A copy whose agent is gone has no `instance` in cmod's answer, so it stays listed.

A command that names a copy's id, such as `anyhost open <id>`, still works. Backup and restore keep every copy.

**The cost:** the read of a new session exists already. The read after a connect took 1.3 s for 200 sessions here, one after another in the background, and this computer has about 500 forks.

**Undo:** publish the version before with a higher number. The kept `instance` stays right for it.

## Verification
- `list.test.ts`: a copy whose agent cmod names only in `session(id)` is in no list, and a fork that is no copy keeps its row. It fails today.
- `list.test.ts`: a copy anyhost listed before cmod was connected leaves the list. It fails today.
- `shell.test.ts`: an agent's count holds its finished subagents.

## Done when
On this computer, with the release: `anyhost list --json` holds none of the copies `cmod/Sessions.session(id)` names an `instance` for, one started after the release included. 201 are in it today.

## Revisions
1. The first design.
2. The build found that the purge reads the pin a copy gets from its agent, so that stays. It also found sessions that copies started, which now list under the agent.
