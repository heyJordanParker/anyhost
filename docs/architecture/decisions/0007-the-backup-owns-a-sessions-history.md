# The backup owns a session's history

A person can restore any session whole, at any age, and pays to store it once. The restic backup holds every session with the newest copy of its uncommitted code, and a session's journal in R2 is only the working copy that a move reads. So a journal may be deleted once the backup holds the session up to the journal's last byte. A mark under `journals/<session>/backup/` then tells every computer to read the backup.

Rejected: a backup of the sessions in use beside journals of all the others. Neither could then be deleted, so R2 held most sessions twice.
