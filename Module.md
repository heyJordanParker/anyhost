# anyhost

anyhost is a cmod mod and its program, which keep a person's sessions and marks on all their machines.

## Public API

- `cmod/Archive`: archives and unarchives a session, lists the archived ones, and tells each change
- `cmod/Sessions`: the sessions of the machines that are off
- `cmod/Board`: the Boards of the machines that are off
- `cmod/Devices`: the person's other machines, and cmod's messages to them
- `cmod/Repository`: files kept in the person's R2
- `anyhost/Machines`: lists, adds, removes, and starts sessions on machines
- `anyhost/KeyValue`: small values that every machine has
- `anyhost`: the command a person and an agent run
- `serve.sock`: the list, its changes, and each action, for cmod-herdr-ui and cmod-web-ui

## Depends on

- cmod 36.0.0 or later: `cmod/Database`, whose documents hold the marks, `cmod/Sessions`, which runs the sessions, and `cmod/Workspace`, which holds the panes
- [the relay](relay/protocol.ts): reaches a machine with no direct link, and fronts R2
