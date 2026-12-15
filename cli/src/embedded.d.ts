declare module '*/relay/dist/relay.js' {
  const relay: string
  export default relay
}
declare module '*/herdr/anyhost/main.js' {
  const pane: string
  export default pane
}
declare module '*/herdr/anyhost/lists.js' {
  const lists: string
  export default lists
  type Terminal = { readonly address: string; readonly state: string; readonly parent?: string; readonly labels?: Readonly<Record<string, string>> }
  type Pane = { readonly tab: string; readonly terminal?: string }
  export const SESSION_LABEL: string
  export function subagentTerminals(tab: string, panes: readonly Pane[], terminals: readonly Terminal[], parentOf: (session: string) => string | undefined): string[]
  export function programsUnder<T extends Terminal>(terminals: readonly T[]): Map<string, T[]>
  export function movedTo<T>(list: readonly T[], from: number, to: number): T[]
  export function pinDropOf(ids: readonly string[], key: string, at: number, isPinned: boolean): { readonly pin: boolean; readonly sessions: string[]; readonly before: string | null } | null
  export function orderDropOf(order: readonly string[], none: string): { readonly items: string[]; readonly before: null }
}
declare module '*/herdr/anyhost/preferences.js' {
  const preferences: string
  export default preferences
}
declare module '*.svg' {
  const icon: string
  export default icon
}
