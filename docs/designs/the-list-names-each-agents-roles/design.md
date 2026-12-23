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
The Module's own: the list copies T3 Code's sidebar. Roles are stored and carried as a session's `instance` name is today. Deviation: roles are also read again for sessions that sleep, once after a role or an agent's file changes, and an `instance` name is not <- cmod works out roles from its files at each read, so an edit changes a sleeping session's roles.
### API changes
```diff
  anyhost list --json --brief, and each row of serve.sock's list
+   roles: { name, color }[]   in the order the agent names them, [] with none
```
A role's instructions, permissions, and settings stay out of the list. A row is sent on each change, and one role's instructions are 4 KB.
### Depends on
`cmod sessions list --json`, which answers `roles` for each session, sleeping ones too. `roles.onChange`, which tells a mod in a running session that a role or an agent changed for that session's project.

## Overlaps
None. cmod decides an agent's roles, and anyhost copies their names and colors into its list, as it does the `instance` name.

## UX changes
None from this change alone. Herdr draws the labels, in the task this thread filed for it. Jordan will read, after the title of an orchestrator, `orchestrator` in yellow and `architect` in purple. A session with no role shows nothing.

## Architecture
1. **One Precedent?** Yes.
2. **Does it still hold?** Yes.
3. **First principles?** A role belongs to the session, so it is listed while the session sleeps and on every computer. The sessions table and its index already carry facts like that. A session's activity is told only while it runs, so roles do not take that path, which the task first named.
4. **Does today's code support it?** Yes. One column in `MIGRATIONS`, written from three reads:

| Read | Exists today | Roles it brings |
| --- | --- | --- |
| the running sessions, on each change | yes | a running session's, at once |
| every session, once as anyhost starts | yes, `archiveQuits` | every sleeping session's, the day this ships |
| every session, once after a change of a role's name or color, or of an agent's roles | new | an edited role or agent file's, seconds later |

The third read starts at a change and never at a time. anyhost's mod hears `roles.onChange` in each running session. It compares the role names and colors of the project's agents with the ones it last saw, and tells `anyhost serve` only when they differ. serve waits 2 seconds, so the 29 sessions that hear one edit cause one read. An edit of a role's instructions causes none.

Who waits: a read of every session takes 3 seconds here, and holds up other calls to cmod for 1 to 2 seconds. That now happens once per such edit, and once as anyhost starts, as today.

What stays old: an edit in a project where no session runs shows on its sleeping sessions once they run, or once anyhost starts again. A computer that is off lists what it last knew.

**Undo:** publish a version that leaves `roles` out of the list and keeps the column, because anyhost refuses a database newer than itself.

## Verification
- `list.test.ts`: a session with a role lists its name and color on its own computer and on another one, and still does after it ends. One that slept before anyhost started lists its role. A sleeping one whose role changes color, or whose agent loses it, lists that once a session tells of the change, and ten tells at once cause one read. With no change, no second read of every session runs.
- `mod.test.ts`: a changed role color is told once, and changed instructions are not.

## Done when
- On this Mac, `anyhost list --json --brief` answers for every session the role names and colors `cmod sessions list --every-project --json` answers, sleeping sessions included.
- On devbox, the same command shows `orchestrator` and `architect` for this Mac's session `anyhost`.

cmod answers no roles for 5 running orchestrators today. Its fix is th_exjukqlf5v52, and anyhost lists them once cmod does.

## Revisions
1. The first design.
2. A sleeping session's roles are read again, and Herdr has its task.
3. A change starts the repeated read, in place of a clock.
