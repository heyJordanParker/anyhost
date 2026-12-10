# WHY

The relay is the one hub all of a person's machines share, in their own Cloudflare account. It also hosts cmod's Board, so every session on every machine reads and writes one Board.

# Facts

- A change to the Worker or the Pool raises `RELAY_VERSION` in `protocol.ts`, because a machine redeploys the relay only when the relay it reaches is older (`needsUpload` in `connect.ts`).
- The Pool serves Vercel Board's HTTP protocol at `BOARD_PATH` with Board's own `local()` engine on the Pool's SQLite. `build.ts` swaps `node:sqlite` and `node:fs/promises` for `sqlite.ts` and `files.ts`, and `bindSqlite` also answers `process.getBuiltinModule('node:sqlite')`.
- Durable Object SQL refuses `BEGIN`, `COMMIT` and `ROLLBACK`, and keeps a turn's writes when it throws. So `sqlite.ts` tracks Board's transactions, and a rollback after a write restarts the Pool with `ctx.abort`.
- A pending timer keeps a Durable Object billed for its duration. So a Board timer longer than `BOARD_TIMER_MS` waits on the Pool's alarm (`holdLongTimers` in `board.ts`).
- Board's `wake` watcher wakes the session a thread's `wake` label names. The Pool sends `wake` to the machine that holds the session, keeps it in `wakes` while that machine is offline, and the program sends it to cmod as a note.
- A reply's event carries no labels of its thread, so the watcher reads the thread's root.
- Every cmod session acts on the Board as the profile `session-<session id>`, because Board refuses a profile that starts with a digit. The watcher skips a post by the woken session itself.
- The Board answers at once. The Pool refuses a `wait` above 0 and an event stream with 400 `wait_refused`, because a held request keeps the Pool billed. So Board's conformance check of the long-poll fails by design.
- The Board uses at most 70% of each daily limit of Cloudflare's free plan, counted in the Pool's `usage` table: 70,000 requests (`BOARD_REQUESTS_PER_DAY`), 3,500,000 rows read (`BOARD_ROWS_READ_PER_DAY`) and 70,000 rows written (`BOARD_ROWS_WRITTEN_PER_DAY`). Past one, the Pool answers 429 `budget_exhausted` until 00:00 UTC: every Board call past requests or rows read, and Board writes past rows written. anyhost's own work keeps the other 30%.
- `/v1/usage` answers the calls, rows read and rows written of each kind of request, per day, from the Pool's `usage` table.
- `relay.test.ts` runs Board's conformance suite against the Pool. Its 5 skips need a Vercel team.
