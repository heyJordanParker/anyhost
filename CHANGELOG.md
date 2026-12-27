# Changelog

What changed in each version of anyhost, for the people who use it. cmod publish releases the section for the version, and cmod's Settings shows it.

## [0.35.0] - 2026-12-27

### Changed
- R2 no longer stores a session twice. Once a session is unused for a day and the backup holds it whole, with its uncommitted code, its older copy leaves R2. No file of a session on your computers changes.
- When the computer a session is on is off, a session unused for a day opens on another computer up to 1.5 seconds later than before.

### Fixed
- A session's tab stays open in Herdr when the session moves to another computer.
- A line that a session writes right after another one shows in the list at once.
- A session is read from the backup also when your home folder has a long path.

## [0.34.7] - 2026-12-27

### Fixed
- anyhost's server takes far less memory between two backups. The uncommitted code of your sessions waited there for the next upload, 630 MB for 32 of them. It waits on disk now, and a large upload of it runs in a process of its own.
- The backup no longer misses uncommitted code when anyhost stops before the upload, for example in an update. The code goes up after the next start.

## [0.34.6] - 2026-12-26

### Fixed
- A list of your sessions, threads, or tasks no longer waits up to 10 seconds for anyhost. cmod asked anyhost for the Boards of the computers that are off, though each computer holds the whole Board itself. anyhost no longer answers for them, and every post stays readable.

## [0.34.5] - 2026-12-26

### Fixed
- anyhost's server no longer takes gigabytes of memory in its first backup after a start, or after its hourly check of all files. It looked for each session in every project folder, millions of lookups for one backup. It now lists the folders once.

## [0.34.4] - 2026-12-26

### Added
- anyhost's server says what fills its memory, at `GET /debug/memory` beside `/debug/profile`, so an agent can find what makes it grow.

## [0.34.3] - 2026-12-26

### Fixed
- An agent can list the agents of all your computers again, and message, move, fork, archive, or delete one. With more than about 3,500 sessions each of these failed with "over the 4194304-byte limit".
- A backup of many prompted sessions takes far less memory: 59 MB in place of 1.2 GB for 15 of them. It read the prompt history of all sessions once for each.

## [0.34.2] - 2026-12-26

### Fixed
- A session moves to a machine whose checkout names the same GitHub repository in its other spelling, `https://` or `git@`. The move failed with "invalid refspec".

## [0.34.1] - 2026-12-26

### Fixed
- The backup no longer holds up uploads while it copies the uncommitted code of old sessions. In 0.34.0 a machine with very big sessions held its large uploads back for up to 10 minutes at a time.
- A session that only the backup still holds opens in about a second. It took 9 seconds or more.

## [0.34.0] - 2026-12-26

### Changed
- The backup in R2 holds every session whole, at any age, with what was before a compaction and its newest uncommitted code. It held only the sessions used in the last 7 days, and no code. Update every machine to this version: a later one deletes the second copies R2 still holds.
- A session's journal in R2 is sealed at most once an hour, which makes fewer paid requests.

### Added
- `anyhost doctor` names a session whose conversation is gone from the disk while only the backup still holds it.

## [0.33.4] - 2026-12-25

### Fixed
- A move uploads its session at once, also while the backup is busy. Right after an update of anyhost, the upload of a small session could wait over 10 minutes for the backup.

## [0.33.3] - 2026-12-25

### Fixed
- A message or a session start that comes from another computer says who made it. The next major version of cmod refuses one that names nobody, so messages between your computers would have stopped. anyhost now needs cmod 36.0.0.

## [0.33.2] - 2026-12-25

### Fixed
- A session you just started moves to another machine once its first turn ends. In 0.33.1 it still stayed where it was, and anyhost said "Kept here" though nobody had kept it. Both machines need cmod 36.0.1.
- A move that the other machine calls off says why.
- An agent that reads the Board of a machine that is off reads it as itself, and a read that names nobody no longer counts as yours.

## [0.33.1] - 2026-12-25

### Fixed
- A session you just started moves to another machine on the first try. In its first 15 minutes it stayed where it was, and anyhost said "Kept here" though nobody had kept it.
- A deleted session's pane closes in the Herdr app.

## [0.33.0] - 2026-12-25

### Added
- `start` of `anyhost/Machines` takes an `id`. A mod whose start got no answer calls it again with the same `id` and gets the same session, so the other machine never runs two.

## [0.32.8] - 2026-12-25

### Fixed
- A session that an agent started stands under that agent. Short tests lost their starter, and stood in your sidebar as if you had started them.

## [0.32.7] - 2026-12-25

### Fixed
- A new machine that starts while no other one runs gets the Board, your pins and your project names from the backup. In 0.32.6 it found none of them, though the backup held them all.

## [0.32.6] - 2026-12-25

### Fixed
- The backup holds the whole Board again: every post, edit, and task, and the data of every other cmod database. Since cmod moved the Board into its database on 2026-12-20, none of it reached your backup.
- A new machine that starts while no other one runs gets the Board from the backup.
- A new machine shows your project names without a wait of a minute.

## [0.32.5] - 2026-12-23

### Fixed
- Every session in the list can be opened. Before, a session whose history was gone from every machine and from the backup kept its row, and opening it failed.

## [0.32.4] - 2026-12-23

### Fixed
- A running agent that cmod names no parent for stands on its own in the list. Before, the list kept the first parent it ever saw.
- A session deleted before its first upload lists as Deleted. Before, its row stayed as if it were still there.

## [0.32.3] - 2026-12-23

### Fixed
- The cmod web app lists its agents again. Since 0.32.2 its list stayed empty.

## [0.32.2] - 2026-12-23

### Changed
- anyhost needs cmod 33.9.0 or later.

### Fixed
- The list and Herdr's sidebar show each agent once. Since cmod 33.9.0, each copy cmod made of an agent, such as one that answers a message while the agent works, counted as an agent of its own.

## [0.32.1] - 2026-12-23

### Fixed
- A session shown right after it starts keeps running. Before, anyhost could end it, because it had not yet heard which terminal the session runs in.
- Messages between two computers arrive in the order they were sent, also when both computers connect to each other at the same moment. Before, the second could arrive first.
- A computer that comes on while anyhost starts is synced right away. Before, its pins, archives and other marks could be left out.

## [0.32.0] - 2026-12-23

### Added
- `anyhost new --agent-type <type>` and Claude's `start_agent` tool name the agent the new session runs, on this computer and on another. Left out, it is that computer's default, as before.

### Changed
- Each computer backs up the sessions used in its last 7 days as one snapshot, at most every 15 minutes and only when one changed. Before, each session was a snapshot of its own, and each one listed the whole backup in R2 again. The snapshot runs at low priority on one core. The old copies in R2 stay.

### Fixed
- An install of anyhost keeps what you added after `cmod sessions start --attach` in Herdr's claude command, such as `--agent-type`. Before, each update erased it.

## [0.31.0] - 2026-12-23

### Added
- The session list names each session's roles with their colors, on every computer and also while a session sleeps. `anyhost list --json --brief` answers them as `roles`. A changed role shows seconds after the edit.

## [0.30.3] - 2026-12-22

### Fixed
- A session starts on a computer that has no checkout of its project, also after a checkout there was deleted. Before, the clone could go to a folder nobody may write to, and the start failed with "Permission denied".
- Two sessions of one project started at the same moment on such a computer share one clone.

## [0.30.2] - 2026-12-22

### Fixed
- A session started, moved or opened on a computer without the project runs only once the whole checkout is there. Before, a second start took the unfinished folder, and git deleted it under the session when the clone ran past its limit.
- A clone past its limit leaves no folder and no git process.
- Opening a session whose folder holds files but no checkout says so and leaves the files alone.
- When a clone takes more than 25 seconds, an app is told that the computer is still getting the project ready, and the session starts by itself once it is.

## [0.30.1] - 2026-12-22

### Fixed
- Sessions only R2 holds get their snapshot while busy sessions are backed up. Before, about 1,500 of them waited behind the busy ones and never got a turn.
- `anyhost doctor` no longer reports a failed snapshot for a session that has no history to back up.

## [0.30.0] - 2026-12-22

### Added
- A mod can archive a session through `cmod/Archive`, list the archived ones, and hear each change.

### Changed
- Pins, archives, settled and snoozed marks, stages, tag names, rules, project names, orders and preferences copy straight between your machines, so they work while Cloudflare is out of reach. So do the values mods keep in `anyhost/KeyValue`. The first start copies the ones you have from R2. This needs cmod 33.6.
- Two changes made apart on two machines both stay. Of one value changed on both, the later one stays.
- A subagent left settled or archived past the purge days keeps its history until every machine is on.
- R2 holds a backup of these marks, taken with the sessions' snapshots.

### Fixed
- `anyhost purges` lists only the purges, as the deletes it also listed are all done.

## [0.29.0] - 2026-12-22

### Added
- Each Claude Code session is backed up as a snapshot in R2 within 15 minutes of a change, and so is each mod's data folder. A session keeps one snapshot an hour for a day, then one a day for 30 days, or for the time its `backup.keep` names, and always its newest. Installing anyhost also installs restic, which takes the snapshots. This needs cmod 32.
- A session only R2 holds gets a snapshot too, made from its journal.
- A session started on another machine can run as the agent you pick.

### Changed
- A session of a machine that is off reads from its newest snapshot, and from its journal only while it has none.

### Fixed
- Compacting a session's journal no longer fills the disk. The check for free space left out the code snapshots it writes, which were 97 GB for one session.

## [0.28.3] - 2026-12-22

### Fixed

- When a machine connects again, its sessions no longer stay in the other machines' lists as those of a machine that is off, so a deleted one leaves them too. This needs cmod 32.

## [0.28.2] - 2026-12-22

### Fixed

- A machine that connects hears of every other machine that is connected. One that was busy and slow to answer the relay was left out, so its sessions listed as those of a machine that is off.
- A session deleted with cmod is Deleted in anyhost too, and leaves the list on every machine.

## [0.28.1] - 2026-12-22

### Fixed

- Two machines that connect to each other at the same moment keep their direct link. Each could close the link the other kept, so for up to a minute they reached each other only through the relay, and a message between them could be lost.

## [0.28.0] - 2026-12-21

### Removed
- anyhost no longer lists, backs up, moves or resumes Codex sessions. Each machine forgets the Codex sessions it kept, and they leave Herdr's sidebar. The Codex copies already in R2 stay.

## [0.27.0] - 2026-12-21

### Added
- Each working agent in anyhost's list carries what it is doing now, the one line Claude Code shows for its current step, from this machine and from every other machine, so Herdr's sidebar can show it.

## [0.26.1] - 2026-12-20

### Fixed
- A machine starts copying another machine's databases as soon as cmod reaches it, not only when anyhost starts.
- A Mac whose Tailscale is the App Store app, with no tailscale command on its PATH, links directly too.

## [0.26.0] - 2026-12-20

### Added
- Machines of the same Tailscale user link directly over the tailnet, so cmod reaches your other machines, and their sessions and databases, while the relay is down. anyhost listens on port 47320 of each machine's tailnet address, accepts only machines Tailscale names as yours, and sends through the relay only to a machine it has no direct link to.

## [0.25.0] - 2026-12-20

### Added
- Each machine copies cmod's replicated databases from every other machine cmod reaches, as CouchDB's replicator does, and keeps copying each change as it lands. A machine that was off catches up from where it stopped. This needs cmod 29.0.0, whose databases it copies.

## [0.24.10] - 2026-12-20

### Fixed
- Sealing a journal and reading one read only that session's batches in the relay's database, not every batch of every session. A day of backups stays far under Cloudflare's Free plan of 5,000,000 rows read, which 0.24.8's backup of older sessions used up on 2026-12-20 and refused the relay until 00:00 UTC.

## [0.24.9] - 2026-12-20

