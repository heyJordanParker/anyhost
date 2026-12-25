# How a session moves, and what its computer does when the network returns

[design.md](design.md) says who writes what. This file holds the steps.

## A move

- **The holder is on:** crew server asks for it. The new node copies the conversation while the session runs. At the turn's end the old node takes no more messages, and sends the rest, the record, and the waiting messages. Once the new node has stored them, the old one writes the new place with `move` + 1 as its last write, and ends its process. The new node starts the session. A failure before that write changes nothing, and the session was never closed.
- **The holder is off:** it has not answered for 2 minutes, and somebody asks for the session. crew server writes the place with `move` + 1, and the new node restores the session from the backup. crew server never starts a takeover by itself.
- **The old computer returns:** its node sees the higher count, ends its copy, and passes on waiting messages. Turns only that copy has become a conflicted copy, as today.

## The network returns to a computer

The node pauses each session that is in a turn, with its commands, and asks crew server who holds it. It ends those it lost. The others go on, also when no answer came within 1 s. A paused `claude -p` went on by itself after 330 s, and after 120 s without a network. After a connection that died without a word, it still waited a minute after the network was back. A session with a screen, and one with a running command, are not tried yet.

## The code of a session

- The new node stores the session's unpushed commits, and on top one commit with the uncommitted files, as the git ref `refs/crew/<session>`. A folder that exists there keeps every file, its branch, and its index.
- The agent's next turn opens with the ref, the number of commits and files in it, and each file that stayed behind. The line tells it to bring in its own commits and edits, on the branch the folder is on, and to leave those of other sessions in the ref.
- A repository the computer lacks is cloned, and gets the code whole.
- Tried with Opus, eight runs: no agent took another session's file. Told to bring its own edits in, all five did, also where both folders had changed the same line, and each named that line to the person. Before the line named the folder's branch, three of five left the folder on a new one. With it, three of three stayed on `main`.

## The backup

restic runs every 5 minutes on each computer, over the sessions that had a turn since the last run. It keeps the newest code of the checkouts that a session used in the last 7 days, without new files over 1 MB: 86 MB on the MacBook. Each run replaces it, so no code history is kept.

Measured on the MacBook at a load of 150 to 235: 3.3 GB of conversations change in 5 minutes and take about 13 s of processor time, by a part of 0.6 GB. Their 22 checkouts take 17.8 s. Together that is under 1% of its 12 cores. The upload is not measured.
