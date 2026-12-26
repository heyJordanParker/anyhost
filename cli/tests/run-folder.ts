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

const outer = process.env['TMPDIR']
const shared = tmpdir()
for (const name of readdirSync(shared)) {
  const pid = Number(RUN_FOLDER.exec(name)?.[1] ?? process.pid)
  if (!runs(pid)) rmSync(join(shared, name), { recursive: true, force: true })
}
const folder = join(shared, `anyhost-${process.pid}`)
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder)
process.env['TMPDIR'] = folder

afterAll(() => {
  if (outer === undefined) delete process.env['TMPDIR']
  else process.env['TMPDIR'] = outer
  rmSync(folder, { recursive: true, force: true })
})
