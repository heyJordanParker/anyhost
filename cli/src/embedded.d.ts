declare module '*/relay/dist/relay.js' {
  const relay: string
  export default relay
}
declare module '*/relay/dist/sqlite.wasm' {
  const path: string
  export default path
}
declare module '*/herdr/anyhost/main.js' {
  const pane: string
  export default pane
}
declare module '*/herdr/anyhost/lists.js' {
  const lists: string
  export default lists
  export function patchedSessions<T extends { readonly id: string }>(sessions: readonly T[], changed: readonly T[], removed: readonly string[]): T[]
  type Terminal = { readonly address: string; readonly state: string; readonly parent?: string; readonly labels?: Readonly<Record<string, string>> }
  type Pane = { readonly tab: string; readonly terminal?: string }
  export const SESSION_LABEL: string
  export function subagentTerminals(tab: string, panes: readonly Pane[], terminals: readonly Terminal[], parentOf: (session: string) => string | undefined): string[]
  export function programsUnder<T extends Terminal>(terminals: readonly T[]): Map<string, T[]>
}
declare module '*/herdr/anyhost/preferences.js' {
  const preferences: string
  export default preferences
}
declare module '*.svg' {
  const icon: string
  export default icon
}
