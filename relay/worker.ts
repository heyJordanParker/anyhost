import { Pool, conditionalPut, healthOf, meteredBucket, refuse, reply, type Bucket, type Env, type R2Call } from './pool.ts'
import { tokenOf } from './protocol.ts'

export { Pool }

const OBJECTS = '/v1/objects/'

type Metered = { readonly bucket: Bucket; readonly calls: R2Call[] }

const metered = (env: Env): Metered => {
  const calls: R2Call[] = []
  return { bucket: meteredBucket(env.BUCKET, (call) => void calls.push(call)), calls }
}

async function billRest(pool: DurableObjectStub<Pool>, { calls }: Metered, billed: readonly R2Call[]): Promise<void> {
  const rest = [...calls]
  for (const call of billed) {
    const at = rest.findIndex(({ action, key }) => action === call.action && key === call.key)
    if (at >= 0) rest.splice(at, 1)
  }
  if (rest.length > 0) await pool.meter(rest)
}

async function putObject(env: Env, pool: DurableObjectStub<Pool>, key: string, request: Request): Promise<Response> {
  if (!request.headers.has('content-length')) return reply(refuse(411, 'length_required', 'A PUT of an object names its Content-Length.'))
  const holder = request.headers.get('x-anyhost-holder') ?? undefined
  const billed: R2Call[] = [{ action: 'PutObject', key }]
  using authorized = await pool.authorize(tokenOf(request.headers.get('authorization')), request.headers.get('x-anyhost-version'), holder, billed)
  if ('refused' in authorized) return reply(authorized.refused)
  const bucket = metered(env)
  const written = await conditionalPut(bucket.bucket, key, request.body, request.headers).finally(() => billRest(pool, bucket, billed))
  if ('stored' in written) return Response.json({ etag: written.stored.etag })
  return reply(refuse(412, 'precondition', `${key} failed the request's If-Match or If-None-Match.`, written.etag === undefined ? {} : { etag: written.etag }))
}

async function getObject(env: Env, pool: DurableObjectStub<Pool>, key: string, request: Request): Promise<Response> {
  using authorized = await pool.authorize(tokenOf(request.headers.get('authorization')), request.headers.get('x-anyhost-version'), undefined, [{ action: 'GetObject', key } satisfies R2Call])
  if ('refused' in authorized) return reply(authorized.refused)
  const object = await env.BUCKET.get(key, { range: request.headers }).catch((error: unknown) => {
    if (error instanceof Error && error.message.endsWith('(10039)')) return undefined
    throw error
  })
  if (object === undefined) return reply(refuse(416, 'invalid', `${key} has no bytes in ${request.headers.get('range')}.`))
  if (object === null) return reply(refuse(404, 'missing', `No object ${key} is in the bucket.`))
  const headers = new Headers({ 'content-type': 'application/octet-stream', etag: object.httpEtag, 'last-modified': object.uploaded.toUTCString(), 'accept-ranges': 'bytes' })
  const { offset, end } = servedOf(object.range, object.size)
  if (offset === 0 && end === object.size) return new Response(object.body, { headers })
  headers.set('content-range', `bytes ${offset}-${end - 1}/${object.size}`)
  return new Response(object.body, { status: 206, headers })
}

const MAX_PARTS = 10_000

async function multipart(env: Env, pool: DurableObjectStub<Pool>, key: string, request: Request, query: URLSearchParams): Promise<Response> {
  using authorized = await pool.authorize(tokenOf(request.headers.get('authorization')), request.headers.get('x-anyhost-version'))
  if ('refused' in authorized) return reply(authorized.refused)
  const bucket = metered(env)
  try {
    return await multipartOn(bucket.bucket, key, request, query)
  } finally {
    await billRest(pool, bucket, [])
  }
}

