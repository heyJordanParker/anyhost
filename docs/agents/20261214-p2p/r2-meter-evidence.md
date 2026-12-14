# Evidence: the relay meters each R2 call (VJ, branch r2-meter, 307cd77)

## Red, on main efff1fe with only this branch's relay.test.ts

`cd relay && bun test relay.test.ts -t "counts each R2 call"`, in a detached worktree of main with the branch's test file:

```
-   "CompleteMultipartUpload": 1,
-   "CreateMultipartUpload": 1,
-   "GetObject": 1,
-   "ListObjects": 1,
-   "PutObject": 2,
-   "UploadPart": 2,
+   "CompleteMultipartUpload": 0,
+   "CreateMultipartUpload": 0,
+   "GetObject": 0,
+   "ListObjects": 0,
+   "PutObject": 0,
+   "UploadPart": 0,
- Expected  - 6
+ Received  + 6
(fail) messages between machines > /v1/usage counts each R2 call the relay makes, over the socket and over HTTP, by the action and key folder R2 bills it under [1316.94ms]
 0 pass
 1 fail
```

## Green, on r2-meter 307cd77

`cd relay && bun test relay.test.ts -t "counts each R2 call"`:

```
 1 pass
 0 fail
Ran 1 test across 1 file. [5.91s]
```

`cd relay && bun test relay.test.ts`:

```
 52 pass
 0 fail
Ran 52 tests across 1 file. [39.47s]
```

`bun run --cwd cli test`:

```
 230 pass
 0 fail
Ran 230 tests across 33 files. [262.23s]
```

`cmod check .`:

```
anyhost: 14 passed, 0 failed, 3 skipped
```

## Not yet

Merged, released and measured only after the Dec 15 count posts at 2026-12-16T01:17Z. DONE needs /v1/usage `bills[day].classA` within 5% of `r2-class-a.ts` for one full hour.
