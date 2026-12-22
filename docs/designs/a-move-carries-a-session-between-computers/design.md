# A move carries a session between computers

## Problem
Jordan moves work between three computers. Today a move goes through Cloudflare: the relay's claims table says which computer runs a session, and the session travels through R2. So no move works while the relay refuses us, as on 20 and 21 December. A session on a computer that is off waits until that computer is back.

> yeah, the move window is fine
> finalize the details & get this up & running
> <cite>Jordan, #th_d6ejx74gt74p-35zgpj</cite>

cmod's accepted Plan, `one-session-record.md` revision 12 (#th_d6ejx74gt74p), gives cmod the steps of a move, its window, and the record that names a session's home. This work is anyhost's half: it carries the files, says which computers are on, and drops its own second record of the home.

Source: #th_7vku54julwhu.

## anyhost

### Capabilities
One line changes. Every other line stays as it is.
```diff
- - A person can move a session to another machine.
+ - A person can move a session to another machine, with no Cloudflare while both are on.
+ - A person can move a session off a machine that is off, from its last backup.
```

### Precedent
Proxmox VE for a move, as cmod's Plan copies it. Between two nodes that are on, the source sends the guest straight to the target. A guest whose node is down is restored from its backup. One record names the node, and the storage layer keeps none.
```diff
- - Placement copies Kubernetes' desired state: the Pool's claims row holds the holder, ...
+ - Move copies Proxmox VE: cmod's record names a session's home, and anyhost only carries
+   its files, straight from its home, or from its last backup once its home is off.
```
- Deviation: two computers with no direct link send the files over the relay <- they can move a session today, and must keep it.

Network keeps Tailscale. It will also match each computer to its Tailscale node, and say what Tailscale says about it.

### API changes
```diff
+ - `cmod/Move`: brings a session's files to this machine, and tells when its last backup was
- - `cmod/Devices`: the person's other machines, and cmod's messages to them
+ - `cmod/Devices`: the person's other machines, which of them are on, and cmod's messages to them
```
`cmod/Move` is `restore(session, { from: Device | 'backup' }): { folder }` and `backup(session): { takenAt } | null`. A device gets `isOnline?: boolean`. Both are cmod's Plan word for word.

### Depends on
- cmod: the record that names a session's home, `cmod/Sessions` export and import, and `cmod sessions move`.
- anyhost's Backup, #th_ofzlchejknpd: its snapshots, and the end of the journals, which the claims table guards.
- Tailscale, for a direct link and for `isOnline`. The relay, only for two computers with no direct link, and to read a backup.

## Overlaps
- **Which computer runs a session.** cmod's record and the Pool's claims table both say it. cmod's record owns it, and the claims table goes.
- **The steps of a move.** cmod's Plan and `cli/src/move.ts` both hold them. cmod owns them.

## UX changes
None that Jordan has not approved in #th_d6ejx74gt74p. `Keep it here` in a session's move notice goes, because the move window has Cancel.

A session restored from a backup has its conversation and a fresh clone of its project. Uncommitted code stays on the computer that is off, because Jordan ended code snapshots in #th_fxw7zpeo2in4-e8y.

## Architecture
1. **One Precedent?** Yes, Proxmox VE, with the deviation above.
2. **Whole Module?** Network keeps Tailscale, Backup keeps restic, and Placement's Kubernetes part goes.
3. **First principles?** A move needs one fact, the session's home, and one act, carrying files. cmod holds the fact.
4. **Does today's Architecture support it?** No. anyhost keeps its own copy of the fact in Cloudflare. That copy goes.

### restore from a computer
The new home runs it, after cmod ended the session's process on the old one.

1. It asks the old home for the session. The old home answers one stream, compressed with zstd: what `cmod sessions export` writes, then the uncommitted code as `captureCode` reads it, whole.
2. With a direct link the stream is a GET on the port that link uses, 47320, and the same Tailscale whois check guards it. With none, the same stream goes as calls over the relay, 512 KB each, under its 1 MB limit.
3. The project's folder comes from `localFolder`, and the code from `restoreCode`, as in a move today. A project this computer lacks is cloned into place once finished.
4. `cmod/Sessions` `import` places the conversation under the same id, and `restore` answers the folder.

