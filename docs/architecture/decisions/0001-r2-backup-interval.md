# R2 is a backup written every 60 seconds and at each turn's end

anyhost copies LiteFS: the machine that holds a session streams it to the machines that read it, and backs it up to R2 at an interval. The interval, `backupEvery`, is 60 seconds. Each turn's end and each quiet seal also writes to R2 at once.

- A finished turn always reaches R2, because the turn's end triggers its own upload.
- A machine that dies mid-turn loses at most the last 60 seconds of that turn, which no other machine had read.
- R2's free tier allows 1,000,000 Class A requests a month. A 5-second interval spent about 23,000 a day on batches alone, and 60 seconds spends at most 1,440 per busy machine a day, plus turn ends.

Rejected: keeping 5 seconds, which spends most of the free tier on output a peer already streams; and a daily request budget, which caps a cost instead of removing its cause.
