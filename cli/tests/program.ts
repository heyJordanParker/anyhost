import { afterAll } from 'bun:test'
import type { SpawnOptions, Subprocess } from 'bun'
import type { Database } from 'bun:sqlite'
import { dlopen, FFIType } from 'bun:ffi'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { openCapture, openDatabase, uploadSessions, type Capture, type Repository } from '../src/capture.ts'
import { commandOf, currentFolderOf, processes } from '../src/claude.ts'
import { type Device, type MachineRoots } from '../src/device.ts'
import { memoryDatabases, providerOf, type MemoryDatabases } from './database.ts'
import type { Relay } from '../src/relay.ts'
import { mergedValues, type Values } from '../src/documents.ts'
import { followMarks, MARKS_DATABASE, sharedFrom } from '../src/marks.ts'
import type { Marks, Shared } from '../src/shared.ts'
import { failTest, noCode, statusOn, until, type MemoryRelay } from './memory.ts'
import { whenTestEnds } from './test.ts'
import { TIMES } from './times.ts'

const folders: string[] = []

export const temporaryFolder = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'anyhost-test-'))
  folders.push(folder, realpathSync(folder))
  return folder
}

const isGone = (error: unknown): boolean => ['ESRCH', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')
const kill = (pid: number): void => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch (error) {
    if (!isGone(error)) throw error
  }
}

export function spawnForTest<const In extends SpawnOptions.Writable = 'ignore', const Out extends SpawnOptions.Readable = 'pipe', const Err extends SpawnOptions.Readable = 'inherit'>(
  argv: string[],
  options: SpawnOptions.SpawnOptions<In, Out, Err> = {},
): Subprocess<In, Out, Err> {
  const child = Bun.spawn(argv, { ...options, env: { ...TIMES, ...(options.env ?? process.env) }, detached: true })
  sessions.add(child.pid)
  whenTestEnds(async () => {
    if (argv.includes('--coverage') && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGUSR2')
      await Promise.race([child.exited, Bun.sleep(5000)])
    }
    killSession(child.pid)
    await child.exited
    killSession(child.pid)
  })
  return child
}

const libc = dlopen(process.platform === 'linux' ? 'libc.so.6' : '/usr/lib/libSystem.B.dylib', { getsid: { args: [FFIType.i32], returns: FFIType.i32 } })
const sessions = new Set<number>()
const sessionOf = (pid: number): number => libc.symbols.getsid(pid)

const killSession = (session: number): void => {
  kill(-session)
  for (const { pid } of processes()) if (sessionOf(pid) === session) kill(pid)
}

export const killMachine = (machine: { readonly child: Subprocess }): void => kill(-machine.child.pid)

export const childrenOf = (pid: number): number[] => processes().flatMap((each) => (each.parent === pid ? [each.pid] : []))

const LEAK_CHECK_MS = 60_000
const ENDING_MS = 10_000

export function processesLeftBehind(): { readonly pid: number; readonly command: string }[] {
  const running = processes()
  const parentOf = new Map(running.map(({ pid, parent }) => [pid, parent]))
  const isDescendant = (pid: number): boolean => {
    for (let at = parentOf.get(pid); at !== undefined && at > 1; at = parentOf.get(at)) if (at === process.pid) return true
    return false
  }
  const isInFolder = (path: string): boolean => folders.some((folder) => path === folder || path.startsWith(`${folder}/`))
  const namesFolder = (command: string): boolean => folders.some((folder) => command.includes(`${folder}/`))
  return running
    .map(({ pid }) => ({ pid, command: commandOf(pid) }))
    .filter(({ pid, command }) => pid !== process.pid && (sessions.has(sessionOf(pid)) || isDescendant(pid) || isInFolder(currentFolderOf(pid)) || namesFolder(command)))
}

afterAll(async () => {
  let left = processesLeftBehind()
  for (const started = Date.now(); left.length > 0 && Date.now() - started < ENDING_MS; left = processesLeftBehind()) await Bun.sleep(100)
  const named = left.map(({ pid, command }) => {
    const [parent, group, ...started] = Bun.spawnSync(['ps', '-o', 'ppid=,pgid=,lstart=', '-p', String(pid)]).stdout.toString().trim().split(/\s+/)
    return `${pid} ${command} (parent ${parent}, group ${group}, started ${started.join(' ')}, in ${currentFolderOf(pid)})`
  })
  for (const { pid } of left) kill(pid)
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
  if (left.length > 0) throw new Error(`The tests of this file left ${left.length} processes running, which are killed now: ${named.join('; ')}`)
}, LEAK_CHECK_MS)

