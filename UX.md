# UX

cmod-herdr-ui and cmod-web-ui draw the session list, and their own UX.md files hold it.

# Connect your machines, the step cmod's installer shows

## Open the step on a machine that joined nothing
Sees: what anyhost keeps and where, Connect Cloudflare for the first machine, and how every other machine joins, with a field for an invite.
Goes to: stays

## Press Connect Cloudflare
Sees: each step as it runs, then that this machine is joined. On a failure, why, and Connect Cloudflare again.
Goes to: Cloudflare's login page when the machine has no login, then back

## Pick the Cloudflare account
Sees: one button for each account the login reaches, only when it reaches several.
Goes to: stays

## Turn R2 on
Sees: a button that opens Cloudflare's R2 page, and Next, only when the account has R2 off.
Goes to: Cloudflare's R2 page, then back

## Paste an invite
Sees: the address of the relay the machine joined, or why the invite joined none.
Goes to: stays

## Install anyhost with an invite in the command
Sees: that the machine joins, then the step is done. On a failure, why, and where to add the machine again.
Goes to: stays

# /machines in Claude Code

## Type /machines
Sees: every machine with its system, and connected or when it was last seen. This machine is bold and marked. The same command closes the view.
Goes to: the Machines view

## Press Add a machine
Sees: a button for each machine of their Tailscale network not joined yet, the ones that are off in grey, and a field for how SSH reaches any other.
Goes to: stays

## Pick or type the machine to add
Sees: that anyhost installs there and joins it, for the few minutes it takes. Then the machine in the list, or why it was not added.
Goes to: stays

## Press Remove beside a machine
Sees: what the removal stops and what it keeps, with Remove and Cancel under that machine.
Goes to: stays

## Confirm the removal
Sees: the machine gone from the list. Its sessions stay in the session list.
Goes to: stays

# A session in Claude Code

## Type /move and a machine
Sees: a toast that says which machine the session moves to and what it waits for, with Keep it here. Without a machine, how to name one.
Goes to: stays

## Press Keep it here
Sees: the toast says the session stays. It works until the other machine runs the session.
Goes to: stays

## Wait for the move to end
Sees: a toast that says which machine runs the session now, or why the move failed. It stays until the person closes it. A failed move leaves the session running here.
Goes to: the session's terminal on the other machine, which the Herdr app opens

## Look at a session that another machine took over
Sees: once its turn ends, the last line of its terminal names the machine that runs it now. A turn typed here before that is kept as a session titled "<title> (conflicted copy from <machine>)", and the line names it.
Goes to: stays

## Work on a machine that backs nothing up
Sees: a toast that says why, and how to fix it. It stays until the person closes it.
Goes to: stays

## Quit a session
Sees: the session leaves the session list and stands in Archived.
Goes to: stays

## Ask Claude about agents or machines
Sees: Claude lists, starts, messages, reads, answers, shows, moves, forks, sleeps, restarts, archives, settles, snoozes, or deletes an agent on any machine, and adds or removes a machine, then says what it did.
Goes to: stays, or the agent's terminal when they ask to see it

# anyhost's options in Settings

## Set Upload every
Sees: the seconds between two backups, 60 at first. 0 backs up each write.
Goes to: stays

## Set Checkouts folder
Sees: the folder a missing repository is cloned into. Empty means the folder their checkouts share.
Goes to: stays

## Set Join with
Sees: a field for an invite, which empties once anyhost used it.
Goes to: stays

# The anyhost command

## Run anyhost list
Sees: one row for each session of every machine, the newest first, with its machine, last activity, repository, folder, title, and first prompt.
Goes to: stays

## Run anyhost resume and a session
Sees: the session continues in this terminal, with its files and code. When another machine took it over, which one, and the command that takes it back.
Goes to: the session

## Run anyhost open and a session
Sees: the machine and the terminal that run the session now.
Goes to: stays

## Run anyhost show and a session
Sees: the session in the Herdr app, focused, as a peek, in a tab, or beside or below the pane in use. With hide, its pane goes and the session runs on.
Goes to: the Herdr app

## Run anyhost new with a machine and a folder
Sees: the machine that started the session, and its id.
Goes to: stays

## Run anyhost tell and a session
Sees: the session's screen after their message or key, or its last messages.
Goes to: stays

## Run anyhost move with a session and a machine
Sees: each step of the move as it happens, then that it moved, or why not. Ctrl-C leaves the command, and the move goes on.
Goes to: stays

## Run anyhost sleep or restart and a session
Sees: that it happens once the session's turn ends.
Goes to: stays

## Run anyhost fork and a session
Sees: the id of the new session and the machine that holds it. With --open, the terminal that runs it.
Goes to: stays

## Run anyhost pin, archive, settle, snooze, visit, organize, or project-name
Sees: nothing in the terminal, and the change in the session list of every machine. --undo takes a pin, an archive, a settle, a snooze, or a project's name back.
Goes to: stays

## Run anyhost delete and a session
Sees: that Deleted lists it, and that opening it brings it back.
Goes to: stays

## Run anyhost purges
Sees: the subagents whose histories are deleted next, and the machine that deletes each.
Goes to: stays

## Run anyhost machines
Sees: every machine with its system, and connected or when it was last seen. --add follows a machine until it joined, --invite prints a command to paste on the machine, and --remove says the sessions stay.
Goes to: stays

## Run anyhost connect or join
Sees: the same steps as the installer, in the terminal.
Goes to: stays

## Run anyhost doctor
Sees: one line for each part, with a check when it works. A part that does not says what is wrong and what fixes it.
Goes to: stays

## Run anyhost resume --data with a mod and a machine
Sees: how many of the mod's files were placed, and where.
Goes to: stays
