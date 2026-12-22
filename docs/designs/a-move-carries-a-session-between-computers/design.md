# A move carries a session between computers

## Problem
Jordan moves work between three computers. Today the relay's claims table names the computer that runs a session, and its files travel through R2. So no move works while the relay refuses us, as on 20 December, or off a computer that is off.

> yeah, the move window is fine
> finalize the details & get this up & running
> <cite>Jordan, #th_d6ejx74gt74p-35zgpj</cite>

cmod's accepted Plan, `one-session-record.md` revision 12, owns the steps of a move, its window, and the record that names a session's home. anyhost carries the files and says which computers are on. Source: #th_7vku54julwhu.

## anyhost

### Capabilities
```diff
- - A person can move a session to another machine.
+ - A person can move a session to another machine, with no Cloudflare while both are on.
+ - A person can move a session off a machine that is off, from its last backup in Cloudflare.
```

### Precedent
Proxmox VE, as in cmod's Plan. One record names a guest's node, which sends it to the target. When that node is down, the backup is restored.
```diff
- - Placement copies Kubernetes' desired state: the Pool's claims row holds the holder, ...
+ - Move copies Proxmox VE: cmod's record names a session's home, and anyhost only carries
+   its files, straight from its home, or from its last backup once its home is off.
```
- Deviation: with no direct link the files go over the relay <- such computers can move today.

### API changes
```diff
+ - `cmod/Move`: brings a session's files to this machine, and tells when its last backup was
- - `cmod/Devices`: the person's other machines, and cmod's messages to them
+ - `cmod/Devices`: the person's other machines, whether each is on, and cmod's messages
```
- `restore(session, { from: Device | 'backup' }): { folder }`
- `backup(session): { takenAt } | null`. It throws when it cannot read, so `null` means there is none.
- A device gets `isOnline?: boolean`.

### Depends on
- anyhost's Backup, #th_ofzlchejknpd.
- Tailscale, for a direct link and `isOnline`. The relay, for all others and for backups.
- cmod's release with the move window, which also:
  - calls today's `move` after the confirmation while anyhost provides it, then its own steps
  - gives `restore` no time limit while the link is open
  - takes `confirm(session, 'cancel')` until the copy starts
  - dials no device with `isReachable: false`
  - decides a schedule's computer from the record

## Overlaps
Both name a session's home today. cmod's record stays, and the claims table goes.

## UX changes
Approved in #th_d6ejx74gt74p: the window, and "only a move changes the home". So `anyhost open` and `anyhost resume` show a session from its home, where today they bring it here.

cmod owns the window's text, and shows Jordan these lines in its Plan's next revision:
```diff
+ Reading its last backup…  <- up to 5 s, right after the computer went off. Move waits.
+ Uncommitted changes and unpushed commits stay on Jordans-M2-MBP.  <- from step 3
+ Jordans-M2-MBP is off, and its backup cannot be read now.
```
- **While it moves** the notice stays: `Moving to mac-studio…`, with the step from cmod's record. Its `Keep it here` sends cmod's `cancel` until the copy starts.
- **Herdr's "Move to machine" and the browser's "Move to"** stay. Their `anyhost move` and `anyhost/Machines` `move` call `cmod sessions move`.

## Architecture
1. **One Precedent?** Yes, Proxmox VE, with one deviation.
2. **Whole Module?** Network and Backup stay. Placement's Kubernetes part goes.
3. **First principles?** A move needs one fact, the home, and carries files.
4. **Does today's Architecture support it?** No. anyhost's second copy of the fact goes.

### restore from a computer
The new home runs it, once cmod ended the process on the old one.

1. The old home streams `cmod sessions export` and what `captureCode` reads, with zstd: a GET on port 47320 behind the whois check, or relay calls of 512 KB.
2. The new home stages the stream and checks its length and hash.
3. It clones a missing project beside its place, and renames it once whole.
4. It places the code, then imports the conversation, and answers the folder.

A stream silent for 30 s fails, as a link does today, and a clone ends at git's 10 minute limit. A failure starts the session on its old home.

### Where the code goes
0.9.0's decision stays: no restore makes a worktree, and changes come only onto a checkout with none of its own. A session works in the folder it had on that computer before, or else in the project's folder, also when it ran in a worktree.

| That folder | What a move does to it |
| --- | --- |
| missing | clones it at the session's branch, with its commits and changes |
| clean, and no other session runs in it | brings it to the session's branch, commits and changes |
| holds exactly what this session last left or placed there | brings it up to date |
| anything else | nothing |

