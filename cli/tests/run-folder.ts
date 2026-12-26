import { afterAll } from 'bun:test'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RUN_FOLDER = /^anyhost-(\d+)$/

const runs = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const stopProgramsOf = (folders: readonly string[]): void => {
  const named = new RegExp(`(?:${folders.join('|')})(?!\\d)`)
  const listed = Bun.spawnSync(['ps', 'axeww', '-o', 'pid=,command=']).stdout.toString()
  for (const line of listed.split('\n').filter((each) => named.test(each))) {
    const pid = Number.parseInt(line, 10)
    if (runs(pid)) process.kill(pid, 'SIGKILL')
  }
}

const outer = process.env['TMPDIR']
const shared = tmpdir()
const stopped = readdirSync(shared).filter((name) => !runs(Number(RUN_FOLDER.exec(name)?.[1] ?? process.pid))).map((name) => join(shared, name))
if (stopped.length > 0) stopProgramsOf(stopped)
for (const each of stopped) rmSync(each, { recursive: true, force: true })
const folder = join(shared, `anyhost-${process.pid}`)
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder)
process.env['TMPDIR'] = folder

afterAll(() => {
  if (outer === undefined) delete process.env['TMPDIR']
  else process.env['TMPDIR'] = outer
  rmSync(folder, { recursive: true, force: true })
})
