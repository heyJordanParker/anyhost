# Your sessions on every computer: the link, the move, and the backup

Board thread th_t2pzmc4hizny. This is anyhost's part. What anyone can call, and how the Board is stored, is cmod's part: [what you can call in cmod](https://github.com/heyJordanParker/cmod/blob/37613045/docs/designs/what-you-can-call/design.md).

## Problem
Jordan works on three computers. To act on a session, he and his agents choose between two sets of commands, and some calls ask where the session is. Behind them a relay in Cloudflare decides where a session runs, R2 stores 70 GB, and work stopped for 20 hours on 12-20 at a daily limit.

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
anyhost gives cmod one link to each computer. Every call, post, file, and move uses it.
### Depends on
None.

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
2. **It answers nothing for 2 minutes.** The new one restores the session from the backup and starts it.

**The session carries a count of its moves,** also in the backup. A computer that was off asks the other computers and the backup before it starts a session or wakes its agent. The higher count wins, and it ends its own copy and drops that agent's inbox. So one post wakes one agent.

**An agent's inbox is backed up with its session.** After a move of the second kind, posts the agent read in the last 15 minutes can show as unread again. None is lost, because every computer has the posts.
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
- Deviation: an idle session goes in as one compressed file, its pictures as WebP <- restic compresses pieces of a file apart, and a session repeats itself across them. One file is 43% smaller.
### API changes
```diff
+ anyhost backup    connect  status
- cmod/Repository, anyhost/KeyValue, anyhost resume, anyhost purge
```
`anyhost/KeyValue` holds drafts and picks of cmod-web-ui. They become documents of `cmod/Database`.

| Backed up | When | Kept | Size |
| --- | --- | --- | --- |
| sessions used in the last 7 days, whole, with their agent's inbox | every 15 minutes, in one snapshot | the newest version | 2.1 GB |
| every session, whole, its pictures as WebP | once, when it is 7 days unused | until it is deleted | 6.2 GB if all were idle today |
| sessions only R2 has today | once | until deleted | 0.2 GB |
| the shared data and mods' data | every 15 minutes, when changed | 30 days of versions | 0.04 GB |
| small pictures of the Board | when posted | as long as the post | 0.9 GB a year |

**Whole means** the conversation, what it wrote before each compaction, its plan, tasks, and saved tool output. The transcripts of Claude Code's own built-in subagents stay out, as Jordan said on 12-22.

**6.5 to 8.6 GB today, of 10 free,** estimated from samples. On this Mac the conversations are 5,819 files of 53.4 GB. Their text shrinks to 9%, 4.2 GB. Their pictures go from 1.77 to 0.46 GB, and 6.9 GB of saved tool output goes to 1.6 GB. The other two computers hold 0.07 GB before compression.

**He decides: what happens at 10 GB.** September to November added 4 to 7 GB of sessions a month, 0.5 to 0.8 GB in the backup. December added 35 GB in 23 days, 4 GB in the backup. So the limit comes within a month at December's pace.

| At 10 GB | Cost | What he loses |
| --- | --- | --- |
| agents' sessions leave the backup 30 days after their last use. His own stay (recommended) | 0 at the older pace | an agent's old session, if its computer dies |
| everything stays | 0.19 USD a month for each 10 GB more | nothing |

He agreed to 30 days for agents in #th_fxw7zpeo2in4-gwj, and wanted "full history, forever" on 12-20.
### Depends on
R2, restic.

## Overlaps
- **Session actions:** cmod owns them. anyhost's own copies of nine go.
- **Where a session lives:** the computer that runs it. The relay's claims go.
- **Copying shared data:** cmod's copier. anyhost's `cli/src/sync.ts` goes once cmod's carries all four kinds it lists.
- **A change to a session whose computer is off:** cmod's.

## UX changes
```diff
  Add a computer
- ssh, or an invite link
+ pick one of your computers
  Set up the backup
- approve Cloudflare's page, and anyhost installs a Worker
+ paste one R2 key, once for all computers
```
The move window is the one Jordan approved in #th_d6ejx74gt74p-35zgpj.

## Architecture
1. **One Precedent each?** Yes.
2. **Do they still hold?** Yes.
3. **First principles?** Each fact is stored once, where it has a home.
4. **Does today's code support it?** `cmod serve` already carries a call to another computer.

**What a call costs:** the last 10 messages of a session took 0.2 to 0.6 s here and 0.6 to 1.0 s from the Mac Studio, at a load of about 250. The backup of an idle session runs once. Compressing one of 150 MB takes 12 s of one core, at low priority.

### Order
1. **Backup** of whole sessions, those only in R2 included. The old 70 GB go once 50 random sessions read back whole and Jordan saw the list.
2. **The link and cmod's copier,** then the new names, in cmod's order.
3. **Move.**
4. **The relay goes,** with its tests.

**Undo:** each step is a release, undone by the next. Step 1 deletes last, and step 4 needs no data back.

## Verification
- `backup.test.ts`: a lost disk gives back every session byte for byte but its pictures, and a resumed one shows them.
- `network.test.ts`: with no relay, two computers search, read, post, and open a picture.
- `move.test.ts`: a kill after each step leaves one running copy, with the old computer on and off. An old computer that comes back wakes no moved agent.

## Done when
- `cmod sessions read`, `search`, and `move` take the same arguments for a session here, on mac-studio, and on mac-studio while it is off.
- `anyhost --help` lists only `computers` and `backup`, beside what runs it.
- R2 holds one backup, under 10 GB.

## Revisions
17. Words or whole.
18. One API in cmod, whole sessions with compressed pictures, no relay, and a move that brings the inbox.
