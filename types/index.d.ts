export type Machine = {
  readonly id: string
  readonly name: string
  readonly os: string
  readonly arch: string
  readonly isReached: boolean
  readonly seenAt: string
  readonly isHere: boolean
}

export type Candidate = { readonly target: string; readonly os: string; readonly isOnline: boolean }

export type Adding = { readonly target: string; readonly error?: string }

export type Invite = { readonly link: string; readonly command: string; readonly expiresAt: string }

export type Started = { readonly session: string; readonly machine: string }

export type Moved = { readonly session: string; readonly to: string; readonly step: 'waiting' | 'uploading' | 'moving' | 'moved' | 'failed'; readonly line: string }

declare module 'claude-code' {
  interface CmodInterfaces {
    'anyhost/Machines': {
      methods: {
        machines(): readonly Machine[]
        candidates(): readonly Candidate[]
        adding(): readonly Adding[]
        add(target: string): void
        invite(): Invite
        remove(machine: string): void
        start(machine: string, folder: string, prompt?: string, options?: { readonly agentType?: string; readonly id?: string }): Started
        move(session: string, machine: string): Moved
      }
      events: { Change: { readonly part: 'machines' | 'adding' } }
    }
    'anyhost/KeyValue': {
      methods: {
        all(store: string): Readonly<Record<string, unknown>>
        get(store: string, key: string): unknown
        set(store: string, key: string, value: unknown): void
        remove(store: string, key: string): void
      }
      events: { Change: { readonly store: string; readonly keys: readonly string[] } }
    }
  }
}
