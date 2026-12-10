import { expect } from 'bun:test'
import { test } from './test.ts'
import { memoryRelay } from './memory.ts'
import { cmodServeOf, machineFor, serveOn, withCmod, WORKER } from './program.ts'

type Host = { readonly url: string; readonly token: string }

test("anyhost hosts cmod's Board in its relay: cmod/BoardHost answers the Board's address and this machine's token, and a post in a thread labeled wake=<session> reaches that session as a note through cmod", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER)
  const cmod = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await cmod.provides('cmod/BoardHost')
  const { url, token } = (await cmod.call('cmod/BoardHost', 'host')) as Host
  const session = crypto.randomUUID()

  const me = await fetch(`${url}/me`, { headers: { authorization: `Bearer ${token}` } })
  const posted = await fetch(`${url}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-board-profile': 'reviewer' },
    body: JSON.stringify({ channel: 'reviews', text: 'the review is done', labels: { wake: session } }),
  })
  await cmod.once(() => cmod.sent.length > 0)

  expect(url).toBe(`${relay.url}/v1/board`)
  expect(await me.json()).toMatchObject({ kind: 'person', handle: worker.env['ANYHOST_DEVICE_NAME'] })
  expect(posted.status).toBe(201)
  const [[to, note]] = cmod.sent as [[string, { readonly type: string; readonly text: string }]]
  expect(to).toBe(session)
  expect(note.type).toBe('note')
  expect(JSON.parse(note.text.replace(/^<board-event>/, '').replace(/<\/board-event>$/, ''))).toMatchObject({ type: 'message.posted', message: { text: 'the review is done', labels: { wake: session } } })
}, 120_000)
