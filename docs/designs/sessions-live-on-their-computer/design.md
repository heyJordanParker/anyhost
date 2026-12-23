# The network and the backup: anyhost's part of the one architecture

Board thread th_t2pzmc4hizny. Jordan approves it with every other mod's part, as one, in #th_o4ed3dkfjykc.

## Problem
A relay in Cloudflare decides where his sessions run, R2 stores 70 GB, and a daily limit stopped work for 20 hours. anyhost also keeps a list of sessions beside cmod's. Source: #th_t2pzmc4hizny-47iapj and [the plan of 12-20](https://github.com/heyJordanParker/cmod/blob/0ab2e572/docs/plans/systems/README.md).

## anyhost
### Capabilities
```diff
- A person can add a machine, and remove one.
+ A person can add a device.
+ A person can remove a device.
- A person can move a session to another machine.
+ A person can move a session.
- A person can restore a session whose machine is gone.
+ A person keeps their sessions when they lose a device.
+ A person can set how long the backup keeps the sessions of a role or an agent.
```
**To cmod, and none is lost:** every other line about a session, its marks, and the lists.

### Precedent
As the plan of 12-20 names them, one for each system:

- **Network: Tailscale.** Each device reaches each other one directly.
- **Sync: CouchDB's replicator,** as it runs today.
- **Move: Dropbox.** What two devices changed apart is kept as a conflicted copy.
  - Deviation: the old copy goes last <- a failed move closes nothing.
- **Backup: restic,** whole and alone.

### API changes
```diff
+ anyhost device    add <name or ssh address>    remove <device>
+ anyhost backup    connect    status    restore <mod> --from <device>
- list, shell, new, tell, open, resume, move, fork, sleep, restart, show, shown, visit, delete
- archive, settle, snooze, pin, project-name, organize, purge, purges
- machines, connect, join, doctor
- the 18 tools it gives an agent
```
For cmod:
```diff
  cmod/Devices       the other devices, and messages to them
+ cmod/Move          move(session, device)
+ cmod/Backup        reads a session, or a file of a device, from the backup
- cmod/Archive, cmod/Sessions, cmod/Board, cmod/Repository, anyhost/Machines, anyhost/KeyValue
- serve.sock, and the stream of the list
- the relay
```
Each old command answers until every mod calls cmod.

### Depends on
Tailscale, restic, R2, and cmod's Store, sessions, and role settings.

## The systems
### Network
- **`add`** works as today, from his Tailscale network or an ssh address. The link brings the shared data and the key of the backup.
- **ssh can't reach it:** he installs anyhost there, and adds this one from it.
- **A removed device** counts as off.

### Sync
The copier asks each device's Store for the changes meant for this one. It names no database, so cmod decides what goes where. **No session is copied.** Only what no single device can answer for is:

| Copied | To | Why it can't be asked for |
| --- | --- | --- |
| the Board's posts and tasks | every device | one thread has posts from three devices, and he posts while one is off |
| his pins and other marks | every device | he sets them on any device, for a session of any other |
| where a session runs, and each agent's main session | every device | it says which device to ask |
| a waiting message | the device of its session | its sender's device can be off when the session wakes |

### Move
**Where a session runs is one document in cmod's Store, `{ session, device }`, on every device.** A start writes it, and after that only a move does. The Store picks the same winner on every device.

`cmod sessions move <session> <device>` does one of these inside:

| The old device | What happens |
| --- | --- |
| answers | The new one copies the session while it runs. At the turn's end the old one takes no prompt and no message. The new one stores the last rows, the record, and the waiting messages, then writes the document. The old process ends, and the new one starts. A failure before that leaves the session open where it was |
| is on, and cmod stalls there | Nothing moves until it answers. Only its network answers |
| is off: nothing of it answers for 2 minutes | The new one takes the session, its record, and its waiting messages from the backup, writes the document, and starts it |

- **The old device is back:** it reads the document, ends its copy, and passes on each waiting message the new one lacks.
- **Two devices take it at once:** the Store's winner keeps it.
- **A turn only the ending copy has** becomes a session named `<title> (conflicted copy from <device>)`, as today.

An agent's inbox goes with its main session, by cmod's design.

### Backup
| Backed up | When | Kept |
| --- | --- | --- |
| sessions used in the last 7 days, whole | every 15 minutes, in one snapshot | the newest version |
| every session, whole | in its own snapshot, once it is unused for 7 days | as its policy says, deleted ones too |
| sessions only R2 has today | once | for good |
| the Store, and the data of each mod, with the Board's small pictures and artifacts | every 15 minutes, when changed | 30 days of versions |

