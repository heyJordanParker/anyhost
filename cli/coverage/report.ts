import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const folder = resolve(process.argv[2] ?? 'coverage/out')
const hit = new Map<string, Set<number>>()
const found = new Map<string, Set<number>>()
for (const path of new Glob('**/lcov.info').scanSync(folder)) {
  let file = ''
  for (const line of readFileSync(join(folder, path), 'utf8').split('\n')) {
    if (line.startsWith('SF:')) file = resolve(line.slice(3)).replace(`${resolve(import.meta.dir, '..', '..')}/`, '')
    if (!line.startsWith('DA:') || !/^(cli\/src|src|relay)\//.test(file) || file.includes('.test.')) continue
    const [at, count] = line.slice(3).split(',').map(Number)
    found.set(file, (found.get(file) ?? new Set()).add(at ?? 0))
    if ((count ?? 0) > 0) hit.set(file, (hit.get(file) ?? new Set()).add(at ?? 0))
  }
}
const rows = [...found].map(([file, lines]) => ({ file, lines: lines.size, hit: hit.get(file)?.size ?? 0 })).sort((a, b) => a.file.localeCompare(b.file))
for (const { file, lines, hit: covered } of rows) console.log(`${((100 * covered) / lines).toFixed(1).padStart(5)}%  ${String(covered).padStart(5)}/${String(lines).padEnd(5)} ${file}`)
const total = rows.reduce((sum, row) => ({ lines: sum.lines + row.lines, hit: sum.hit + row.hit }), { lines: 0, hit: 0 })
console.log(`${((100 * total.hit) / total.lines).toFixed(1).padStart(5)}%  ${total.hit}/${total.lines} in total`)
