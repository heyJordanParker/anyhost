# R2 is a backup written every 60 seconds and at each turn's end

anyhost copies LiteFS: the machine that holds a session streams it to the machines that read it, and backs it up to R2 at an interval. The interval, `uploadEvery`, is 60 seconds. A turn's end writes to R2 at once when this machine wrote no batch in the last 60 seconds, and each quiet seal writes at once.

- A finished turn reaches R2 at once, or with the next pass at most 60 seconds later. So a machine puts at most one batch a minute, also while a session ends a turn every few seconds.
- A machine that dies mid-turn loses at most the last 60 seconds of that turn, which no other machine had read.
- R2's free tier allows 1,000,000 Class A requests a month. A 5-second interval spent about 23,000 a day on batches alone, and 60 seconds spends at most 1,440 per busy machine a day, plus turn ends.

Rejected: keeping 5 seconds, which spends most of the free tier on output a peer already streams; and a daily request budget, which caps a cost instead of removing its cause.
