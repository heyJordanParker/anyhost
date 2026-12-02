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
  export function patchedSessions<T extends { readonly id: string }>(sessions: readonly T[], changed: readonly T[], removed: readonly string[]): T[]
}
declare module '*/herdr/anyhost/preferences.js' {
  const preferences: string
  export default preferences
}
declare module '*.svg' {
  const icon: string
  export default icon
}
