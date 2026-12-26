# Tests never judge by the clock

A test has to give one answer for one version of the code, at any load. It proves an order by what the system holds, and the end of a wait by its result. A timer it owns runs on Bun's fake clock.

Rejected: a limit in milliseconds or seconds inside a test, because the load of other programs decides it.
