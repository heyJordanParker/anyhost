# WHY

The relay is the one hub all of a person's machines share, in their own Cloudflare account.

# Facts

- A change to the Worker or the Pool raises `RELAY_VERSION` in `protocol.ts`, because a machine redeploys the relay only when the relay it reaches is older (`needsUpload` in `connect.ts`).
- cmod holds its own Board on each computer from 20.1.0. The relay keeps no Board, and a Pool that still has the old Board's `board_log` table drops it and deletes `board.sqlite` from R2 once.
- The relay counts no usage of its own. Cloudflare's GraphQL Analytics API counts its R2, Durable Object and Worker requests. `/v1/limits` reads one row in the Pool and answers 204, so a machine Cloudflare refuses reads which daily limit it hit from the error.
