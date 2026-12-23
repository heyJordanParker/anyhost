# Your sessions on every computer: the link, the move, and the backup

Board thread th_t2pzmc4hizny. cmod's part is what anyone can call, and how the Board is stored: [what you can call in cmod](https://github.com/heyJordanParker/cmod/blob/57334364/docs/designs/what-you-can-call/design.md).

## Problem
A relay in Cloudflare decides where each session runs, R2 stores 70 GB, and a daily limit stopped Jordan's work for 20 hours. Source: #th_t2pzmc4hizny-47iapj.

**The rule:** the caller names what it wants, never where. cmod answers from this computer, else the one that has it, else the backup.

## Computers (anyhost)
### Capabilities
```diff
- A person can add a machine, and remove one.
+ A person can add a computer.
+ A person can remove a computer.
```
### Precedent
**Tailscale**, kept: computers link to each other directly.
### API changes
```diff
+ anyhost computers    add  remove          cmod computers list shows them
- anyhost machines, connect, join, and anyhost/Machines' invite, start, move
- the relay
```
anyhost gives cmod one link to each computer.
- **`add`** works as today: it lists the Macs and Linux computers of his Tailscale network, or takes an ssh address, and installs herdr-core, cmod, and anyhost there. The new one gets the shared data and the key over the link.
- **One that ssh can't reach:** he installs anyhost on it, and adds this computer from there. Tailscale vouches for both.
- **The screens stay:** Machines in the web app and Herdr, `/machines`, and `add_machine`. In place of the invite they show the install command.
- **`remove`** writes a mark in the shared data. Both sides check it on each call. Its sessions stay in the backup, and can still move.
### Depends on
Tailscale, which lists his computers.

## Move (cmod's `move`, anyhost's steps under it)
### Capabilities
```diff
- A person can move a session to another machine.
+ A person can move a session.
```
### Precedent
**Fly.io's platform**, kept: the computer that runs a session is the truth about it.
- Deviation: the old copy stops last <- a failed move leaves the session running.
- Deviation: turns the backup lacked become a separate session <- no turn is lost.
### API changes
`cmod sessions move <session> <computer>`. It picks one of these inside:
1. **The computer answers.** The new one copies the session while it runs. At the turn's end the old one holds new prompts, sends the last rows, and hands over. A failure before that cancels the move.
2. **It is off.** The new one leaves a request in R2 and starts from the backup.

**The session carries a count of its moves,** also in R2. The higher count wins, and the other copy ends. The request is one file per computer, written with R2's `If-Match`, so one of two writes wins.

| The old computer | What happens |
| --- | --- |
| is on, and cmod stalls there | **Nothing moves until it answers.** Only its network answers |
| works, but the others can't reach it | It reads the request within a minute, ends its turn, however long, backs up the last rows, and hands over |
| is off: it answers neither the link nor the request for 2 minutes | The new one takes the session and starts it |

**While a computer misses another, it writes the time in its request file every 5 minutes.** The move window says a computer is off once its time is 6 minutes old, and until then that it is on but not responding.

**A taken session stops, also with cmod stalled.** `cmod serve` reads its request each minute while a computer is missing. After a minute with no sign of life, the session's own hook reads it before the next prompt or tool call, 5 s at most. A copy that reaches Claude and not R2 goes on, and its extra turns become a separate session.

**An inbox belongs to an agent, not to a session.** It lives on one computer, and only that one wakes the agent. It has its own move count, and is backed up with the shared data.
- It moves with the agent's last session there. Until then, the moved session reads it over the link.
- Off a computer that is off, it comes along at once. That computer looks before it wakes an agent.
### Depends on
Computers, Backup.

## Backup (anyhost)
### Capabilities
```diff
- A person can restore a session whose machine is gone.
+ A person keeps every session when they lose a computer.
```
### Precedent
**restic**, kept.
- Deviation: an idle session goes in as one file of zstd's seekable format, in parts of 64 MB with the newest messages last, its pictures as WebP <- about 40% smaller than restic's small pieces.
### API changes
```diff
+ anyhost backup    connect  status  keep <7|30|90|never>
+                   restore <mod> --from <computer>     today's resume --data
- cmod/Repository, anyhost/KeyValue, anyhost purge
- anyhost resume: cmod sessions open --here
```
**`connect`** is also the install page's button **Connect Cloudflare**. It opens Cloudflare's R2 page, and takes an Access Key ID, a Secret Access Key, and the S3 endpoint, of an account token with Admin Read & Write. A Cloudflare login has no right to make one.

`anyhost/KeyValue`'s values become documents of `cmod/Database`.

