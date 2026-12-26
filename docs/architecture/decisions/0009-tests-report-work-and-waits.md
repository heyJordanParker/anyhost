# Tests report work and waits

Agents judge anyhost's tests by their time, on computers that run many other programs. So a run reports the processor seconds of all the programs it starts, plus the time in which they wait for anything but a processor.

Rejected: Bun's clock time as the measure, because the load of other programs decides it, and a check that fails a slow run.

The CI jobs that test a commit pass no failed test by a second attempt, because its machines run nothing else, so a test stopped there waited for something that comes only sometimes. Rejected: a second attempt with a longer limit, because a fast pass hides that bug and publishes the version. The release job repeats the mod's check on a commit that passed it, and may run again, because it also fails when GitHub or a download does.
