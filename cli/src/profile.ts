import { profile } from 'bun:jsc'

export type Profile = { readonly seconds: number; readonly functions: string; readonly bytecodes: string }

const SAMPLE_MICROSECONDS = 1000
export const PROFILE_MOST_SECONDS = 300

let profiling: Promise<Profile> | undefined

export function profiled(seconds: number): Promise<Profile> {
  profiling ??= (async () => {
    const { functions, bytecodes } = await profile(() => new Promise((resolve) => setTimeout(resolve, seconds * 1000)), SAMPLE_MICROSECONDS)
    return { seconds, functions, bytecodes }
  })().finally(() => (profiling = undefined))
  return profiling
}