export const STANDIN = [process.execPath, join(import.meta.dir, 'standin.ts')]
const STANDIN_SH = STANDIN.map((part) => `'${part}'`).join(' ')
const UNKNOWN_CMOD_COMMAND = `*) printf 'cmod: "%s" is not a command.\\n\\nUsage: cmod <command> [arguments]\\n\\n  install     Install any plugin through Claude Code.\\n' "$1" >&2; exit 1 ;;`
const FAKE_CMOD_SESSIONS = `faked="$(dirname "$(command -v hc)")/.."
if [ "$1 $2 $4" = "sessions update --pinned" ]; then
  echo "$*" >> "$faked/cmod.log"
  exit 0
fi
if [ "$1 $2" = "sessions list" ]; then echo "$*" >> "$faked/lists.log"; fi
case "$1 $2 $3" in
  "sessions list --every-project")
    case "$*" in *--since*) ;; *) if [ -f "$faked/cmod.asleep" ]; then cat "$faked/cmod.asleep"; exit 0; fi ;; esac
    cat "$faked/cmod.ended" 2>/dev/null || echo '[]'
    exit 0 ;;
esac
if [ "$1 $2" = "sessions list" ]; then exec ${STANDIN_SH} list "$faked"; fi
if [ "$1 $2" = "sessions wait" ]; then shift 2; exec ${STANDIN_SH} wait "$faked" "$@"; fi
if [ "$1 $2 $3" = "sessions current --json" ]; then
  if [ -z "$CLAUDE_CODE_SESSION_ID" ]; then echo 'cmod sessions: this command runs in no Claude Code session.' >&2; exit 1; fi
  printf '{"id":"%s"}' "$CLAUDE_CODE_SESSION_ID"
  exit 0
fi
if [ "$1 $2" = "sessions release" ] && grep -qx "$3" "$faked/cmod.unowned" 2>/dev/null; then echo "cmod sessions: Session $3 runs in a process cmod did not open, so cmod does not release it. cmod sessions end $3 ends it" >&2; exit 1; fi
if [ "$1 $2" = "sessions start" ] || [ "$1 $2" = "sessions open" ] || [ "$1 $2" = "sessions release" ] || [ "$1 $2" = "sessions end" ]; then
  echo "$*" >> "$(dirname "$(command -v hc)")/../cmod.log"
  echo "$2 as \${CLAUDE_CODE_SESSION_ID:-\${CMOD_AS:-nobody}}" >> "$faked/accounts.log"
  verb="$2"
  shift 2
  if [ "$verb" = release ] || [ "$verb" = end ]; then
    for record in "$CLAUDE_CONFIG_DIR"/sessions/*.json; do
      grep -q "\\"sessionId\\":\\"$1\\"" "$record" 2>/dev/null || continue
      kill "$(basename "$record" .json)" 2>/dev/null
      rm -f "$record"
    done
    if [ "$2" = --message ]; then echo "$1 $3" >> "$faked/endings.log"; fi
    if [ -f "$faked/cmod.killed" ]; then cat "$faked/cmod.killed" >> "$faked/events.jsonl"; fi
    if grep -qx "$1" "$faked/cmod.tasks" 2>/dev/null; then echo "cmod sessions: cmod reached no device that runs a task of $1, so it still runs." >&2; exit 1; fi
    exit 0
  fi
  if [ "$verb" = open ]; then
    session="$1"
    for record in "$CLAUDE_CONFIG_DIR"/sessions/*.json; do grep -q "\\"sessionId\\":\\"$session\\"" "$record" 2>/dev/null && kill -0 "$(basename "$record" .json)" 2>/dev/null && exit 0; done
    transcript="$(find "$CLAUDE_CONFIG_DIR/projects" -name "$session.jsonl" 2>/dev/null | head -n 1)"
    cwd="$(grep -o '"cwd":"[^"]*"' "$transcript" 2>/dev/null | tail -n 1 | cut -d '"' -f 4)"
    exec hc run --bg --json --no-parent --label "cmod.session=$session" --cwd "\${cwd:-$HOME}" -- claude --resume "$session" > /dev/null
  fi
  prompt=''; parent=''; cwd=''; session=''; rest=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --parent) parent="$2"; shift ;;
      --cwd) cwd="$2"; shift ;;
      --id) session="$2"; shift ;;
      --title|--model|--effort) rest="$rest $1 $2"; shift ;;
      *) prompt="$1" ;;
    esac
    shift
  done
  projects="$CLAUDE_CONFIG_DIR/projects/$(printf %s "$cwd" | sed 's/[^a-zA-Z0-9]/-/g')"
  mkdir -p "$projects"
  if [ -n "$parent" ]; then printf '{"type":"system","subtype":"informational","content":"<cmod_session_metadata>{\\\\"harness\\\\":\\\\"claude-code\\\\",\\\\"parent\\\\":\\\\"%s\\\\",\\\\"isHeadless\\\\":false,\\\\"metadata\\\\":{}}</cmod_session_metadata>"}\\n' "$parent" >> "$projects/$session.jsonl"; fi
  if [ -n "$prompt" ]; then
    export FAKE_STARTS_BUSY=1
    ${STANDIN_SH} entry user "$session" "$prompt" "$cwd" >> "$projects/$session.jsonl"
  fi
  exec hc run --bg --json --no-parent --label "cmod.session=$session" --cwd "$cwd" -- claude$rest --session-id "$session" \${prompt:+"$prompt"} > /dev/null
fi`
export const PASS_MS = '2000'
export const SESSION = '11111111-2222-3333-4444-555555555555'
export const roots = (home: string): MachineRoots => ({ home, claudeHome: join(home, '.claude'), claudeTmp: join(home, 'tmp'), codexHome: join(home, '.codex') })
export const DAILY_LIMIT = "Cloudflare refuses the relay with its error 1027: the relay's Worker reached the Free plan's limit of 100,000 requests a day, which resets at 00:00 UTC."
export const REQUESTS_LIMIT = "Cloudflare refuses the relay's Durable Object: it reached the Free plan's 100,000 requests of the day, which Cloudflare resets after 00:00 UTC. The program keeps every change meanwhile and uploads it once the relay answers."
export const ROWS_LIMIT = "Cloudflare refuses the relay's database: it read the Free plan's 5,000,000 rows of the day, which resets at 00:00 UTC. The program keeps every change meanwhile and uploads it once the relay answers."
export const decoder = new TextDecoder()
export const textOfFrame = (frame: Uint8Array): string => decoder.decode(zstdDecompressSync(frame))
export const HOST: Device = { id: 'device-host', name: 'anyhost-a', os: 'linux', arch: 'arm64' }
export const CLI = join(import.meta.dir, '..', 'src', 'main.ts')
const COVERAGE = process.env['ANYHOST_COVERAGE_DIR']
export const programRun = (env: Record<string, string>, ...args: string[]): { readonly argv: string[]; readonly env: Record<string, string> } =>
  COVERAGE === undefined || args[0] !== 'serve' ? { argv: ['bun', CLI, ...args], env } : { argv: ['bun', 'test', '--coverage', '--coverage-reporter=lcov', `--coverage-dir=${join(COVERAGE, crypto.randomUUID())}`, join(import.meta.dir, '..', 'coverage', 'program.test.ts')], env: { ...env, ANYHOST_COVERED_ARGV: JSON.stringify(args) } }

export const keyOf = (repository: string, root?: string): Repository => ({ repository, repositoryUrl: `git@${repository.replace('/', ':')}.git`, ...(root === undefined ? {} : { root }) })

export const cmodNames = (named: ReadonlyMap<string, Repository>): Capture['repositoryOf'] => async ({ folder }) => named.get(folder) ?? null

function importedMarks(relay: Relay, db: Database, device: Device): Marks {
  const databases = memoryDatabases(device as unknown as Parameters<typeof memoryDatabases>[0])
  const marks = followMarks({ relay, db, changed: () => undefined, keyValueChanged: () => undefined, failed: (error) => { throw error } })
  void databases.create({ name: MARKS_DATABASE, isReplicated: true }).then(() => {
    databases.put(MARKS_DATABASE, { id: 'imported', body: { shared: { value: true, at: new Date(0).toISOString() } }, base: null })
    return marks.open(providerOf(databases))
  })
  return marks
}

export function captureOn(device: Device, relay: MemoryRelay, home = join(temporaryFolder(), 'home'), state = join(temporaryFolder(), 'state'), code = noCode, compactLagMs?: number, repositoryOf: Capture['repositoryOf'] = async () => null, options: Parameters<typeof openCapture>[3] = {}) {
  const roots: MachineRoots = { home, claudeHome: join(home, '.claude'), claudeTmp: join(home, 'tmp', 'claude-1000'), codexHome: join(home, '.codex') }
  const connected = relay.connect(device, roots)
  const db = openDatabase(state)
  return { roots, capture: openCapture(connected, device, roots, { db, marks: importedMarks(connected, db, device), code, codeEveryMs: 0, repositoryOf, ...options, ...(compactLagMs === undefined ? {} : { compactLagMs }) }) }
}
export const uploadFiles = (capture: Capture, session: string, ...paths: string[]): Promise<Set<string>[]> =>
  Promise.all(uploadSessions(capture, [{ session, tool: 'claude', paths: new Set(paths) }], failTest).map(([, left]) => left))

export const script = (path: string, text: string): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  chmodSync(path, 0o755)
  return path
}