**Whole** is the conversation, also before each compaction, its plan, tasks, tool output, and checkpoints. Built-in subagents stay out.

A picture or an artifact stays in the Board's folder as long as its post.

**The policy is one setting in the frontmatter of a role or an agent,** as #th_4hlglszdjcmw designs. An agent's own line wins over its role's, and a role's over `default`'s.
```yaml
backup: { keep: 30d }     # or forever, or none
```
- **`30d`:** it leaves R2 30 days after its last turn, and its files stay on its device. **`none`:** it never goes in.
- **`default` says `30d`.** It covers sessions of no agent too, such as tests.
- **`forever`:** the roles `orchestrator` and `architect`, and the agents `cto`, `jarvis`, and `project-manager`.

**Old sessions get their agent once,** from a list he approves: 609 of his that ran as no agent become `cto`, and 3,043 of agents' that ran as `cto` or none become `engineer`. No cleanup before.

**restic compresses, and changes no byte.** 250 random sessions, 914 MB, took 178 MB with `--compression max`, and each came back equal. **All 5,546 sessions take about 7 GB,** give or take 0.5, by 144 random pieces of 4 MB: 4.2 GB his and the orchestrators', 2.1 GB agents' work, and 0.6 GB with no agent. Built-in subagents, 23 GB raw, stay out. Pictures are 0.4 GB of the 7, so they stay as they are.

**`connect`** is also the install page's button **Connect Cloudflare**. It opens the R2 page, and takes the three values of an account token with Admin Read & Write.

## Overlaps
The list, his marks, and where a session runs are cmod's. Copying between devices is anyhost's.

## UX changes
```diff
  Add a device
  pick one, and anyhost installs there over ssh
- one outside your Tailscale network: an invite link
+ sign it in to Tailscale first, then run the install command there
  Set up the backup
  press Connect Cloudflare
- approve Cloudflare's page
+ make an R2 key there and paste its three values, once for all devices
- the relay's text and the invite field
+ it says to press Add for each other device
  Read or move a session of a device that is off
- up to 1 minute old
+ up to 15. A line over the message box names the time
  Move a session off a device that does not answer
- through the relay
+ on but not responding: once it responds. Off: from the last backup
```
The move window stays.

## Architecture
1. **One Precedent?** One for each system, as Jordan approved.
2. **Does each hold once this ships?** Yes. The other systems leave Precedent.md with their code.
3. **From first principles:** anyhost stores two facts: which devices he has, and the backup. Where a session runs is cmod's fact.
4. **Does today's Architecture support that?** The network, the copier, and restic do. The relay, its claims, the journals, and the list go.
5. **One call for each action?** Yes. `move` decides inside where it takes the session from.

**Two parts depart from the plan of 12-20,** by his later words: no relay ("we don't need a relay, yes"), and a session's record on its device alone ("we also don't want to duplicate data in 300 places").

**Decision, `0007-r2-is-only-the-backup`:** Devices reach each other directly, and R2 is read only when one is off or lost. It never says where a session runs. Rejected: request files in R2 for a device the others can't reach, because that rebuilds the relay. It replaces Decisions 0001 and 0003.

| Wait | Today | After |
| --- | --- | --- |
| the list, as one command | 0.8 to 1.3 s in anyhost, 3.9 to 4.5 s in cmod | cmod's has to be as fast as anyhost's before the sidebar moves |
| a session of a device that is off | not measured | under 6 s for 99 of 100, an estimate |

**Order:**
1. **Backup,** with the key. The old 70 GB go once 50 random sessions read back whole and he saw the list.
2. **The document and Move,** once cmod's Store has it. One device writes the first documents, from the claims.
3. **The list and the marks,** once cmod has every call that Herdr's mod and the web app need.
4. **The relay and the old commands go.**

## Verification
- `backup.test.ts`: a lost disk gives back every session, its record, and its waiting messages, byte for byte. A deleted session opens again. One past its days leaves R2 and stays on disk. An agent's own line wins.
- `network.test.ts`, new: with no relay, two devices search, read, post, and open a picture. A removed one is refused, both ways.
- `sync.test.ts`: a message for one device reaches that one, and no third.
- `move.test.ts`: a kill after each step leaves one running copy. Each row of the table holds. Three waiting messages move along, and each enters once. Two devices that take one session at once end with one copy, and no turn is lost.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here and on mac-studio, on or off.
- R2 holds one backup, at under 9,000 calls a day of the 33,000 free, and no other object.
- With the relay deleted, all of cmod's commands work.

## Revisions
- 44: one document says where a session runs, R2 only backs up, and the list goes to cmod.
