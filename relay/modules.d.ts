declare module '*.wasm' {
  const module: WebAssembly.Module
  export default module
}

declare module 'sql.js/dist/sql-wasm-browser.js' {
  type Value = string | number | null | Uint8Array
  type Statement = {
    bind(values: readonly Value[]): boolean
    step(): boolean
    getAsObject(): Record<string, Value>
    reset(): void
  }
  type Database = {
    prepare(text: string): Statement
    exec(text: string): unknown
    run(text: string, values: readonly Value[]): unknown
    export(): Uint8Array
  }
  type Init = { readonly instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => object }
  const initSqlJs: (init: Init) => Promise<{ readonly Database: new (bytes?: Uint8Array) => Database }>
  export type { Database, Statement, Value }
  export default initSqlJs
}