async function multipartOn(bucket: Bucket, key: string, request: Request, query: URLSearchParams): Promise<Response> {
  const isAbsentAsked = request.headers.get('if-none-match') === '*'
  const present = (): Response => reply(refuse(412, 'precondition', `${key} is in the bucket, and the upload asked If-None-Match: *.`))
  if (request.method === 'POST' && query.has('uploads')) {
    if (isAbsentAsked && (await bucket.head(key)) !== null) return present()
    return Response.json({ uploadId: (await bucket.createMultipartUpload(key)).uploadId })
  }
  const uploadId = query.get('uploadId')
  if (uploadId === null || uploadId === '') return reply(refuse(400, 'invalid', `A part, a complete or an abort of ${key} names its uploadId.`))
  const upload = bucket.resumeMultipartUpload(key, uploadId)
  if (request.method === 'PUT') {
    const partNumber = Number(query.get('partNumber'))
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) return reply(refuse(400, 'invalid', `A part's partNumber is a whole number from 1 to ${MAX_PARTS}.`))
    if (!request.headers.has('content-length') || request.body === null) return reply(refuse(411, 'length_required', 'A part names its Content-Length.'))
    return Response.json({ etag: (await upload.uploadPart(partNumber, request.body)).etag })
  }
  if (request.method === 'POST') {
    const body: unknown = await request.json().catch(() => undefined)
    const parts = typeof body === 'object' && body !== null && Array.isArray((body as { parts?: unknown }).parts) ? (body as { parts: unknown[] }).parts : undefined
    if (parts === undefined || !parts.every((part) => typeof part === 'object' && part !== null && Number.isInteger((part as R2UploadedPart).partNumber) && typeof (part as R2UploadedPart).etag === 'string')) {
      return reply(refuse(400, 'invalid', 'A complete names its parts as [{"partNumber":1,"etag":"<etag>"}].'))
    }
    if (isAbsentAsked && (await bucket.head(key)) !== null) {
      await upload.abort()
      return present()
    }
    return Response.json({ etag: (await upload.complete(parts as R2UploadedPart[])).etag })
  }
  await upload.abort()
  return Response.json({})
}

function servedOf(range: R2Range | undefined, size: number): { readonly offset: number; readonly end: number } {
  const { offset = 0, length, suffix } = (range ?? {}) as { readonly offset?: number; readonly length?: number; readonly suffix?: number }
  if (suffix !== undefined) return { offset: Math.max(0, size - suffix), end: size }
  return { offset, end: length === undefined ? size : Math.min(size, offset + length) }
}

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url)
  const pool = env.POOL.get(env.POOL.idFromName('pool'))
  if (pathname === '/v1/health' && request.method === 'GET') return Response.json(healthOf(env))
  if (pathname === '/v1/join' && request.method === 'POST') {
    const body: unknown = await request.json().catch(() => undefined)
    return reply(await pool.join(body, env.SETUP_CODE_SHA256))
  }
  if (pathname === '/v1/usage' && request.method === 'GET') return reply(await pool.usage(tokenOf(request.headers.get('authorization'))))
  if (pathname === '/v1/connect' && request.method === 'GET') {
    if (request.headers.get('upgrade') !== 'websocket') return reply(refuse(426, 'invalid', '/v1/connect opens a WebSocket.'))
    return await pool.fetch(request)
  }
  const query = new URL(request.url).searchParams
  const isMultipart = query.has('uploads') || query.has('uploadId')
  if (pathname.startsWith(OBJECTS) && pathname.length > OBJECTS.length && (isMultipart ? ['POST', 'PUT', 'DELETE'].includes(request.method) : request.method === 'PUT' || request.method === 'GET')) {
    let key: string
    try {
      key = decodeURIComponent(pathname.slice(OBJECTS.length))
    } catch {
      return reply(refuse(400, 'invalid', `${pathname} names no key the relay can decode.`))
    }
    if (isMultipart) return await multipart(env, pool, key, request, query)
    return request.method === 'PUT' ? await putObject(env, pool, key, request) : await getObject(env, pool, key, request)
  }
  return reply(refuse(404, 'missing', `The relay has no route ${request.method} ${pathname}.`))
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await route(request, env)
    } catch (error) {
      console.error(`${request.method} ${new URL(request.url).pathname} failed: ${String(error)}`)
      return reply(refuse(503, 'unavailable', `The relay failed: ${String(error)}`))
    }
  },
} satisfies ExportedHandler<Env>
