import { join } from 'node:path'
import { SQLITE_WASM } from './protocol.ts'

const STAND_INS: Readonly<Record<string, string>> = { 'node:sqlite': 'sqlite.ts', 'node:fs/promises': 'files.ts' }

const SQLITE_WASM_PATH = join(import.meta.dir, 'node_modules/sql.js/dist/sql-wasm-browser.wasm')

async function bundleRelay(): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, 'worker.ts')],
    target: 'browser',
    format: 'esm',
    external: ['cloudflare:workers'],
    plugins: [
      {
        name: 'workerd',
        setup(build) {
          build.onResolve({ filter: /\.wasm$/ }, ({ path }) => ({ path, external: true }))
          build.onResolve({ filter: /^node:/ }, ({ path }) => {
            const standIn = STAND_INS[path]
            return standIn === undefined ? { path, external: true } : { path: join(import.meta.dir, standIn) }
          })
        },
      },
    ],
  })
  if (!built.success) throw new AggregateError(built.logs, 'The relay failed to bundle.')
  const [module, ...more] = built.outputs
  if (module === undefined || more.length > 0) throw new Error(`The relay bundled into ${built.outputs.length} files, not one.`)
  return await module.text()
}

export type RelayModules = [{ readonly type: 'ESModule'; readonly path: string; readonly contents: string }, { readonly type: 'CompiledWasm'; readonly path: string; readonly contents: Uint8Array }]

export async function relayModules(): Promise<RelayModules> {
  return [
    { type: 'ESModule', path: 'relay.js', contents: await bundleRelay() },
    { type: 'CompiledWasm', path: SQLITE_WASM, contents: await Bun.file(SQLITE_WASM_PATH).bytes() },
  ]
}

if (import.meta.main) {
  const [file] = process.argv.slice(2)
  if (file === undefined) throw new Error('Name the file to write the relay to: bun build.ts <file>.')
  await Bun.write(file, await bundleRelay())
  await Bun.write(join(file, '..', SQLITE_WASM), Bun.file(SQLITE_WASM_PATH))
}