export const fakeHc = (folder: string): string => `#!/bin/bash
F='${folder}'
mkdir -p "$F/terminals"
echo "$*" >> "$F/calls.log"
if [ -n "$CLAUDECODE$CLAUDE_CODE_CHILD_SESSION$CLAUDE_CODE_SESSION_ID" ]; then echo "$1" >> "$F/marked.log"; fi
if [ "$1" = run ] && [ -n "$CMOD_MOD$CMOD_PROGRAM$CMOD_DATA$CMOD_CACHE" ]; then echo "$*" >> "$F/identity.log"; fi
entry() {
  ${STANDIN_SH} entry "$@"
}
land() {
  read -r owner pid cwd < "$F/terminals/$1"
  record="$CLAUDE_CONFIG_DIR/sessions/$pid.json"
  transcript="$(find "$CLAUDE_CONFIG_DIR/projects" -name "$owner.jsonl" 2>/dev/null | head -n 1)"
  if [ -z "$transcript" ]; then
    folder="$(sed 's/[^a-zA-Z0-9]/-/g' "$F/cwds/$1" 2>/dev/null)"
    transcript="$CLAUDE_CONFIG_DIR/projects/\${folder:--}/$owner.jsonl"
    mkdir -p "$(dirname "$transcript")"
  fi
  kind=user
  if [ -e "$record" ] && grep -q '"status":"busy"' "$record"; then kind=enqueue; fi
  entry "$kind" "$owner" "$2" >> "$transcript"
  if [ -e "$record" ]; then sed 's/"status":"idle"/"status":"busy"/' "$record" > "$record.new" && mv "$record.new" "$record"; fi
}
case "$1" in
  ls)
    wanted="\${4#anyhost.session=}"
    found=''
    for terminal in "$F"/terminals/*; do
      [ -e "$terminal" ] || continue
      read -r owner pid cwd < "$terminal"
      if [ "$owner" = "$wanted" ] && kill -0 "$pid" 2>/dev/null; then found="{\\"address\\":\\"$(basename "$terminal")\\"}"; fi
    done
    printf '{"terminals":[%s]}' "$found"
    exit 0 ;;
  send)
    left="$(cat "$F/unsettled" 2>/dev/null || echo 0)"
    if [ "$left" -gt 0 ]; then
      echo $((left - 1)) > "$F/unsettled"
      echo "{\\"error\\":{\\"kind\\":\\"unavailable\\",\\"message\\":\\"$2 is still starting: its output has not settled\\"}}" >&2
      exit 5
    fi
    mkdir -p "$F/boxes"
    if [ -e "$F/swallows" ]; then rm "$F/swallows"; printf '%s' "$3" > "$F/boxes/$2"; else land "$2" "$3"; fi
    echo "$2 $3" >> "$F/sent.log"
    if [ -p "$F/sent.fifo" ]; then echo "$2 $3" > "$F/sent.fifo"; fi
    exit 0 ;;
  keys)
    echo "\${*:2}" >> "$F/keys.log"
    if [ "\${*: -1}" = enter ] && [ -s "$F/boxes/$2" ]; then land "$2" "$(cat "$F/boxes/$2")"; rm "$F/boxes/$2"; fi
    exit 0 ;;
  kill) read -r owner pid cwd < "$F/terminals/$2"; kill -9 "$pid"; exit 0 ;;
  read)
    read -r owner pid cwd < "$F/terminals/$2"
    printf 'screen of %s\\n\\n\\n%s\\n' "$owner" "$(tail -n 1 "$F/sent.log" 2>/dev/null | cut -d ' ' -f 2-)"
    if [ -s "$F/boxes/$2" ]; then printf '\u276f %s\\n' "$(cat "$F/boxes/$2")"; fi
    exit 0 ;;
  get)
    if [ -e "$F/unanswered" ]; then echo '{"error":{"kind":"unavailable","message":"herdr-core is starting"}}' >&2; exit 5; fi
    if [ ! -e "$F/terminals/$2" ]; then echo "{\\"error\\":{\\"kind\\":\\"not_found\\",\\"message\\":\\"no terminal $2\\"}}" >&2; exit 3; fi
    read -r owner pid cwd < "$F/terminals/$2"
    state=finished
    if kill -0 "$pid" 2>/dev/null; then state=live; fi
    space=''
    if [ -e "$F/placed/$2" ]; then space=",\\"herdr.space\\":\\"$(cat "$F/placed/$2")\\""; fi
    label=anyhost.session
    if [ -e "$F/runners/$2" ]; then label=cmod.session; fi
    printf '{"state":"%s","pid":%s,"cwd":"%s","labels":{"%s":"%s"%s}}' "$state" "$pid" "\${cwd:-/}" "$label" "$owner" "$space"
    exit 0 ;;
  machine) printf '{"machines":[]}'; exit 0 ;;
  label) shift; echo "$*" >> "$F/labels.log"; for pair in "\${@:2}"; do case "$pair" in herdr.space=*) mkdir -p "$F/placed"; printf %s "\${pair#herdr.space=}" > "$F/placed/$1" ;; esac; done; exit 0 ;;
  exec) if [ "$2 $3" = "env -0" ]; then cat "$F/core.env" 2>/dev/null; exit 0; fi; exit 2 ;;
  events)
    touch "$F/events.jsonl"
    if ! head -n 1 "$F/events.jsonl" | grep -q '"terminals"'; then echo '{"seq":0,"terminals":[]}'; fi
    tail -n +1 -f "$F/events.jsonl" &
    trap 'kill $! 2>/dev/null' EXIT
    trap 'exit 0' TERM INT HUP
    while kill -0 "$PPID" 2>/dev/null; do sleep 1; done
    exit 0 ;;
  run) ;;
  *) exit 2 ;;
esac
args=("$@")
cwd=''
session=''
last=0
for ((i = 0; i < \${#args[@]}; i++)); do
  case "\${args[i]}" in
    --cwd) cwd="\${args[i + 1]}" ;;
    --label) case "\${args[i + 1]}" in herdr.space=*) space="\${args[i + 1]#herdr.space=}" ;; anyhost.session=*) session="\${args[i + 1]#anyhost.session=}" ;; cmod.session=*) session="\${args[i + 1]#cmod.session=}"; runner=1 ;; esac ;;
    --) last=$i ;;
  esac
done
command="\${args[*]:last+1}"
echo "$session $space" >> "$F/spaces.log"
echo "$(date +%s%N) $cwd $session $command" >> "$F/hc.log"
if [ -e "$F/hang" ]; then sleep "$(cat "$F/hang")"; fi
if [ -e "$F/fail" ]; then cat "$F/fail" >&2; exit 1; fi
if [ -e "$F/appends" ]; then cat "$F/appends" >> "$(find "$CLAUDE_CONFIG_DIR/projects" -name "$session.jsonl" | head -n 1)"; fi
mkdir -p "$F/addresses"
next="$(ls "$F/terminals" | wc -l | tr -d ' ')"
until mkdir "$F/addresses/t$next" 2>/dev/null; do next=$((next + 1)); done
address="t$next"
attach=''
case "$command" in *" sessions attach "*) attach=1 ;; esac
running() {
  sleep 600 < /dev/null > /dev/null 2>&1 &
  pid=$!
  echo "$session $pid $cwd" > "$F/terminals/$address"
  mkdir -p "$F/cwds" "$F/runners"
  echo "$cwd" > "$F/cwds/$address"
  labels="{\\"anyhost.session\\":\\"$session\\"}"
  if [ -n "$runner" ]; then touch "$F/runners/$address"; labels='{}'; fi
  if [ -z "$attach" ]; then
    echo $pid >> "$F/copies"
    status=idle
    if [ -n "$FAKE_STARTS_BUSY" ]; then status=busy; fi
    printf '{"pid":%s,"sessionId":"%s","kind":"interactive","cwd":"%s","status":"%s"}' $pid "$session" "$cwd" "$status" > "$CLAUDE_CONFIG_DIR/sessions/$pid.json"
  fi
  told="$(printf '{"jsonrpc":"2.0","method":"event","params":{"type":"created","terminal":"%s","seq":0,"data":{"address":"%s","argv":[],"state":"live","pid":%s,"labels":%s,"foreground":{"argv":[],"pid":%s}}}}' "$address" "$address" $pid "$labels" $pid)"
  if [ -e "$F/untold" ]; then echo "$told" >> "$F/untold"; else echo "$told" >> "$F/events.jsonl"; fi
}
if [ -e "$F/unlisted" ]; then (while [ -e "$F/unlisted" ]; do sleep 0.1; done; running) < /dev/null > /dev/null 2>&1 &
else running; fi
printf '{"address":"%s","state":"live"}' "$address"
`

