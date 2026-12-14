const [from, to, bucket = 'eu_anyhost', budget = '24000'] = process.argv.slice(2)
if (from === undefined || to === undefined) throw new Error('r2-class-a takes <from> <to> [bucket] [budget], as 2026-12-15T00:00:00Z 2026-12-16T00:00:00Z.')
const who = JSON.parse(await Bun.$`cf auth whoami`.quiet().text()) as { authSource?: string; accounts?: { id: string }[] }
const file = /^OAuth token from (.+\.json)$/.exec(who.authSource ?? '')?.[1]
const token = file === undefined ? process.env['CLOUDFLARE_API_TOKEN'] : ((await Bun.file(file).json()) as { oauth_token: string }).oauth_token
const account = who.accounts?.[0]?.id
if (token === undefined || account === undefined) throw new Error(`cf holds no Cloudflare login this script can read: ${who.authSource ?? 'no login'}.`)
const CLASS_A = ['PutObject', 'ListObjects', 'CopyObject', 'CreateMultipartUpload', 'UploadPart', 'CompleteMultipartUpload', 'ListMultipartUploads', 'ListParts', 'ListBuckets', 'PutBucket', 'PutBucketCors', 'PutBucketLifecycleConfiguration']
type Group = { sum: { requests: number }; dimensions: { actionType: string; objectName?: string } }
const LIMIT = 10000
async function groupsBy(dimensions: string, start = from, end = to): Promise<Group[]> {
  const query = `{ viewer { accounts(filter:{accountTag:"${account}"}) { r2OperationsAdaptiveGroups(limit:${LIMIT}, filter:{datetime_geq:"${start}", datetime_lt:"${end}", bucketName:"${bucket}", actionType_in:${JSON.stringify(CLASS_A)}}) { sum { requests } dimensions { ${dimensions} } } } } }`
  const answer = (await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query }) })).json()) as { errors?: unknown; data?: { viewer: { accounts: { r2OperationsAdaptiveGroups: Group[] }[] } } }
  if (answer.errors !== undefined && answer.errors !== null) throw new Error(`Cloudflare's GraphQL refused the query: ${JSON.stringify(answer.errors)}`)
  return answer.data?.viewer.accounts[0]?.r2OperationsAdaptiveGroups ?? []
}
const sumOf = (groups: Group[], keyOf: (group: Group) => string): Map<string, number> => {
  const sums = new Map<string, number>()
  for (const group of groups) sums.set(keyOf(group), (sums.get(keyOf(group)) ?? 0) + group.sum.requests)
  return sums
}
const byAction = sumOf(await groupsBy('actionType'), ({ dimensions }) => dimensions.actionType)
const total = [...byAction.values()].reduce((all, count) => all + count, 0)
console.log(`R2 Class A for ${bucket} from ${from} to ${to}: ${total}, ${total <= Number(budget) ? 'at or under' : 'over'} ${budget}`)
for (const [action, count] of [...byAction].sort((a, b) => b[1] - a[1])) console.log(`${count}\t${action}`)
const HOUR_MS = 3_600_000
const hours: Group[][] = []
for (let at = Date.parse(from); at < Date.parse(to); at += HOUR_MS) hours.push(await groupsBy('actionType objectName', new Date(at).toISOString(), new Date(Math.min(at + HOUR_MS, Date.parse(to))).toISOString()))
const byFolder = sumOf(hours.flat(), ({ dimensions }) => `${dimensions.actionType} ${(dimensions.objectName ?? '').split('/')[0] ?? ''}`)
const cut = hours.filter((groups) => groups.length >= LIMIT).length
console.log(cut === 0 ? 'By the first folder of the key, read hour by hour:' : `By the first folder of the key, read hour by hour, ${cut} hours cut at ${LIMIT} keys:`)
for (const [key, count] of [...byFolder].sort((a, b) => b[1] - a[1])) console.log(`${count}\t${key}`)
