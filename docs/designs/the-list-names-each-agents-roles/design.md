# The list names each agent's roles

Board thread th_uderzcu2vggq.

## Problem
Jordan reads the list of his agents in Herdr. cmod gives an agent roles, such as `orchestrator`, which decide what it may do. anyhost's list, the one list Herdr reads, leaves them out, so Herdr can show no role. Nobody decided that. The list was built before cmod had roles.

Source: the systems architecture Jordan approved in th_b63knez6ij4m-ikf: each session shows its roles as labels in every client.

## anyhost
### Capabilities
```diff
- A person can list every session of all their machines.
+ A person can list every session of all their machines, with its roles.
```
### Precedent
The Module's own: the list copies T3 Code's sidebar. Roles are stored and carried as a session's `instance` name is today. Deviation: an agent that lost its roles lists none, and an `instance` name stays <- a role decides what an agent may do now.
### API changes
```diff
  anyhost list --json --brief, and each row of serve.sock's list
+   roles: { name, color }[]   in the order the agent names them, [] with none
```
A role's instructions, permissions, and settings stay out of the list. A row is sent on each change, and one role's instructions are 4 KB.
### Depends on
`cmod sessions list --json`, which answers `roles` for each session.

## Overlaps
None. cmod decides an agent's roles, and anyhost copies their names and colors into its list, as it does the `instance` name.

## UX changes
None here. Herdr draws the labels in its own project's thread.

## Architecture
1. **One Precedent?** Yes.
2. **Does it still hold?** Yes.
3. **First principles?** A role belongs to the session, so it is listed while the session sleeps and on every computer. The sessions table and its index already carry facts like that. A session's activity is told only while it runs, so roles do not take that path, which the task first named.
4. **Does today's code support it?** Yes. One column in `MIGRATIONS`, written where `runningFound` writes `instance`.

A session that sleeps when this ships lists its roles from its next run.

**Undo:** publish a version that leaves `roles` out of the list and keeps the column, because anyhost refuses a database newer than itself.

## Verification
- `list.test.ts`: a session with a role lists its name and color on its own computer and on another one, and still does after it ends. One whose agent loses its role lists `[]`.

## Done when
- `anyhost list --json --brief` on this Mac and on devbox shows `orchestrator` and `architect` for the running session `anyhost`

## Revisions
1. The first design.
