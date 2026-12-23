import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Device } from '../src/device.ts'
import { openBackup, type Backup } from '../src/backup.ts'
import { welcomed, type MemoryRelay } from './memory.ts'
import { roots, temporaryFolder } from './program.ts'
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

export const exportOf = (text: string): readonly string[] => {
  const path = join(temporaryFolder(), 'export')
  writeFileSync(path, text)
  return ['cat', path]
}

export const installRestic = (env: Readonly<Record<string, string>>): void => {
  const folder = join(env['XDG_DATA_HOME'] ?? '', 'anyhost')
  mkdirSync(folder, { recursive: true })
  symlinkSync(restic, join(folder, 'restic'))
}
