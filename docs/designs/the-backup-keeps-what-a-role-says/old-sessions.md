# How the old sessions are sorted, once

Part of [the design](design.md).

Counted on 12-23, and again before he sees the list. The starter is read for this one sort only.

| Old sessions | Count | Becomes |
| --- | --- | --- |
| `cto` or no agent, started by an agent or a script, nobody typed after the first prompt | 2,837 | `engineer`, so `30d` |
| no agent on record, all others | 1,205 | `cto`, so `forever` |
| `cto`, all others | 920 | unchanged |
| another agent | 585 | unchanged |

Some of the 2,837 ran as `cto`, so his list then names an agent that never ran them. Where the typing is unclear, the session stays. After his yes, `cmod sessions update <session> --agent-type` writes it.
