let bucket: R2Bucket | undefined

export function bindFiles(given: R2Bucket): void {
  bucket = given
}

const boundBucket = (): R2Bucket => {
  if (bucket === undefined) throw new Error('Board reached its files before the Pool bound the bucket.')
  return bucket
}

export const BOARD_FOLDER = '/tmp/board'

const keyOf = (path: unknown): string => String(path).replace(/^\/tmp\//, '')

export async function mkdir(): Promise<void> {}

export async function writeFile(path: unknown, data: string | Uint8Array): Promise<void> {
  await boundBucket().put(keyOf(path), data)
}

export async function readFile(path: unknown, encoding?: string): Promise<string | Uint8Array> {
  const object = await boundBucket().get(keyOf(path))
  if (object === null) throw Object.assign(new Error(`ENOENT: no such file, open '${String(path)}'`), { code: 'ENOENT' })
  return encoding === 'utf8' ? await object.text() : new Uint8Array(await object.arrayBuffer())
}

export default { mkdir, writeFile, readFile }
