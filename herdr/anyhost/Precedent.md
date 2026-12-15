# Precedent

The sidebar copies T3 Code's sidebar system: https://github.com/pingdotgg/t3code (nightly v0.1.17-nightly.20261213.6158), its shell stream (`apps/server/src/orchestration-v2/ShellStream.ts`, `LiveStreamBudget.ts`) and its client shell (`packages/client-runtime/src/state/shellReducer.ts`, `olderSettledThreads.ts`).

- Shell snapshot -> `shellOf` in `cli/src/shell.ts`: open sessions, the 25 newest settled, live subagents with every session above them, and older settled counted per repo.
- Shell stream -> `serveShell`: a snapshot, then patches of the rows the pane holds; the next patch waits for the pane's `ready`, so each row arrives as its latest.
- Older settled pages -> `older`, 25 at a time from the shelf's "Show more".
- Thread family -> `family`, a session's children from its "Show N more".
- Server search -> `search`, merged into the pane's rows.
- Row identity -> `apply` keeps each unchanged row's object, so its card is reused.
- Deviation: each connect gets a snapshot, with no resume cursor <- the socket is local.
- Deviation: deleted sessions stay in the shell <- the Deleted shelf.
- Deviation: commands run through the `anyhost` command and `anyhost.outbox` <- Undo Send and the agent tools share one command path.
- Deviation: live terminal status merges into cards in the pane <- Herdr's terminals know it first.
- Deviation: each row previews the agent's latest reply or question, never a tool it ran, as a chat list previews the last message, and follows the transcript as it is written (`followSummary`) <- you see what needs you without opening it.
