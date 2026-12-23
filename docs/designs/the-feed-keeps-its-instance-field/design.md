# The feed keeps its instance field

## Problem
A person who opens the cmod web app gets no list of agents since anyhost 0.32.2, on each computer that runs both. It goes on until a fix is out.

Measured on Jordans-M2-MBP on 12-23, with anyhost 0.32.2 and cmod-web-ui 1.53.0:

- cmod-web-ui's schema refuses all 510 rows of anyhost's sidebar feed: `instance` expected a string and received undefined.
- `GET /api/agents` of the web app gives no answer in 10 s, because it waits for a first snapshot it can read.

The cause: 0.32.2 took `instance` out of the rows, in th_c3trhacvqylu. That design checked cmod-herdr-ui, which reads a missing `instance` as empty. It did not check cmod-web-ui, which reads the same feed and requires the field. Module.md names only cmod-herdr-ui as a reader.

Source: a Capability Users had and lost, hit by the running web app, whose log holds the refusal.

## anyhost
### Capabilities
None changes. This restores the web app's use of `A person can list every session of all their machines, with its roles.`
### Precedent
Protocol Buffers' rule for a field with readers: a field stays until no reader needs it.
### API changes
```diff
- `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui
+ `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui
```
Each row of the feed names `instance` again. It is always empty, because the feed holds no copy.
### Depends on
Unchanged.

## Overlaps
None.

## UX changes
None. The web app shows its agents again, each once.

## Architecture
1. **One Precedent:** yes, a field with a reader stays.
2. **It holds for the whole Module:** yes.
3. **From first principles:** the row needs no `instance`. The field exists only for the installed web app, which can't be updated in the same moment as anyhost.
4. **Today's code supports it:** yes. `shellRowOf` in `cli/src/shell.ts` gains one line, `instance: ''`.

The field goes once cmod-web-ui no longer requires it. Its orchestrator decides that.

**Undo:** publish a higher version with 0.32.2's code.

## Verification
`shell.test.ts`: each row names an empty `instance`. It fails on 0.32.2.

## Done when
With the release installed, on this computer:

- cmod-web-ui's `shellRowSchema` refuses 0 rows of the live feed. It refuses 510 of 510 today.
- `curl http://127.0.0.1:47380/api/agents` answers with the agents. It hangs today.

## Revisions
1. The first design.