export async function machineFor(relay: MemoryRelay, device: Device, person: Record<string, unknown> = {}): Promise<{ readonly env: Record<string, string>; readonly socket: string; readonly folder: string; readonly token: string }> {
  const folder = temporaryFolder()
  const home = join(folder, 'home')
  mkdirSync(join(folder, 'tmp'), { recursive: true })
  mkdirSync(join(home, '.claude', 'sessions'), { recursive: true })
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  script(join(folder, 'bin', 'hc'), fakeHc(folder))
  script(join(folder, 'bin', 'tailscale'), "#!/bin/sh\necho 'Tailscale is stopped.' >&2\nexit 1\n")
  const env = {
    PATH: `${join(folder, 'bin')}:${process.env['PATH'] ?? ''}`,
    HOME: home,
    XDG_STATE_HOME: join(folder, 'state'),
    XDG_DATA_HOME: join(folder, 'data'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    CLAUDE_CODE_TMPDIR: join(folder, 'tmp'),
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CODE_EXECPATH: join(folder, 'bin', 'claude'),
    ANYHOST_DEVICE_ID: device.id,
    ANYHOST_DEVICE_NAME: device.name,
    ANYHOST_DEVICE_OS: device.os,
    ANYHOST_DEVICE_ARCH: device.arch,
    CMOD_MOD: 'anyhost',
    CMOD_PROGRAM: 'anyhost',
    ...(process.env['XDG_RUNTIME_DIR'] === undefined ? {} : { XDG_RUNTIME_DIR: process.env['XDG_RUNTIME_DIR'] }),
  }
  const token = await relay.join(device, roots(home))
  script(
    join(env.XDG_DATA_HOME, 'cmod', 'programs', 'cmod'),
    `#!/bin/sh\n${FAKE_CMOD_SESSIONS}\ncase "$*" in\n  "secrets get anyhost token") printf '%s' '${token}' ;;\n  "options get anyhost --json") [ -n "$CLAUDE_CODE_EXECPATH" ] || { echo 'cmod options: claude is not on PATH. Install it, then run the command again.' >&2; exit 1; }; printf '%s' '${JSON.stringify({ person: { uploadEvery: 5, ...person } })}' ;;\n  "device --json") printf '%s' '${JSON.stringify(device)}' ;;\n  ${UNKNOWN_CMOD_COMMAND}\nesac\n`,
  )
  mkdirSync(join(env.XDG_STATE_HOME, 'anyhost'), { recursive: true })
  writeFileSync(join(env.XDG_STATE_HOME, 'anyhost', 'relay.json'), JSON.stringify({ url: relay.url }))
  databasesOn(relay, device)
  const cmod = startCmodServe({ env }, relay)
  cmodServes.set(env, cmod)
  const linked = cmodServesOf.get(relay) ?? []
  for (const other of linked) void other.tell('cmod/Providers', 'Change', { interface: 'cmod/Database', device: { id: device.id, name: device.name } })
  cmodServesOf.set(relay, [...linked, cmod])
  cmodServesBySocket.set(join(env.XDG_STATE_HOME, 'anyhost', 'serve.sock'), cmod)
  return { env, socket: join(env.XDG_STATE_HOME, 'anyhost', 'serve.sock'), folder, token }
}

export async function serveOn(env: Record<string, string>): Promise<{ readonly address: string; readonly child: Subprocess; readonly logged: () => string; readonly logEnded: Promise<void>; readonly logs: (text: string) => Promise<void> }> {
  const run = programRun(env, 'serve')
  const child = spawnForTest(run.argv, { env: run.env, stdout: 'pipe', stderr: 'pipe' })
  let logged = ''
  const awaited = new Map<string, () => void>()
  const heard = (): void => {
    for (const [text, resolve] of awaited) if (logged.includes(text)) resolve()
  }
  const logEnded = (async () => {
    const text = new TextDecoder()
    for await (const chunk of child.stderr) {
      process.stderr.write(chunk)
      logged += text.decode(chunk, { stream: true })
      heard()
    }
  })()
  const logs = (text: string): Promise<void> =>
    new Promise((resolve, reject) => {
      awaited.set(text, resolve)
      heard()
      void logEnded.then(() => reject(new Error(`anyhost serve ended without logging ${JSON.stringify(text)}.`)))
    })
  const reader = child.stdout.getReader()
  let printed = ''
  while (!printed.replace(/^bun test v.*\n/, '').includes('\n')) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`anyhost serve exited, having printed ${JSON.stringify(printed)}.`)
    printed += decoder.decode(value)
  }
  reader.releaseLock()
  printed = printed.replace(/^bun test v.*\n/, '')
  return { address: printed.slice(0, printed.indexOf('\n')), child, logged: () => logged, logEnded, logs }
}

export async function anyhostOn(env: Record<string, string>, args: readonly string[], input = ''): Promise<{ readonly code: number; readonly out: string; readonly err: string }> {
  const run = programRun(env, ...args)
  const child = spawnForTest(run.argv, { env: run.env, stdin: new TextEncoder().encode(input), stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out, err }
}
export const OTHER_SESSION = '22222222-3333-4444-5555-666666666666'
export const CTO = 'c7000000-0000-4000-8000-000000000000'
const committedOf = (relay: MemoryRelay, session: string): Uint8Array[] =>
  relay.commits.flatMap((op) => {
    const body = relay.puts.find(({ key }) => key === op.key)?.body
    return body === undefined ? [] : op.frames.flatMap(({ session: each, position, length }) => (each === session ? [body.subarray(position, position + length)] : []))
  })
export const uploadsOf = (relay: MemoryRelay, session: string): number => committedOf(relay, session).length
export const isUploaded = (relay: MemoryRelay, session: string, text: string): boolean =>
  [...committedOf(relay, session), ...relay.puts.flatMap(({ key, body }) => (key.startsWith(`journals/${session}/`) ? [body] : []))].some((body) => textOfFrame(body).includes(text))
export const whenUploaded = (relay: MemoryRelay, isDone: () => boolean): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>()
  const held = relay.holdAnswer
  relay.holdAnswer = (op) => {
    if (isDone()) resolve()
    return held(op)
  }
  if (isDone()) resolve()
  return promise
}
export const isIndexed = async (relay: MemoryRelay, device: Device, session: string): Promise<boolean> =>
  decoder.decode((await relay.read(`sessions/${device.id}/index.json`)) ?? new Uint8Array()).includes(session)
