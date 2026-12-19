# Tests never mock modules

Bun 1.4.4's `mock.module` leaks into the other test files of a run, so one file's mock breaks another file's test only when they share a worker. Tests pass fakes in instead: `memoryRelay`, the fake herdr-core and the stand-in cmod in `cli/tests/`.

Revisit when a Bun release scopes `mock.module` to its file.
