const [url = '', seconds = '10', out = '/tmp/ahprof/profile.json'] = process.argv.slice(2)
const ws = new WebSocket(url)
let id = 0
const send = (method: string, params: object = {}): void => ws.send(JSON.stringify({ id: ++id, method, params }))
type Frame = { readonly name: string; readonly url: string; readonly line: number }
const keyOf = (f: Frame): string => `${f.name || '(anon)'} ${String(f.url).split('/').slice(-2).join('/')}:${f.line}`
ws.onopen = () => {
  send('Inspector.enable')
  send('Inspector.initialized')
  send('ScriptProfiler.startTracking', { includeSamples: true })
  setTimeout(() => send('ScriptProfiler.stopTracking'), Number(seconds) * 1000)
}
ws.onerror = (event) => console.error('ws error', String((event as ErrorEvent).message ?? event))
ws.onclose = (event) => console.error('ws closed', event.code, event.reason)
ws.onmessage = async (event) => {
  const message = JSON.parse(String(event.data))
  if (message.error) console.error('error', JSON.stringify(message).slice(0, 300))
  if (message.method !== 'ScriptProfiler.trackingComplete') return
  await Bun.write(out, JSON.stringify(message.params))
  const traces: { readonly timestamp: number; readonly stackFrames: Frame[] }[] = message.params.samples?.stackTraces ?? []
  const self = new Map<string, number>()
  const total = new Map<string, number>()
  for (const { stackFrames } of traces) {
    const top = stackFrames[0]
    if (top !== undefined) self.set(keyOf(top), (self.get(keyOf(top)) ?? 0) + 1)
    for (const key of new Set(stackFrames.map(keyOf))) total.set(key, (total.get(key) ?? 0) + 1)
  }
  const listed = (counts: Map<string, number>): string => [...counts].sort((a, b) => b[1] - a[1]).slice(0, 45).map(([key, n]) => `${n} ${key}`).join('\n')
  console.log(`samples ${traces.length}\n--- self\n${listed(self)}\n--- total\n${listed(total)}`)
  ws.close()
  process.exit(0)
}
