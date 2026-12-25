# What Jordan asked for before 12-25

Part of [the design](design.md). Under each sentence stands the part of the design that does it.

12-23:
> Yes, we can go over 10GB.

The backup is about 15 GB.

> But I call bullshit on your 6.5gb of sessions. There's a TON of junk and subagent work in those files.

Built-in subagents stay out, and every new session leaves after 30 days.

> And, again, I want CONFIGURABLE backup policies. Ones we can tweak with roles, specific agents, etc.
> We should be able to use frontmatter here. Or in our role files (our role files should suport frontmatter like all of our prompts). And so on.

One line in a role or an agent.

12-22:
> Do this carefully. We store way too much in R2.

About 66 of 92 GB leave, after a read-back and his yes to the list of what leaves.

> 43 gigs is still absurd. 99% of he sessions are on my machine and they don’t take that much space here. Something is wildly off and you’re half assing your checks

Not fully met here. About 26 GB stay: 15 in restic, and 11 in the old store, which a move still reads. Those 11 leave with the move. What was off is that three sessions hold 13.1 GB, half of it repeated copies of php-sharp's built programs.

> eveyrthing should stay way below the daily limits AND free limits of R2.

Not fully met here. Paid calls fall from about 40,000 a day to between 16,500 and 19,000. With constructor that is 62 to 69% of the free million. About 11,800 a day are the old store's, and leave with the move.

## Related requests

12-20:
> i.e. agents that I started need full history, forever

Taken back on 12-25.

> make it 30 days & sure
> but this waits until I see & approve HOW we classify agents. I don't want a started by label to fucking control this. [...] Likely we'll use the roles for that.

> I don't give two shits for builtin subagents.

12-19:
> remove from Cloudflare any session that was deleted.

12-22:
> we can do every 15 minutes then; 30 even if it exponentially reduces the overhead

12-23:
> backups are f*cking backups. they don't store partial data. THEY BACK UP.
