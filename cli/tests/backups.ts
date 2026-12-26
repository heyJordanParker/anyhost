import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Device } from '../src/device.ts'
import { openBackup, type Backup } from '../src/backup.ts'
import { welcomed, type MemoryRelay } from './memory.ts'
import { roots, spawnForTest, temporaryFolder } from './program.ts'
import { whenTestEnds } from './test.ts'

const restic = Bun.which('restic') ?? 'restic'

export const backupOn = async (relay: MemoryRelay, device: Device, program = restic): Promise<{ readonly backup: Backup; readonly folder: string }> => {
  const folder = temporaryFolder()
  const client = relay.connect(device, roots(folder))
  await welcomed(client)
  const backup = openBackup({ relay: client, device, folder, program })
  whenTestEnds(() => backup.close())
  return { backup, folder }
}

export const saved = async (backup: Backup, tag: string, path: string, text: string): Promise<void> => {
  writeFileSync(path, text)
  await backup.snapshotFiles(tag, [path])
}

export const snapshotAt = async (from: Backup, device: string, tag: string, files: readonly string[], time: string): Promise<void> =>
  void (await spawnForTest([from.program, 'backup', ...files, '--host', device, '--tag', tag, '--time', time, '--insecure-no-password', '--quiet'], { env: { ...process.env, ...from.env } }).exited)

export const installRestic = (env: Readonly<Record<string, string>>): void => {
  const folder = join(env['XDG_DATA_HOME'] ?? '', 'anyhost')
  mkdirSync(folder, { recursive: true })
  symlinkSync(restic, join(folder, 'restic'))
}
