# WHY

The relay is the one hub all of a person's machines share, in their own Cloudflare account. It also hosts cmod's Board, so every session on every machine reads and writes one Board.

# Facts

- A change to the Worker or the Pool raises `RELAY_VERSION` in `protocol.ts`, because a machine redeploys the relay only when the relay it reaches is older (`needsUpload` in `connect.ts`).
- The Pool serves Vercel Board's HTTP protocol at `BOARD_PATH` with Board's own `local()` engine on a SQLite database in the Pool's memory: sql.js, SQLite built to WebAssembly. `build.ts` swaps `node:sqlite` and `node:fs/promises` for `sqlite.ts` and `files.ts`, and ships the WebAssembly as the Worker's second module, `sqlite.wasm`, because Workers refuse to compile WebAssembly at run time.
- A Board read costs the Pool's storage no row, and a Board request that writes costs one row: `sqlite.ts` records each statement that changed the database, and the Pool keeps all of one request's statements as one row of `board_log`. Each written row of Durable Object SQL counts against the free plan's 100,000 a day, and Board's own tables write about 38 rows a post.
- A pending timer keeps a Durable Object billed for its duration. So a Board timer longer than `BOARD_TIMER_MS` waits on the Pool's alarm (`holdLongTimers` in `board.ts`).
- Board's `wake` watcher wakes the session a thread's `wake` label names. The Pool sends `wake` to the machine that holds the session, keeps it in `wakes` while that machine is offline, and the program sends it to cmod as a note.
- A reply's event carries no labels of its thread, so the watcher reads the thread's root.
- Every cmod session acts on the Board as the profile `session-<session id>`, because Board refuses a profile that starts with a digit. The watcher skips a post by the woken session itself.
- The Board answers at once. The Pool refuses a `wait` above 0 and an event stream with 400 `wait_refused`, because a held request keeps the Pool billed. So Board's conformance check of the long-poll fails by design.
- Every `BOARD_SNAPSHOT_EVERY` rows of `board_log` (500), the Pool puts the whole database to R2 as `board.sqlite`, with the last row it holds in `customMetadata.seq`, and deletes the rows before it. The Pool loads the Board on its first Board request: the snapshot, then the rows after it. A Pool with no snapshot moves the Board tables an older relay kept in its own SQL into memory, once, then drops them.
- `/v1/usage` answers the calls, rows read and rows written of each kind of request, per day, from the Pool's `usage` table.
- `relay.test.ts` runs Board's conformance suite against the Pool. Its 5 skips need a Vercel team.
