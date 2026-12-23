# Your sessions on every computer: the link, the move, and the backup

Board thread th_t2pzmc4hizny. cmod's part is what anyone can call, and how the Board is stored: [what you can call in cmod](https://github.com/heyJordanParker/cmod/blob/37613045/docs/designs/what-you-can-call/design.md).

## Problem
Jordan works on three computers. A relay in Cloudflare decides where each session runs, R2 stores 70 GB, and a daily limit stopped work for 20 hours on 12-20.

> Our INTERFACES should expose simple actions & primitives. I.e. a "MOVE" action should just MOVE the f*cking session. HOW we move the session is internal.
> <cite>Jordan, #th_t2pzmc4hizny-47iapj</cite>

**The rule everything follows:** the caller names what it wants, never where it is. cmod answers from this computer, else from the computer that has it, else from the backup.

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
- anyhost/Machines, anyhost machines, connect, join
- the relay
```
anyhost gives cmod one link to each computer.
- **`add`** lists the computers of his network that run cmod, and links the one he picks.
- **`remove`** writes a mark in the shared data. Both sides check it on each call, and refuse. Its sessions stay in the backup, so each can still be moved.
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

**The session carries a count of its moves,** also in R2. The higher count wins, and the other copy ends. The request is one file per computer, changed only with R2's `If-Match`, so one of two writes wins.

| The old computer | What happens |
| --- | --- |
| is on, and cmod stalls there | **Nothing moves until it answers.** Its network answers and cmod does not |
| works, but the others can't reach it | It reads the request within a minute, ends its turn, however long, backs up the last rows, and hands over |
| is off: it answers neither the link nor the request for 2 minutes | The new one takes the session and starts it |

**While a computer misses another, it writes the time in its request file every 5 minutes.** The move window calls it on but not responding while that time is under 6 minutes old, and off after that.

**A taken session stops, also with cmod stalled.** `cmod serve` reads its request each minute while a computer is missing. When it gave no sign of life for a minute, as after sleep or a stall, the session's own hook reads it before the next prompt or tool call, 5 s at most. So the old copy ends at its next step. Only one that reaches Claude and not R2 goes on, and its extra turns open as a separate session.

**An inbox belongs to an agent, not to a session.** It lives on one computer, and only that one wakes the agent. It has its own move count, and is backed up with the shared data.
- It moves with the agent's last session on that computer. Until then it stays, and the moved session reads it over the link.
- Off a computer that is off, it comes along at once. That computer looks before it wakes an agent, too.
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
- cmod/Repository, anyhost/KeyValue, anyhost resume, anyhost purge
```
`anyhost/KeyValue`'s drafts and picks of cmod-web-ui become documents of `cmod/Database`.

| Backed up | When | Kept | Size |
| --- | --- | --- | --- |
| sessions used in the last 7 days, whole | every 15 minutes, in one snapshot | the newest version | 2.1 GB |
| every session, whole, its pictures as WebP | once, when it is 7 days unused | for good, deleted ones too. An agent's: below | 6.2 GB if all were idle today |
| sessions only R2 has today | once | for good | 0.2 GB |
| the shared data, agents' inboxes, and mods' data | every 15 minutes, when changed | 30 days of versions | 0.04 GB |
| small pictures of the Board | when posted | as long as the post | 0.9 GB a year |

**Whole means** the conversation, what it held before each compaction, its plan, tasks, saved tool output, and the checkpoints `/rewind` uses. Claude Code's built-in subagents stay out.

**A deleted session opens again.** "real deletion is ONLY for subagents" (Jordan, 12-01), so only deleting a session an agent started takes it out.

**An agent's session leaves R2 30 days after its last turn, once it is settled or archived.** `keep` changes the days, as `anyhost purge --after` does today. Its files stay on its computer, where today they go too. #th_lfnxpnuxglkf sets the days by role.

**6.5 to 8.6 GB today, of 10 free,** from samples.

**Calls: under 9,000 a day, of 33,000 free:** 7,500 for three computers' snapshots, and up to 860 for the times above.

**He decides: may the backup pass the free 10 GB?** R2 holds 70 GB now: 0.90 USD a month, and 1.11 from March 2027, when R2's price rises. The table uses that. "Whole" and "way below" the free limits can't both hold for long. With agents' sessions leaving after 30 days:

| Pace of new sessions that stay | Passes 10 GB | In a year |
| --- | --- | --- |
| September to November: 0.2 to 0.8 GB a month | in 2 to 15 months | 10 to 20 GB, up to 0.18 USD a month |
| December: 4.5 GB a month | within a month | 64 GB, 1.00 USD a month |

December is too high: 40.9 of this Mac's 60.8 GB name no starter, and the agents' part of them leaves after 30 days.

- **Yes (recommended):** each session he started stays, whole.
- **No:** the sessions unused the longest leave first. Each stays on its computer, and is lost if that disk dies.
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
- anyhost organize, project-name, settle --after, doctor
```
`computers list` and `backup status` say what `doctor` did. The mod and the apps still run `serve`, `shell`, `shown`, `work`, and `herdr`.
### Depends on
`cmod/Database`.

## Overlaps
- **Session actions:** cmod owns them. anyhost's own copies of nine go.
- **Copying shared data:** cmod's copier, so `cli/src/sync.ts` goes.

## UX changes
```diff
  Add a computer
- ssh, or an invite link
+ pick one of your computers
  Set up the backup
- approve Cloudflare's page, and anyhost installs a Worker
+ paste one R2 key, once for all computers
  Read or move a session of a computer that is off
- up to 1 minute old
+ up to 15 minutes old
  Move a session off a computer that does not answer
- through the relay, if only the direct link is down
+ on but not responding: moves once it responds. Off: continues from the last backup
  An agent's session, 30 days after its last turn
- leaves R2 and its computer
+ leaves R2
```
The move window keeps the lines Jordan approved in #th_d6ejx74gt74p-35zgpj.

## Architecture
Each Precedent still holds, and today's code supports it.

**How long he waits.** Only the first row is measured.

| Wait | Today's sessions |
| --- | --- |
| last 10 messages, computer on | 0.2 to 0.6 s here, 0.6 to 1.0 s from the Mac Studio |
| last 10 messages, computer off, session idle for 7 days | about 2 s: only the last part is read |
| last 10 messages, computer off, session used this week | under 6 s for 99 of 100, about 30 s for the largest |
| continue it, after the 2 minutes | the same. What it held before its compactions follows while it runs, about 3 minutes for dent's 9.7 GB |

### Order
1. **Backup** of whole sessions, those only in R2 included. The old 70 GB go once 50 random sessions read back whole and Jordan saw the list.
2. **The link and cmod's copier,** then the new names, in cmod's order.
3. **Move.**
4. **The relay goes.** Each step is a release.

## Verification
- `backup.test.ts`: a deleted session opens again. A lost disk gives back every session, byte for byte but pictures.
- `network.test.ts`: with no relay, two computers search, read, post, and open a picture. A removed one is refused, both ways.
- `move.test.ts`: a kill after each step leaves one running copy. Each row of the table is a test. One stalls `cmod serve` after a take: the old copy runs no further tool. An inbox moves with the agent's last session only. One post wakes one agent.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here, on mac-studio, and on mac-studio while it is off.
- R2 holds one backup, under 10 GB on the day it is complete, at under 9,000 calls a day.
- With mac-studio off, an idle session's last 10 messages show here within 3 s.

## Revisions
Every anyhost command has a place.