A copy that stops midway places nothing, because the stream is staged and its length and hash are checked first. cmod then starts the session on its old home again. The old home deletes nothing.

### restore from the backup
Steps 3 and 4, with the newest restic snapshot in place of the stream, and a clone in place of the code.

When the old home is back, it hears from cmod that the session lives elsewhere. If its own copy has turns the new home lacks, it keeps them as `<title> (conflicted copy from <machine>)`, by `keepConflictedCopy`, as today.

### isOnline
- The whois answer of a direct link already names the Tailscale node. anyhost will keep `device, node, name, os, arch` in one new table of `anyhost.db`, by a step in `MIGRATIONS`.
- `devices()` will read `tailscale status` for each kept node, 63 ms on this Mac, and will list computers with no link too, with `isReachable: false`.
- `isOnline` is absent when Tailscale does not run, or the computer never had a direct link.

### What goes
- The Pool's claims table, its `claim`, `want`, `forget` and `changes` calls, and `cli/src/claims.ts`.
- In `move.ts`: every step of a move, `moves`, `keepHere`, `reconcile`, and `paused/`.
- `anyhost move`, `anyhost resume --take`, `/move`, and the agent's move tool will call `cmod sessions move`.
- A start on another computer is a call to that computer's `anyhost/Machines` `start`, over the link the two have. It refuses a computer that is off, as today.
- The list, and Backup's choice of what to snapshot, read the home from `cmod/Sessions`.

### Order
1. `restore`, `backup` and `isOnline` are released first. Nothing calls them yet, so nothing changes for a person, and cmod builds its window on them.
2. Once #th_ofzlchejknpd ends the journals, the claims table goes, in a second release.
3. cmod turns its move on after both. Earlier, the claims table would still name the old computer, and two records would disagree.

### Speed, measured on 22 December from Jordans-M2-MBP
| What | Result |
| --- | --- |
| 200 MB of a transcript, zstd | 37 MB, in 0.08 s |
| Those 37 MB to mac-studio | 3.1 s |
| Those 37 MB to devbox | 5.1 s |
| The same link through cmod's calls, one at a time | 1.6 and 2.5 MB/s, so a direct link does not use them |
| Sessions over 20 MB | 318 of 5,599 |
| One session of 2.7 MB out of the backup | 4.9 s |
| The time of a session's last backup | 4.7 s, so the window opens first and this line follows |

The largest session here exports 1.6 GB in 4.6 s and takes about 25 s to mac-studio. A clone can take minutes. So `restore` can run longer than the 30 s cmod gives a call, and cmod's call to it needs no limit while the stream moves.

| Rejected | Because |
| --- | --- |
| Send the export through a file in R2 | a second path in R2 beside the backup, and it needs Cloudflare |
| Keep the claims table until later | two records of one fact, and a move would need Cloudflare |
| Copy while the session still runs, then only the rest | 5,281 of 5,599 sessions copy in under a second |

## Verification
Each runs with `bun test --cwd cli`, on two machines in the test tailnet.
- **Move:** with the relay stopped, `restore` from the other machine places the session with the same messages, and its uncommitted change.
- **No direct link:** the same, with no Tailscale and the relay on.
- **Cut off:** the old home is killed midway. Nothing is placed, and the session is whole on its old home once it is back.
- **Backup:** with the other machine stopped, `restore` from `backup` places the session. That machine comes back with a newer turn, and that turn is a conflicted copy.
- **Network:** `devices()` lists a stopped machine with `isOnline: false`, a stalled one with `true`, and one never linked directly with none.
- **Claims:** two machines list the same session on the same machine with the relay stopped.

## Done when
- With the relay refused on three computers, a session I start moves from Jordans-M2-MBP to mac-studio and to devbox with `cmod sessions move`, and answers there with its messages and its uncommitted change.
- With anyhost, cmod and Tailscale stopped on a computer I start a session on, that session continues on another from its backup.
- `git grep -n claims cli/src relay` finds nothing.

## Revisions
1. The first design in this form. It covers a computer that is on and one that is off, and replaces the design rejected in #th_7vku54julwhu-2po9pj.
