const map = JSON.parse(await Bun.file('/tmp/ahprof/b20/main.js.map').text()) as { sources: string[]; names: string[]; mappings: string }
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const decode = (s: string): number[] => { const out: number[] = []; let v = 0, shift = 0; for (const ch of s) { const d = B64.indexOf(ch); v += (d & 31) << shift; if (d & 32) shift += 5; else { out.push(v & 1 ? -(v >>> 1) : v >>> 1); v = 0; shift = 0 } } return out }
const lines: { col: number; src: number; line: number; name: number }[][] = []
let src = 0, sl = 0, name = 0
for (const lineText of map.mappings.split(';')) { let col = 0; const segs: { col: number; src: number; line: number; name: number }[] = []; for (const seg of lineText.split(',')) { if (!seg) continue; const f = decode(seg); col += f[0]; if (f.length > 1) { src += f[1]; sl += f[2]; } if (f.length > 4) name += f[4]; segs.push({ col, src, line: sl, name: f.length > 4 ? name : -1 }) } lines.push(segs) }
const at = (line: number, column: number): string => { const segs = lines[line - 1] ?? []; let best = segs[0]; for (const s of segs) { if (s.col <= column - 1) best = s; else break } return best ? `${map.sources[best.src]?.split('/').slice(-2).join('/')}:${best.line + 1}` : '?' }
const profile = JSON.parse(await Bun.file(process.argv[2] ?? '').text())
const rewrite = (frame: string): string => frame.replace(/([^\s<]*)@(\d+):(\d+)/g, (_m, n, l, c) => `${n}[${at(Number(l), Number(c))}]`)
console.log(`samples ${profile.samples} cpuSecs ${profile.cpuSecs} wall ${profile.wallSecs}`)
for (const section of ['self', 'total']) { console.log(`--- ${section}`); for (const { frame, samples } of profile[section].slice(0, Number(process.argv[3] ?? 35))) console.log(samples, rewrite(frame)) }
console.log('--- stacks'); for (const { frame, samples } of profile.stacks.slice(0, 25)) console.log(samples, rewrite(frame))
