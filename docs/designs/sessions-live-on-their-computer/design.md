# Your sessions on every computer: the link, the move, and the backup

Board thread th_t2pzmc4hizny. cmod's part is what anyone can call, and how the Board is stored: [what you can call in cmod](https://github.com/heyJordanParker/cmod/blob/37613045/docs/designs/what-you-can-call/design.md).

## Problem
Jordan works on three computers. To act on a session, he and his agents choose between two sets of commands. A relay in Cloudflare decides where it runs, R2 stores 70 GB, and a daily limit stopped work for 20 hours on 12-20.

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
anyhost gives cmod one link to each computer. Everything uses it.
- **`add`** lists the computers of his network that run cmod, and links the one he picks.
- **`remove`** writes a mark in the shared data. Both sides check it on each call, and refuse. Its sessions stay in the backup, so each can still be moved.
### Depends on
Tailscale, which lists his computers and proves whose each one is. No other Module knows it.

## Move (cmod's `move`, anyhost's steps under it)
### Capabilities
```diff
- A person can move a session to another machine.
+ A person can move a session.
```
### Precedent
**Fly.io's platform**, kept: the computer that runs a session is the truth about it.
- Deviation: the old copy stops last <- a failed move leaves the session running.
- Deviation: turns the backup lacked become `<title> (conflicted copy from <computer>)` <- no turn is lost.
### API changes
`cmod sessions move <session> <computer>`. It picks one of these inside:
1. **The computer answers.** The new one copies the session while it runs. At the turn's end the old one holds new prompts, sends the last rows, and hands over. A step that fails before that cancels the move.
2. **It does not answer.** The new one leaves a request in R2 and starts from the backup.

**The session carries a count of its moves,** also in R2. The higher count wins, and the computer with the lower one ends its copy. The request is one file per computer, changed only with R2's `If-Match`, so one of two writes wins. A computer reads its own each minute while another is missing.

| The old computer | What happens |
| --- | --- |
| works, but the others can't reach it | It reads the request, ends its turn, however long, backs up the last rows, and hands over. The window says that its agent works, with Cancel |
| is off, or silent for 2 minutes | The new one takes the session and starts it |
| starts, wakes in the middle of a turn, or gets its network back | It looks before the next prompt or tool call, 5 s at most. A taken session stops there. Until it has a network, its sessions open but no turn can run |
| reaches Claude, but neither R2 nor another computer | **The session runs on both** until it reaches one of them. The window warns first, and the extra turns become the conflicted copy |

**An inbox belongs to an agent, not to a session.** It lives on one computer, and only that one wakes the agent. It has its own move count, and is backed up with the shared data.
- It moves with the agent's last session on that computer. While others of the agent's sessions still run there, it stays, and the moved session reads it over the link.
- When the old computer is off, it comes along at once, because nothing can run there. Posts read in the last 15 minutes can show as unread again. None is lost.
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
- Deviation: an idle session goes in as one file of zstd's seekable format, in parts of 64 MB with the newest messages last, its pictures as WebP <- restic compresses small pieces apart, and a session repeats itself across them. One file is about 40% smaller, and the parts cost 6%.
### API changes
```diff
+ anyhost backup    connect  status
- cmod/Repository, anyhost/KeyValue, anyhost resume, anyhost purge
```
`anyhost/KeyValue`'s drafts and picks of cmod-web-ui become documents of `cmod/Database`.

| Backed up | When | Kept | Size |
| --- | --- | --- | --- |
| sessions used in the last 7 days, whole | every 15 minutes, in one snapshot | the newest version | 2.1 GB |
| every session, whole, its pictures as WebP | once, when it is 7 days unused | for good, deleted ones too | 6.2 GB if all were idle today |
| sessions only R2 has today | once | for good | 0.2 GB |
| the shared data, agents' inboxes, and mods' data | every 15 minutes, when changed | 30 days of versions | 0.04 GB |
| small pictures of the Board | when posted | as long as the post | 0.9 GB a year |

**Whole means** the conversation, what it held before each compaction, its plan, tasks, saved tool output, and the checkpoints `/rewind` uses. The transcripts of Claude Code's built-in subagents stay out.

**A deleted session opens from Deleted, as today.** "My agents stay available forever; real deletion is ONLY for subagents" (Jordan, 12-01), so only deleting a session an agent started takes it out.

**When an agent's session leaves** is decided in #th_lfnxpnuxglkf. Until then all stay.

**6.5 to 8.6 GB today, of 10 free,** from samples. This Mac's 53.4 GB of conversations shrink to 9%, their pictures from 1.77 to 0.46 GB, and 6.9 GB of tool output to 1.6 GB.

**Calls: under 8,000 a day, of 33,000 free.** Three computers' snapshots make 7,500. An idle session adds one, once.

**He decides: may the backup pass the free 10 GB?** "Whole" and his "way below" the free limits can't both hold for long. A GB past 10 costs 0.0185 USD a month.

| Pace of new sessions | Passes 10 GB | In a year |
| --- | --- | --- |
| September to November: 0.5 to 0.8 GB a month | in 2 to 7 months | 13 to 19 GB, up to 0.17 USD a month |
| December: 5 GB a month | within a month | 72 GB, 1.15 USD a month |

- **Yes (recommended):** every session stays, whole.
- **No:** the sessions unused the longest leave the backup first. Each stays on its computer, and is lost if that disk dies.
### Depends on
R2, restic.

## Overlaps
- **Session actions:** cmod owns them. anyhost's own copies of nine go.
- **Where a session lives:** the computer that runs it. The relay's claims go.
- **Copying shared data:** cmod's copier. anyhost's `cli/src/sync.ts` goes once cmod's carries all four kinds it lists.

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
+ waits for its turn to end. Silent for 2 minutes: warns that it may still run there
```
The move window is the one Jordan approved in #th_d6ejx74gt74p-35zgpj.

## Architecture
1. **One Precedent each?** Yes.
2. **Do they still hold?** Yes.
3. **First principles?** Each fact is stored once.
4. **Does today's code support it?** `cmod serve` already carries a call to another computer.

**How long he waits.** The first row is measured. The others are worked out from 5.5 MB/s from Cloudflare and 0.7 s to unpack a part, both measured at a load of 300.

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
4. **The relay goes,** with its tests.

Each step is a release, undone by the next.

## Verification
- `backup.test.ts`: a deleted session opens again. A lost disk gives back every session byte for byte but its pictures, and a resumed one shows them.
- `network.test.ts`: with no relay, two computers search, read, post, and open a picture. A removed one is refused, both ways.
- `move.test.ts`: a kill after each step leaves one running copy. Each row of the table is one test. With two sessions of one agent, a move of one leaves the inbox, and a move of the other takes it. One post wakes one agent.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here, on mac-studio, and on mac-studio while it is off.
- `anyhost --help` lists only `computers` and `backup`, beside what runs it.
- R2 holds one backup, under 10 GB on the day it is complete, at under 8,000 calls a day.
- With mac-studio off, an idle session's last 10 messages show here within 3 s.

## Revisions
18. One API in cmod, whole sessions, no relay.
19. Deleted sessions stay. Each way a computer can be missing has its answer. The inbox moves with an agent's last session. Waits, calls, and growth measured.
