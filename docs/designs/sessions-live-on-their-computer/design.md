# Your sessions on every device: the link, the move, and the backup

Board thread th_t2pzmc4hizny. cmod's part: [what you can call in cmod](https://github.com/heyJordanParker/cmod/blob/0066476b/docs/designs/what-you-can-call/design.md).

## Problem
A relay in Cloudflare decides where sessions run, R2 stores 70 GB, and a daily limit stopped work for 20 hours. Source: #th_t2pzmc4hizny-47iapj.

**The rule:** the caller names what it wants, never where. cmod answers from this device, the one that has it, or the backup.

## Devices (anyhost)
### Capabilities
```diff
- A person can add a machine, and remove one.
+ A person can add a device.
+ A person can remove a device.
```
### Precedent
**Tailscale**, kept: direct links.
### API changes
```diff
+ anyhost device    add  remove             cmod device list shows them
- anyhost machines, connect, join, and anyhost/Machines' invite, start, move
- the relay
```
- **`add`** works as today, from his Tailscale network or an ssh address. The link brings the shared data and the key.
- **ssh can't reach it:** he installs anyhost there, and adds this device from it.
- **`remove`** writes a mark in the shared data.
### Depends on
Tailscale.

## Move (cmod's `move`, anyhost's steps under it)
### Capabilities
```diff
- A person can move a session to another machine.
+ A person can move a session.
```
### Precedent
**Fly.io's platform**, kept: the device that runs a session is the truth about it.
- Deviation: the old copy goes last <- a failed move closes nothing.
- Deviation: turns the backup lacked become a separate session <- no turn is lost.
### API changes
`cmod sessions move <session> <device>`. It picks one of these inside:
1. **The device answers.** The new one copies the session while it runs. At the turn's end the old one takes no prompt and no mail, and the new one stores the last rows, the record, and the waiting mail. Then the old process ends, and the new one starts it. A message that still arrives there goes on. A failure before the end leaves it open where it was.
2. **It is off.** The new one leaves a request in R2, and takes the files, the record, and the waiting mail from the backup. Back on, the old one passes on each message the new one lacks.

**Each session, a branch too, counts its own moves,** also in R2. The higher count wins, and the other copy ends. The request is one file per device, written with `If-Match`, so one of two writes wins.

| The old device | What happens |
| --- | --- |
| is on, and cmod stalls there | **Nothing moves until it answers.** Only its network answers |
| works, but the others can't reach it | It reads the request within a minute, ends its turn, however long, and hands over through the backup |
| is off: it answers neither the link nor the request for 2 minutes | The new one takes the session and starts it |

**While a device misses another, it writes the time in its request file every 5 minutes.** The window says a device is off once its time is 6 minutes old.

**A taken session stops, also with cmod stalled.** `cmod serve` reads its request each minute while a device is missing. After a minute with no sign of life, the session's own hook reads it before the next prompt or tool call, 5 s at most. A copy that can't reach R2 goes on, and its extra turns become a separate session.

**An inbox goes where its agent's main session is.** cmod's record of the agent, on every device, names both. Its count says which device wakes the agent.
- Moving the main session moves the inbox and raises both counts. A branch moves alone.
- Off a device that is off, the request carries the count too. That device looks before it wakes an agent.
### Depends on
Devices, Backup, and cmod's redesign in #th_o4ed3dkfjykc for the record and the mail.

## Backup (anyhost)
### Capabilities
```diff
- A person can restore a session whose machine is gone.
+ A person keeps their sessions when they lose a device.
+ A person can set how long the backup keeps the sessions of a role or an agent.
```
### Precedent
**restic**, kept.
- Deviation: an idle session goes in as one file of zstd's seekable format, in parts of 64 MB newest messages last, pictures as WebP <- about 40% smaller than restic's small pieces.
### API changes
```diff
+ backup: { keep: <n>d | forever | none }     in the frontmatter of a role or an agent
+ anyhost backup    connect  status
+                   restore <mod> --from <device>     today's resume --data
- cmod/Repository, anyhost purge, anyhost/KeyValue: cmod/Database
- anyhost resume: cmod sessions open --here
```
**`connect`** is also the install page's button **Connect Cloudflare**. It opens the R2 page, and takes the three values of an account token with Admin Read & Write.

