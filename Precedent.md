# Precedent

Two systems carry a person's work, and neither decides for the other:

- **Computers ask each other.** Data stays on the computer that made it, and work goes to it over Tailscale. Only small shared facts are copied, by CouchDB's replicator. Where a session lives and how it moves copy Fly.io's platform.
- **R2 is the backup**, and copies restic. It may lag, and is read only when a computer is off or lost.

[The design](https://github.com/heyJordanParker/anyhost/blob/f30ccc1/docs/designs/sessions-live-on-their-computer/design.md) holds both.

The lines below on sync, storage, journals, backup, placement, network, and moves describe the code that runs today. Each goes with the step of that design that replaces it, so copy none of them into new code. The lists and the sidebar decide none of this, and keep T3 Code.

- Sleep copies Chrome's discarded tabs: a release ends the session's process and keeps its tab, because the Architect's place in his inbox outlives the process. cmod alone decides when a session sleeps, from the pinned and resting marks anyhost gives it, resting being snoozed, settled or archived. A session with no process lists asleep, and Enter, a message or an open runs it again. A tab stays through a move. cmod's Workspace closes it once the session is archived or deleted.
- The list copies T3 Code's sidebar, because it already answers which agent needs the Architect. A project is cmod's repository, and every state is computed on read from timestamps.
- The sidebar copies T3 Code's shell: serve streams open and newest settled sessions to cmod-herdr-ui's pane over a WebSocket, each patch once the pane is ready.
- Network copies Tailscale: machines of the same Tailscale user link directly on port 47320 of their tailnet addresses, Tailscale's whois vouches for each caller, and cmod's messages go through the relay only to a machine with no direct link.
- Sync copies CouchDB's replicator: each machine pulls every leaf revision of each replicated `cmod/Database` from every other machine cmod reaches, from a checkpoint it keeps with `putLocal`, and pulls again on each `Change`.
- The backup of cmod's databases, the Board among them, copies CouchDB's couchbackup: each computer appends what `changes` names since its last line to a log for each database, and restic snapshots the logs.
- Deviation: couchbackup writes the whole database each time <- the Board has 293,000 entries and changes every minute. A log starts over once it holds 10 times the database's documents.
- Storage copies WarpStream's log on object storage, because R2 bills per request: a pass puts one `batches/<device>/` object, the Pool indexes it, and a seal writes `journals/<session>/`. Large files go up as `chunks/<session>/<sha256>`, deleted a day after a rewrite finds them unnamed. A restore fetches only the chunks of each file's last bytes.
- Journals seal and compact as Kafka compacts a log, so a session's history stays one log however long it runs.
- Backup copies LiteFS: the holder streams a session to the machines that read it and backs it up to R2 at an interval.
- Placement copies Kubernetes' desired state: the Pool's claims row holds the holder, the machine the session should run on, a start's spec and the last error, and each program reconciles every session against it. Only the holder writes a journal, and the Pool refuses a frame from another machine with 409.
- Running sessions copy a Kubernetes informer: cmod's list on connect, then each change's own data with no read. A decision lists anew.
- While the relay is unreachable, a session read refuses with an error other than `NotHeld`, as an unrenewed Kubernetes Lease, so Board schedules wait.
- Marks, pins, tag names, rules, project names, preferences and `anyhost/KeyValue` are documents of the replicated database `mod:anyhost`, as CouchDB leaves a conflict to the application. Changes made apart merge value by value, and the later one wins. A mark holds until the person prompts the session or it waits for them. Only Restore clears Deleted.
- Deviation: each value in a document carries its time <- a pin and an archive of one session, made apart, both count.
- A session's parent copies Kubernetes' `ownerReferences`: the one cmod records in its transcript, or names while it runs, none included. The list follows each parent up to the agent at the top, and a fork with no parent lists under its source's parent.
- A checkout anyhost makes copies how pnpm puts a package in place: made in a temporary folder beside its place, filled there, then renamed, so anyhost never leaves a half-made checkout in a project's place.
- Deviation: pnpm overwrites what is in place, and anyhost keeps it <- a checkout holds the person's own work.
- A copy of a session another machine holds copies Dropbox's conflicted copy: a turn the Pool refused becomes a fork titled `<title> (conflicted copy from <machine>)`, so no turn is lost.
- Undo copies Gmail's Undo Send: an action with an undo toast waits in `anyhost.outbox` until the toast hides, and undo drops it.
- cmod's Board travels with its machine and sessions: anyhost journals `board/` as the history `cmod-board@<device>` and `sessions/<session>/` in that session's journal, so a move carries them, and answers Board reads for a machine that is off from its copy in `boards/<device>`.
- Deviation: a moved session's paths are rewritten into this machine's <- a moved session must read as local.