| Backed up | When | Kept | Size |
| --- | --- | --- | --- |
| sessions used in the last 7 days, whole | every 15 minutes, in one snapshot | the newest version | 2.1 GB |
| every session, whole, its pictures as WebP | once, when it is 7 days unused | for good, deleted ones too. An agent's: below | 6.2 GB if all were idle today |
| sessions only R2 has today | once | for good | 0.2 GB |
| the shared data, agents' inboxes, and mods' data | every 15 minutes, when changed | 30 days of versions | 0.04 GB |
| small pictures of the Board | when posted | as long as the post | 0.9 GB a year |

**Whole means** the conversation, also before each compaction, its plan, tasks, tool output, and `/rewind`'s checkpoints. Built-in subagents stay out.

**A deleted session opens again.** "real deletion is ONLY for subagents" (Jordan, 12-01), so only deleting a session an agent started takes it out.

**An agent's session leaves R2 30 days after its last turn, once it is settled or archived.** `keep` changes the days, as `anyhost purge --after` does today. Its files stay on its computer. #th_lfnxpnuxglkf sets the days by role.

**6.5 to 8.6 GB today, of 10 free,** from samples. **Calls: under 9,000 a day, of 33,000 free.**

**He decides: may it pass the free 10 GB?** R2 holds 70 GB now: 0.90 USD a month, and 1.11 from March 2027, when R2's price rises. With agents' sessions leaving:

- **September to November,** 0.2 to 0.8 GB a month: passes 10 GB in 2 to 15 months, and is 10 to 20 GB in a year, up to 0.18 USD a month.
- **December,** 4.5 GB a month: within a month, and 64 GB in a year, 1.00 USD a month. Too high, since 40.9 of 60.8 GB here name no starter.

- **Yes (recommended):** each session he started stays, whole.
- **No:** those unused the longest leave first, and are lost if their disk dies.
### Depends on
R2, restic.

## Settings of the list (anyhost)
### Capabilities
None changes.
### Precedent
**`git config`**.
### API changes
```diff
+ anyhost config    list  get  set  unset     tags, stages, list rules, project names, orders, preferences
- anyhost organize, project-name, settle --after
- anyhost doctor: computers list, backup status
```
### Depends on
`cmod/Database`.

## Overlaps
cmod owns session actions and copying shared data, so anyhost's nine and `cli/src/sync.ts` go.

## UX changes
```diff
  Add a computer
  pick one, and anyhost installs there over ssh
- one outside your Tailscale network: an invite link
+ sign it in to Tailscale first
  Set up the backup
  press Connect Cloudflare
- approve Cloudflare's page
+ make an R2 key there and paste its three values, once for all computers
- the page explains the relay, and takes an invite
+ it says to press Add for each other computer
  Open a session of a computer that is off, in Herdr
- the error "Jordans-Mac-Studio is offline"
+ cmod's `open --here` draws the backup there, the web app's line, and a message box
  Read or move one
- up to 1 minute old
+ up to 15. A line over the message box names the time of the last backup
  A change or message waits for that computer
- Offline, at the right of its row
+ a clock and "Waits, offline" there, never cut off. The row stays faded
  Move a session off a computer that does not answer
- through the relay
+ on but not responding: once it responds. Off: from the last backup
  An agent's session leaves R2 after 30 days
- and its computer
```
The move window stays as approved in #th_d6ejx74gt74p-35zgpj.

## Architecture
| Wait | Only the first row is measured |
| --- | --- |
| last 10 messages, computer on | 0.2 to 0.6 s here, 0.6 to 1.0 s from the Mac Studio |
| computer off, session idle for 7 days | about 2 s: only the last part is read |
| the same, used this week | under 6 s for 99 of 100, 30 s for the largest |
| continue it, after the 2 minutes | the same. Older parts follow, about 3 minutes for dent's 9.7 GB |

### Order
1. **Backup.** The old 70 GB go once 50 random sessions read back whole and Jordan saw the list.
2. **The link and cmod's copier,** then the new names, in cmod's order.
3. **Move.**
4. **The relay goes.** Each step is a release.

## Verification
- `backup.test.ts`: a deleted session opens again. A lost disk gives back every session, byte for byte but pictures.
- `network.test.ts`: with no relay, two computers search, read, post, and open a picture. A removed one is refused, both ways. A computer with no cmod is added from each screen. Pressing an offline row in Herdr shows its session.
- `move.test.ts`: a kill after each step leaves one running copy. Each row of the table holds. With `cmod serve` stalled after a take, the old copy runs no further tool. An inbox moves with the agent's last session only. One post wakes one agent.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here, and on mac-studio, on or off.
- R2 holds one backup, under 10 GB on the day it is complete, at under 9,000 calls a day.
