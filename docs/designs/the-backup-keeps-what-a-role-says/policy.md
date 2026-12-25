# How a session's policy is read

Part of [the design](design.md).

- **`30d`** counts from the last turn. **`none`** is never named to the backup.
- **An agent's own line wins** over its roles'.
- **Two roles with a line each:** anyhost declares the field as one that keeps the value of every role, and the longest holds. Until cmod ships that, the later role wins, as today.
- **`backup` has a type.** anyhost declares it in its `agentSettings`: a number of days with `d`, `forever`, or `none`. Any other value counts as `forever`, and `anyhost doctor` names it, so a typing mistake deletes nothing.
- **No line means `30d`,** also for a session of no agent. No role and no agent gets a line in this work.
- **No line means `forever` for a session whose last turn came before the change and that ran as `cto` or with no agent,** about 5,000. Some hold plans that are on no Board, and nothing on record tells them from tests. A new turn makes it `30d`. The 585 of other agents get `30d` at once.
- **An agent whose file is gone** keeps the policy last read for it, or no line.

It is read each day, so a line he writes covers old sessions too, the ones from before the change included. **A session he deleted** is named no longer, so it leaves within 7 days once its files are gone.