### Changed
- anyhost backs up no built-in subagent transcripts (a session's subagents/ folder), also inside your own sessions. Each journal rewrites once and drops the ones R2 holds. The files on the machine stay.

## [0.24.8] - 2026-12-20

### Fixed
- Every Claude Code session on a machine is backed up to R2, also one anyhost never heard written: a session from before anyhost ran, or a subagent written while its watcher missed it. Each start and each hourly pass lists every session folder and uploads what R2 lacks.
- A session backed up late, whose files last changed over a day ago, keeps no code snapshot. Its working folder holds today's code, not the session's.

## [0.24.7] - 2026-12-20

### Fixed
- Compacting a long session's backup no longer fills the machine's disk. anyhost compacts it a piece at a time, and waits when a piece would need more than half the free disk.

## [0.24.6] - 2026-12-19

### Fixed
- A session's backup in R2 keeps only the code a resume restores: its last code snapshot and the parts that snapshot names. A session that worked in many folders kept one snapshot per folder, so its old changes piled up in R2 for good. Every session's backup is rewritten once under this rule, and the bytes it no longer needs leave R2 a day later.

## [0.24.5] - 2026-12-19

### Fixed
- Your inbox lists only sessions you started. A subagent or mail branch an agent started folds into that agent's row once it finishes, and shows there only while it works or asks you something.
- The count under an agent names only its subagents, as cmod sessions list does, and no longer every mail branch it ever ran.
- Archiving one mail branch, as anyhost archive <branch>, archives that branch. It used to exit without changing anything.

## [0.24.4] - 2026-12-19

### Fixed
- Clicking a session of a machine that is off no longer moves it to this machine. The open is refused with "<machine> is offline" and the session stays where it is; only an explicit move moves a session.

## [0.24.3] - 2026-12-19

### Fixed
- Opening a session that runs in Herdr shows it where it runs again, where since cmod 23.7 anyhost stopped it, reopened it, and failed after a minute with "runs outside herdr-core". Restart and messages to a running session reach it again too.

## [0.24.2] - 2026-12-19

### Changed
- anyhost is republished with cmod 25.2.3.

## [0.24.1] - 2026-12-19

### Changed
- anyhost runs on cmod's core 24.2.0, so cmod sessions read hooks shows how long anyhost's own hooks take in a session.

## [0.24.0] - 2026-12-19

### Changed
- Sessions sleep by your rules again: a pinned session never sleeps, and a snoozed, settled or archived one sleeps 5 minutes after it leaves every screen. anyhost tells cmod 24, which decides when a session sleeps, which sessions you pinned and which rest. Needs cmod 24.0.0.

## [0.23.8] - 2026-12-19

### Fixed
- An agent and the branches cmod runs as it archive, settle, snooze and delete as one. Archiving an agent such as the project manager left hundreds of its branches in the inbox.

## [0.23.7] - 2026-12-19

### Fixed
- A session whose own pane cmod closes as it puts the session to sleep stays where it is. anyhost read every closed pane as you closing it and archived its session, so a session that slept in a split lost its place and its pane.

## [0.23.6] - 2026-12-19

### Changed
- cmod alone decides when a session sleeps. anyhost no longer writes a release policy for any session, and a session shows asleep exactly when its Claude Code process has ended, as before 0.23.5. A deleted session's Claude Code still ends.

## [0.23.5] - 2026-12-19

### Fixed
- A session looks asleep only when your settings put it to sleep. cmod now ends an idle session's process after 2 minutes, and the sidebar drew those sessions asleep. A session with no process now shows awake until it has been idle past the stop time, sat snoozed, settled or archived off every screen for 5 minutes, or you put it to sleep. Sleep shows on every machine until the session's next prompt.

## [0.23.4] - 2026-12-19

### Fixed
- An idle session no longer holds its Claude Code process for a day. anyhost stopped setting each running session's release time, so cmod's own setting decides when an idle session's process ends, and the memory comes back. A session whose process ended keeps its pane, and a message, a keystroke or an open starts it again there.

## [0.23.3] - 2026-12-19

### Fixed
- A session that sleeps, runs out its 24 hours or whose machine stops it keeps its pane, so your layout and its splits stay. The pane shows the session's title, Released and its last reply, and Enter, a message from the Board or the inbox, or an open runs it there again. Archiving, deleting or quitting a session closes its pane on every machine, and moving it closes the pane on the machine it left.
- Opening a session whose tab had ended opens a new tab, instead of answering the ended one, which no pane could show.

## [0.23.2] - 2026-12-18

### Fixed
- A mail branch that ended before anyhost saw it run lists under the agent it joined, as cmod's list names it, instead of as its own row in your inbox. Branches from before 0.23.0 move under their agent on each machine once that machine runs this version. A fork you make keeps its own row.

## [0.23.1] - 2026-12-17

### Fixed
- A mail branch totalrecall forks from an earlier branch lists with no parent, under the agent it joined, as cmod records it since 21.15.4. It took the earlier branch's old parent before, so the pane could pull it into the agent's tab as a subagent. A fork you make of a session still lists under that session's parent.

## [0.23.0] - 2026-12-17

### Added
- Apps such as cmod's browser app keep small settings on every machine through the `anyhost/KeyValue` interface, typed in `types/index.d.ts`: `all`, `get`, `set` and `remove` a key of a named store. A change shows on the machine that made it at once, even while the relay is unreachable, reaches your other machines once it is, and tells `Change` with the keys on every machine. When two machines change one key, the later change wins, and changes to different keys both stay.

## [0.22.0] - 2026-12-17

### Added
- Each session in `anyhost list --json` and the sidebar's stream names its `instance`: for a session totalrecall runs beside its source as that source's agent, the source it joined, as cmod records it. Such a branch folds under its agent in the sidebar as a subagent does, so the pane can show and stop it without taking it for a subagent, and anyhost needs cmod 21.15.3 or later.

## [0.21.0] - 2026-12-17

### Removed
- anyhost no longer installs its own pane, layout and keys in the Herdr app. The cmod-herdr-ui mod draws the same sessions pane under its own layout. An update takes out the pane, the `anyhost` layout and the `layout:anyhost` keys earlier versions placed, keeps a pane you edited, and keeps every key you changed. The Herdr app's Claude Code still starts through cmod.

## [0.20.1] - 2026-12-17

### Changed
- A session's code backup goes up in groups of about 1 MiB again, as before 0.19.37. The smaller groups did not lower R2 writes: Dec 16 put 0.354 chunks per batch, against 0.356 on Dec 15.

## [0.20.0] - 2026-12-16

### Added
- Apps such as cmod's browser app reach your machines through the `anyhost/Machines` interface, typed in `types/index.d.ts`: list every machine and whether the relay reaches it, list the Tailscale machines it can add, add one, invite one, remove one, start a session on one, and move a session to one. It tells `Change` when a machine joins, leaves or drops, and as an add runs.

## [0.19.41] - 2026-12-16

### Changed
- anyhost no longer reads the shared chunks older versions kept in R2, none of which is left, and `anyhost doctor` drops its line about rewriting journals into them.
- A machine rewrites only the journals it holds, and the relay lends no session for a rewrite.

## [0.19.40] - 2026-12-16

### Changed
- anyhost reads a session's journal only from its batches, sealed and compacted objects, as no machine writes a session's uploads one object each any more.

## [0.19.39] - 2026-12-16

### Changed
- The relay keeps no usage counts of its own, as Cloudflare's analytics count its requests exactly. A machine Cloudflare refuses still names the daily limit it hit.

## [0.19.38] - 2026-12-16

### Changed
- Each session lists under the repository and checkout cmod keeps for it, and follows a repository you set or clear with cmod at once.
- anyhost runs no git in a folder macOS guards behind a privacy prompt, such as Downloads or Desktop, so its start never waits on that prompt.
- At its first start, anyhost hands cmod the repository of each older session once.
- anyhost needs cmod 20.21.13 or later.

## [0.19.37] - 2026-12-16

### Fixed
- A session in a bare repository's folder backs up its code, where every pass failed with "must be run in a work tree".
- An open that cmod could not run says what cmod said, where it claimed 60 s had passed.
- A busy session's code backup rides inside its batch, so it puts fewer objects in R2.

### Changed
- The relay's usage counts each R2 call it makes, as R2 bills it.

## [0.19.36] - 2026-12-15

### Fixed
- An inbox session dropped among the pinned sessions is pinned where you drop it, the top row included.
- A project or worktree dropped above one you never dragged stays where you drop it.

## [0.19.35] - 2026-12-15

### Fixed
- A pin dropped at the very top of Pinned stays there, above a session you pinned since your last drag.

## [0.19.34] - 2026-12-15

### Fixed
- Rows that showed a command as their last line from before 0.19.33 show the agent's last reply.

## [0.19.33] - 2026-12-15

### Fixed
- Each session's row shows the agent's latest reply as it writes it, never a command it ran, and no longer lags up to a minute behind mid-turn.
- A transcript that is cut short or rewritten shows its own last reply, never one it held before.
- A session stays in its repository's project when its folder is renamed or deleted, or when it moves to a folder outside the repository.
- A session started in a bare repository's folder joins that repository's project.
- Sessions whose folders were deleted rejoin the project their parent folder's sessions belong to.

## [0.19.32] - 2026-12-14

### Changed
- anyhost's log names each backup it writes to your R2 bucket outside its once-a-minute pass, such as a move's, and why.

## [0.19.31] - 2026-12-14

### Changed
- Each machine backs your sessions up to your R2 bucket once a minute, where it did every 5 seconds. A turn's end still backs up at once when no backup ran in that minute. This keeps anyhost inside R2's free tier. The Upload every option still sets the interval.

## [0.19.30] - 2026-12-14

### Fixed
- anyhost reads back much less from your R2 bucket. Each new session's backup was rewritten once, which read all of it back from R2. A new session's backup is now written in its final form from the start.
- anyhost stops listing your whole R2 bucket every hour once its cleanup of older backups is done.
- Each machine checks only its own sessions for ones you quit, so it no longer asks your other machines every minute.

## [0.19.29] - 2026-12-14

### Fixed
- A task stays under its agent in the sidebar after it stops running. A task whose transcript never named its agent, such as one stopped early, used to move to the top of the list.

## [0.19.28] - 2026-12-14

### Fixed
- A mod's history, such as cmod's Board, saves to R2 again. Since 0.19.27 the relay refused it, because its name is longer than a session's.

## [0.19.27] - 2026-12-14

### Fixed
- anyhost spends far fewer of your Cloudflare R2 write requests. Each busy session wrote its own file to R2 every 5 seconds, so a machine with many busy sessions spent more than R2's free 1,000,000 writes a month. Each upload now writes one file for every session it carries. The first program to connect updates your relay.

## [0.19.26] - 2026-12-14

### Fixed
- A session's hooks no longer make anyhost ask cmod about that session. cmod's own changes already keep anyhost's list of running sessions.

## [0.19.25] - 2026-12-14

### Fixed
- anyhost uses less CPU while other machines work. Each index another machine wrote made the list rebuild every session in it, changed or not. It now rebuilds only the sessions that changed.

## [0.19.24] - 2026-12-14

### Fixed
- cmod serve does less work for anyhost. Each time a session changed status, anyhost read that session back from cmod, up to 196 times a minute on a busy Mac. It now takes the change cmod sends as it is.

### Changed
- anyhost needs cmod 20.20.0 or later.

## [0.19.23] - 2026-12-14

### Fixed
- anyhost uses less CPU for the session list. It rebuilt every session for each reader of the list, the pane, cmod and its own policies, and now rebuilds only the sessions that changed.

## [0.19.22] - 2026-12-14

### Fixed
- A relay reconnect no longer slows every Claude Code session. Each reconnect told cmod again about every session the other machines hold, and each open session read each one back. anyhost now tells cmod only when another machine goes offline or comes back, with each session's details, so nothing reads it back.

## [0.19.21] - 2026-12-14

### Fixed
- anyhost's backup pass costs less CPU. Once a minute it read every file of every session's journal, 146,284 rows on a Mac with 1,788 sessions, to find the few written since the pass before. It now reads only those.

## [0.19.20] - 2026-12-14

### Changed
- A profile of `anyhost serve` names who calls each hot function, with each function's samples inclusive of its callees and the most sampled stacks.

## [0.19.19] - 2026-12-14

### Added
- `anyhost serve` profiles itself on request. `GET /debug/profile?seconds=<n>` on its socket samples the program for 1 to 300 seconds and answers where its CPU went, as Go's pprof does for a server.

## [0.19.18] - 2026-12-14

### Fixed
- A session you keep as a tab stays in its project's tab bar while it sleeps. Since 0.19.13 anyhost closed such a tab once its session stopped running, so a restart of anyhost emptied the tab bars.
- A tab anyhost closes no longer archives its session. Only a tab you close yourself does.

## [0.19.17] - 2026-12-14

### Fixed
- anyhost's backups no longer stop when a cmod command never answers. A `cmod options get` that hung kept a Mac's backups, index, release policies and purges from running for hours. anyhost now stops a cmod read that gives no answer in 30 seconds, notes it as a problem, and goes on.
- cmod serve no longer works for anyhost on every status change. Each change of a session's status made anyhost list every session running on the machine, up to 100 times a minute. anyhost now reads only the session that changed, and lists them all once a minute.

## [0.19.16] - 2026-12-14

### Changed
- anyhost costs every Claude Code session less idle CPU. Each session checked which one runs the anyhost program every 5 seconds, and now checks once a minute, still following a change of runner at once.

## [0.19.15] - 2026-12-13

### Fixed
- A hovered or open session's card no longer overlaps the card under it. Each card's slot now counts its border.
- A project whose only sessions are older settled ones stays off Projects again, as a deleted project folder should.

## [0.19.14] - 2026-12-13

### Changed
- A working session's replies no longer rewrite the sidebar summary every Herdr view redraws from. The summary changes only when a session's status, place or project changes, so the other views stop redrawing on every reply.

## [0.19.13] - 2026-12-13

### Changed
- The sidebar follows its sessions over one live connection to anyhost, as T3 Code's sidebar does. It holds the open sessions and the 25 newest settled ones, not every session ever, and a change costs only the sessions it changes. "Show more" on Settled loads older ones 25 at a time, "Show N more" under a session loads its resting subagents, and search asks anyhost.

### Fixed
- Tabs herdr-core kept as a shell running `cmod sessions attach` close once their session no longer runs, as other sleeping tabs do.

## [0.19.12] - 2026-12-13

### Added
- The relay's `/v1/usage` counts each get and put by the first folder of its key, so the reads that spend the daily limit show.

## [0.19.11] - 2026-12-13

### Fixed
- The sidebar follows other machines through the changes they send, and reads the relay again only every 5 minutes, on a reconnect, or when a machine comes or goes. Before, it read the relay every 5 to 10 seconds while open, which was most of anyhost's own share of Cloudflare's daily Durable Object limit.
- anyhost carries at most 2 cmod messages a second from each machine, after a burst of 6,000, so a mod that floods cmod can no longer take the relay down for every machine. A message past the limit fails, and anyhost's log names the limit.

## [0.19.10] - 2026-12-13

### Fixed
- anyhost runs on @cmodjs/core 20.16, so a change in anyhost's state no longer repaints every visible row of the conversation, which kept Claude Code using CPU while idle.

## [0.19.9] - 2026-12-13

### Fixed
- anyhost asks only this machine's cmod which sessions run here. Each read used to reach every machine through the relay, and these reads were most of anyhost's share of the relay's daily Cloudflare limit. anyhost now needs cmod 20.15.0.

## [0.19.8] - 2026-12-13

### Fixed
- anyhost reads which sessions cmod ended only once a session stops running, rather than on each status change. Each read reached every machine through the relay, and these reads spent about a third of the relay's daily Cloudflare limit.

## [0.19.7] - 2026-12-13

### Fixed
- When Cloudflare stops the relay's Durable Object for the Free plan's daily request limit, anyhost says so in its status and doctor, rather than a bare 503.

### Added
- The relay counts the messages machines send each other by type in `/v1/usage`, so the traffic that spends the daily limit shows.

## [0.19.6] - 2026-12-13

### Fixed
- The Herdr app loads anyhost's layout again. Herdr 0.1.21 refuses a layout choice with one value, so the sidebar button setting keeps both of Herdr's choices, Hide by default.
- A Restart or Sleep that waits for a session's turn to end survives anyhost restarting, as an update restarts it.

## [0.19.5] - 2026-12-13

### Fixed
- Restart opens a session again when cmod ended its Claude Code but reported a task of it that runs on a machine it could not reach.

## [0.19.4] - 2026-12-13

### Fixed
- Restart, Sleep and a move never archive a session whose own tab cmod closes as it stops it. 0.19.1 took the session off the tab, but anyhost put it back before cmod closed the tab.

## [0.19.3] - 2026-12-12

### Fixed
- Restart opens the session again after cmod stops it. anyhost read cmod's list before it caught up, saw the stopped process, and failed asking cmod to stop it a second time.

## [0.19.2] - 2026-12-12

### Fixed
- Restart and Sleep of an idle session ask cmod to stop it at once, with no wait first.
- A restore opens a session before the history segments cmod 20.12.0 keeps arrive, as it does for `summarized.jsonl`.

## [0.19.1] - 2026-12-12

### Fixed
- Restart and Sleep no longer archive a session that runs in its own tab, as sessions an anyhost before 0.12.0 started still do. anyhost read the tab closing as you closing it.
- Restart and Sleep act the moment the session's turn ends, as cmod reports it, where anyhost first waited for 2 seconds of quiet.
- Restart shows a notification, and says when it waits for the session's turn to end.
- The Restart item in a session's menu has its icon.

## [0.19.0] - 2026-12-12

### Changed
- A long session opens on another machine without first downloading its whole history. cmod 20.11.0 keeps the part of a session its last compaction summarized in a file of its own, and anyhost now places that file after the session opens, while you already work in it. A transcript rewritten since its last upload no longer downloads the content the rewrite replaced.

## [0.18.1] - 2026-12-12

### Fixed
- anyhost uses far less processor time while many sessions work. Between its hourly full check it looks only at files that changed in the last day, where it checked all of a session's files, thousands in a long session, at every turn. Your session list refreshes at most once a second, where it rebuilt itself at each of the many uploads a second that busy sessions make.

## [0.18.0] - 2026-12-12

### Added
- Right-click a running session in the sidebar and choose Restart. Once its turn ends, its Claude Code stops and opens again in its tab with its whole conversation, on the Claude Code, cmod and anyhost the machine runs now. Agents get the same with restart_agent, and the command line with anyhost restart.

## [0.17.3] - 2026-12-12

### Fixed
- anyhost builds your session list from its database only when a session or its files changed, so listing stays cheap however much history you keep.
- A machine that comes back online drops its offline Board copy before anyhost answers the next Board read.

## [0.17.2] - 2026-12-12

### Fixed
- anyhost no longer holds about a tenth of a processor core while your sessions sit idle. It rebuilt your whole session list several times a second, each time it heard from cmod, even when nothing had changed. Now it acts only when cmod's answer changes.

## [0.17.1] - 2026-12-11

### Fixed
- A new or forked session's first prompt reaches anyhost's hooks, and a fork no longer waits about a minute for anyhost to load. anyhost now runs on cmod 20.9.0, which fixes both.

## [0.17.0] - 2026-12-11

### Added
- The projects sidebar opens with a Projects heading that holds Add project and New session. Add project opens the folder picker at your home folder, and the folder you choose starts its first session.
- The New session dialog offers No project, which starts a session in your home folder.

### Fixed
- New session opens the new session's tab and shows it, where before it started the session and showed nothing.
- A sleeping session no longer keeps a process running. Once cmod puts a session to sleep, its tab closes, and opening it from the sidebar brings both back. A pinned session keeps its place in the tab bar.
- Sessions an agent runs as probes in a temporary folder stay off your list.
- The session and project lists fade into the edge they scroll under, instead of cutting a row off.
- A session's tab no longer carries anyhost's own cmod identity, so the sessions and tools started from it no longer read as anyhost.

### Changed
- The sidebar button hides the sidebar. The folded rail is gone.
- anyhost needs cmod 20.6.0.

## [0.16.2] - 2026-12-11

### Fixed
- anyhost no longer slows your computer in a project with many uncommitted files. It keeps a git index for each checkout, so each look at a session's code reads only the files that changed since the last look, and sends only the part of the code record around an edit. In a checkout with 104,665 new files, a look that ran git for minutes now takes seconds, and a one-file edit sends 0.6 MiB instead of the whole 1.66 GB patch.
- Two sessions in one checkout no longer read it at the same time.

### Changed
- anyhost needs cmod 20.4.0.

## [0.16.1] - 2026-12-11

### Fixed
- While a computer is off, cmod's Board lists its tasks for every query, the latest tasks and a person's tasks included, and opens a thread from any reply. anyhost needs cmod 20.3.0 for it.
- anyhost deletes its copy of a computer's Board as soon as that computer is back, not at the next Board read.

## [0.16.0] - 2026-12-11

### Added
- While a computer is off, cmod's Board still lists its threads and tasks and opens its threads, the threads of the sessions it holds included, from the copy anyhost keeps in R2. anyhost reads that copy once when the computer goes off, and drops it when the computer is back.

### Changed
- anyhost needs cmod 20.2.0. cmod fires a session's Board schedules only on the computer that holds the session, as anyhost names it, and while a computer cannot reach its relay, anyhost names no holder, so the schedules wait instead of running on two computers.

## [0.15.1] - 2026-12-11

### Fixed
- The Board files and the session threads and schedules a computer held before 0.15.0 go to R2 as soon as anyhost starts, without waiting for them to change.

## [0.15.0] - 2026-12-11

### Changed
- anyhost needs cmod 20.1.0, which holds the Board on each of your computers. Your relay no longer hosts a Board, so the Board costs your Cloudflare account no request and no row. The relay deletes the old Board's database once.
- anyhost keeps each computer's Board files in R2 with its other history, and a session's threads and schedules with that session, so moving a session to another machine carries its threads and schedules with it.
- A message cmod sends to a session that ended goes to cmod on the machine that holds the session, as mail, and is no longer typed into its terminal. A note now reaches such a session too.

## [0.14.6] - 2026-12-11

### Changed
- The Board keeps its messages in your relay's memory, so a post costs one row of storage written and a read costs none, far below every daily limit of Cloudflare's free plan. The caps 0.14.5 added are gone, so the Board never refuses a call for a daily limit. Every message the Board held stays.

## [0.14.5] - 2026-12-11

### Changed
- The Board uses at most 70% of each daily limit of Cloudflare's free plan: 70,000 requests, 3,500,000 rows read and 70,000 rows written. Past one, it refuses Board calls until 00:00 UTC, so anyhost's own sync never runs out of requests.

## [0.14.4] - 2026-12-11

### Fixed
- A fork an agent makes with fork_agent reports its answers to that agent again.

## [0.14.3] - 2026-12-11

### Fixed
- An agent starts and forks other agents again on cmod 19. anyhost now needs cmod 19.0.3.

## [0.14.2] - 2026-12-10

### Fixed
- anyhost updates your relay to the Board's limits from 0.14.1. 0.14.1 left the relay as it was.

## [0.14.1] - 2026-12-10

### Changed
- The Board answers every request at once. A request that asks it to wait or to stream is refused with a note to label a thread `wake=<session>` instead, so no open request bills your relay.
- Once the Board writes 70,000 rows in a UTC day, it refuses more writes until 00:00 UTC, so your relay stays inside Cloudflare's free plan. Reading the Board and everything else anyhost does keep working.

## [0.14.0] - 2026-12-10

### Added
- Your relay hosts cmod's Board, so every session on every machine reads and writes one Board. anyhost updates your relay the next time it connects.
- A post in a Board thread labeled `wake=<session>` wakes that session with a note, on whichever machine holds it.

## [0.13.4] - 2026-12-10

### Changed
- An agent's Subagents count counts only the subagents shown above the fold, the ones working or waiting for you. When none are, it reads just "Subagents", with no number.

## [0.13.3] - 2026-12-10

### Fixed
- The unnamed "Claude Code" rows under an agent are gone in the sidebar too. 0.13.2 listed each subagent's terminal, but the sidebar's own list left it out.

## [0.13.2] - 2026-12-10

### Fixed
- An agent's subagents list once each. The terminal cmod runs a subagent in no longer shows as a second, unnamed "Claude Code" row under the agent.
- A program an agent starts, such as a dev server, opens in the side panel like a subagent, instead of in a popup.
- A subagent lists under its agent from the moment it starts, instead of showing in your inbox for a moment first.

## [0.13.1] - 2026-12-10

### Fixed
- An agent whose turn ended lists by its own work again, though its background tasks, such as a cron or a loop, still run. Its tasks show as Tasks running on its row, and it no longer sits in Working while it waits for you.

## [0.13.0] - 2026-12-09

### Changed
- anyhost needs cmod 17.0.0 or later. It reads which sessions run on a machine, and whether each works, waits for you or runs background tasks, from cmod instead of from Claude Code's own files.
- A move puts the session to sleep through cmod on the machine it leaves, instead of freezing its Claude Code until the other machine runs it. When the other machine cannot take the session, anyhost opens it again in its tab.

### Fixed
- A fork an agent starts lists under that agent, as its other subagents do, instead of in your list beside the session it copies. A fork you make yourself still lists beside the session it copies.

### Removed
- `anyhost copies`, which listed the copies Claude Code's daemon made before 0.11.19. Every machine cleaned those up once already.
- `anyhost doctor`'s check for a herdr-core started from inside a Claude Code session.

## [0.12.4] - 2026-12-09

### Fixed
- A session that sleeps stays in your list where it was. Since 0.12.0, a session could be archived the moment it slept, because its tab closing or its Claude Code ending looked like you quitting it. Only quitting it yourself, with /exit or by closing its tab, archives it now.

## [0.12.3] - 2026-12-09

### Fixed
- A session an agent starts with `anyhost new` lists under that agent, as one it starts with `start_agent` does. It used to list as a session of your own, on whichever machine it ran.
- A worktree you deleted leaves the sidebar's projects within a minute. It used to stay listed under its old branch name, and Remove failed because its folder was gone.
- `anyhost doctor` reports a machine the relay refuses while anyhost tries again, instead of calling it healthy between tries.

## [0.12.2] - 2026-12-09

### Fixed
- Sleep puts every session to sleep again. A session that started before 0.12.0 ran in a process cmod did not open, so cmod refused to release it, and Sleep did nothing. anyhost now ends such a session's Claude Code once its turn ends, and the session wakes on a click or a message.

## [0.12.1] - 2026-12-09

### Fixed
- A session sleeps after 24 hours idle again, as before 0.12.0. cmod put sessions started or woken since 0.12.0 to sleep after 2 minutes, because one session that refused its sleep rule kept anyhost from telling cmod the rule of every other. anyhost now tells each session's rule on its own, and tells it again whenever cmod reports another.
- A click on a sleeping session wakes it in its tab, as before 0.12.0, so you no longer press enter on the Released screen.
- Asleep sessions list below the awake ones of their section.

## [0.12.0] - 2026-12-08

### Changed
- cmod now runs every Claude Code session and puts it to sleep, and anyhost only tells cmod when. A session's tab runs `cmod sessions attach`: when cmod releases an idle session, the tab shows Released and keeps its place, and a key, an open or a message opens the session again in that tab. anyhost tells cmod to keep a pinned session running, to release a snoozed, settled or archived one once no screen shows it, and any other after 24 hours. anyhost needs cmod 16.5.0 or later.
- The Herdr app's claude command starts a session through cmod (`cmod sessions start --attach`), so a session you open in a Herdr tab sleeps and wakes in its tab like every other. An uninstall gives back the command you had before.
- A session an agent starts on another machine now gets its parent, title, model and effort from cmod's start, and start_agent takes a model and an effort.
- Sleep in the sidebar goes through anyhost, which releases the session through cmod once its turn ends.

### Removed
- anyhost's own Claude Code launcher, its asleep line and its folder-trust step. cmod trusts the folder of every session it runs. A tab an older anyhost put to sleep attaches to its session once this version runs.

## [0.11.49] - 2026-12-07

### Changed
- anyhost runs on cmod 16, which gives every session id its own type and names each session's harness and process. anyhost needs cmod 16.0.0 or later.

## [0.11.48] - 2026-12-07

### Changed
- anyhost runs on cmod 12. fork_agent forks an agent this machine holds as cmod 12 forks one, as a task this agent starts, and cmod no longer asks anyhost to fork a session of a machine that is off, as cmod 12 forks only on the machine that holds the session.

## [0.11.47] - 2026-12-07

### Fixed
- A card's subagents list the ones that wait on you first, then the ones running, then the rest by their latest activity. Before, they sorted by when each one's state began, so an agent working for 24 minutes listed below agents that finished since.
- Show more under a card's subagents folds again when you close that card's subagents. It now holds per card and only until the pane restarts, so no card opens with every finished subagent listed.

## [0.11.46] - 2026-12-06

### Added
- cmod keeps the weeks of its conversation index in your R2 bucket, under `repositories/`, so a search on any machine reaches every week. anyhost provides cmod's `cmod/Repository` and sends a file over 64 MiB in parts that R2 joins into one file. The relay updates itself once a machine runs this version.

## [0.11.45] - 2026-12-06

### Fixed
- A session an agent starts lists under that agent again, out of your inbox. Since cmod 10, anyhost could not read the record where cmod names a session's parent, so every new subagent and task listed as a top-level session in Active. Each machine reads its sessions' records again once it updates, so the ones already listed wrong move under their parents.
- Tagging a session works again. A tag now lives in the session's cmod metadata, under anyhost, where every mod reads it with `cmod sessions list --metadata`.

## [0.11.44] - 2026-12-06

### Fixed
- A session whose folder gains a git remote after it starts lists under that project, and its tab moves into the project's workspace. Before, it stayed under No project for as long as its tab sat in the No project workspace it opened in.

## [0.11.43] - 2026-12-06

### Fixed
- A restart of your computer keeps every Codex pane. Codex resumes in its pane, in the folder it last ran in, as Claude Code does. Before, anyhost closed each Codex pane after a restart, as it looked for a Claude Code transcript of the Codex session.

## [0.11.42] - 2026-12-06

### Fixed
- A change anyhost does not know, such as one an older pane or an agent's `anyhost organize` sends, is refused with its name. Before, it emptied the marks, pins, project order and preferences every machine shares, and every list failed with "JSON Parse error: Unexpected EOF". anyhost now never writes anything but a whole record there.

## [0.11.41] - 2026-12-06

### Changed
- No prompt waits on anyhost. Before, each prompt waited up to 1.5 seconds while anyhost checked which machine holds the session.
- A copy of a session another machine holds ends once its turn ends, and its terminal's last line says which machine runs the session now. A copy you start by hand ends as it starts.
- A prompt typed into such a copy before it heard of the move is kept. Its turn becomes a session of its own, "<title> (conflicted copy from <machine>)", listed beside the original, and the copy's last line names it. The toast that warned that a machine "may take one more prompt of this session" is gone.

## [0.11.40] - 2026-12-06

### Changed
- Every agent an agent starts or forks is a task cmod records, with the agent that asked for it as its parent and the title it gave. cmod mails the asking agent each answer the new agent gives, so it no longer has to report back by hand. On another machine, anyhost starts it in that machine's checkout of the repository, as before, and hands it the same task.
- A session's parent is what cmod wrote into its transcript, so every program that reads sessions sees the same parent, and anyhost keeps no list of parents of its own. A subagent another subagent started still lists under the agent at the top, and a fork beside the session it copies.
- `start_agent` and `fork_agent` take a title and a prompt. A fork takes its prompt at once.

### Fixed
- A restart of your computer brings every session back as it was. A session that slept before the restart sleeps again in its pane, and a session that ran resumes in its pane, so a restart wakes nothing you put to sleep.
- When the relay refuses this machine's anyhost, as when a newer anyhost connected from it before, anyhost keeps running here. Your panes, terminals and Claude Code sessions keep working, and the list and `anyhost doctor` say what the relay refused and how to fix it. Before, anyhost stopped and restarted every 10 seconds, so after a restart no session came back.
- A session that resumes or sleeps in its pane clears the pane and starts there. Before, anyhost typed a long launch command into the pane, which stayed on screen as garbage while Claude Code started, and sat there for good when the shell took the text before it was ready.
- A subagent fold counts every subagent the session started. Before, it counted only the working ones, so a session whose subagents had all finished read "Subagents 0".

## [0.11.39] - 2026-12-05

### Changed
- Your tags are labels. A tag you put on a session in the pane is a label cmod keeps in the session, so `cmod sessions list --json` and every mod read it, and `cmod sessions label` sets one the pane shows as a tag. A tag keeps its name and color. Deleting a tag takes its label off every session. A Codex session keeps its labels in anyhost's own record until anyhost runs Codex through cmod.

## [0.11.38] - 2026-12-05

### Added
- Each group of sessions follows a rule you can edit. A rule picks sessions by their labels, whether an agent started them, whether they ran with no terminal and which program runs them. It says where they list (your list, Background, or nowhere), whether a click opens them as a tab or a peek, and whether they notify you. `anyhost organize '[{"op":"defineRules","rules":[...]}]'` sets yours, and the first rule that matches wins. Two rules apply to the rest: Background peeks at runs with no terminal and never notifies, and Agents opens everything else as a tab.

### Changed
- The Temporary group is gone. A session in a temporary folder lists like any other, by who started it and how.

## [0.11.37] - 2026-12-05

### Changed
- A session a message or an agent wakes, or one a program starts, runs where it runs and takes no tab. Only your open puts it on screen, in its project's group. A temporary agent no longer lands in your tab bar when its mail arrives.
- Script and SDK runs go to Background by what cmod recorded when they started, not by a guess from how they were launched.

### Added
- `anyhost list --json` shows each session's labels and whether it ran with no terminal, as cmod 9 records them.

## [0.11.36] - 2026-12-05

### Added
- A project's group in the tab bar folds. Click its name and its tabs slide closed behind it, leaving the name, how many tabs it holds and the state of the one that needs you most. The tab you're on stays open beside it. Click the name again and the tabs slide back. Each fold is kept.

## [0.11.35] - 2026-12-04

### Fixed
- Opening a sleeping session right after anyhost starts, as after an update, continues it in its own pane. anyhost waits for herdr-core's list of terminals before it places the session, so it no longer opens a second pane or shows the asleep pane without waking it.
- A session you open while anyhost compacts its history in R2 keeps this machine as its holder. The compaction borrows only a session no machine holds, and gives back only a borrow nobody claimed since, so it no longer leaves the open session without a holder.

## [0.11.34] - 2026-12-04

### Fixed
- anyhost names your relay's address from the moment it starts, also while it cannot read this machine's relay token. "Waiting for the relay at … to connect" in anyhost new, and the lines about moves and uploads, no longer leave the address blank.

## [0.11.33] - 2026-12-04

### Fixed
- Opening an archived session brings it back to your inbox from the same state the list shows, and the list updates at once. anyhost no longer logs a false "could not restore" line when you open or show a session this machine has not recorded yet.

## [0.11.32] - 2026-12-04

### Changed
- A sleeping session stays in its own pane. anyhost ends Claude Code there and the pane reads "Asleep · Press any key to continue it", so the pane keeps its place, size and title while the session sleeps. The asleep pane runs a small program of about 4 MB instead of Claude Code.
- Opening a sleeping session, clicking it, pressing a key in its pane or sending it a message continues it in that same pane. Nothing else in the layout moves, zooms or resizes, and focus moves only when you open or click it.
- A fork lists beside the session it copies, at the same level, and is never a subagent of it. A fork of a top-level agent is a top-level agent.
- A subagent never has subagents of its own. A task a subagent starts lists under that subagent's top-level agent. anyhost moves the links already saved once, keeping a copy of the old list as `shared.before-parents.json` in your R2 bucket.

### Fixed
- The right panel lists a parent's subagents in a fixed order, sleeping ones included, so a subagent that wakes fills its own block without the panel jumping.
- `anyhost show` of a sleeping session with no pane no longer fails while the Herdr app is still placing its new terminal.
- A terminal the Herdr app brings back as a plain shell after a restart or a crash continues its session in that terminal.

## [0.11.31] - 2026-12-04

### Fixed
- Uploading and downloading a large session keeps anyhost's service responsive. Compressing and decompressing a 64 MiB file now holds the service's main thread for about 20 ms instead of up to 120 ms, and finishes 2 to 7 times sooner.

## [0.11.30] - 2026-12-04

### Fixed
- A machine whose anyhost service cannot reach your relay now says why in its log at every try, even if it never connected once. Each line names the step that failed, such as the relay closing the connection or not welcoming the machine within 10 seconds, and when anyhost tries again.

## [0.11.29] - 2026-12-04

### Fixed
- The sidebar's agent list no longer stays blank or stuck on "Reading your sessions" after your computer is too busy to finish drawing it once. The list draws itself again within a second, where it used to stay broken until the Herdr app reloaded anyhost.
- The sidebar's agent list draws only the agents you can see, so it stays fast with a thousand agents.

## [0.11.28] - 2026-12-03

### Fixed
- The sidebar's agent list no longer goes blank with "This view could not be rendered" when you have hundreds of agents. The list now draws about three times faster, so it stays inside the Herdr app's time limit for each frame.
- Another machine no longer flickers online and offline in your machine list while its connection to your relay comes back. Only the machine's own anyhost service now shows it connected. A message sent to that machine in the meantime is answered as offline at once and no longer waits until it times out. Each person's relay updates itself to version 12 to do this.

## [0.11.27] - 2026-12-03

### Fixed
- An agent woken in a new terminal keeps every live subagent in its right panel, and no subagent lists twice there.
- An agent whose turn a message starts, with no hook to report it, lists Working as soon as its transcript shows the turn.
- A permission prompt Claude Code answers on its own no longer moves an agent to the Inbox as Needs you or restarts its Working time. A prompt asks you only once it has waited 10 seconds, and Working counts from the start of the turn.
- The agent that started a subagent hears that it waits only once its prompt has held 10 seconds, the same moment the list moves it to the Inbox, and hears nothing about a prompt answered sooner.
- A message anyhost types into an agent lands exactly once. anyhost checks that Claude Code or Codex recorded it and presses Enter once more if the message still sits in the input box. A message that never lands stays in cmod's mail and is sent again.

## [0.11.26] - 2026-12-03

### Fixed
- An agent's card shows its last reply as you read it, with no HTML tags, callout markers or markdown marks, for Claude Code and Codex alike. Cards that already showed markup read clean once the update starts.

## [0.11.25] - 2026-12-03

### Fixed
- Uninstalling anyhost from the Herdr app removes the anyhost layout and its saved sizes and clicks, even after the pane changed the layout as it ran.

## [0.11.24] - 2026-12-03

### Fixed
- An update writes the anyhost layout whole and keeps its sizes and clicks, so Herdr's Settings > Layout no longer gains an anyhost-edited copy with every release. The copies earlier releases left stay until you delete them.

## [0.11.23] - 2026-12-02

### Fixed
- A mark made on another machine reaches the sidebar at once, even when this machine's backup pass read the shared list first. It no longer waits for the sidebar's next full read.
- anyhost --help says Delete keeps an agent's history and purges a subagent, and lists anyhost purge --after and anyhost purges.

## [0.11.22] - 2026-12-02

### Changed
- Deleting an agent moves it to Deleted and stops it. Its files stay, R2 keeps its whole history, and Restore or opening it brings it back. Deleted lists only when the filter includes Deleted.
- Deleting a subagent purges it: its turn-by-turn history leaves R2 and every machine, and its row stays under its parent, with its title, times and last reply.
- A settled or archived subagent purges by itself 30 days after its last turn. Settings sets 7, 30 or 90 days, or off, and anyhost purge --after does the same. An agent is never purged.
- Deleting an agent leaves its subagents as they are.
- anyhost purges prints, without changing anything, the agents the old Delete removed and what the next purge would take.
- tell_agent answers whom it reached: the agent's title, project, machine, state and status, and whether the message starts a turn there now.
- The sidebar gets only the agents that changed with each new list, and rebuilds its rows in a step of its own, so a busy day no longer stalls it. It reads Herdr once per redraw, and keeps the list for its next start when it closes.
- A subagent fold grows and shrinks with the rows below it, so its rows reveal as the card opens and never draw over the next card.
- An agent stays in its split when it changes folders. Its card lists in the workspace its terminal sits in, and under its folder's project once its terminal ends.

## [0.11.21] - 2026-12-02

### Changed
- A subagent settles an hour after it came back to the Inbox, whatever the settle setting says.
- The subagent fold under an agent lists its Working and Inbox subagents. Its last row, Show N more, adds the snoozed, settled and archived ones to every fold, and Show fewer hides them again.

### Fixed
- One click opens or closes a subagent fold, and it stays that way while the list refreshes. Before, the fold opened, closed again at once and reopened a second later, and opening or closing a shelf did the same.

## [0.11.20] - 2026-12-02

### Changed
- Every agent is in one state: Working, Inbox, Snoozed, Settled or Archived, the newest of its events. The list, the pane and the program read it from one place, so a machine and the sidebar never disagree.
- Every list sorts by when the agent entered its state, newest first. Needs you sorts with the rest of the Inbox and shows a question icon.
- Working agents wait on the Working shelf at the bottom of the sidebar at 70% strength, back to full on hover or while shown. Settings has a Working shelf switch that keeps them in the Inbox instead.
- An agent you showed in the last 5 minutes does not settle by itself.
- Archiving, settling or snoozing an agent no longer closes its pane. Its Claude Code ends once no screen shows it, and its pane stays as a slot that says Snoozed, Settled or Archived.
- Archiving an agent leaves its subagents in their own states.

### Fixed
- Leaving Claude Code with Ctrl+C or Ctrl+D archives the agent, as /exit and closing its pane do.

## [0.11.19] - 2026-12-01

### Changed
- `tell_agent` sends through cmod's mail between sessions, so agents message each other through one path. An agent that ended wakes under the same id with its whole conversation, in its own terminal. Needs cmod 8.14.4.
- Showing a subagent in a tab keeps it under its parent. A subagent's parent is written once, when its task starts, and only Make it an agent clears it.

### Fixed
- A subagent cmod woke for a message came back as a second agent with no parent, because the wake ran `claude --bg --resume`, which Claude Code continues under a new id. cmod now hands the wake to anyhost, which resumes the same session in its terminal.
- The copies Claude Code's daemon already made are cleaned up once per machine: the session that runs, or else the one with the latest turn, stays, and the other sessions of the conversation under its title are archived, with their pins, marks, tags, parents and subagents moved to it. A session under another title, or a branch marked ⑂, is its own agent and stays. Nothing is deleted, and `shared.before-copies-<machine>.json` in R2 holds the marks as they were. `anyhost copies` lists what it moves.

## [0.11.18] - 2026-12-01

### Fixed
- A running session moves to its project's workspace as soon as its project changes. Its terminal stayed in the workspace it opened in, and the list showed the session under that workspace's project, so a folder that gained a remote kept its session under No project.
- A plain folder is no project. 0.11.17 listed every folder as one, so scratch folders filled the projects list.

## [0.11.17] - 2026-11-30

### Fixed
- A session's project follows its folder as it runs. anyhost reads the folder's repository again at the session's hooks and uploads, a minute after it found none and 15 minutes after it found one, as T3 Code does. A folder that became a repository or gained a remote an hour into the session used to stay under No project until its folder changed.
- A repository with no remote, and a plain folder outside your home folder, is a project of its own, named after the folder. A session in your home folder stays under No project.
- A copy of a session that another machine took keeps running no longer. When the relay refused a frame because another machine holds the session, anyhost checked a list of holders it had not updated yet, and so left the copy running.
- A rewrite finishes on a journal that holds a record writing past the end of its file, which older versions wrote after a file was deleted. Seven journals failed every rewrite this way, so the shared `chunks/` folder could never leave R2. A resume of such a session names the file instead of failing on the record, and the machine that wrote the file uploads it whole again.
- A compaction no longer stops when a younger frame writes a file whole again.

## [0.11.16] - 2026-11-30

### Fixed
- A chunk of a session's transcript or code that no record names any more leaves R2. A rewrite of the journal marks it, and the first rewrite a day later deletes it if nothing names it still, so a file's old versions, a fold's old pieces and a committed change's patch no longer stay in R2 for good. A chunk stored again in that day stays.
- Each session keeps its chunks under its own `chunks/<session>/`, so a rewrite of its journal knows every chunk the session uses. A fork now keeps its own copy of the parent's chunks it starts from, where it used to share them.
- Each journal already in R2 is rewritten once more, which copies the chunks it names into its own folder. The shared `chunks/` objects of older versions leave R2 a day after every journal has its own copies.

## [0.11.15] - 2026-11-30

### Fixed
- anyhost keeps no code of a session working in the system's temp folders, `/tmp`, `/var/tmp` and macOS's `/var/folders`, as it already kept none from Claude Code's own temp folder. Each journal already in R2 is rewritten once more without that code.
- A folder outside git no longer has its rebuilt folders kept, such as `node_modules`, `.venv`, `__pycache__`, `target`, `build` and `dist`, so an install or a build in a scratch project no longer goes to R2. Such files it kept before leave with its next record.
- The copy anyhost keeps of a folder outside git is cleaned as git cleans a repository: once it holds over 6,700 loose objects, versions of its files older than an hour leave, and so do the half-written packs a failed `git add` left behind. One such copy on a Mac had grown to 12 GB, 11.5 GB of it in packs left from failed adds.
- A journal keeps no spooled frame below the part of it R2 holds sealed. One session's spool had kept 2 GB of frames another seal had already covered.

## [0.11.14] - 2026-11-30

### Fixed
- anyhost keeps nothing from Claude Code's temp folder, where agents keep their scratch folders and background command output, as Claude Code clears it by itself and agents rebuild what they need. Sessions working in scratch folders there held 13.2 GB of the 21.5 GB of journals in R2, mostly copies of the same folder, one per session. A session that works there still backs up and moves its conversation, and starts in an empty scratch folder on the other machine.
- Each journal already in R2 is rewritten once, in the background and within the daily budget, without what it held from Claude Code's temp folder, and the frames it replaces leave R2. A journal held by its own machine used to keep the frames a rewrite replaced.
- A part of a session's code of 1 MiB or more, such as a large changed file in a repository, goes up in content-defined chunks that every session and machine shares, as large transcripts already do, so several sessions in one checkout store it once.
- A session or a mod's data that never stops writing seals its uploads once an hour instead of only after 10 quiet minutes. One mod's log had piled up 44,000 small uploads in R2, which made each listing of R2 read 85 pages instead of a few.
- A mod's data folder uploads at most once a minute instead of every 5 seconds, so a mod that writes all day makes about 1,400 uploads a day instead of 17,000, against R2's 1,000,000 free writes a month. A session still uploads every 5 seconds.

## [0.11.13] - 2026-11-28

### New
- A Subagents button in the tab bar opens the side panel with every running subagent of the tab you look at, stacked top to bottom. Each one keeps a readable height of at least 320 px and has the same header as a pane. When more run than fit, the panel scrolls with the wheel over the headers, and a scrollbar on its edge shows where you are.
- Zoom works on a subagent in that panel as on a pane: it fills the panel with that subagent, and zooming again brings the others back. Moving focus works across both: right from the rightmost pane enters the stack, up and down step through the subagents and scroll to keep the focused one in view, and left goes back to the pane you came from.
- Files, Changes, Subagents and Views each have a command you can bind a key to in Herdr's `keys.json`: `anyhost.panel-files`, `anyhost.panel-changes`, `anyhost.panel-subagents` and `anyhost.panel-cmod`.

### Fixed
- A session anyhost puts to sleep or moves to another machine keeps its place on screen. Its pane stays where it was at its full size, showing that the session sleeps, and the session comes back into that same spot. It used to leave a gap that the pane before it took over.

## [0.11.12] - 2026-11-27

### Fixed
- A session anyhost starts again, after it slept or moved to another machine, runs as the agent it ran as before, such as `planner` or `pstack:poteto-agent`. It used to come back as the agent your settings name, or as plain Claude Code.

## [0.11.11] - 2026-11-25

### Changed
- A pinned session's card shows only Unpin on hover, as a pinned tab in Chrome loses its close button. Settle, which also unpinned it, is gone from there.

## [0.11.10] - 2026-11-25

### Changed
- ⌘W closes the session you're in, as a browser closes the tab you look at. When it's the tab's only session, the tab closes with it. ⌘⇧W closes the whole tab with every session in it, where ⌘W used to.
- Closing or archiving a session that works, runs tasks or waits for you asks first, whether through ⌘W, ⌘⇧W, the tab's ×, a middle-click on the tab, E in the list or the menu's Archive. Keep it is the highlighted answer, so a stray key or click never stops an agent mid-turn. An idle session still goes at once, with Undo in the toast. A pinned session never goes, as before.

## [0.11.9] - 2026-11-25

### Changed
- A session's subagents list like the sessions in your list. Each row shows the subagent's agent icon and title, then the same status the list shows, and its last message below. A row grays out only while its subagent sleeps, as a card does.
- Subagents open from a Subagents count and arrow on the card's title line, the same control as the list's Archived and Settled shelves. Subagents of subagents nest under their own parent with the same control, so each level shows only its own.
- Archived and deleted subagents no longer show under a session that is not archived. Search still finds them, and a click brings one back.

### Fixed
- Opening a session's subagents, or clicking one, no longer starts dragging the session's card.
- A session you pin while anyhost decides to put it to sleep stays awake. anyhost now reads the pins at the moment it would stop Claude Code.
- A folder outside git that holds a git repository with no commit yet backs up its other files again. anyhost used to fail that folder's whole code backup every minute.

## [0.11.8] - 2026-11-25

### Changed
- Your list shows your sessions. Every session an agent starts is that agent's subagent, on any machine, whether the agent started it through anyhost, cmod or Claude Code's background agents, so none shows up in the list on its own. A subagent whose session lists nowhere waits in Background, which the filter shows on demand.
- A session's subagents show on its title line as a small stack icon and their count, colored while one works or needs you. A click opens them below the card, subagents of subagents included, each with its state, how long it has been in it, and its last message. Search finds them too.
- A click on a subagent focuses the session that started it and shows the subagent live in the side panel. Tab in the panel's bar, or Make it an agent in the subagent's own right-click menu, makes it an agent of its own: it leaves the dropdown, joins your list and gets a tab, and it stays an agent on every machine.
- A session whose subagents work reads Tasks running instead of Done, and one whose subagent waits for you reads Needs you, even while it is snoozed or settled.
- Archiving a session archives its subagents, and their Claude Code stops at the next backup. Deleting a session deletes its subagents on whichever machine holds each, even one offline at the time. Archived and deleted subagents stay under the session, marked as such, and a click brings one back.
- Every action in a session's menu works whatever the session is doing: Rename, Sleep, Settle, Snooze, Archive, Delete and Mark unread no longer gray out while it works or waits. Sleep asked mid-turn puts it to sleep when the turn ends. Archiving a working session no longer asks first.
- Archive, settle and snooze hold until you prompt the session or it starts waiting for you, so a session's own work never undoes them.
- A pinned session never goes to sleep on its own. Sleep in its menu still puts it to sleep.

### Fixed
- Opening, deleting, forking, telling or showing a session while the anyhost program restarts, as it does when cmod updates, waits for the program instead of failing with "The anyhost program does not answer".
- A session whose Claude Code stopped updating its status no longer reads Tasks running forever. Its turns decide its state, as they already did for a running session.
- A mod's database of many gigabytes no longer fails its backup every minute with "Out of memory". anyhost keeps no copy of a file rewritten in place that is larger than 64 MiB, says so once in its log, and backs up the rest of the mod's data. A restore writes large files to disk piece by piece instead of reading each one whole.
- The anyhost program no longer stalls for half a minute at a time on a busy Mac, which made the relay drop its link, cmod drop its connection and a new session wait on it. A session working in a folder that holds a file over 100 MiB, such as a copied database, made anyhost build a patch of the whole file for every change. anyhost now leaves any file of code over the 100 MiB GitHub takes in a push out of the code it keeps, and says so once in its log. macOS also runs the program at the priority of an app, where it used to throttle it as a background job.
- A session you resumed no longer stays grayed out in the sidebar. A card grays out only while no Claude Code runs the session, the same rule the tabs use for an asleep session, however long ago its last turn was.
- The anyhost program does less work for each list and each backup. Reading the list of sessions takes about a third of the time it did. A session's code backup runs fewer git commands. A session's status reads each Claude Code record again only when it changed, and finds its transcript without searching every project folder. Two sessions in one folder outside git no longer fail their first code backup.

## [0.11.7] - 2026-11-24

### Changed
- anyhost needs cmod 8.7.1 or newer, and cmod updates itself to it with anyhost.

### Fixed
- A running session no longer shows Done when Claude Code leaves its status file damaged. Claude Code sometimes writes extra bytes after a session's status and then stops updating that file, so anyhost read the session as not running. anyhost now reads the status before the extra bytes and follows the session's turns.
- Backups and large uploads keep running after the disk fills up. A write that failed on a full disk while the relay welcomed a machine left that machine's waiting requests unsent for good, which stopped the backup loop and every large upload until anyhost restarted. Those requests now go out as soon as the relay welcomes the machine.
- Keep it here reports that the session stayed only once every machine reads it as staying, so no machine still sees the move as wanted after the note.

## [0.11.6] - 2026-11-22

### Changed
- Each machine pings the relay as soon as it connects, instead of 30 seconds later, so the relay hears a new machine's link at once.

### Fixed
- Every machine hears at once when another machine's link closes. The relay sometimes never learned of a closed link, so the others kept showing that machine connected. anyhost updates the relay in your Cloudflare account to version 11 for this.
- Undo puts everything back exactly as it was. Closing a tab, archiving, settling, unpinning, snoozing, deleting a session and deleting a tag or a stage now wait until their "Click to undo" note goes away, so undoing one changes nothing: a closed tab comes back at once in its place, still running, and an unpinned session goes back to its spot among the pins.

## [0.11.5] - 2026-11-21

### Changed
- New session opens on one search field, as the palette does: type to filter your projects, or type a folder such as `~/Developer/` to pick from the folders in it on the chosen machine. Choose folder… opens the Mac's folder picker. The field edits text as every other anyhost field does.
- anyhost needs cmod 8.3.3 or newer, whose service keeps answering while it rebuilds its session index.

### Fixed
- An archive, a pin or any other mark reaches a machine within a second also when that machine joined moments before, instead of at its next read up to 25 seconds later.

## [0.11.4] - 2026-11-21

### Changed
- anyhost needs cmod 8.3.0 or newer.

### Fixed
- A session an agent shows or types into through cmod stays running also when cmod's terminal tools start after anyhost, as after a cmod update.

## [0.11.3] - 2026-11-21

### Changed
- ⌘N starts a session in the project on screen, as ⌘T does. A space the Herdr app makes on its own joins the project that holds its folder and shows its terminal, and the palette no longer offers New space.

### Fixed
- The sidebar always highlights the session the tabs show, and gives each session the same state as its tab. The sidebar, the tab bar and the Board read one answer for both, and the pane no longer freezes on an old list when the Herdr app cuts a slow step short.
- Keep it here always keeps the session, and anyhost new prints the session after a laptop wakes, even when the machine's background work hears the change first.
- Plain shell tabs no longer leave a gap after their name.

## [0.11.2] - 2026-11-21

### Changed
- anyhost needs cmod 8.2.0 or newer.

### Fixed
- A session an agent shows or types into through cmod stays running while the Herdr window is in the background, and a show takes it out of the archive.

## [0.11.1] - 2026-11-21

### Fixed
- When anyhost's program dies while its machine stays up, the work it started ends with it, so the restarted program is the only one writing this machine's sessions, and your other machines no longer count the machine connected because of it.

## [0.11.0] - 2026-11-21

### Added
- cmod's tools read the messages and usage of a session whose machine is off, from your Cloudflare account.

### Changed
- anyhost needs cmod 8.1.0 or newer. cmod reads, types into and shows a session's terminal itself, so anyhost no longer does it for cmod.
- A view a session opens shows in the Views panel of the anyhost layout.
- A new relay takes over at once when anyhost uploads it, so your machines link to each other within seconds instead of after five minutes.

### Fixed
- A session another machine just started no longer shows as deleted until its first upload lands.
- An archived session an agent puts on screen keeps running while it shows.
- A machine whose relay still answers with an older version no longer reconnects to it many times a second.

## [0.10.0] - 2026-11-21

### Added
- cmod's session tools reach every machine anyhost joins. A session on one machine lists, reads, messages and drives the sessions and mods of your other machines, over your own relay.
- cmod's tools read a session's screen, type into it and show it, on whichever machine runs it.
- A machine that is off still lists its sessions in cmod's tools, from your Cloudflare account.
- The right panel of the anyhost layout has a Views button, which shows the views your mods draw for the session you look at.

### Changed
- anyhost needs cmod 8.0.0 or newer. The machines list is a view of cmod 8.
- Each machine learns at once when another machine's link drops, so a call waiting on it fails at once.

### Fixed
- A session takes your mods' data with it again on cmod 8, which lists each mod's data folder in a new shape.

## [0.9.17] - 2026-11-20

### Changed
- A notification sits still. The timer bar under it is gone, and pointing at one no longer paints a highlight that stopped short of its edges.
- A session's notification says what happened under the session's title, and its project and machine once each. It no longer repeats the project and title, or shows the state the session had before it finished.

## [0.9.16] - 2026-11-20

### Changed
- A Claude Code session is one kind of session wherever it starts. One you start by typing `claude` in a terminal joins the sidebar, and its tab gets the full session menu, as a session anyhost opened does. Quitting it gives the terminal back as a plain shell and leaves the shell open.
- A session lists the moment Claude Code starts, as New session in its folder, before its first prompt. One you quit before typing anything leaves the list again.
- Every tab has one menu, on its tab and on a right-click in its terminal: Rename…, New session, New terminal, Split right, Split down, Zoom and the close items, plus the session's own items when a session runs in it. Items that can't apply are greyed out, and each shows its shortcut as ⌘T, not cmd-t.
- Rename… renames a project, a session or a plain tab in the same dialog.
- ⌘T opens a new session as the sidebar's New session button does: in the project on screen, or with the project picker outside one. ⌥⌘T opens an empty terminal.
- Opening a session turns the screen into its loading view at the click, with its title, project, machine and how long it has waited. Clicking another session before it loads moves to that one, and the first one never takes the screen back when it finishes.
- Notifications stack at the top right with the session's project, machine and state, a timer bar that pauses while you point at them, and a close button. Opening a session no longer notifies you about it.
- An idle session sleeps after 24 hours no screen showed it, not 8, so a day's scrollback is still there when you come back.

### Fixed
- A /rename shows in the sidebar the moment you press Enter. The hook carries the new name, so the sidebar no longer waits for Claude Code to write it to the transcript, and a later agent name no longer takes its place.
- Closing a new tab right after opening it no longer shows an error. A tab with no session was closed twice.
- A menu stays where it opened while you move between its items. A long submenu, as Move to tab with many tabs, shows ten rows and scrolls, where it made the menu taller than the window and pushed it elsewhere.
- Closing or archiving a window keeps you in the project on screen: the last window you saw there, else another of its windows, else its start screen. Only All projects goes to the last window of any project.
- A project's start screen no longer lists sessions you archived while it was hidden.
- Closing, archiving or deleting a session no longer leaves a drag behind that moves it or offers to split it into a pane.
- A move to another machine no longer hangs at Moving. A file the session wrote after its last upload went up after the hand-off and claimed the session back, so the other machine was refused and never tried again. The machine handing a session over now uploads nothing more of it.
- An open that a Herdr app restart or an anyhost update interrupted runs again at once. Before, the session showed Opening for up to 10 minutes.
- Claude Code's hooks answer at once. Each hook waited while anyhost checked every file of its session for changes, about 200 ms on a session with 16,000 files. That check now runs after the answer.
- read_agent and tell_agent find a session's terminal from what anyhost already follows, instead of asking herdr-core each time, about 80 ms sooner.

## [0.9.15] - 2026-11-20

### Fixed
- read_agent answers in milliseconds on a session with a long history. Reading a session's last messages loaded its whole transcript, up to 784 MB, into memory and parsed every line, which took up to 176 seconds on a busy Mac, timed the read out, and slowed everything else anyhost did meanwhile. It now reads the transcript backward from its end, as `tail` does, and stops at the messages it returns.
- read_agent, show_agent, fork_agent and delete_agent with a short id look up which machine holds the session while they resolve the id, one round trip to the relay sooner.

## [0.9.14] - 2026-11-19

### Changed
- Searching the sidebar lists your open sessions first. Archived sessions that match wait in a folded Archived shelf under them, which opens with a click or Enter and folds again once you clear the search, as T3 Code keeps archived threads out of its search. The palette shows them as its last group, Archived.

### Fixed
- The search field's clear button shows its × again. Its icon never reached the Herdr app, so the button drew as an empty square.
- A /rename shows in the sidebar and the tab bar the moment Claude Code confirms it, after a /compact too. anyhost read the new name only once its upload to your Cloudflare account finished, which took seconds, or never while the upload could not get through.
- A session you name before its first prompt is listed under that name. anyhost listed no session without a prompt, so its tab kept a number.
- Picking No project or Temporary no longer narrows the list to the folder of the session on screen, which hid most of their sessions.

## [0.9.13] - 2026-11-18

### Changed
- Each tab is a window with its own layout, as in tmux: its mode (Tabs, Scroll, Master, Dwindle, Grid or Stack), the master's side and size, the scroll position, the zoomed agent and the order of its agents. Switching windows shows each one as you left it, and a window keeps its layout while its agents sleep.
- Closing a window, by its button, a key, Herdr or its agent quitting, shows the window you used before it, not its neighbour.
- Ctrl+Tab walks your windows from the most recently used, as on macOS and Windows: tap it again to go further back, and pause to stay. Ctrl+Shift+Tab walks the other way. A sleeping window on the walk opens when you stop on it. Cmd+Shift+] and [ still move through the tabs in order.
- Every window key works with the sidebar hidden.
- Open in → Side panel shows the session in Herdr's own side panel, where Files and Changes open, so every mode (Tabs, Scroll, Master, Dwindle, Grid, Stack) makes room for it and the tab bar stays in view. It floated over the right of the window and covered agents and the mode buttons.
- Menus, the palette, Settings and the filter act at once from their own popup, with no round trip through the sidebar.
- A move or a new session on another machine is now a placement both machines work toward, as Kubernetes places a pod: the session records the machine it should run on, and each machine's anyhost acts on it. A move survives either machine restarting or losing its connection midway, and finishes or comes back once it reconnects. Keep it here also works after the other machine took the session and stopped answering. A move to a machine that is offline is refused at once, and the session keeps running.
- Changes from two machines at the same time all stay: reordering projects, pins and worktrees, and settings such as open shelves, as each change is applied to the newest list. Each machine keeps its windows in a record of its own, so no machine overwrites another's, and the window layouts 0.9.12 kept as settings move there at the first start.
- anyhost 0.9.13 needs relay protocol 3. The first machine that runs it with a Cloudflare login updates the relay by itself, and the others connect once it did. Update anyhost on every machine, as a machine still on 0.9.12 cannot take part in moves.

### Fixed
- On a busy machine anyhost keeps its connection to the relay. It reconnected whenever its own ping ran a few seconds late, 27 times in 3 hours on a Mac at load 100, and each reconnect held lists, pins and archives back. Now the relay closes a connection only once it has heard nothing on it for 45 seconds, as MQTT's server does, and a machine that slept still learns of a takeover before it sends anything.
- A session that an agent or `anyhost open` brings back stays open: an open of an archived session restores it, so the next backup no longer closes it again within a minute.
- An open or a message restarts a session's 8 hours of idle time, and anyhost checks the session is still idle just before it puts it to sleep, so a message that arrives during that check is never lost.
- The sidebar no longer flips a working session back to Done when an older read of the list arrives after a newer one.
- Two changes to the same thing reach anyhost in the order you made them, so pressing a key twice, such as the mode key, never ends on the first value.
- A hidden Board no longer puts back older settings, such as a shelf you opened on another machine.
- Starting a new session or picking a workspace that takes a while no longer takes the screen once it is ready if you clicked somewhere else meanwhile, as an open already did.
- A split window whose agents all go to sleep keeps its split and its mode, and opens with both again. It could open with one agent and the default layout, as Herdr drops a closed tab a moment before its agents stop.
- The history of a session whose transcript Claude Code wrote into two project folders, as after a resume from another folder, now rewrites into shared chunks. Its rewrite stopped with "The journal writes … past its … bytes", as the check took the two files for one.
- A session started on another machine starts there even when that machine's anyhost was still starting as the request arrived. It stayed waiting forever.
- Keep it here keeps the session where it is even when the move it cancelled reaches the machine late. The move could start again and hold the session until its turn ended.
- A prompt you type the moment a machine wakes meets the machine that took its session while it slept, and is refused there, as anyhost first catches up with every change of holder.
- Claude Code starts on a machine whose perl cannot read its own start time. The launcher stopped before Claude Code started.

## [0.9.12] - 2026-11-17

### Changed
- An idle session sleeps 8 hours after the later of going idle and the last time a screen showed it, as T3 Code restarts its idle clock at each touch. A session idle since yesterday no longer goes to sleep the moment you look away from it.
- A session that takes a while to open no longer takes the screen once it is ready if you clicked somewhere else meanwhile. It opens in its tab and leaves your focus where you put it.
- A card counts only its open subagents, so a session whose subagents you archived no longer shows "1 subagent".
- The keyboard cursor scrolls its card into view in the sidebar and the projects pane, with the smallest scroll, as a listbox does, and opening a shelf scrolls to its rows. Up, Down, j, k, Home, End and Page Up and Down reach every card of a long list.
- While you drag a pin, no card under the pointer shows its hover buttons.
- After a `/clear`, the new session's card names the session it came from ("fork of …"), on every machine, and the session you cleared stays whole with its own card.

## [0.9.11] - 2026-11-17

### Changed
- The sidebar redraws only the cards that changed, so the tab bar's spinner and every drag run at the display's frame rate on a busy Mac, where each change redrew every card.
- Every change you make, a pin, a reorder, a settle, an archive, a close, shows in every view in the same frame and never steps back, while anyhost saves it, as Replicache keeps unsaved changes over the list it reads. Pins no longer jump back to an older order after a session's state changes: a list read that started before your change no longer replaces it, and the tab bar and projects pane no longer replay changes the sidebar already shows.
- A restarted anyhost lists your sessions at once from what it saved, with no wait on Cloudflare, and the sidebar shows no error while it restarts. A list that waited seconds for other machines' answers now shows at once and takes their states as they come.
- Your settings follow you to every machine: open shelves, unfolded subagents, the Board's grouping, the worktree you picked, each workspace's mode, the Reopen list and slept tabs.
- Every drag lands where its card is closest, so you can change your mind and drop a card back where it came from, which stuck on the place it first passed. Escape cancels a drag and gives the keyboard back to your terminal, and the rest of the list slides aside as you move.
- Drag a worktree row to reorder a project's worktrees, on every machine. A project carries its worktrees with it, and a Board card lifts and follows the pointer too.
- Cmd+Shift+Up and Down (Ctrl+Shift on Linux) move the selected pin, project or worktree. Every list and menu takes Home, End, Page Up and Down and Ctrl+N and P, and a menu jumps to an item by its first letter.
- Every search field has a clear button.
- A card's hover shows Pin, then Settle, and the pin mark beside the title is gone.
- Updating anyhost never asks for your Cloudflare login or opens the installer again. anyhost keeps the login it was given, and the installer opens only for a machine that is not joined or whose login Cloudflare refused.
- Opening, focusing, restoring a tab and closing a tab follow Herdr as it shows them, with no fixed waits, so a slow machine no longer gives up on them.
- Cmd+P opens one palette, and Enter opens the session you picked.
- All projects shows every project's tabs in one strip that stays put as you switch tabs.
- Installing anyhost again after removing it switches the Herdr app to its layout again.

## [0.9.10] - 2026-11-17

### Changed
- A card, project or tab you drag lifts and follows the pointer along its list, over the empty place it left, while the others make room, as T3 Code's sidebar and Chrome's tab strip do, where it snapped from place to place and could lose its lifted look.

## [0.9.9] - 2026-11-17

### Changed
- A tab keeps its layout while its agents sleep. Opening a slept agent puts it back in its tab, beside the agents it shared a split with, and when the whole tab slept, opening any of its agents brings the whole tab back with the one you opened focused, as Chrome keeps a discarded tab's place.

## [0.9.8] - 2026-11-17

### Changed
- Restarting your computer or herdr-core keeps every tab and split, and each session continues in its own pane, as tmux-resurrect restores a layout.
- A message to an agent wakes that same agent wherever it sleeps, and never starts a new one. While anyhost restarts, an agent's anyhost tools wait up to 10 s and then say to ask again, so no agent starts a duplicate of one it could not list.
- Dragging a tab onto the work area splits it beside the pane you look at, on the side you dropped it.
- Dragging a pinned tab reorders your pinned sessions in the tab bar and the sidebar alike, and a dragged project or pinned card moves the list under the pointer as you drag, as Linear's lists do.
- A new pin or project order waits while anyhost restarts and is saved once it answers, where it was lost with an error.
- Pane headers show the program, its folder and the split and zoom buttons, without the spinner and the close button.
- State chips are filled and show how long again, as in 0.9.6 and T3 Code.
- The project counts sit next to each other with no gaps, and All projects no longer turns red.
- The inbox's section headers carry a rule, as T3 Code's do.
- The selected card, project and tab are white with a thin ring, as T3 Code's selected row, so a card you hover never looks selected, and the shown tab joins its pane.
- Closing a project's last tab keeps you in that project, on its start view, where it jumped to another project.
- A pinned tab from another workspace shows its session's state, Needs you included, and a pane's header names its session.

### Fixed
- Deleting a session whose machine is offline, or that this machine never held, deletes it, where it said the session had no files.
- Stopping herdr-core or shutting down your computer archives nothing, where it archived every session.
- A 0.9.0 tab that asked you to type to continue a session that runs elsewhere closes by itself.

## [0.9.7] - 2026-11-17

### Changed
- Drag a tab or a session from the inbox: onto another tab to reorder it, onto the work area to split it beside the terminal you look at, or onto a project or worktree to move it there. A tab holds as many sessions as you put in it.
- Drag your pinned sessions to put them in your own order. A pinned session is a pinned tab, as in Chrome: it comes first in the tab bar, All projects shows every pinned session there, and closing or archiving it does nothing until you unpin it.
- Archiving or closing a session that still runs asks first, as it stops the session.
- Tasks running is a state of its own, violet, in the same place and with the same count as Working, Done and the others, when a session's agents or commands still run after its turn.
- The session you look at stays highlighted in the inbox, also while the Herdr window is in the background.
- Tabs share the tab bar's width and scroll with the trackpad or wheel, with no scrollbar.
- Clicking a session from the sidebar, the palette or a tab focuses it where it is, in any split, with no zoom.
- Needs you, Working and Tasks running count from the moment they started, and only Needs you keeps a filled chip.
- A tab's icon shows its session's state, Files and Changes are icon buttons, and the projects list counts idle sessions too.
- A session you move to another project's workspace stays there and lists under that project while it runs.
- Opening a project shows Opening until its tabs are there, where it flashed the recent sessions first.
- cmod installs the anyhost pane into the Herdr app as it installs or updates anyhost, and removing anyhost takes it out. Your own edits to the pane, its layout or its keys stay, where anyhost wrote them over every minute.

### Fixed
- Quitting a session inside Claude Code, quitting an agent in its tab, or closing a Codex tab archives the session, where it stayed at the top of the inbox.

## [0.9.6] - 2026-11-16

### Changed
- A session turns Working the moment you press Enter, and Needs you the moment it asks, from Claude Code's own hooks, where the card waited for Claude Code's next status write.
- The sidebar answers from memory, so a change shows within a quarter second, and a change on one of your machines shows on the others within a second.
- Projects keep their place in the sidebar. A new project goes in once at the top, and you drag a project to move it.
- With no session open, the work area shows Tabs and the layout buttons, with the workspace's recent sessions to pick from, where it showed the Board.
- A session opens in a side panel, a popup or full screen, from Open in on its menu, and its title bar switches between them on the same terminal. A Board card opens in the side panel.
- A Board card and a recent session show Opening from the click.

### Fixed
- Opening a session focuses it as soon as Herdr shows it. It could wait up to 25 seconds when the pane showed before anyhost answered.

## [0.9.5] - 2026-11-16

### Changed
- The sidebar's list reads take half the round trips to Cloudflare, as anyhost reads your machines once for each list instead of twice.
- New sessions that arrive while you work in the list show as a pill over its top, and nothing in the list moves. A click on it shows them.
- The keyboard reaches every shelf: Enter or Space on a shelf's header opens or folds it.
- Promote on the master swaps it with the next window, as in Hyprland, where it did nothing.

## [0.9.4] - 2026-11-16

### Fixed
- anyhost's log names a failed cmod command in one line, where it held cmod's whole help text each time.
- anyhost's helper processes end quietly once anyhost stops, where they printed a broken-pipe crash into the log.

## [0.9.3] - 2026-11-16

### Changed
- Menus answer the keyboard: Up and Down move, Right opens a submenu and Left closes it, Enter or Space picks, Escape steps back. A greyed-out item says why when you point at it, such as "Not while it works or waits for you".
- The palette, the new-session picker and the projects list keep the selected row in view as you move through them with the keyboard. The keyboard ring around a row no longer nudges the rows beside it.
- Tabs keep their width as you point at them and while you drag one, so the tab bar no longer shifts under the pointer.
- The filter popup always shows Clear filters, greyed out until a filter is on, so picking the first filter no longer cuts the last row off.
- Picking a workspace while its machine is still connecting opens it once the machine answers, instead of asking you to pick it again.
- A missed refresh of your sessions shows only in the list's own "Can't reach anyhost" line, with no toast.

### Fixed
- The sidebar shows changes again within a second after anyhost restarts, as after an update. Until now each read after a restart waited 25 seconds until anyhost had seen as many changes as before it.
- The Settled shelf orders a session that settled by itself by when it settled, counting from the end of a snooze it had, as anyhost settles it.
- Choosing when idle sessions settle shows your earlier choice again when anyhost could not save the new one, and says why.

## [0.9.2] - 2026-11-16

### Fixed
- anyhost reads your options again, such as how often it uploads and where it clones checkouts. 0.9.1 could not find Claude Code when it read them, kept its defaults, and logged `claude is not on PATH` every minute.

## [0.9.1] - 2026-11-16

### Changed
- anyhost takes about 31 MB beside Claude Code, where it rose to 324 MB and up to 1.55 GB after large uploads and stayed there. Large uploads, seals, compactions and journal rewrites run in a short process that returns all its memory when it ends, and a large transcript uploads 4 MiB at a time instead of whole.
- Herdr opens straight to your sidebar, tabs and terminal. While it connected to its terminals, the tab bar said no session was open and a project's Board flashed before the terminal showed.
- A session that sleeps holds no process. anyhost ran a process for every session a workspace listed, up to 300 on one Mac, which took 6.6 GB and every terminal macOS can open. Claude Code now runs directly in its terminal, and a session that sleeps closes it until you open it again, as Chrome discards a tab.
- Opening a session shows Claude Code's own screen at once, never an anyhost screen in front of it.
- `anyhost run` is gone.
- A session that sleeps keeps its place in the tab bar, dim, and a click continues it. Picking a workspace starts only its newest session when none runs.
- A Claude Code you start from the Herdr app's own new-tab menu is a session anyhost manages: it sleeps, archives when you close its tab, and moves to its workspace.

### Fixed
- Every session anyhost starts saves its transcript again. A program started from inside a Claude Code session passed that session's markers to herdr-core, and Claude Code saves no transcript for a session that carries them.
- `anyhost doctor` says when herdr-core itself carries those markers, as one started from inside a Claude Code session does, so a `claude` typed into any of its shells saves no transcript, and says how to start it clean.

## [0.9.0] - 2026-11-15

### New
- The sidebar is an inbox over your projects, laid out as T3 Code's. Pinned sessions come first under their own header, each with a pin you click to unpin, then Active: sessions that need you, then everything else by its last message, however old. A session whose turn just ended comes to the top at once. Working, Snoozed and Settled are shelves at the foot of the list, however short it is, and every state has one colour and icon everywhere.
- Snooze a session from its menu: In 1 hour, In 3 hours, This evening, Tomorrow or Next week, soonest first with the time each wakes, or Custom… for a date and time or a duration. The Snoozed shelf lists the soonest wake first and shows how long is left, and Wake now brings a session back early.
- Settle a session from its menu, its hover check, or s and Cmd-Shift-S in the list. The Settled shelf lists the newest settle first, 10 at a time with Show 25 more. Unpin, Settle, Snooze and Archive each toast an undo, and undoing a settle puts back the pin and snooze it cleared.
- Archived sessions leave the sidebar for Settings, which lists them by project with Restore and Delete.
- Projects read as names: `creator-income-blueprint` shows as Creator Income Blueprint, `php-sharp` as PHP Sharp. Rename… in a project's menu sets any name, with Reset to go back, and the sidebar, the filter, the cards and the palette all show it.
- Each worktree is a workspace of its own, named after its project and branch, holding every pinned, active and working session of that worktree, asleep until you look at one. The projects pane nests a project's worktrees under it by branch: pick the project to open its first worktree, this machine's main checkout before the others, and list that worktree's sessions, with one click on the branch's chip away from every worktree's, or pick a worktree to open its workspace and list only its sessions. A session you settle, snooze or archive leaves its workspace and keeps running, and opening it brings it back. Sessions already open in a project's single space move into their worktree's workspace by themselves, with nothing restarted.
- One session can show in several tabs at once. Show beside or below this pane puts a live view of it next to any other pane, so tab 1 can hold it alone and tab 2 hold it at 70/30 with another session. Move to tab moves a session's terminal into another tab.
- A session that works in another terminal here, as in tmux, shows in its tab and continues there once its turn ends. One that runs on another connected machine shows its screen live and takes what you type. One whose machine is offline asks before it continues here from its backup.
- Tags as in Notion: create, colour, rename and delete them, and give a session several. The Board shows your sessions in columns of stages you define, or by state, and you drag a card to move it. Tags, stages and filters reach every machine.
- One filter for project, state, tag and machine, with a chip for each that one click removes. Sessions outside git are No project. Background runs, sessions in temporary folders and deleted sessions show once the filter's Also show includes them.
- In the anyhost layout, the key that opened Herdr's space picker (Cmd-P on a Mac) opens anyhost's palette instead: actions first, then your projects, then your recent sessions, searchable together, as T3 Code's command palette lays them out.
- Every list, popup and dialog of the sidebar shares one scale of text sizes, row heights, spacing and corners, so rows line up and look alike everywhere.
- New session inside a project starts at once in that project, with no question. From All projects it lists every project with each of its worktrees by its full path.
- Each card says what its session last said, asked or ran.
- anyhost runs the sidebar's footer: Machines lists every machine, adds one in a click and removes one, and Settings sets after how many idle days a session settles by itself.
- Settle and snooze, as in T3 Code. A settled session leaves the active list for the Settled shelf until its next message, and an idle session settles by itself after 7 days, a setting from 1 to 90 days or off that every machine shares. A snoozed session hides until the time you pick, a prompt to it, or its wait for your permission, and a finished turn never wakes it. `anyhost settle`, `anyhost snooze` and `anyhost settle --after` do the same from the terminal, and agents get `settle_agent` and `snooze_agent`.
- Archive is yours alone: nothing archives a session by idle time any more. A shared list that set days to archive after now settles after 7 days instead.
- Rename a project once and every machine shows the new name. `anyhost project-name` does it from the terminal.
- A session waiting on its background agents, commands or Monitors reads Working, never Done, as Claude Code itself counts it, so sleep, Archive and a move never stop it while that work runs. A session handed to the background with ← reads idle in the window it left, instead of Working for weeks. Moves, sleep and the list all read this one status, so such a session no longer blocks a move or stays awake.
- A thread you settle in T3 Code settles in anyhost too. Only a thread you archive or delete in T3 Code is archived in anyhost.
- The keyboard walks the inbox: j and k move, Enter opens, Space peeks, e archives, u marks read or unread, p pins, s settles, t tags.
- anyhost draws its own tab bar: drag a tab to reorder it, double-click to rename it, middle-click or × to close it, right-click for the session's menu with Close tab, Close other tabs, Close tabs to the right and Reopen closed tab.
- Each workspace tiles its sessions the way you pick, as Hyprland and niri do: Tabs, Scroll (side-by-side columns you scroll through), Master (one large session on the left, right or top), Dwindle, Grid, Stack (one at a time) and Board. Each workspace keeps its own mode, order and master size. The tab bar stays on top in every mode: it lists the sessions in order, a click focuses one, a drag reorders every mode, and its icons switch modes. The pane keys move focus between tiles, with shift they move the focused session, and in the anyhost layout the pane keys' modifier (Cmd-Option on a Mac) with Enter makes it the master, with M cycles the modes, with = and - sizes the master, and with , and . scrolls the strip. A narrow window shows fewer columns.
- A worktree's right-click menu starts a session in it, makes a new worktree from it on a new or existing branch, removes it, switches its workspace's mode, marks all its sessions read and copies its path, branch or repository. A project's menu starts a session, makes a worktree, renames it and shows it on another machine.
- Pins live with the session on every machine, and a pinned session never settles by itself. `anyhost pin` pins from the terminal, and `anyhost tell --keys` presses keys in a session.
- Fork, split or duplicate any session, at its end or at any of its messages: `anyhost fork <session> [--at <message>] [--open]`, and `fork_agent` for agents. The fork lists at once as `<title> (fork)`, on the machine that holds that session.
- A fork is a session of its own, never a subagent: the sidebar shows it as its own card that says `fork of <title>`, never folded under the session it came from, and so does a conversation Claude Code's `/branch` forked. `list_agents` gives each agent its `source`, the agent it was forked from, apart from its `parent`, the agent that started it with `start_agent`.
- A session's history is stored like git: each large file goes up as pieces named by their content, and every session, fork and machine shares the pieces it has in common. A fork costs a few hundred bytes however long its conversation, so 30 forks of a 400 MB conversation cost about what one copy does. A fork Claude Code makes itself uploads only what differs from its parent. Every fork lists, restores, moves and deletes as any session, also after the session it came from was deleted or lives on no machine.
- The new form turns on once every machine you have runs anyhost 0.9, so a machine still on 0.8 keeps reading and backing up every session meanwhile.
- anyhost rewrites the history it already keeps into this form, one session a minute in the background, under a daily budget that stays well inside Cloudflare's free plan, and keeps every old copy until the new one reads back byte for byte. That covers every session in your bucket, also those no machine holds, as old imports and the sessions of a machine you removed: once a machine has rewritten its own, it takes those up one at a time, holds each only while it rewrites it, and lets it go after, so any machine opens it as before, and one you open on that machine meanwhile stays yours. `anyhost doctor` shows on every machine how many sessions of your whole bucket are done.

### Fixed
- A session's first 8 characters open every session `anyhost list` shows, a session no machine has opened since it was imported too, where `anyhost open` said no session's id began with them.
- anyhost no longer stops answering for seconds at a time on a busy Mac. The sidebar no longer reads "Can't reach anyhost" while it lists dozens of open sessions, and backups and the relay connection keep going meanwhile.
- A history rewrite that anyhost stopped in the middle, as at a restart, waits a day before it tries again, instead of starting over at every start, and anyhost deletes the space such a rewrite left on disk.
- A session whose backup a machine had lost track of, as after its database was rebuilt, backs up its new lines at once instead of uploading the whole session twice and hiding the new lines until it went quiet.
- Archive closes the session's tab and takes it off the list, with a toast to restore it. Delete asks first, never runs on a working session, and can be undone.
- Archive works from every menu, the tab bar's too, from e and from the tab's ×, whatever the session is doing. A session that works or waits stops once its turn ends.
- A finished session reads Done, never "Working 12h", when a session it opened in a terminal works on its own.
- A card shows its project and branch in every filter, as it does under All projects, so its first line never sits empty but for its state. A Board card names its project in every scope too.
- Leaving a session where it runs, at "any other key leaves it there", no longer archives it, and neither does closing a pane that only shows a session another pane runs.
- The sidebar no longer shows "could not be re-rendered" errors as you click around.
- The sidebar, the tab bar and the Board stay drawn and answer every click on a machine under heavy load, with hundreds of sessions: no more "could not be re-rendered" banner over the tab bar or the inbox, and the inbox never goes back to "Reading your sessions…" while a read runs, fails or times out. A reload draws your whole list at once.
- The sidebar refreshes in one call instead of two, and no longer waits up to 5 seconds on a slow machine.
- A click on a sleeping session shows its tab instead of opening a second one.
- The inbox never moves under your pointer: new rows wait behind a `new` marker until you look away.
- Opening a session on the machine it lives on resumes it right there, on your code as it is now. It no longer downloads it from R2 or rewinds its code, whatever anyhost's database remembers.
- No restore ever makes a worktree or changes your checkout. A session continues on the checkout you have, and a repository the machine lacks is cloned as the remote has it now. Only a move of a running session brings its uncommitted changes, and only onto a checkout with none of its own.
- A Codex session shows once, instead of twice with a click that opened another space each time.
- While anyhost restarts, the sidebar no longer stacks an error toast for each session it could not mark read. It marks them once anyhost answers again.
- After a Herdr or herdr-core restart, every tab and split comes back as you left it, each session asleep in its own pane, with no second pane beside it. This now works with no Herdr window open too, as anyhost itself puts each session back.
- Many Herdr windows on one machine no longer race each other: anyhost alone archives a session whose pane you closed, keeps a session awake while any window shows it, and marks it read once.
- A session whose runner ended by itself is no longer archived as if you had closed its pane.
- A session woken while anyhost restarts continues in its own folder, instead of the folder its terminal started in.
- A sleeping session starts Claude Code the moment you look at its tab, instead of asking you to type.
- Opening a session that works in another terminal, as in tmux, asks before it moves it: Enter moves it once its turn ends, any other key leaves it there. An idle one moves at once.
- A session nobody named is called by the first line of its first message, with file paths shortened to their file name, everywhere it is listed.
- Archiving a session takes it off the list at once, and its undo toast appears only once the archive went through.
- Agents control each other on two layers. `sleep_agent` stops an agent, `read_agent` pages back through its whole history, and `show_agent` puts its terminal on your screen: focused, peeked, in a tab, beside or below your pane, or hidden while it runs on. `anyhost sleep` and `anyhost show` do the same from a shell.
- The sidebar updates the moment a session changes: a new session, a rename, a `/cd`, a turn that starts or ends.
- A Codex session shows as the same card as a Claude Code session, matched to its terminal.
- A finished agent says Done until you answer it, seen or not; one you haven't looked at has a bold title.
- Every session row has the same three lines, and a session outside a project never shows a branch.
- The project counts add up to All projects.
- Projects sit above the inbox in the sidebar.
- Sessions glide to their new place in the sidebar, fade in as they arrive and fade out as they leave, as in T3 Code. Opening a shelf brings it into view.
- A list filtered to a project says the project's name under the search, with × back to All projects.
- Picking one project and then another quickly never jumps the screen back to the first.
- Peek shows the real Claude Code session in a popup, with Keep to make it a tab.
- Sleep in a session's menu stops its Claude Code now and keeps its tab. It wakes when you bring it into view or type.
- New stage… in a session's Stage menu, the same search-or-create picker as tags.
- An archived session stays archived until it gets a new message. Background backups and Claude Code closing no longer bring it back as Done.
- Every card says what its session last said, including sessions backed up before anyone kept that, and they sort by their last message instead of their last backup. anyhost reads only the start and end of each transcript to catch up, once.
- A Codex session whose rollout Codex already compressed goes up to R2 with that rollout, and lists its folder, prompt and last reply.
- A session the Claude app opened with a hidden note before your first message is named by your own words.
- Closing a session's tab is instant: the tab leaves, the next one shows and the card archives in the same click, while Claude Code stops in the background. The toast and Cmd-Shift-T reopen it, with its name on the tab.
- A message from another agent never moves a session you run in tmux or a plain terminal. It says where the session runs and leaves it there.
- A session never runs twice on one machine. Opening or waking a session that Claude Code already runs in another terminal here, as in tmux, starts no second Claude Code, even when anyhost restarts or its answer is lost while it waits for that copy's turn to end. The tab says which process runs it, and a key closes the tab or puts it back to sleep.
- When Herdr shows a session of another project by itself, as at a notification click, the sidebar's project follows it.
- A session opens at its pane's size, so Claude Code never draws a frame at the wrong size first, and the sleeping screen never draws over it.
- A Codex session no longer offers Sleep, which only Claude Code sessions do.
- A session carries the name Claude Code gives it everywhere: its /rename, its generated title, or the agent it runs as, such as `cto`, instead of its first message.
- A session no longer fails to open with `setRawMode failed with errno: 5` when anyhost reads your login shell's environment as it starts.
- A working Claude Code session reads as working from Claude Code itself, so a card no longer flips state between two sources.
- A session idle in another terminal says it moves here, instead of claiming it works there.
- A session running in a tab always has its row, even one archived before.
- Sessions on the Working, Snoozed and Settled shelves look like every other session.
- The Board opens from the palette as a view of your workspace, and no longer sits as a button in the sidebar. Its stage headers and Add stage look like the rest of the sidebar.
- A session whose backup R2 already holds, such as one you imported, backs up from the end of that backup the first time a machine captures it, whether or not a machine holds it. Its new lines restore at once, instead of hiding behind the old backup until a full upload 20 minutes later. A machine that meets another machine's write as it starts a session's backup goes on after it, instead of stopping that session's backup.

## [0.8.5] - 2026-11-13

### Fixed
- A machine whose database says it is up to date but lacks a column backs up again. anyhost now adds every column its database lacks as it starts, so `anyhost doctor`'s `backup: SQLiteError: no such column: replaced` goes away by itself.

## [0.8.4] - 2026-11-13

### Added
- anyhost keeps each mod's data folder in R2 as it keeps your sessions, so a dead machine no longer takes a mod's data with it, such as totalrecall's chat or the inbox's items. It uploads only what each file gained, and leaves out the files cmod says the mod rebuilds by itself, such as totalrecall's indexes. This needs a cmod that answers `cmod data`, and until then anyhost keeps no data folder.
- `anyhost resume --data <mod> --from <machine>` places that machine's copy of a mod's data folder into this machine's, which must hold no file. This machine keeps that folder as its own from then on.

### Fixed
- An older anyhost that starts on a machine by accident can no longer change that machine's sessions in R2. Your relay remembers the newest anyhost each machine connected with and refuses an older one, which exits, and `anyhost doctor` names both versions. Run `cmod update anyhost` to fix it, or join the machine again with `anyhost join` to run an older anyhost on purpose. anyhost updates your relay by itself for this.

## [0.8.3] - 2026-11-13

### Fixed
- Your sessions take far less space in R2. A copy of a file or of your uncommitted code that a newer copy replaced is dropped once it is a week old, so a long session no longer keeps every old copy. A session restored afterwards has the same files and code. anyhost updates your relay by itself for this.
- An update of anyhost no longer uploads every active session whole again. anyhost now updates its database in place.
- A slow request no longer fails after 10 seconds with ECONNRESET. anyhost's program now waits as long as the answer takes.
- A restart of anyhost's program no longer opens the Connect your machines step, nor shows an error at your next prompt. Both wait for the program to answer again.
- A session a screen shows is never stopped while anyhost still reads whether it is shown.

## [0.8.2] - 2026-11-13

### Fixed
- A move that fails no longer closes and reopens the session. The move now pauses the session's Claude Code instead of ending it, and ends it only once the other machine runs the session. When the move fails or you press Keep it here, the same Claude Code goes on, with its screen and anything typed meanwhile.
- Archiving several sessions in the Herdr pane no longer shows them back for a moment. Archive, Restore, Delete and Mark unread take effect at once and stay, and a failed one puts the card back and says why.
- An archived session whose terminal is still open stays archived.
- Sessions T3 Code settled or archived are archived in anyhost too, on every machine.
- A T3 Code session that is not running no longer says it is working in T3 Code.
- An agent that stops at a permission prompt always tells the agent that started it, even when its machine missed the change, within a minute at most.

## [0.8.1] - 2026-11-12

### Fixed
- A move no longer drops the note a finished background command sends the session, nor a prompt typed while the move uploads. Both run, and the move waits for their turn before it stops the session.

## [0.8.0] - 2026-11-12

### Fixed
- A move never runs a session on two machines at once. The machine a session leaves now stops its copy before the other machine starts one, once the turn has ended, so a prompt typed during the move can no longer run on the old machine and be lost. A move that fails opens the session here again.
- A click on a session another connected machine runs never takes it from that machine, even when the sidebar's list is a few seconds old. The open answers that the session opens there.
- A turn a sleeping laptop took after another machine took the session is kept, not lost. When that laptop next opens the session, the turn becomes a session of its own, titled "Conflicted copy of …", listed beside the original.
- A frame a relay restart let through after a takeover no longer stops the new machine from backing up the session.
- A session started on another machine never starts twice, even when that machine's anyhost restarts while it answers.
- The warning that another machine may take one more prompt shows once, not each time anyhost checks the session.

### Faster
- The sidebar's refresh every 30 seconds downloads the session lists and the shared list only when they changed, instead of every time.
- Sealing a quiet session no longer downloads what this machine just uploaded.

## [0.7.3] - 2026-11-12

### New
- Agents replace Claude Code's own subagents. `delete_agent` deletes an agent wherever it is held. `read_agent` with `messages` reads an agent's last messages, so an agent reads a child's answer as its last message, whether it still runs or not. `list_agents` shows who started each agent and on which machine, and `children_of: "me"` lists an agent's own children. A child's first message names its parent and that machine, so it reports back when it is done or stuck. A child that waits at a permission prompt tells its parent which keys answer it.
- `anyhost tell <session> --messages <count>` prints a session's last messages, and `anyhost delete` deletes a session wherever it is held.

### Fixed
- Clicking a session that runs in tmux, Herdr's terminal app or a plain terminal, on any machine, never moves it by itself. It shows Move it here, and the move waits until the session's turn, its background commands and its permission prompts have ended, then stops that copy and resumes the session in the Herdr app. The original always closes, so the session never runs twice.
- Two clicks or messages at once no longer open two terminals of one session.
- A move that waits longer than the Herdr app's 10-minute limit for a command no longer fails with an error. The screen shows "Moves here once its turn ends" until it arrives.

## [0.7.2] - 2026-11-12

### Fixed
- No session runs twice anymore. A message or a click on a session whose live Claude Code ran outside its anyhost terminal, as in tmux beside an older anyhost's sleeping copy, typed into that sleeping copy and started a second one. anyhost now uses a session's terminal only while every live Claude Code of the session is its own, and otherwise stops every copy once its turn ends and continues the session in one new terminal.
- The errors on every prompt, and the Archive button that did nothing, are gone. anyhost's background program spent all of its time starting git for code backups and re-reading every session's record, so it answered seconds late or not at all. It now reads a session's code at most once a minute and lists folders off its main thread, and `/status` answers in 35 ms at the 99th percentile on a Mac with 61 live sessions.
- Archive, the session list and the machine list wait out a reconnect to the relay instead of failing with "anyhost connects to the relay at …".
- Clicking a session that runs in another terminal shows "This session is working in another terminal" with Move it here, as a T3 Code session does, and moves nothing by itself.
- The sidebar draws every session with one card, with t3code's colored status: Working, Pending Approval and Completed. Working sessions stay in the list, and only background runs fold away.

## [0.7.1] - 2026-11-12

### Fixed
- No update can drop a session from your history again. An older anyhost that opened this machine's database dropped what it knew of its sessions, and the next index it uploaded listed 5 of them. Each machine's index now keeps every session it ever listed. At each start, anyhost lists again every session that has a backup in R2 and a transcript on this machine. An older anyhost now refuses a newer database whole instead of emptying it.
- Every session this Mac lost from the list on 2026-11-12 is listed again: 254 came back from their transcripts and backups at the first start.
- Resuming a session in your home folder no longer asks whether you trust the folder. anyhost passes Claude Code the trust you gave the session, as Claude Code does for a copy it relaunches, and sessions in the home folder now stop after 8 idle hours like any other.
- A failed refresh of the session list keeps the list it last read and shows one toast, instead of printing the error in the sidebar.

## [0.7.0] - 2026-11-11

### Fixed
- Backups no longer stop for the day on Cloudflare's free plan. Every refresh of the session list read where every session lives from the relay, 2.8 million rows an hour, until Cloudflare refused the relay at 16:49 UTC. Each machine now learns of each change once, as the relay sends it, and lists from its own copy.
- Codex compressing its old transcripts no longer adds thousands of empty sessions: a session starts once a transcript of it exists, and a compressed `.jsonl.zst` is still its transcript, so a Codex session keeps its history after 7 idle days.
- Sessions that ran in two folders show again, with their first prompt and folder, in Sessions or Archived.
- A used-up free plan shows as one line, saying uploads wait on disk until 00:00 UTC, instead of one error per session.

### Added
- **Archived sessions** in place of the Settled shelf: a dated list of every archived session, with Background and Deleted below it. Archive, Restore and Delete work from a card's hover and its right-click menu, and Claude's `archive_agent` and `anyhost archive` do the same.
- A session shows **Done** once its turn ends after you last looked at it, on every machine, and **Mark unread** brings that back, as t3code does.
- The right-click menu follows t3code's: Pin and Move to, Mark unread and Copy, then Archive, Restore and Delete.
- Clicking a session shows its screen at once, and its terminal takes its place as soon as it draws. A session T3 Code runs shows Open in T3 Code and Move it here instead of a terminal.
- A **Projects** tab groups the active sessions of every machine by repository.

### Changed
- An idle session stops its Claude Code after 8 hours with nobody looking, and the next open or message resumes it.
- Connect your machines opens Cloudflare's R2 page with a button, which works over ssh too, and anyhost needs cmod 6.

## [0.6.0] - 2026-11-11

### Added
- Clicking any session in the Herdr app opens it, wherever it is: one you run in tmux comes into the Herdr app once its turn ends, one whose folder is gone comes back in a folder that exists, and one on another machine opens there.
- Sessions an agent started fold into that agent's card as "3 subagents", and open with a click.
- The sidebar has a Sessions tab and a Spaces tab, each the full height, and the Herdr app remembers which one you looked at.
- `anyhost open <session>` and Claude's `open_agent` run a session on this machine in the Herdr app and say which terminal, in place of `take_agent`.

### Fixed
- A session on your screen never sleeps, in every pane of a split, and one comes awake the moment it shows.
- A session that wakes draws on a clean screen, instead of over what the old one left.
- A session working in your home folder never sleeps, as Claude Code asks you to trust that folder again at every start.
- A session nobody typed in no longer shows in any list.
- Project icons are t3code's two-letter tiles.

## [0.5.1] - 2026-11-10

### Fixed
- A session that comes back to a machine continues in the folder it ran in there, instead of a new worktree beside another checkout of its repository.
- A new session's first message waits for Claude Code's screen to settle, instead of failing the start when Claude Code was still drawing.
- A session moved to a Mac never waits on macOS's privacy prompt for Desktop, Documents or Downloads, which held the move for good on a Mac with nobody at its screen.
- A session that ran on one machine in two folders, as a checkout and later a worktree beside it, moves and resumes everywhere, instead of failing its restore with `past its 0 bytes`, and the machine keeps no old copy that could go up over its history.
- A machine reaches your other machines in the Herdr app even when their names have capitals, which herdr-core refused.
- A move that fails after the other machine took the session comes back to the machine it left, even when that machine's anyhost restarted during the move, instead of staying held where nothing runs it.
- A public GitHub repository clones and fetches over https with none of your git config, so a machine whose config sends GitHub to ssh through an agent that asks at its screen, such as 1Password, never waits on it.

## [0.5.0] - 2026-11-10

### Added
- **Add a machine** installs anyhost on another machine over ssh and joins it, with no command to paste: pick one of your Tailscale network in `/machines` or the Herdr pane, type how ssh reaches it, or ask Claude. It installs herdr-core and cmod there too, and every machine's herdr-core reaches the others, so the Herdr app on any machine shows them all.
- **The Herdr pane takes the place of the Agents list**, after t3code's sidebar: search, the sessions that need you first, a Working shelf, and a Settled shelf. **Settle** puts a session away on every machine, and one idle for 7 days settles by itself, which you change or turn off from the shelf's clock. The pen starts a session in a project you pick, on this machine or the machine you picked last.
- A restart of your machine keeps your sessions where they were: each comes back resting in its own space and tab, and wakes as you open it.

### Changed
- A session opens in the space of its project in the Herdr app, beside its project's other tabs, instead of a tab of whatever space you were in.
- A session that wakes keeps its model and effort and its whole cached conversation, and never sends its first message again.
- A session with no message yet stays off every list, so opening one never starts an empty session.
- A session that began with a slash command is named after the command instead of its id.
- A new session in a folder Claude Code doesn't trust yet waits in its terminal for your answer, and takes its first message once you trust the folder, instead of failing after a minute.
- A machine with no GitHub key clones a session's GitHub repository over https, so a public repository needs nothing and a private one the machine's git login.

### Fixed
- Claude Code draws at the size of its window after a resize, instead of the size before it.
- A session working in `/tmp` moves and backs up without reading all of `/tmp` as its code.

## [0.4.0] - 2026-11-10

### Added
- Every session anyhost moves or starts runs in a terminal of herdr-core, so the Herdr app on any of your machines and Herdr mobile show it and type into it.
- **The anyhost pane of the Herdr app** is an inbox of every agent on every machine: the ones that came back to you on top, each with its project, title, machine and what it does now (Working, Needs you, Done), then shelves for the working and older agents and your machines. Clicking an agent shows its terminal, or resumes it here or on the machine that holds it, **Move** sends it to another machine, **+** copies the command that joins a new machine, and the pen starts a new agent here. anyhost installs the pane into the Herdr app at each start.
- Claude manages your agents from any session: it lists every machine and agent with what each does now, starts an agent on any machine with its first message, messages an agent or reads its screen wherever it runs, answers its permission prompt, moves it, takes it onto this machine when its own machine is offline, and adds or removes a machine. A session you make your CTO or project manager starts and steers the others, and a worker's message back names it, so the CTO hears when it is done or stuck. `anyhost tell <session> [text]` types into a session from a terminal, and `anyhost new` takes a first message and starts on this machine too.
- A Claude Code session idle for 15 minutes ends its process and keeps its screen, and opening it in the Herdr app or Herdr mobile, your next key, or a message resumes the same conversation, so it is ready before you type, does the work, and rests again. Nothing shows the rest: a resting session reads as idle everywhere. A session running a background command stays up until the command ends, and a `/loop` that runs at least every 15 minutes keeps its session awake. Sessions anyhost opens, and every Claude Code the Herdr app starts, sleep this way, so many open sessions no longer keep a laptop busy.

### Changed
- A moved session keeps the Claude Code command and flags it ran with, instead of starting as a plain background job.
- A session's copy that ignores its stop ends 10 seconds later, so a move reaches the other machine instead of waiting a minute and failing.
- `anyhost doctor` checks that herdr-core is installed, as no session moves to or starts on a machine without it.
- `anyhost resume` of a session this machine holds opens it from its own files, which are as new as your history or newer, instead of restoring over them, and refuses a session that already runs here.
- `anyhost list` and `anyhost machines` answer through the running anyhost, so the Herdr pane's refresh no longer opens a connection to your relay each minute.

### Removed
- `anyhost attach`, its streams through the relay and its direct connections over Tailscale and the local network. The Herdr app shows every session instead, so `anyhost doctor` no longer checks your terminal app's Local Network access.

## [0.3.0] - 2026-11-08

### Added
- **Connect your machines**, one step on the mod's install page while the machine is not joined: **Connect Cloudflare** sets your relay up in your own Cloudflare account with your Cloudflare login and joins the machine, and on every other machine you paste the command or link **Add a machine** gives. An account your Cloudflare login reaches where you may not read Workers, such as a client's, is left out, and the step says so. `anyhost connect` and `anyhost join <link>` do the same from a terminal.
- **`/machines`** lists every machine joined to your relay, connected or when it was last seen, gives the install command with a fresh invite and a **Copy** button, and removes another machine. `anyhost machines`, `anyhost machines --invite` and `anyhost machines --remove <machine>` do the same from a terminal.
- The option **Join with** (`join`): `cmod install heyJordanParker/anyhost --option 'join=<link>'` joins the machine as anyhost starts, then empties the option, so the next machine needs nothing but the pasted command.
- A relay older than this anyhost is updated with the machine's Cloudflare login. Without one, a relay that answers an older protocol shows Connect your machines again, and a relay that is only an older version keeps taking the machine's uploads, with the failed update and its fix, `anyhost connect`, in `anyhost doctor`.
- **`anyhost attach <session>`** shows a session that runs in Claude Code's background on another machine and types into it, through your relay, and straight from that machine, encrypted, whenever the two reach each other over Tailscale or your local network. It moves between the two ways by itself with no keystroke lost. When the machine's own view of the session is killed, as by running out of memory, every viewer gets it back within seconds, and a viewer hears that the session stopped only once it did. On Linux, when the Claude Code background service anyhost started on the machine is stopped, every viewer of its sessions hears they stopped. `anyhost doctor` says when macOS keeps your terminal app off the local network.
- **`/move <machine>`** and **`anyhost move <session> <machine>`** move a running session to another machine, which runs it in Claude Code's background, and a herdr pane shows it there with no command typed. Moving it back is the same command. A machine that is offline or cannot take the session leaves it running where it was, with a toast that says why, and **Keep it here** keeps it while the move waits. A folder Claude Code trusts here is trusted there too.
- **`anyhost new <machine> <folder>`** starts a session on another machine in the same repository and shows it here.

### Changed
- anyhost keeps your sessions through a relay in your own Cloudflare account, a Worker and a Durable Object bound to your R2 bucket, instead of an R2 API token in the AWS profile `r2`. No machine holds an R2 key any more, and anyhost no longer reads `~/.aws`. Each machine joins the relay once and keeps one connection to it, which carries every upload, and an upload over 1 MiB goes beside it straight into the bucket.
- A machine that takes a session over tells the machine that held it through the relay, instead of over `ssh`, so the old machine refuses its very next prompt even when the two machines cannot reach each other. A machine that was not connected hears it the moment it connects again, before it uploads anything. `anyhost released` is gone.
- A drop of the connection or a relay that cannot be reached loses no line: the program keeps every change, connects again at once, then less often up to once a minute, and the first upload after that carries everything. An upload the relay took before the connection dropped is never stored twice.
- `anyhost doctor` checks that the machine joined your relay and that the relay answers this anyhost's protocol, instead of the AWS profile and the bucket.
- **R2 bucket** leaves `/config`: the relay names its bucket. Your sessions stay in the bucket you named there. Connect Cloudflare binds your new relay to the bucket that holds this machine's history: of every bucket, `anyhost` too, the one where anyhost 0.2 last wrote this machine's record, else the one where it last wrote any machine's record, else `anyhost`. The step says which bucket and why, and names every other bucket that holds 0.2's records, whose sessions stay where they are. The relay takes your machines and which machine holds each session from its bucket.
- A renamed machine connects under its new name at once, instead of waiting 10 minutes for the old name to go quiet.
- `anyhost list` names the machine that holds every session, also one no other machine resumed.
- A removed machine's sessions stay listed and resumable, and a machine's Claude Code, temp and Codex folders follow it at each connect, so a session moves right after `CLAUDE_CONFIG_DIR` changed.

### Fixed
- anyhost costs close to nothing while your sessions sit idle. It reads your options only after Claude Code's settings change, instead of running `claude plugin list` every minute, and reads its relay login again only after a join. Each minute it checks only the sessions that wrote in the last 10 minutes for a change it missed, and every session at its start and once an hour, so a write it never heard about still uploads.
- A session whose uploads R2 lost part of uploads its files whole again from there, once, instead of reading its uploads every minute. A move does the same first, so the other machine restores every line, and keeps the session running here when it can't. When the machine no longer has the session's transcript, `anyhost doctor` says what a restore lacks and how to bring it back.
- A prompt waits at most 1.5 seconds on anyhost's check of which machine holds the session, and goes on with the last answer when the program is slow, instead of up to 10 seconds and an error toast. Sealing a quiet session no longer stops the program from answering while it compresses.
- A session moved back to a machine that ran it before starts there in seconds, as anyhost no longer copies one machine's record of a Claude Code background job to another.
- A removed machine, or one whose token the relay no longer knows, forgets its relay login, so `anyhost doctor` says only that it is not joined instead of also saying it is joined, and it joins again like a new machine.
- A session you worked in outside a repository and outside your home folder, such as a scratch folder under Claude Code's temp folder, resumes on another machine in that machine's matching folder, instead of in the first machine's own path, made anew there. A path macOS names with or without `/private`, such as `/private/tmp/notes` and `/tmp/notes`, now moves to the other machine's folders in both forms, for the home folder, Claude Code's and Codex's folders and the session's folder alike.

## [0.2.2] - 2026-11-05

### Fixed
- A session with a large file that compresses poorly, such as a big saved tool output, uploads on a slow connection, instead of failing at 2 minutes on every try and never reaching R2. Each upload now gets 2 minutes plus as long as its size takes at 100 KB/s, and an upload the network dropped still fails and tries again.

## [0.2.1] - 2026-11-05

### Changed
- **Upload every** defaults to 5 seconds instead of `0`: each session uploads at most once every 5 seconds, with everything it wrote, so a line reaches R2 within about 5 seconds. On a Mac that runs Claude Code all day, uploading every write took 1,258,076 uploads in 30 days, past R2's free 1,000,000 write requests a month, and 5 seconds takes 411,952. Set **Upload every** to `0` in `/config` to upload every write again.

## [0.2.0] - 2026-11-05

### Changed
- The `anyhost` program runs as a service of the machine, a launchd agent on macOS or a systemd user service on Linux, so it captures from each login on, also sessions you work in with no Claude Code open, such as Codex's. The first Claude Code session after the update makes the service.
- **R2 bucket** in `/config` names the bucket anyhost keeps sessions in, instead of `ANYHOST_BUCKET`, which anyhost no longer reads. Set it before the update when you used `ANYHOST_BUCKET`. A new bucket restarts the program within a minute, and each session uploads from its first byte there once it changes again.
- anyhost keeps each session's whole state, not only its transcript: subagents, saved tool output, the plan, the task list, `/rewind`'s checkpoints, background command output, the session's prompt history and pasted text, its environment, and the agent view's entry. A Codex session keeps its thread's entry and name too. `anyhost resume` puts every file back, so the session continues on another machine as it was.
- Each write reaches R2 about a second after it happens, instead of within 30 seconds, also while the session's repository commits. An upload that fails tries again by itself after 1 second, then less often, up to once a minute.
- A new session is listed on every machine about a second after its first write, instead of within a minute.
- A session is one journal shared by every machine, compressed with zstd, and checked file by file when it is restored.
- When two machines write a session at once, the second stops uploading it and logs that its lines are a fork, instead of mixing both.
- `anyhost list` shows how each session started: `cli` for an interactive session, `sdk-cli` for `claude -p`.
- A transcript rewritten before its end uploads whole, instead of stopping with an error.
- `anyhost resume` clones a repository this machine lacks beside the checkouts it already has, or into the **Checkouts folder** you set in `/config`, instead of into `~/Developer`.
- A working folder's code catches up in R2 2 to 3 times as fast, 4 pieces at a time, and each line still reaches R2 in about a second meanwhile.

### Fixed
- anyhost finds Claude Code's sessions in `CLAUDE_CONFIG_DIR` when you set it, as Claude Code does, instead of only in `~/.claude`, and `anyhost resume` puts them in the Claude Code folder of the machine it runs on.
- A file the session deleted, such as a plan `/rewind` took back or a task Claude Code removed, stays gone after `anyhost resume`, also on a machine that still had it.
- A Codex session resumed on a machine Codex never ran on keeps its name in `codex resume`'s list, instead of taking a new one after its next turn.
- A session whose working folder is missing on a machine still uploads its files there, and the program's log says once that it keeps no code of that folder.
- A long session no longer stalls every upload on its machine for 10 seconds each minute once it goes quiet: anyhost reads its uploads 16 at a time to seal them, not all at once.
- The first prompt on a machine after another machine took its session over is refused every time. It went through when R2 took more than 5 seconds to say which machine holds the session. `anyhost resume --take` now tells the machine that held the session over ssh, and each prompt checks this machine's own record, with no wait on R2. A machine ssh cannot reach learns it when its program next starts or uploads the session, and the session resumed here shows a toast that names that machine.
- A check of who holds the session that fails lets the prompt through and shows a toast that says why.

### Added
- **Upload every** in `/config` sets the seconds between a session's uploads. `0`, the default, uploads every write.
- `anyhost resume` continues a Codex session too, with `codex resume`.
- A session keeps its working folder's code in R2, and `anyhost resume` puts it back before it opens the session.

## [0.1.1] - 2026-11-03

### Changed
- A renamed machine keeps anyhost running. It waits until its old name has been quiet for 10 minutes, then takes the new name by itself, with no Retry. `anyhost doctor` says until when it waits. A machine cloned from one that still runs anyhost captures nothing and shows the fix once a session.
- A session id Claude Code wrote into two project folders keeps both files in R2, and `anyhost resume` puts each back in its own folder.
- `anyhost doctor` shows only the problems that still hold.
- A dropped network connection no longer stops uploads until a restart: each request to R2 gives up after 2 minutes, and the next pass tries again.
- anyhost uploads a transcript once it grows while anyhost runs, from its first byte. It no longer uploads every old transcript at its first start.

## [0.1.0] - 2026-11-03

### Added
- Every Claude Code and Codex session on a machine is kept in Cloudflare R2, byte for byte, within 30 seconds of each new line. One `anyhost` program per machine reads only the bytes a transcript gained.
- `anyhost list` lists every session of every machine: its title, first prompt, machine, repository, working folder, last activity and the machine that holds it. `--json` prints the same as JSON.
- `anyhost resume <session>` continues a Claude Code session on this machine. It finds the session's repository by its git remote, or clones it into `~/Developer`, and opens `claude --resume` there, in a herdr pane when a herdr server runs.
- A session another machine resumed refuses prompts with `This session continues on <machine>.` `anyhost resume <session> --take` takes it back.
- `anyhost doctor` checks the AWS profile `r2`, the bucket, this machine's registration and the program, and prints the fix for each problem.
- A machine cloned from another, which keeps its machine id, refuses to run with the fix while the original runs. A renamed machine takes its new name once the old name has been quiet for 10 minutes.
- The first start uploads every transcript the machine already has, behind the sessions you work in.
