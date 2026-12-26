import { heapStats, profile } from 'bun:jsc'

type Frame = { readonly name: string; readonly line: number; readonly column: number }
type Traces = { readonly traces: readonly { readonly frames: readonly Frame[] }[] }
type Counted = { readonly frame: string; readonly samples: number }
export type Profile = { readonly seconds: number; readonly samples: number; readonly self: readonly Counted[]; readonly total: readonly Counted[]; readonly stacks: readonly Counted[]; readonly functions: string }

const SAMPLE_MICROSECONDS = 1000
const SHOWN = 80
const STACK_DEPTH = 8
const NO_LINE = 4_294_967_295
export const PROFILE_MOST_SECONDS = 300

const keyOf = ({ name, line, column }: Frame): string => `${name || '(anonymous)'}${line === NO_LINE ? '' : `@${line}:${column}`}`
const add = (counts: Map<string, number>, key: string): void => void counts.set(key, (counts.get(key) ?? 0) + 1)
const ranked = (counts: ReadonlyMap<string, number>): Counted[] => [...counts].sort((a, b) => b[1] - a[1]).slice(0, SHOWN).map(([frame, samples]) => ({ frame, samples }))

let profiling: Promise<Profile> | undefined

export function profiled(seconds: number): Promise<Profile> {
  profiling ??= (async () => {
    const { functions, stackTraces } = await profile(() => new Promise((resolve) => setTimeout(resolve, seconds * 1000)), SAMPLE_MICROSECONDS)
    const { traces } = stackTraces as unknown as Traces
    const self = new Map<string, number>()
    const total = new Map<string, number>()
    const stacks = new Map<string, number>()
    for (const { frames } of traces) {
      const keys = frames.map(keyOf)
      if (keys[0] !== undefined) add(self, keys[0])
      for (const key of new Set(keys)) add(total, key)
      add(stacks, keys.slice(0, STACK_DEPTH).join(' < '))
    }
    return { seconds, samples: traces.length, self: ranked(self), total: ranked(total), stacks: ranked(stacks), functions }
  })().finally(() => (profiling = undefined))
  return profiling
}

export type Memory = { readonly before: NodeJS.MemoryUsage; readonly afterCollection: NodeJS.MemoryUsage; readonly objects: Readonly<Record<string, number>>; readonly held: Readonly<Record<string, number>> }

export function memoryNow(held: () => Readonly<Record<string, number>>): Memory {
  const before = process.memoryUsage()
  const objects = Object.fromEntries(Object.entries(heapStats().objectTypeCounts).sort((a, b) => b[1] - a[1]).slice(0, SHOWN))
  const holding = held()
  Bun.gc(true)
  return { before, afterCollection: process.memoryUsage(), objects, held: holding }
}