export const problemsOn = async (socket: string): Promise<readonly string[]> => (await statusOn(socket)).problems
export const ranAnHourAgo = (machine: { readonly env: Record<string, string> }): void => {
  const heartbeat = join(machine.env['XDG_STATE_HOME'] ?? '', 'anyhost', 'heartbeat')
  writeFileSync(heartbeat, '')
  const hourAgo = new Date(Date.now() - 60 * 60_000)
  utimesSync(heartbeat, hourAgo, hourAgo)
}
export const LAPTOP: Device = { id: 'device-laptop', name: 'anyhost-b', os: 'linux', arch: 'arm64' }
export const WORKER: Device = { id: 'device-worker', name: 'anyhost-a', os: 'linux', arch: 'arm64' }
export const logOf = (folder: string, name: string): string[] => readFileSync(join(folder, name), { encoding: 'utf8', flag: 'a+' }).split('\n').filter((line) => line !== '')
export const loggedIn = (folder: string, name: string, line: string | ((logged: string) => boolean)): Promise<void> =>
  new Promise((resolve) => {
    const isLogged = (): boolean => logOf(folder, name).some(typeof line === 'string' ? (logged) => logged === line : line)
    if (isLogged()) return resolve()
    const watcher = watch(folder, () => {
      if (!isLogged()) return
      watcher.close()
      resolve()
    })
    whenTestEnds(() => watcher.close())
  })
export const stopsOf = (folder: string, session: string): number => logOf(folder, 'cmod.log').filter((line) => line === `sessions release ${session}` || line === `sessions end ${session}` || line.startsWith(`sessions end ${session} `)).length
type Run = { readonly at: number; readonly cwd: string; readonly session: string; readonly command: string }
const startsOn = (folder: string): Run[] =>
  logOf(folder, 'hc.log').map((line) => {
    const [at = '', cwd = '', session = '', ...command] = line.split(' ')
    return { at: Number(at), cwd, session, command: command.join(' ') }
  })
const isTab = ({ command }: Run): boolean => command.includes(' sessions attach ')
export const runsOn = (folder: string): Run[] => startsOn(folder).filter((run) => !isTab(run))
export const tabsOn = (folder: string): Run[] => startsOn(folder).filter(isTab)
export const startedOn = (machine: { readonly folder: string }): string => runsOn(machine.folder)[0]?.session ?? ''
export const copiesOn = (folder: string): { readonly pid: number; readonly isRunning: boolean }[] =>
  logOf(folder, 'copies').map((line) => ({ pid: Number(line), isRunning: Bun.spawnSync(['kill', '-0', line]).exitCode === 0 }))
export const terminalOn = (machine: { readonly folder: string }, address: string, session = SESSION, program: Subprocess = spawnForTest(['sleep', '600']), labels: Record<string, string> = { 'anyhost.session': session }): Subprocess => {
  mkdirSync(join(machine.folder, 'terminals'), { recursive: true })
  writeFileSync(join(machine.folder, 'terminals', address), `${session} ${program.pid}\n`)
  const data = { address, argv: [], state: 'live', pid: program.pid, labels, foreground: { argv: [], pid: program.pid } }
  appendFileSync(join(machine.folder, 'events.jsonl'), `${JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'created', terminal: address, seq: 0, data } })}\n`)
  return program
}

