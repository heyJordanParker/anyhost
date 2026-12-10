import { test } from 'bun:test'
import { join } from 'node:path'

test('the anyhost program', async () => {
  const argv = JSON.parse(process.env['ANYHOST_COVERED_ARGV'] ?? '[]') as string[]
  const ended = new Promise<void>((resolve) => process.once('SIGUSR2', () => resolve()))
  process.argv = [process.argv[0] ?? 'bun', 'anyhost', ...argv]
  await import(join(import.meta.dir, '..', 'src', 'main.ts'))
  if (argv[0] === 'serve') await ended
}, 0)
