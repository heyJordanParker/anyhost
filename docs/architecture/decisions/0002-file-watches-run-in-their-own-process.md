# Each file watch runs in its own process

Bun 1.4.4's `fs.watch` on macOS freezes its thread when fseventsd hangs (Bun issue #43870). A frozen watch in `anyhost serve` stops every upload with it, so each watch runs in a process of its own (`WATCHER` in `cli/src/serve.ts`), and serve replaces one that stops answering.

Revisit when a Bun release fixes the issue.
