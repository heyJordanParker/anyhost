declare module 'claude-code' {
  interface CmodInterfaces {
    'cmod/BoardHost': {
      methods: { host(): { url: string; token: string } }
      events: {}
    }
  }
}
