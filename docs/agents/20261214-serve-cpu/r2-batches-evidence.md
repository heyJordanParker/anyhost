# R2 batches: evidence

- Red: capture.test.ts "an upload pass writes one R2 object for every session it carries" on 4942ae1: Expected 1, Received 12 puts.
- Green: same test on 8a74d45 / e3528ce (0.19.27). Second red/green: "a mod's history, whose name is longer than a session's id, reads its hot frames and seals": LIKE or GLOB pattern too complex, fixed in dd15c2c (0.19.28).
- Released 0.19.27 and 0.19.28; relay health {"relay":22,"protocol":3}; /status problems [] on mac, mac-studio, devbox.

eu_anyhost Class A per day (GraphQL r2OperationsAdaptiveGroups):
2026-12-10 59875
2026-12-11 73698
2026-12-12 79342
2026-12-13 82118  <- last full day before
2026-12-15 pending (estimate 24000)

eu_anyhost Class A per 10 minutes, 2026-12-14 (release 16:15Z):
15:00 990 | 15:10 998 | 15:20 707 | 15:30 631 | 15:40 742 | 15:50 650 | 16:00 512 | 16:10 625 | 16:20 286 | 16:30 106 (filling)

Relay /v1/usage, this Mac after release: op put batches 12 a minute.