| Backed up | When | Kept | Size |
| --- | --- | --- | --- |
| sessions used in the last 7 days, whole | every 15 minutes, in one snapshot | the newest version | 2.1 GB |
| every session, whole | once, when 7 days unused | as its policy says, deleted ones too | 6.0 GB |
| sessions only R2 has today | once | for good | 0.2 GB |
| the shared data, agents' inboxes, mods' data, and each session's record and waiting mail | every 15 minutes, when changed | 30 days of versions | 0.04 GB |
| small pictures of the Board | when posted | as long as the post | 0.9 GB a year |

**Whole** is the conversation, also before each compaction, its plan, tasks, tool output, and checkpoints. Built-in subagents stay out.

**A deleted session opens again,** unless an agent started it.

**The policy is one setting, `backup`,** declared in `cmod.agentSettings`. An agent's own line wins over its role's, and a role's over `default`'s, as #th_4hlglszdjcmw designs.
- **`keep: 30d`:** it leaves R2 30 days after its last turn, and its files stay on its device. **`none`:** it never goes in.
- A changed line counts from the next daily cleanup. An agent whose file is gone keeps its sessions.

| Line | In |
| --- | --- |
| `keep: 30d` | the role `default`: agents with no line, and sessions of no agent, such as tests |
| `keep: forever` | the roles `orchestrator` and `architect`, and the agents `cto`, `jarvis`, `project-manager` |

His terminal, Herdr, and the web app start `cto`. A start that names no agent runs as none.

**Old sessions get their agent once,** with `cmod sessions update --agent-type`, from a list he approves: 609 of his that ran as no agent become `cto`, and 3,043 of agents' that ran as `cto` or none become `engineer`. No cleanup before.

**Size,** compressed, from samples: 5.6 GB his and the orchestrators', 3.2 GB agents' work. It may pass the free 10 GB. **Calls: under 9,000 a day, of 33,000 free.**
### Depends on
R2, restic, cmod's agent settings, and agents that never start `cto`.

## Settings of the list (anyhost)
### Capabilities
None.
### Precedent
`git config`.
### API changes
```diff
+ anyhost config    list  get  set  unset     tags, stages, list rules, project names, orders, preferences
- anyhost organize, project-name, settle --after
- anyhost doctor: cmod device list, backup status
```
### Depends on
`cmod/Database`.

## Overlaps
cmod owns session actions and copying, so anyhost's nine and `sync.ts` go. In [the plan of 12-20](https://github.com/heyJordanParker/cmod/blob/0ab2e572/docs/plans/systems/README.md), anyhost copied, and Move's Precedent was Dropbox. cmod copies now: it knows which device needs a record. Fly.io replaces Dropbox, whose cloud holds the truth. Each app draws a session whose device is off.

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
  Open a session of a device that is off, in Herdr
- the error "Jordans-Mac-Studio is offline"
+ cmod-herdr-ui draws the backup in its tab, the web app's line, and a message box
+ once it is on, the tab becomes the live session. While he types, it waits for his Enter
  Read or move one
- up to 1 minute old
+ up to 15. A line over the message box names the time
  A change or message waits for that device
- Offline, at the right of its row
+ a clock and "Waits, offline" there, never cut off. The row stays faded
  Move a session off a device that does not answer
- through the relay
+ on but not responding: once it responds. Off: from the last backup
```
The move window stays as approved, and no new button opens it.

## Architecture
| Wait | Only the first row is measured |
| --- | --- |
| last 10 messages | 0.2 to 0.6 s here, 0.6 to 1.0 s from the Mac Studio |
| device off, idle for 7 days | about 2 s |
| the same, used this week | under 6 s for 99 of 100, 30 s for the largest |

### Order
1. **Backup.** The old 70 GB go once 50 random sessions read back whole and he saw the list.
2. **The link and cmod's copier,** then the new names, in cmod's order.
3. **Move.**
4. **The relay goes.**

## Verification
- `backup.test.ts`: a deleted session opens again. A lost disk gives back every session, its record, and its waiting mail, byte for byte but pictures. One past its days leaves R2 and stays on disk. An agent's own line wins.
- `network.test.ts`: with no relay, two devices search, read, post, and open a picture. A removed one is refused, both ways.
- `move.test.ts`: a kill after each step leaves one running copy. Each row of the table holds. With `cmod serve` stalled after a take, the old copy runs no tool. Three waiting messages move along, and each enters once. Off a dead device none is lost. An inbox moves with the agent's main session only. One post wakes one agent.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here and on mac-studio, on or off.
- R2 holds one backup, at under 9,000 calls a day.
