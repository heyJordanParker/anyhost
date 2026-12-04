import { expect } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import { decoder, processesLeftBehind, spawnForTest } from './program.ts'
import { claudeStart } from '../src/claude.ts'

const isRunning = (pid: number): boolean => Bun.spawnSync(['kill', '-0', String(pid)]).exitCode === 0
let leftRunning = 0

test("the leftover check sees a process a test started that left its parent and its process group, as CLAUDE_START's program does", async () => {
  const started = spawnForTest(['perl', '-e', 'if (my $pid = fork) { print "$pid\\n"; exit } setpgrp(0, 0); open(STDOUT, ">", "/dev/null"); exec "sleep", "600"'])
  const pid = Number((await new Response(started.stdout).text()).trim())
  whenTestEnds(() => process.kill(pid, 'SIGKILL'))

  expect(processesLeftBehind().map((left) => left.pid)).toContain(pid)
})

test('a test that ends with its claudeStart program still running ends it with the test', async () => {
  const start = spawnForTest(claudeStart(['sh', '-c', 'echo "$$;"; exec sleep 600'], false), { stdin: 'pipe' })
  const { value } = await start.stdout.getReader().read()
  leftRunning = Number(decoder.decode(value).split(';')[0])
})

test('so after that test no process it started runs', () => {
  expect([isRunning(leftRunning), processesLeftBehind().map((left) => left.pid)]).toEqual([false, []])
})
