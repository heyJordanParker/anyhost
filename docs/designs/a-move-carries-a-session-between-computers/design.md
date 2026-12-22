# A move carries a session between computers

## Problem
Jordan moves work between three computers. Today the relay's claims table names the computer that runs a session, and its files travel through R2. So no move works while the relay refuses us, as on 20 and 21 December, and a session on a computer that is off waits for that computer.

> yeah, the move window is fine
> finalize the details & get this up & running
> <cite>Jordan, #th_d6ejx74gt74p-35zgpj</cite>

cmod's accepted Plan, `one-session-record.md` revision 12, owns the steps of a move, its window, and the record that names a session's home. anyhost carries the files and says which computers are on.

Source: #th_7vku54julwhu.

## anyhost

### Capabilities
```diff
- - A person can move a session to another machine.
+ - A person can move a session to another machine, with no Cloudflare while both are on.
+ - A person can move a session off a machine that is off, from its last backup in Cloudflare.
```

### Precedent
Proxmox VE, as in cmod's Plan. One record names a guest's node, which sends it straight to the target, or it is restored from its backup when that node is down.
```diff
- - Placement copies Kubernetes' desired state: the Pool's claims row holds the holder, ...
+ - Move copies Proxmox VE: cmod's record names a session's home, and anyhost only carries
+   its files, straight from its home, or from its last backup once its home is off.
```
- Deviation: with no direct link the files go over the relay <- those computers can move a session today.

### API changes
```diff
+ - `cmod/Move`: brings a session's files to this machine, and tells when its last backup was
- - `cmod/Devices`: the person's other machines, and cmod's messages to them
+ - `cmod/Devices`: the person's other machines, which are on, and cmod's messages to them
```
- `restore(session, { from: Device | 'backup' }): { folder }`
- `backup(session): { takenAt } | null`. It throws when the backup cannot be read, so `null` only means there is none.
- A device gets `isOnline?: boolean`.

### Depends on
- anyhost's Backup, #th_ofzlchejknpd.
- Tailscale, for a direct link and `isOnline`. The relay, for computers with no direct link and for backups.
- cmod's release with the move window, which also:
  - calls today's `cmod/Move` `move` after the confirmation while anyhost provides it, and its own steps once it does not
  - gives `restore` no time limit while the link is open
  - takes `confirm(session, 'cancel')` until the copy starts
  - dials no device with `isReachable: false`
  - decides a schedule's computer from the record

## Overlaps
cmod's record owns which computer runs a session, and cmod owns the steps of a move. The claims table and the steps in `cli/src/move.ts` go.

## UX changes
Approved in #th_d6ejx74gt74p: the window, and "only a move changes the home". So `anyhost open` and `anyhost resume` show a session from its home, where today they bring it here.

Not yet shown to Jordan:
```diff
  The window, when the computer is off
+   Uncommitted changes and unpushed commits stay on Jordans-M2-MBP.
  The window, when Cloudflare refuses the backup
+   Jordans-M2-MBP is off, and its backup cannot be read now. It will move once either answers.
  The project on the new computer holds other uncommitted changes
-   the session runs among them, without its own
+   the session gets its own worktree of the project, with its own changes
```
- **While it moves** the notice stays as today: `Moving to mac-studio…`, with the step from cmod's record. A session is stopped while its project is cloned there, as today.
- **`Keep it here`** stays on that notice until the copy starts. It sends cmod's `cancel`.
- **Herdr's "Move to machine" and the browser's "Move to"** stay. They call `anyhost move` and `anyhost/Machines` `move`, which keep their forms and call `cmod sessions move`.
- **Computers that are off** appear in no other list. Only cmod reads `devices()`, and the apps list machines from `anyhost/Machines`.

## Architecture
1. **One Precedent?** Yes, Proxmox VE, with one deviation.
2. **Whole Module?** Network keeps Tailscale, Backup keeps restic, and Placement's Kubernetes part goes.
3. **First principles?** A move needs one fact, the home, and one act, carrying files. cmod holds the fact.
4. **Does today's Architecture support it?** No. anyhost keeps a second copy of the fact in Cloudflare. It goes.

### restore from a computer
The new home runs it, once cmod ended the process on the old one.

1. The old home streams `cmod sessions export` and what `captureCode` reads, with zstd: a GET on port 47320 behind the whois check, or relay calls of 512 KB.
2. The new home stages the stream and checks its length and hash.
3. It clones a missing project beside its place, and renames it once whole.
4. It places the code, then imports the conversation, and answers the folder.

