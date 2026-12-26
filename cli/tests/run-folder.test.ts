import { expect } from 'bun:test'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnForTest, temporaryFolder } from './program.ts'
import { test } from './test.ts'

const CLI = join(import.meta.dir, '..')

async function leftBy(shared: string, args: readonly string[], ending = ''): Promise<readonly string[]> {
  const written = temporaryFolder()
  const files = ['one', 'two'].map((name) => join(written, `${name}.test.ts`))
  for (const file of files) {
    writeFileSync(
      file,
      `import { test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { temporaryFolder } from '${join(import.meta.dir, 'program.ts')}'
test('makes folders', async () => { temporaryFolder(); mkdtempSync(tmpdir() + '/program-'); ${ending} })
`,
    )
  }
  await spawnForTest([process.execPath, 'test', ...args, ...files.slice(0, args.length + 1)], { cwd: CLI, env: { ...process.env, TMPDIR: shared }, stdout: 'ignore', stderr: 'ignore' }).exited
  return readdirSync(shared)
}

test('one test file run alone leaves nothing in the temporary folder', async () => {
  expect(await leftBy(temporaryFolder(), [])).toEqual([])
})

test('a run of several test files side by side leaves nothing in the temporary folder', async () => {
  expect(await leftBy(temporaryFolder(), ['--parallel=2'])).toEqual([])
})

test('the next run deletes the files of a run that was killed halfway', async () => {
  const shared = temporaryFolder()

  expect((await leftBy(shared, [], "process.kill(process.pid, 'SIGKILL')")).length).toBe(1)
  expect(await leftBy(shared, [])).toEqual([])
})
