# WHY

The relay is the one hub all of a person's machines share, in their own Cloudflare account. It also hosts cmod's Board, so every session on every machine reads and writes one Board.

# Facts

- The Pool serves Vercel Board's HTTP protocol at `BOARD_PATH` with Board's own `local()` engine on the Pool's SQLite. `build.ts` swaps `node:sqlite` and `node:fs/promises` for `sqlite.ts` and `files.ts`, and `bindSqlite` also answers `process.getBuiltinModule('node:sqlite')`.
- Durable Object SQL refuses `BEGIN`, `COMMIT` and `ROLLBACK`, and keeps a turn's writes when it throws. So `sqlite.ts` tracks Board's transactions, and a rollback after a write restarts the Pool with `ctx.abort`.
- A pending timer keeps a Durable Object billed for its duration. So a Board timer longer than `BOARD_TIMER_MS` waits on the Pool's alarm (`holdLongTimers` in `board.ts`).
- Board's `wake` watcher wakes the session a thread's `wake` label names. The Pool sends `wake` to the machine that holds the session, keeps it in `wakes` while that machine is offline, and the program sends it to cmod as a note.
- A reply's event carries no labels of its thread, so the watcher reads the thread's root.
- Board refuses a profile that starts with a digit, so a session's profile is never its bare id. The watcher skips a post whose profile's last `/` part is the woken session.
- `/v1/usage` answers the calls, rows read and rows written of each kind of request, per day, from the Pool's `usage` table.
- `relay.test.ts` runs Board's conformance suite against the Pool. Its 5 skips need a Vercel team.
