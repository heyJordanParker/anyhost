# WHY

The relay is the one hub all of a person's machines share, in their own Cloudflare account.

# Facts

- A change to the Worker or the Pool raises `RELAY_VERSION` in `protocol.ts`, because a machine redeploys the relay only when the relay it reaches is older (`needsUpload` in `connect.ts`).
- cmod holds its own Board on each computer from 20.1.0. The relay keeps no Board, and a Pool that still has the old Board's `board_log` table drops it and deletes `board.sqlite` from R2 once.
- `/v1/usage` answers the calls, rows read and rows written of each kind of request, the messages machines send each other by type, cmod's by the call it carries, and each R2 call the relay makes as `r2 <action> <key's first folder>` with its day's Class A and Class B sums (`bills`), per day, from the Pool's `usage` table. Every R2 call goes through `meteredBucket`. The Worker names its calls to `authorize`, and `meter` takes the ones it could not name first.
