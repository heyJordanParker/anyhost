# An anyhost install keeps what was added to Herdr's claude command

## Problem
A new Claude pane in Herdr runs the command in Herdr's `programs.json`. anyhost's install writes `cmod sessions start --attach` there, over the whole command. The accepted roles design in th_ys6znqhp2d73 adds `--agent-type cto` after it, so Jordan's own panes stay `cto` once the default agent goes. The next anyhost install erases that, and his panes open with no agent.

Source: th_obldm3mi3nks.

## anyhost
### Capabilities
None changes. This keeps `A person can start a session on any of their machines.` working as the person set it.
### Precedent
Debian's configuration files, as `dpkg` handles them: an upgrade never overwrites what the person changed in a file it installed.
Deviation: dpkg asks about each changed file, and anyhost keeps the added part without asking <- the added part follows anyhost's own four words, so both fit in one command.
### API changes
None.
### Depends on
Herdr's `programs.json`, as today.

## Overlaps
None. anyhost owns the words `<cmod> sessions start --attach`. Whoever adds a word after them owns it.

## UX changes
None.

## Architecture
`startClaudeThroughCmod` in `cli/src/herdr.ts` will read the command that is there:

| The command is | The install writes |
| --- | --- |
| `<any path> sessions start --attach <more>` | `<today's cmod path> sessions start --attach <more>` |
| any other | `<today's cmod path> sessions start --attach`, as today |

The path is written each time, because cmod can move. What an uninstall gives back stays in the install's record, which this does not touch.

**Undo:** publish the version before with a higher number. That version erases the added words at its install, so `--agent-type cto` goes back into `programs.json` by hand after it.

## Verification
`herdr.test.ts`, with a command that ran `claude --model opus` before anyhost, and `--agent-type cto` added after the first install:
- a second install keeps `--agent-type cto` and corrects the path. It fails today: the two words are gone.
- an uninstall gives back `claude --model opus`.

## Done when
Both pass before the release.

## Revisions
1. The first design.
2. The undo names what it erases.