export type Moved = { readonly to: string; readonly step: string; readonly line: string }
export type Claimed = { readonly machine?: string; readonly move?: Moved }
export const claimOn = async (socket: string, session = SESSION): Promise<Claimed> => (await (await fetch(`http://localhost/claims/${session}`, { unix: socket })).json()) as Claimed
export const postTo = async (socket: string, path: string, body: object): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> => {
  const answer = await fetch(`http://localhost${path}`, { unix: socket, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
}
export type ListedAgent = { readonly id: string; readonly status: string; readonly holder: string; readonly deleted: boolean; readonly parent: string; readonly roles?: readonly { readonly name: string; readonly color: string }[]; readonly pinned: string; readonly board?: boolean }
export type ListedMachine = { readonly id: string; readonly connected: boolean }
type Listing = { readonly agents: readonly ListedAgent[]; readonly machines: readonly ListedMachine[]; readonly version: string }
async function watchListing(socket: string, isDone: (listed: Listing) => boolean | Promise<boolean>): Promise<void> {
  for (let version = ''; ; ) {
    const listed = (await (await fetch(`http://localhost/agents?after=${version}`, { unix: socket })).json()) as Listing
    if (await isDone(listed)) return
    version = listed.version
  }
}
export const watchList = (socket: string, isDone: (agents: readonly ListedAgent[]) => boolean | Promise<boolean>): Promise<void> => watchListing(socket, ({ agents }) => isDone(agents))
export async function idsUntil(socket: string, isDone: (ids: ReadonlySet<string>) => boolean): Promise<string[]> {
  const listed = new Set<string>()
  for (let version = ''; version === '' || !isDone(listed); ) {
    const answer = (await (await fetch(`http://localhost/agents?after=${version}`, { unix: socket })).json()) as Listing & { readonly since?: string; readonly removed?: readonly string[] }
    if (answer.since === undefined) listed.clear()
    for (const { id } of answer.agents) listed.add(id)
    for (const id of answer.removed ?? []) listed.delete(id)
    version = answer.version
  }
  return [...listed].toSorted()
}
export const watchMachines = (socket: string, isDone: (machines: readonly ListedMachine[]) => boolean): Promise<void> => watchListing(socket, ({ machines }) => isDone(machines))
export const hookOn = (socket: string, event: string, folder: string, session = SESSION, source = '', title = ''): ReturnType<typeof postTo> => {
  void cmodServesBySocket.get(socket)?.tell('cmod/Sessions', 'Change', { session, part: 'status' })
  return postTo(socket, '/sessions/changed', { session, folder, event, at: new Date().toISOString(), source, title })
}
export async function stepsOf(socket: string, until: ReadonlySet<string> = new Set(['moved', 'failed']), read: readonly string[] = []): Promise<{ readonly steps: string[]; readonly last: Moved }> {
  const steps = [...read]
  for (const started = Date.now(); Date.now() - started < 30_000; await Bun.sleep(10)) {
    const { move } = await claimOn(socket)
    if (move === undefined) continue
    if (steps.at(-1) !== move.step) steps.push(move.step)
    if (until.has(move.step)) return { steps, last: move }
  }
  throw new Error(`The move showed ${steps.join(', ')} and reached none of ${[...until].join(', ')} within 30 s.`)
}

export async function runningOn(relay: MemoryRelay, device = LAPTOP, person: Record<string, unknown> = {}, argv: string[] = ['sleep', '600'], env: Record<string, string> = {}) {
  const laptop = await machineFor(relay, device, person)
  const home = laptop.env['HOME'] ?? ''
  const cwd = join(home, 'work')
  mkdirSync(cwd, { recursive: true })
  writeFileSync(join(cwd, 'notes.txt'), 'the plan for the trip\n')
  const { child, logged } = await serveOn({ ...laptop.env, ...env })
  await until(() => relay.isConnected(device.id), 'the machine connecting')
  const transcript = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","cwd":"${cwd}","sessionId":"${SESSION}","message":{"role":"user","content":"Plan the trip"}}\n`)
  const claude = spawnForTest(argv)
  const HOOKS: Readonly<Record<string, string>> = { busy: 'turnStart', waiting: 'asked', idle: 'turnEnd', shell: 'turnEnd' }
  const record = (value: string, at = Date.now(), activity?: string): void =>
    writeFileSync(join(home, '.claude', 'sessions', `${claude.pid}.json`), JSON.stringify({ pid: claude.pid, sessionId: SESSION, kind: 'interactive', cwd, status: value, statusUpdatedAt: at, ...(activity === undefined ? {} : { activity }) }))
  const status = async (value: string, at = Date.now(), activity?: string): Promise<void> => {
    record(value, at, activity)
    await hookOn(laptop.socket, HOOKS[value] ?? 'turnEnd', cwd)
  }
  record('idle')
  await hookOn(laptop.socket, 'started', cwd)
  await until(async () => (await relay.claims()).get(SESSION) === device.id, 'the machine claiming the session', 15_000)
  await until(() => isIndexed(relay, device, SESSION), "the machine's index listing the session", 15_000)
  return { ...laptop, cwd, transcript, claude, status, child, logged }
}

export async function workerOn(relay: MemoryRelay, prepare: (folder: string) => void = () => undefined, device = WORKER) {
  const worker = await machineFor(relay, device)
  prepare(worker.folder)
  const served = await serveOn(worker.env)
  await until(() => relay.isConnected(device.id), 'the machine connecting')
  return { ...worker, ...served }
}
export const keepsWriting = (laptop: { readonly cwd: string; readonly transcript: string }): { readonly written: () => number; readonly stop: () => void } => {
  let lines = 0
  const writing = setInterval(() => appendFileSync(laptop.transcript, `{"type":"progress","cwd":"${laptop.cwd}","sessionId":"${SESSION}","line":${++lines}}\n`), 50)
  return { written: () => lines, stop: () => clearInterval(writing) }
}
export const DESKTOP: Device = { id: 'device-desktop', name: 'anyhost-c', os: 'linux', arch: 'arm64' }
export function tripOn(laptop: { readonly env: Record<string, string> }): string {
  const origin = join(temporaryFolder(), 'trip.git')
  const checkout = join(laptop.env['HOME'] ?? '', 'trip')
  const git = (...args: string[]): void => void Bun.spawnSync(['git', '-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args], { stderr: 'ignore' })
  git('init', '--bare', '-b', 'main', origin)
  git('clone', origin, checkout)
  mkdirSync(join(checkout, 'plans'), { recursive: true })
  writeFileSync(join(checkout, 'plans', 'route.md'), 'Lisbon, then Porto\n')
  git('-C', checkout, 'add', '.')
  git('-C', checkout, 'commit', '-m', 'Plan the route')
  git('-C', checkout, 'push', 'origin', 'main')
  return checkout
}
export function holdClones(machine: { readonly folder: string }): { readonly cloned: () => string[]; readonly release: () => void } {
  const held = join(machine.folder, 'clones.held')
  writeFileSync(held, '')
  script(
    join(machine.folder, 'bin', 'git'),
    `#!/bin/sh\n${Bun.which('git')} "$@"\nended=$?\nif [ "$1" = clone ]; then\n  for last; do :; done\n  echo "$last" >> '${join(machine.folder, 'clones.log')}'\n  while [ -f '${held}' ]; do sleep 0.05; done\nfi\nexit $ended\n`,
  )
  return { cloned: () => logOf(machine.folder, 'clones.log'), release: () => rmSync(held) }
}
export const sentOn = (folder: string): string[] => logOf(folder, 'sent.log')
export const terminalIn = (address: string, argv: readonly string[], labels: Readonly<Record<string, string>>, running: readonly string[] = argv) => ({ address, argv, state: 'live', pid: 4000, labels, foreground: { argv: running, pid: 4000 } })
export const coreEvent = (type: string, terminal: string, data: object) => ({ jsonrpc: '2.0', method: 'event', params: { type, terminal, data, seq: 0 } })
export const coreSays = (folder: string, ...lines: readonly object[]): void => appendFileSync(join(folder, 'events.jsonl'), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
export const sharedIn = async (relay: MemoryRelay): Promise<Shared> => {
  const databases = [...(databasesOf.get(relay)?.values() ?? [])].filter((each) => each.names().includes(MARKS_DATABASE))
  const documentsIn = (id: string) => databases.flatMap((each) => each.get(MARKS_DATABASE, id) ?? []).map(({ body }) => body as unknown as Values)
  return sharedFrom({ get: (id) => mergedValues(documentsIn(id)), ids: (prefix = '') => [...new Set(databases.flatMap((each) => each.ids(MARKS_DATABASE)))].filter((id) => id.startsWith(prefix)) })
}
export const isWatcherProblem = (problem: string): boolean => problem.includes(' watcher: ')
export const dataFolderOn = (machine: { readonly env: Record<string, string> }, mod: string): string => {
  const folder = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'data', mod)
  mkdirSync(dirname(folder), { recursive: true })
  const cmod = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')
  writeFileSync(cmod, readFileSync(cmod, 'utf8').replace(UNKNOWN_CMOD_COMMAND, `"data --json") printf '%s' '${JSON.stringify([{ mod, folder }])}' ;;\n  ${UNKNOWN_CMOD_COMMAND}`))
  return folder
}
export const transcriptsReadOn = (machine: { readonly env: Record<string, string> }, answers: Readonly<Record<string, unknown>>): string => {
  const seen = temporaryFolder()
  for (const [part, answer] of Object.entries(answers)) writeFileSync(join(seen, `${part}.json`), JSON.stringify(answer))
  const cmod = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')
  const read = `echo "$*" >> '${seen}/argv.log'; part="$3"; while [ $# -gt 0 ]; do [ "$1" = --transcripts ] && cp -R "$2/projects" '${seen}/'"$part"; shift; done; cat '${seen}/'"$part.json"`
  writeFileSync(cmod, readFileSync(cmod, 'utf8').replace(UNKNOWN_CMOD_COMMAND, `"sessions read "*) ${read} ;;\n  ${UNKNOWN_CMOD_COMMAND}`))
  return seen
}

export const boardReadOn = (machine: { readonly env: Record<string, string> }, answers: Readonly<Record<string, unknown>>): string => {
  const seen = temporaryFolder()
  for (const [command, answer] of Object.entries(answers)) writeFileSync(join(seen, `${command}.json`), JSON.stringify(answer))
  const cmod = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')
  const read = `echo "$*" >> '${seen}/argv.log'; echo "\${CLAUDE_CODE_SESSION_ID:-\${CMOD_AS:-nobody}}" >> '${seen}/as.log'; command="$2"; read=$(wc -l < '${seen}/argv.log' | tr -d ' '); while [ $# -gt 0 ]; do [ "$1" = --store ] && cp -R "$2" '${seen}/store-'"$read"; shift; done; cat '${seen}/'"$command.json"`
  writeFileSync(cmod, readFileSync(cmod, 'utf8').replace(UNKNOWN_CMOD_COMMAND, `"board "*) ${read} ;;\n  ${UNKNOWN_CMOD_COMMAND}`))
  return seen
}

export const metadataLine = (fields: object): string =>
  `${JSON.stringify({ type: 'system', subtype: 'informational', content: `<cmod_session_metadata>${JSON.stringify({ harness: 'claude-code', isHeadless: false, metadata: {}, ...fields })}</cmod_session_metadata>` })}\n`

export const metadataOn = (machine: { readonly env: Record<string, string> }): string => {
  const log = join(temporaryFolder(), 'metadata.log')
  const cmod = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod', 'programs', 'cmod')
  const update = `echo "\${CLAUDE_CODE_SESSION_ID:-\${CMOD_AS:-nobody}} $*" >> '${log}'; ${STANDIN_SH} metadata "$5" >> "$(find "$CLAUDE_CONFIG_DIR/projects" -name "$3.jsonl" | head -n 1)"`
  writeFileSync(cmod, readFileSync(cmod, 'utf8').replace(UNKNOWN_CMOD_COMMAND, `"sessions update "*) ${update} ;;\n  ${UNKNOWN_CMOD_COMMAND}`))
  return log
}

type Rpc = { readonly jsonrpc: '2.0'; readonly id?: number | string; readonly method?: string; readonly params?: unknown; readonly result?: unknown; readonly error?: { readonly code: number; readonly message: string } }
export type Heard = { readonly event: string; readonly payload: unknown }

const PORTS_OF_A_PROCESS = 10
let nextPort = 10_000 + (process.pid % 2000) * PORTS_OF_A_PROCESS
export const portNoOtherProcessTakes = (): number => nextPort++

export function tailnetOf(machines: readonly { readonly folder: string; readonly port: number; readonly user?: number }[]): void {
  for (const machine of machines) {
    const peers = Object.fromEntries(machines.filter((other) => other !== machine).map((other, index) => [`peer-${index}`, { UserID: other.user ?? 1, Online: true, OS: 'linux', TailscaleIPs: [`127.0.0.1:${other.port}`] }]))
    const status = JSON.stringify({ Self: { UserID: machine.user ?? 1, TailscaleIPs: [`127.0.0.1:${machine.port}`] }, Peer: peers })
    script(join(machine.folder, 'bin', 'tailscale'), `#!/bin/sh\ncase "$1" in\n  status) printf '%s' '${status}' ;;\n  whois) printf '%s' '{"UserProfile":{"ID":${machine.user ?? 1}}}' ;;\n  *) exit 1 ;;\nesac\n`)
  }
}

const databasesOf = new WeakMap<MemoryRelay, Map<string, MemoryDatabases>>()
const cmodServesOf = new WeakMap<MemoryRelay, readonly ReturnType<typeof startCmodServe>[]>()
const cmodServesBySocket = new Map<string, ReturnType<typeof startCmodServe>>()
const cmodServes = new WeakMap<Record<string, string>, ReturnType<typeof startCmodServe>>()

export function databasesOn(relay: MemoryRelay, device: Device): MemoryDatabases {
  const known = databasesOf.get(relay) ?? new Map<string, MemoryDatabases>()
  databasesOf.set(relay, known)
  const found = known.get(device.id) ?? memoryDatabases(device as unknown as Parameters<typeof memoryDatabases>[0])
  known.set(device.id, found)
  return found
}

export function cmodServeOf(machine: { readonly env: Record<string, string> }): ReturnType<typeof startCmodServe> {
  const found = cmodServes.get(machine.env)
  if (found === undefined) throw new Error('No cmod serve runs on this machine. machineFor starts one.')
  return found
}

export const withCmod = (env: Record<string, string>): Record<string, string> => ({ ...env, CMOD_MOD: 'anyhost', CMOD_PROGRAM: 'anyhost' })

function startCmodServe(machine: { readonly env: Record<string, string> }, relay: MemoryRelay) {
  const store = join(machine.env['XDG_DATA_HOME'] ?? '', 'cmod')
  mkdirSync(store, { recursive: true })
  const outbox: Rpc[] = []
  const answers = new Map<number | string, (answer: Rpc) => void>()
  const events = new Map<string, string>()
  const heard: Heard[] = []
  const provided: string[] = []
  const listed: string[] = []
  const shown: string[] = []
  const sent: unknown[] = []
  const tabs: unknown[] = []
  const closed: string[] = []
  const reads: string[] = []
  const databaseListeners: { remove(): void }[] = []
  const forgetDatabases = (): void => {
    for (const listener of databaseListeners.splice(0)) listener.remove()
  }
  const listening: { readonly id: string; readonly name: string; readonly event: string; readonly parts?: readonly string[] }[] = []
  const here = { id: machine.env['ANYHOST_DEVICE_ID'], name: machine.env['ANYHOST_DEVICE_NAME'] }
  const terminal = { mod: 'cmod', program: 'cmod', device: here }
  const terminals = [terminal]
  const watchers = new Set<() => void>()
  let poll: ((messages: Rpc[]) => void) | undefined
  let asked = 0
  let told = 0
  let polls = 0
  let starts = 1
  const changed = (): void => {
    for (const watcher of watchers) watcher()
  }
  const once = (isTrue: () => boolean): Promise<void> =>
    new Promise((resolve) => {
      const watcher = (): void => {
        if (!isTrue()) return
        watchers.delete(watcher)
        resolve()
      }
      watchers.add(watcher)
      watcher()
    })
  const send = (message: Rpc): void => {
    outbox.push(message)
    const waiting = poll
    poll = undefined
    waiting?.(outbox.splice(0))
  }
  const request = (method: string, params: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = `serve-${(asked += 1)}`
      answers.set(id, (answer) => (answer.error === undefined ? resolve(answer.result) : reject(Object.assign(new Error(answer.error.message), { code: answer.error.code }))))
      send({ jsonrpc: '2.0', id, method, params })
    })
  const sessionsHere = async (): Promise<readonly { readonly id: string; readonly process?: unknown }[]> => {
    const child = spawnForTest([...STANDIN, 'list', dirname(machine.env['XDG_STATE_HOME'] ?? '')], { env: { ...process.env, ...machine.env }, stdout: 'pipe' })
    const [listed] = await Promise.all([new Response(child.stdout).text(), child.exited])
    const isKilledAtTestEnd = child.signalCode !== null
    return isKilledAtTestEnd ? [] : (JSON.parse(listed) as { readonly id: string; readonly process?: unknown }[])
  }
  const keys = new Map<string, Repository & { readonly instance?: string }>()
  const remembered = new Map<string, Repository>()
  const given = new Set<string>()
  const guarded = new Set<string>()
  const updated: unknown[] = []
  const repositoryOf = (folder: string): Repository | null => {
    const first = remembered.get(folder)
    if (remembered.delete(folder) && first !== undefined) return first
    const isGuarded = [...guarded].some((each) => folder === each || folder.startsWith(`${each}/`))
    return isGuarded ? { ...keys.get(folder), isGuarded: true } : (keys.get(folder) ?? null)
  }
  const update = (session: string, repositoryUrl: string | null): string | undefined => {
    const kept = keys.get(session)
    if (repositoryUrl === null ? !given.has(session) : kept?.repository !== undefined) return `Session ${session} already belongs to ${kept?.repository ?? 'no repository'}, which its folder names, so cmod sessions update leaves it.`
    if (repositoryUrl === null) given.delete(session)
    else given.add(session)
    keys.set(session, repositoryUrl === null ? {} : { repository: repositoryUrl.replace(/^git@|\.git$/g, '').replace(':', '/').toLowerCase(), repositoryUrl })
    void tell('cmod/Sessions', 'Change', { session, part: 'metadata' })
    return undefined
  }
  const runningSession = async (id: number | string, session: string): Promise<void> => {
    const running = (await sessionsHere()).find((each) => each.id === session)
    const key = keys.get(session)
    const found = running === undefined && key === undefined ? undefined : { id: session, ...running, ...key }
    send(found === undefined ? { jsonrpc: '2.0', id, error: { code: -32098, message: `No session ${session} on this computer.` } } : { jsonrpc: '2.0', id, result: found })
  }
  const syncListener = async (id: string): Promise<void> => {
    for (const data of (await sessionsHere()).filter(({ process }) => process !== undefined)) send({ jsonrpc: '2.0', method: '$/on', params: { id, payload: { session: data.id, part: 'running', data } } })
    send({ jsonrpc: '2.0', method: '$/synced', params: { id, cursor: String(told) } })
  }
  const databasesAt = (device: unknown): MemoryDatabases => {
    const found = databasesOf.get(relay)?.get(String((device as { readonly id?: unknown } | undefined)?.id))
    if (found === undefined) throw new Error(`No cmod serve provides cmod/Database on ${JSON.stringify(device)}.`)
    return found
  }
  const callDatabase = async (id: number | string, { method, args, device }: { readonly method: string; readonly args: readonly unknown[]; readonly device?: unknown }): Promise<void> => {
    try {
      const provider = { ...databasesAt(device), ...providerOf(databasesAt(device)) } as unknown as Readonly<Record<string, (...args: readonly unknown[]) => Promise<unknown>>>
      send({ jsonrpc: '2.0', id, result: (await provider[method]?.(...args)) ?? null })
    } catch (error) {
      send({ jsonrpc: '2.0', id, error: { code: (error as { readonly code?: number }).code ?? -32000, message: error instanceof Error ? error.message : String(error) } })
    }
  }
  const receive = (message: Rpc): void => {
    const params = (message.params ?? {}) as Record<string, unknown>
    if (message.method === 'cmod/Sessions.session' && message.id !== undefined) {
      const session = String((message.params as readonly unknown[])[0])
      reads.push(session)
      changed()
      return void runningSession(message.id, session)
    }
    if (message.method === '$/on') heard.push({ event: events.get(String(params['id'])) ?? '', payload: params['payload'] })
    if (message.method === '$/provide') provided.push(String(params['interface']))
    if (message.method === '$/providers') listed.push(String(params['interface']))
    if (message.method === '$/listen') listening.push({ id: String(params['id']), name: String(params['interface']), event: String(params['event']), ...(params['matcher'] as { readonly part?: readonly string[] } | undefined)?.part === undefined ? {} : { parts: (params['matcher'] as { readonly part: readonly string[] }).part } })
    if (message.method === '$/call' && message.id !== undefined && params['interface'] === 'cmod/Database') return void callDatabase(message.id, params as Parameters<typeof callDatabase>[1])
    if (message.method === '$/listen' && params['interface'] === 'cmod/Database') {
      databaseListeners.push(databasesAt((params['provider'] as { readonly device?: unknown } | undefined)?.device ?? params['device']).onChange((change) => send({ jsonrpc: '2.0', method: '$/on', params: { id: String(params['id']), payload: change } })))
    }
    if (message.method === '$/listen' && params['initial'] !== undefined) void syncListener(String(params['id']))
    if (message.method === 'cmod/UI.show') shown.push(String((message.params as readonly unknown[])[0]))
    if (message.method === 'cmod/Sessions.send') sent.push(message.params)
    if (message.method === 'cmod/Workspace.change' && message.id !== undefined) {
      const [{ operations }] = message.params as readonly [{ readonly operations: readonly { readonly panes: readonly string[] }[] }]
      const panes = operations.flatMap((operation) => operation.panes)
      const sessions = (tabs as readonly { readonly root: { readonly id: string; readonly session?: string } }[]).flatMap(({ root }) => (panes.includes(root.id) && root.session !== undefined ? [root.session] : []))
      const { id } = message
      return void Promise.all(sessions.map((session) => request('cmod/Archive.archive', [session]))).then(() => {
        closed.push(...panes)
        send({ jsonrpc: '2.0', id, result: { revisions: {}, skipped: [] } })
      })
    }
    if (message.method === 'cmod/Sessions.update' && message.id !== undefined) {
      const [session = '', { repositoryUrl } = {}] = message.params as readonly [string?, { readonly repositoryUrl?: string | null }?]
      updated.push(message.params)
      const refused = repositoryUrl === undefined ? undefined : update(session, repositoryUrl)
      return send(refused === undefined ? { jsonrpc: '2.0', id: message.id, result: null } : { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: refused } })
    }
    const answer = message.method === 'cmod/UI.show' ? null : message.method === 'cmod/Workspace.get' ? { spaces: [], tabs } : message.method === 'cmod/Sessions.repository' ? repositoryOf(String((message.params as readonly unknown[])[0])) : message.method === 'cmod/Sessions.send' ? { state: 'queued' } : message.method === '$/provide' || message.method === '$/listen' ? {} : message.method === '$/providers' ? (params['interface'] === 'cmod/Terminal' ? terminals : params['interface'] === 'cmod/Providers' ? [terminal] : params['interface'] === 'cmod/Database' ? [...(databasesOf.get(relay)?.values() ?? [])].map((each) => ({ mod: 'cmod', program: 'cmod', device: each.device })) : []) : undefined
    if (message.method !== undefined && message.id !== undefined) send(answer === undefined ? { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `The stand-in for cmod serve answers no ${message.method}.` } } : { jsonrpc: '2.0', id: message.id, result: answer })
    if (message.method === undefined && message.id !== undefined) answers.get(message.id)?.(message)
    changed()
  }
  // @ts-expect-error bun-types 1.4.4 leaves idleTimeout off a unix socket's options, which Bun 1.4.4 honors
  const server = Bun.serve({
    unix: join(store, 'serve.sock'),
    idleTimeout: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/rpc/connect') return Response.json({ connection: `anyhost-${starts}` })
      if (pathname !== `/rpc/anyhost-${starts}`) return new Response(null, { status: 410 })
      if (request.method === 'POST') {
        for (const message of [await request.json()].flat() as Rpc[]) receive(message)
        return new Response(null, { status: 204 })
      }
      if (request.method === 'GET') {
        polls += 1
        changed()
      }
      if (request.method === 'DELETE' || outbox.length > 0) return Response.json(outbox.splice(0))
      return Response.json(await new Promise<Rpc[]>((resolve) => void (poll = resolve)))
    },
  })
  whenTestEnds(() => {
    forgetDatabases()
    void server.stop(true)
  })
  const tell = (name: string, event: string, payload: unknown): Promise<void> => {
    const readAt = polls + (poll === undefined ? 2 : 1)
    const part = (payload as { readonly part?: string } | undefined)?.part
    for (const { id } of listening.filter((each) => each.name === name && each.event === event && (each.parts === undefined || part === undefined || each.parts.includes(part)))) send({ jsonrpc: '2.0', method: '$/on', params: { id, payload, cursor: String((told += 1)) } })
    return once(() => polls >= readAt)
  }
  return {
    heard,
    listed,
    shown,
    sent,
    tabs,
    closed,
    reads,
    keys,
    remembered,
    guarded,
    updated,
    update,
    once,
    session: async (id: string) => (await sessionsHere()).find((each) => each.id === id),
    provides: (name: string): Promise<void> => once(() => provided.includes(name)),
    listens: (name: string, event: string): Promise<void> => once(() => listening.some((each) => each.name === name && each.event === event)),
    listenerCount: (name: string, event: string): number => listening.filter((each) => each.name === name && each.event === event).length,
    tell,
    provideTerminal(): Promise<void> {
      terminals.push(terminal)
      return tell('cmod/Providers', 'Change', { interface: 'cmod/Terminal', device: here })
    },
    restart(): void {
      starts += 1
      told = 0
      forgetDatabases()
      for (const kept of [outbox, provided, listening]) kept.length = 0
      const waiting = poll
      poll = undefined
      waiting?.([])
      changed()
    },
    async listen(name: string, event: string): Promise<void> {
      const id = `on-${name}-${event}`
      events.set(id, event)
      await request('$/listen', { id, interface: name, kind: 'on', event })
    },
    call: (name: string, method: string, ...params: readonly unknown[]): Promise<unknown> => request(`${name}.${method}`, params),
  }
}
