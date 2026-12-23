# The network and the backup: anyhost's part of the one architecture

Board thread th_t2pzmc4hizny. Jordan approves it in #th_pia56zvvioob.

## Problem
A relay in Cloudflare decides where his sessions run, R2 stores 70 GB, and a daily limit stopped work for 20 hours. anyhost and cmod each list the sessions. Source: #th_t2pzmc4hizny-47iapj and [the plan of 12-20](https://github.com/heyJordanParker/cmod/blob/0ab2e572/docs/plans/systems/README.md).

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
**To cmod, none lost:** every other line.

### Precedent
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
- **`add`** works as today, from his Tailscale network or an ssh address. The link brings the backup's key.
- **A removed device** counts as off.
- **A link that drops** is dialed again at once. Today that waits up to 60 seconds, and the relay fills the gap. No message is lost with the link, because each is a document that Sync asks for again.

### Sync
The copier asks each device's Store for the changes meant for this one. cmod decides what goes where. **No session is copied.** Only what no single device can answer for is:

| Copied | To | Why it can't be asked for |
| --- | --- | --- |
| the Board's posts and tasks | every device | a thread has posts from each |
| his pins and other marks | every device | he sets them on any device |
| where a session runs, and each agent's main session | every device | it says which device to ask |
| a waiting message | its sender's device and its session's | the sender's can go off |

### Move
**Where a session runs is one document in cmod's Store, `{ session, device }`, on every device.** A start writes it, and after that only a move does.

`cmod sessions move <session> <device>` does one of these inside:

| The old device | What happens |
| --- | --- |
| answers | The new one copies the session while it runs. At the turn's end the old one takes no prompt and no message. The new one stores the last rows, the record, and the waiting messages, then writes the document. The old process ends, and the new one starts. A failure before that changes nothing |
| is on, and cmod stalls there | The confirmed move waits, as its window says. It runs once the device answers, or from the backup once it counts as off |
| is off: nothing of it answers for 2 minutes | The new one takes the session, its record, and its waiting messages from the backup, writes the document, and starts it |

- **The old device is back:** it reads the document, ends its copy, and passes on each waiting message the new one lacks.
- **Two devices take it at once:** the Store's winner keeps it.
- **A turn only the ending copy has** becomes a session named `<title> (conflicted copy from <device>)`.

### Backup
| Backed up | When | Kept |
| --- | --- | --- |
| sessions used in the last 7 days, whole | every 15 minutes | the newest version |
| every session, whole | in its own snapshot, once it is unused for 7 days | as its policy says, deleted ones too |
| sessions only R2 has today | once | for good |
| each device's session records, as one file | every 15 minutes, when changed | 30 days of versions |
| the Store, and the data of each mod, with the Board's small pictures and artifacts | every 15 minutes, when changed | 30 days of versions |

**Whole** is the conversation, also before each compaction, its plan, tasks, tool output, and checkpoints. Built-in subagents stay out.

**The list of a device that is off** is the last one cmod heard, which cmod keeps on disk, so a restart loses no row. A new Mac reads the file of records from the backup: 8 requests and 0.4 MB for 4,504 sessions.

**The policy is one setting in the frontmatter of a role or an agent,** as #th_4hlglszdjcmw designs. An agent's own line wins over its role's, and a role's over `default`'s.
```yaml
backup: { keep: 30d }     # or forever, or none
```
- **`30d`:** it leaves R2 30 days after its last turn, and its files stay on its device. **`none`:** it never goes in.
- **`default` says `30d`.** It covers sessions of no agent too, such as tests.
- **`forever`:** the roles `orchestrator` and `architect`, and the agents `cto`, `jarvis`, and `project-manager`.

**Old sessions get their agent once,** from a list he approves. One that ran as `cto` or none becomes `engineer` only when an agent or a script started it and Claude Code recorded no typing after its first prompt: 2,837. All others stay: 1,205 with no agent on record become `cto`.

**restic compresses, and changes no byte.** 250 sessions, 914 MB, took 178 MB and came back equal. **All 5,546 sessions take about 7 GB,** by a sample: 5.5 GB stay for good, and 1.4 GB are agents' work.

**`connect`** is also the install page's button **Connect Cloudflare**. It takes the three values of an account token with Admin Read & Write.

## Overlaps
The list, his marks, and where a session runs are cmod's. Copying between devices is anyhost's.

**His tabs in Herdr are Herdr's alone** (#th_akumgsnut2pa). All that `anyhost serve` does with them goes. Closing a tab still archives its session, by Herdr's call to cmod.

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
- Herdr: an error
+ Herdr: dimmed, with the reason and Move here (#th_xdyghop4zsx3-d6g).
+ It opens the move window he approved (#th_d6ejx74gt74p-35zgpj)
  Move a session off a device that does not answer
- through the relay
+ as its window says
```
## Architecture
1. **One Precedent?** One for each system.
2. **Does each hold once this ships?** Yes.
3. **From first principles:** anyhost stores two facts: his devices, and the backup.
4. **Does today's Architecture support that?** Network, copier, and restic do. The relay, its claims, the journals, the list, and the tab work go.
5. **One call for each action?** Yes.

**Two parts depart from the plan of 12-20,** by his later words: no relay, and a session's record on its device alone.

**Decision, `0007-r2-is-only-the-backup`:** Devices reach each other directly, and R2 is read only when one is off or lost. Rejected: requests in R2, a second relay. It replaces Decisions 0001 and 0003.

**Waits:** the sidebar moves once cmod's list, 3.9 to 4.5 s, is as fast as anyhost's, 0.8 to 1.3 s. A session of a device that is off opens in under 6 s, an estimate.

**Order:**
1. **Backup,** with the key. The old 70 GB go once 50 random sessions read back whole and he saw the list.
2. **The document and Move,** once cmod's Store has it. One device writes the first documents, from the claims.
3. **The list, the marks, and the tabs,** once cmod has every call the apps need, and Herdr's pane does the tab work.
4. **The relay and the old commands go.**

## Verification
- `backup.test.ts`: a lost disk gives back every session, its record, and its waiting messages, byte for byte. A deleted session opens again. A new device lists a lost one's sessions. One past its days leaves R2, not the disk. An agent's own line wins.
- `network.test.ts`, new: with no relay, two devices search, read, post, and open a picture. A removed one is refused. The link is cut during 100 messages, and both dial at once: each arrives once, in order, and the link is back in 5 seconds.
- `sync.test.ts`: a message for one device reaches that one, and no third.
- `move.test.ts`: a kill after each step leaves one running copy. Each waiting message enters once. Two devices that take one session at once end with one copy, and no turn is lost.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here and on mac-studio, on or off.
- R2 holds one backup, at under 9,000 calls a day of the 33,000 free, and no other object.
- With the relay deleted, all of cmod's commands work.
- `grep -rE 'closeEndedTabs|archiveClosed|showTerminals|tellCmodShown|attachInPlace|tabHere' cli/src` prints nothing.

## Revisions
- 50: a dropped link is dialed again at once, and Move here opens the move window.
