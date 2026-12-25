# How a session's policy is read

Part of [the design](design.md).

- **`30d`** counts from the last turn. **`none`** never goes in.
- **An agent's own line wins** over its roles'.
- **Two roles with a line each:** the longest holds. Until cmod gives an agent both, cmod's rule stands, and the later role's line wins.
- **`keep` has a type.** anyhost declares it in its `agentSettings`: a number of days with `d`, `forever`, or `none`. Any other value counts as `forever`, and `anyhost doctor` names it, so a typing mistake deletes nothing.
- **No line means `30d`,** also for a session of no agent. No role and no agent gets a line in this work.
- **An agent whose file is gone** keeps the policy last read for it, or `30d`.

It is read each day, so a changed line covers old sessions too.