A stream silent for 30 s fails, as a link does today, and a clone ends at git's 10 minute limit. A failure starts the session on its old home. An old home that fell asleep goes on from `copying` when it wakes, or is moved from its backup.

### Where the code goes
| The project on the new home | The session works in |
| --- | --- |
| missing | a clone at its branch, with its commits and changes |
| clean | that folder, with the same |
| holds exactly what this session last left or placed there | that folder, brought up to date |
| holds anything else uncommitted | a new worktree of it, with the same |

### What is stored, and what a kill leaves
| Stored | One writer | A kill right after it |
| --- | --- | --- |
| the home and the step | cmod's record | cmod's Plan |
| the staged stream | new home | deleted by the next try |
| the commit and trees the session left or placed, in today's `code/<session>/<repository>.json` | each computer, for itself | nothing is placed yet |
| the code | new home | the session starts on its old home. The next try finds its own changes and updates them. Half-placed ones match nothing, so it gets a worktree |
| the conversation | cmod's `import` | imported again under the same id |

### restore from the backup
The newest snapshot replaces the stream, and it holds no code. The session works in its project as it stands, or in a clone at the branch its transcript names, or the default branch when that was never pushed. A note tells the agent, with its next prompt and no turn of its own: which computer holds its uncommitted changes and unpushed commits, and to read `git status` first.

When the old home is back, turns the backup lacks become `<title> (conflicted copy from <machine>)`, by `keepConflictedCopy`, beside their code.

### isOnline
anyhost will keep each computer's Tailscale node in one new table of `anyhost.db`, from the whois answer of its direct link. `isOnline` is what `tailscale status` says of that node, and absent with no Tailscale or no direct link ever. A sleeping laptop reads `true` until Tailscale loses it, then `false`. Until then the window says it is on but not responding, and it follows the change, so no session starts twice.

### Sessions cmod has no record of
On 22 December `anyhost list` held 2,272 that `cmod sessions list` did not. Their home is the computer that wrote them, already in the `sessions` table of `anyhost.db`. They stay listed. Backup snapshots each that has a history, and `restore` from the backup gives cmod its record.

### Board schedules
cmod asks anyhost only about a session it has no record of. A session has one home, so its schedule runs there, and waits while that home is off. A computer that wakes pulls the `sessions` database from each computer it reaches before cmod runs a schedule. Until then `holds` answers `unknown`, and schedules wait, as today.

### Order
1. anyhost adds `restore`, `backup`, and `isOnline` for the devices it lists today. `move` stays, and nothing changes for a person.
2. cmod releases its window. Moves still run through `move`.
3. After #th_ofzlchejknpd, anyhost drops `move`, `reconcile`, `paused/`, `cli/src/claims.ts` and the Pool's claims, and lists computers that are off. It requires cmod's release, and each computer switches as it updates. A move between an updated and an older one fails, and the session stays home.

### Speed, measured on 22 December from Jordans-M2-MBP
| What | Result |
| --- | --- |
| 200 MB of transcript, 37 MB as zstd | 3.1 s to mac-studio, 5.1 s to devbox |
| Sessions over 20 MB | 318 of 5,599 |
| The time of the last backup | 4.7 s, so the window opens first |

Rejected: the export through R2, because it needs Cloudflare, and a session's changes in a git stash, because the agent goes on without them.

## Verification
With `bun test --cwd cli`, on two machines in the tests:
- **Move:** with the relay stopped, `restore` places the messages and the uncommitted change. Without Tailscale, the relay carries them.
- **Kill:** the new home is killed after each row above, and the old one mid-stream. The session is whole on one computer, and the next try works.
- **There and back:** the session returns with a newer change, into the folder it left. With another change there, it gets a worktree and that change stays.
- **Backup:** with the other machine stopped, `restore` places the session, and its newer turn is a conflicted copy later. With R2 refused, `backup` throws.
- **Network:** a stopped Tailscale reads `false`, a stalled cmod `true`, and a machine never linked reads nothing.
- **Home:** with the relay stopped, both list each session on one machine, those without a record too.
- **Schedule:** a session moved from its backup has a schedule. Its old home returns, and it fires once.

## Done when
- With the relay refused, a session I start moves from Jordans-M2-MBP to mac-studio and devbox by `cmod sessions move`, Herdr, and the browser app, and answers with its messages and uncommitted change.
- With anyhost, cmod and Tailscale stopped on a computer, its session continues on another from its backup.
- `git grep -n claims cli/src relay` finds nothing.

## Revisions
1. The first design in this form.
2. Answers the eight gaps of round 1.
