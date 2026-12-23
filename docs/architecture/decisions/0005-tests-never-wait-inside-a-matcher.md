# Tests never wait inside a matcher

While Bun 1.4.4's `expect().rejects` or `expect().resolves` waits in one test, Bun drops the output and the exits of processes other tests started, so those tests hang. Tests write `expect(await resultOf(promise))` with `resultOf` from `cli/tests/test.ts`, and the lint rule `anyhost/no-awaiting-matchers` refuses the other form.

Revisit when the program moves to a Bun with [the fix](https://github.com/oven-sh/bun/issues/33261), 1.5.0 or later.
