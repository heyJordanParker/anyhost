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
      `import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnForTest, temporaryFolder } from '${join(import.meta.dir, 'program.ts')}'
import { test } from '${join(import.meta.dir, 'test.ts')}'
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

test('the next run stops the programs of a run that was killed halfway, and deletes its files', async () => {
  const shared = temporaryFolder()
  const writes = "const write = () => require('node:fs').mkdirSync(process.env.TMPDIR + '/written', { recursive: true }); write(); setInterval(write, 5); process.stdout.write('.')"
  const killed = `const program = spawnForTest([process.execPath, '-e', ${JSON.stringify(writes)}]); await program.stdout.getReader().read(); process.kill(process.pid, 'SIGKILL')`

  expect((await leftBy(shared, [], killed)).length).toBe(1)
  expect(await leftBy(shared, [])).toEqual([])
})