In the last row the changes stay on the old computer, as today, and the note below says so. A move no longer switches the branch under another running session.

### What is stored, and what a kill leaves
| Stored | One writer | A kill right after it |
| --- | --- | --- |
| the home and the step | cmod's record | cmod's Plan |
| the staged stream | new home | deleted by the next try |
| the commit and trees the session left or placed, in today's `code/<session>/<repository>.json` | each computer, for itself | nothing is placed yet |
| the code | new home | the session starts on its old home. The next try updates its own changes. Half-placed ones match nothing, so they stay |
| the conversation | cmod's `import` | imported again under the same id |

### restore from the backup
The newest snapshot replaces the stream, and it holds no code. The session works in its project as it stands or in a clone, at its transcript's branch if that was pushed. **The note** tells the agent, with its next prompt and no turn of its own: which computer holds its changes and unpushed commits, and to read `git status` first.

The time of the last backup takes 4.7 s to read. A computer that is off takes no new one, so anyhost reads it once as the computer goes off, and `backup` then answers from memory.

When the old home is back, turns the backup lacks become `<title> (conflicted copy from <machine>)`, by `keepConflictedCopy`, beside their code.

### isOnline
One new table of `anyhost.db` will keep each computer's Tailscale node, from its link's whois answer. `isOnline` is what `tailscale status` says of that node, and absent with no Tailscale or no direct link ever. A sleeping laptop reads `true` until Tailscale loses it, then `false`. Until then the window says it is on but not responding.

### Sessions cmod has no record of
There are 2,272. Their home is the computer that wrote them, already in `anyhost.db`. They stay listed and backed up, and `restore` gives cmod its record.

### Board schedules
A schedule runs on its session's home, and waits while that is off. A computer that wakes first pulls the `sessions` database. Until then `holds` answers `unknown`, and schedules wait.

### Order
1. **anyhost, on the verdict:** adds `restore`, `backup`, and `isOnline` for the devices it lists today. `move` stays, and also moves a session off a computer that is off. The target takes it from the journals in R2, as `anyhost open` does today. Until step 3, `backup` answers the time of the newest change in them.
2. **cmod:** releases its window, which calls `move`, so each line is true from its first day.
3. **anyhost, after #th_ofzlchejknpd:** restores from the snapshots, and drops `move`, `reconcile` and `paused/`. The home comes from cmod's record, and computers that are off are listed.
   The relay keeps its claims, for a computer that slept through this. A new home writes its claim once the relay answers, and no move waits for that. So the older anyhost still opens, wakes and backs up its sessions, and stops one that moved. A move to or from it fails, and the session stays home.
4. **anyhost, once the relay's `devices.program` names step 3 or later for every computer:** drops the claims from the relay and `cli/src/claims.ts`.

### Speed
On 22 December 200 MB of transcript took 3.1 s from Jordans-M2-MBP to mac-studio, and 5.1 s to devbox.

## Verification
With `bun test --cwd cli`, on two machines in the tests:
- **Move:** with the relay stopped, `restore` places the messages and the uncommitted change. Without Tailscale, the relay carries them.
- **Kill:** the new home is killed after each row above, and the old one mid-stream. The session is whole on one computer, and a retry works.
- **There and back:** the session returns with a newer change, into the folder it left. With another change or another session there, that folder stays as it is and the note names the other computer.
- **Backup:** with the other machine stopped, `restore` places the session, and its newer turn is a conflicted copy later. With R2 refused, `backup` throws.
- **Off, in step 1:** with the other machine stopped, `move` continues its session here from its journals.
- **Older:** a machine on step 1's version wakes after a move on step 3's. It opens its own session, and stops the moved one.
- **Network:** a stopped Tailscale reads `false`, a stalled cmod `true`, and a machine never linked reads nothing.
- **Home:** with the relay stopped, both list each session on one machine, those without a record too.
- **Schedule:** a session moved from its backup has a schedule. Its old home returns, and it fires once.

## Done when
- With the relay refused, a session moves from Jordans-M2-MBP to mac-studio and devbox by `cmod sessions move`, Herdr, and the browser app, with its messages and uncommitted change.
- With anyhost, cmod and Tailscale stopped on one, its session continues on another.
- After step 4, `git grep -n claims cli/src relay` finds nothing.

## Revisions
1. The first.
2. and 3. Answer round 1.
4. Answers round 2.
