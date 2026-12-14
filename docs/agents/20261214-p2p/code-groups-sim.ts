import { chanceOf } from '/Users/jordan/Developer/anyhost/cli/src/transcript.ts'
const T = '/tmp/ahww.72dM'
const sizes = new Map((await Bun.file(`${T}/sizes.txt`).text()).trim().split('\n').map((line) => { const [id, type, size] = line.split(' '); return [id, type === 'blob' ? Number(size) : 0] as const }))
const entries = (await Bun.file(`${T}/unstaged.txt`).text()).trim().split('\n').map((line) => { const [meta, path] = line.split('\t'); const [, , oldId, newId] = meta.slice(1).split(' '); return { path, size: Math.max(sizes.get(newId) ?? 0, 0) } })
const PART_LIMIT = 64 * 1024, GROUP_BYTES = 2 ** 20, GROUP_PATH_BYTES = 2 ** 17, LARGEST_CODE_FILE = 100 * 2 ** 20
function groupsOf(list: typeof entries, LARGEST_GROUP: number) {
  const groups: (typeof entries)[] = []
  let bytes = 0, pathBytes = 0
  for (const entry of list.filter(({ size }) => size <= PART_LIMIT)) {
    const spec = Buffer.byteLength(entry.path) + ':(literal)'.length + 1
    if (groups.length === 0 || bytes + entry.size > LARGEST_GROUP || pathBytes + spec > GROUP_PATH_BYTES || (bytes >= PART_LIMIT && chanceOf(entry.path) < entry.size / GROUP_BYTES)) { groups.push([]); bytes = 0; pathBytes = 0 }
    groups.at(-1)!.push(entry); bytes += entry.size; pathBytes += spec
  }
  return [...groups, ...list.filter(({ size }) => size > PART_LIMIT && size <= LARGEST_CODE_FILE).map((entry) => [entry])]
}
const MiB = 2 ** 20
const chunksOf = (size: number) => size < MiB ? 0 : size <= 16 * MiB ? 1 : Math.ceil(size / (12 * MiB))
for (const [name, largest] of [['before 4 MiB', 4 * MiB], ['after 512 KiB', 512 * 1024]] as const) {
  const groups = groupsOf(entries, largest)
  const size = (g: typeof entries) => g.reduce((s, e) => s + e.size, 0)
  const mid = groups.filter((g) => size(g) >= MiB && size(g) <= 4 * MiB)
  console.log(`${name}: parts ${groups.length}, total ${(groups.reduce((s, g) => s + size(g), 0) / 1e6).toFixed(0)} MB, parts 1-4 MiB ${mid.length} (single files ${mid.filter((g) => g.length === 1).length}, groups ${mid.filter((g) => g.length > 1).length}), parts >4 MiB ${groups.filter((g) => size(g) > 4 * MiB).length}, restore chunk gets ${groups.reduce((s, g) => s + chunksOf(size(g)), 0)}`)
}
