const token = JSON.parse(await Bun.file(`${process.env.HOME}/.config/cloudflare/config/default.json`).text()).oauth_token
const account = JSON.parse(await Bun.$`cf auth whoami`.quiet().text()).accounts[0].id
const rows: string[] = []
for (let h = 0; h < 24; h += 1) {
  const from = new Date(Date.UTC(2026, 11, 14, h)).toISOString(), to = new Date(Date.UTC(2026, 11, 14, h + 1)).toISOString()
  const query = `{ viewer { accounts(filter:{accountTag:"${account}"}) { r2OperationsAdaptiveGroups(limit:10000, filter:{datetime_geq:"${from}", datetime_lt:"${to}", bucketName:"eu_anyhost", actionType_in:["PutObject","ListObjects"]}) { sum { requests } dimensions { actionType objectName } } } } }`
  const answer = await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query }) })).json() as any
  const groups = answer.data.viewer.accounts[0].r2OperationsAdaptiveGroups as { sum: { requests: number }; dimensions: { actionType: string; objectName: string } }[]
  const count = (test: (name: string, action: string) => boolean) => groups.filter(({ dimensions }) => test(dimensions.objectName ?? '', dimensions.actionType)).reduce((all, { sum }) => all + sum.requests, 0)
  const journals = (kind: string) => count((name, action) => action === 'PutObject' && name.startsWith('journals/') && name.split('/')[2] === kind)
  const devices = [...new Set(groups.filter(({ dimensions }) => (dimensions.objectName ?? '').startsWith('sessions/')).map(({ dimensions }) => dimensions.objectName.split('/')[1].slice(0, 4)))]
  rows.push([String(h).padStart(2, '0'), count((_, a) => a !== 'ListObjects') + count((_, a) => a === 'ListObjects'), count((n, a) => a === 'PutObject' && n.startsWith('journals/')), journals('hot'), journals('sealed'), journals('compacted'), journals('next'), count((n, a) => a === 'PutObject' && /^journals\/[^/]+\/rewritten/.test(n)), count((n, a) => a === 'PutObject' && n.startsWith('batches/')), ...['6649', '3043', 'f8a7'].map((d) => count((n, a) => a === 'PutObject' && n.startsWith(`sessions/${d}`))), devices.join(',')].join('\t'))
}
console.log('hour\tclassA\tjournals\thot\tsealed\tcompacted\tnext\tmarker\tbatches\tidx6649\tidx3043\tidx?\tindex devices')
console.log(rows.join('\n'))
