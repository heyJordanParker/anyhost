# How a session in use starts over in the older store

Part of [the design](design.md).

## Which sessions

A session used in the last day whose tidying can't run: `compact_after` holds it, or `rewriteJournal` throws `NoRoom`. On 12-26 `compact_after` holds five sessions. Three are in use: the orchestrators of dent and php-sharp, and php-sharp's `speed` builder. The other two, its `laws` and `engine` builders, were last used on 12-15, so their older copies go like any idle session's.

## The steps, between two turns

1. The newest code goes into the backup, by the same path as an idle session's. A snapshot newer than the last turn then holds the whole session.
2. The older copy goes, with the session's rows in `stored_chunks`. With those rows left, the upload would skip chunks that are gone.
3. `captureAgainFrom` uploads the files and the newest code from byte 0. It leaves out old code copies already.
4. The hold ends, so the session is tidied like any other.

A turn typed meanwhile runs as always, and is uploaded with the rest.

Until the new copy is whole, a restore reads the backup. So the older store counts as holding the session only from its first seal after step 3. If the computer stops during the upload, it goes on when `anyhost serve` starts again.

The three go up one after another, so a move always finds the other two whole. Like every delete here, step 2 waits for Jordan's yes to the list, and the list names the three.
