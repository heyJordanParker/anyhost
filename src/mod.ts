import { agents, commands, defineMod, device, messageOf, roles, sessions } from '../node_modules/@cmodjs/core/mod.js'
import { program } from '../node_modules/@cmodjs/core/jobs/program.js'
import { slashCommand } from '../node_modules/@cmodjs/core/jobs/slash-command.js'
import { option } from '../node_modules/@cmodjs/core/options.js'
import type { HookEvent } from '../relay/protocol.ts'
import { agentTools } from './agents.js'
import { connectStep } from './connect.js'
import { askProgram, FOLLOW_MS, NoAnswer, reachProgram } from './program.js'
import { initialState } from './state.js'
import { machinesView, showMachines, toggleMachines } from './views/machines.js'

type Move = { readonly to: string; readonly step: 'waiting' | 'uploading' | 'moving' | 'moved' | 'failed'; readonly line: string }
type Holder = { readonly machine?: string; readonly problem?: string; readonly move?: Move }

const MACHINES_EVERY_MS = 10_000
const MOVING = new Set<Move['step']>(['waiting', 'uploading', 'moving'])

const labelsOf = (found: readonly { readonly name: string; readonly color: string }[]): string[] => found.map(({ name, color }) => `${name} ${color}`)
const rolesNow = async (): Promise<string> => {
  const [known, listed] = await Promise.all([roles.list(), agents.list()])
  return JSON.stringify([labelsOf(known), listed.map((agent) => [agent.name, labelsOf(agent.roles)])])
}

export const anyhost = defineMod({
  name: 'anyhost',
  state: initialState,
  options: {
    uploadEvery: option.number({
      title: 'Upload every',
      description: "Seconds between uploads of your sessions to your Cloudflare account. A turn's end uploads at once when none ran in that time. 0 uploads every write.",
      default: 60,
      min: 0,
    }),
    checkouts: option.folder({
      title: 'Checkouts folder',
      description: 'Where anyhost resume clones a repository this machine lacks. Empty: the folder your checkouts share, else your home folder.',
      default: '',
    }),
    join: option.text({
      title: 'Join with',
      description: 'An invite link, which Add a machine sets as it installs anyhost here, or anyhost machines --invite prints on a joined machine. anyhost joins this machine with it within a minute, then empties it.',
      default: '',
    }),
  },
  installer: [connectStep],

  async setup(mod) {
    const here = await device.read()
    const capture = mod.use(
      program({
        command: ['anyhost', 'serve'],
        environment: { ANYHOST_DEVICE_ID: here.id, ANYHOST_DEVICE_NAME: here.name, ANYHOST_DEVICE_OS: here.os, ANYHOST_DEVICE_ARCH: here.arch },
        isService: true,
        processType: 'Interactive',
      }),
    )
    reachProgram(mod, capture)
    for (const job of agentTools(mod)) mod.use(job)
    const view = mod.views.add(machinesView)
    mod.use(
      slashCommand({
        name: 'machines',
        description: 'Show every machine joined to your relay, add a machine, or remove one',
        reply: () => toggleMachines(mod, view),
      }),
    )
    mod.every(MACHINES_EVERY_MS, () => (view.isOpen ? showMachines(mod) : undefined))
    const shown = new Set<string>()
    const showOnce = (message: string, description: string): void => {
      if (shown.has(message)) return
      shown.add(message)
      mod.toast.error(message, { description, duration: Infinity })
    }
    const following = new Set<string>()
    const check = async (): Promise<void> => {
      const session = sessions.current.id
      if ((await capture.ready().catch(() => undefined)) === undefined) return
      const holder = await askProgram<Holder>(mod, `/claims/${session}`).catch((error: unknown) => {
        if (!(error instanceof NoAnswer)) showOnce('anyhost could not check which machine holds this session', messageOf(error))
        return undefined
      })
      if (holder?.problem !== undefined) showOnce('anyhost captures nothing on this machine', holder.problem)
      if (holder?.move !== undefined && MOVING.has(holder.move.step)) follow()
    }
    const clearedFrom = new Map<string, string>()
    let ended = ''
    const changed = (event: HookEvent, at = new Date().toISOString(), title = ''): Promise<void> => {
      const session = sessions.current.id
      return askProgram(mod, '/sessions/changed', { session, folder: sessions.current.cwd, event, at, source: clearedFrom.get(session) ?? '', title }).then(
        () => undefined,
        (error: unknown) => (error instanceof NoAnswer ? undefined : mod.log(`anyhost could not hear this session's change: ${messageOf(error)}`, { level: 'warning' })),
      )
    }
    let rolesSeen = rolesNow()
    rolesSeen.catch(() => undefined)
    roles.onChange(async () => {
      const seen = rolesSeen
      rolesSeen = rolesNow()
      if ((await rolesSeen) !== (await seen.catch(() => ''))) await askProgram(mod, '/roles/changed', {})
    })
    sessions.current.onSessionStart(async (started) => {
      if (started.source === 'clear' && ended !== '' && ended !== started.session) clearedFrom.set(started.session, ended)
      await check()
      await changed('started')
    })
    sessions.current.onSessionEnd((end) => {
      ended = end.session
      return changed('ended')
    })
    sessions.current.onTurnStart((turn) => {
      if (!turn.prompt.text.startsWith('/')) return changed('turnStart', turn.openedAt)
      const answered = turn.onMessage({ type: /^(reply|toolCall)$/ }, () => {
        answered.remove()
        return changed('turnStart', turn.openedAt)
      })
      return undefined
    })
    sessions.current.onTurnEnd((turn) => changed('turnEnd', turn.closedAt))
    sessions.current.onElicitation(() => changed('asked'))
    sessions.current.onNotification({ type: /^(permission_prompt|elicitation_dialog)$/ }, () => changed('asked'))
    sessions.current.onCwdChange(() => changed('moved'))
    commands.onRun({ name: 'rename' }, (run) => changed('renamed', undefined, run.args.trim() || sessions.current.title))
    const continuesOn = (machine: string): string => `This session continues on ${machine}, in a terminal of herdr-core there. The Herdr app opens it.`

    const follow = (): void => {
      const session = sessions.current.id
      if (following.has(session)) return
      following.add(session)
      const toast = `move-${session}`
      let drawn = ''
      const end = (): void => {
        timer.stop()
        following.delete(session)
      }
      const timer = mod.every(FOLLOW_MS, async () => {
        const holder = await askProgram<Holder>(mod, `/claims/${session}`).catch((error: unknown) => {
          mod.log(`anyhost could not follow the move of ${session}: ${messageOf(error)}`, { level: 'warning' })
          return undefined
        })
        if (holder === undefined) return
        const { move } = holder
        if (move === undefined) {
          end()
          mod.toast.error('anyhost lost track of the move, as its program restarted', { id: toast, description: 'anyhost list shows which machine holds the session now.', duration: Infinity })
          return
        }
        if (`${move.step} ${move.line}` === drawn) return
        drawn = `${move.step} ${move.line}`
        if (move.step === 'moved') mod.toast.info(continuesOn(move.to), { id: toast, description: move.line, duration: Infinity })
        else if (move.step === 'failed') mod.toast.error(move.line, { id: toast, duration: Infinity })
        else {
          const keep = { label: 'Keep it here', onClick: () => askProgram(mod, '/move/keep', { session }) }
          mod.toast.loading(`Moving to ${move.to}…`, { id: toast, description: move.line, action: keep })
        }
        if (!MOVING.has(move.step)) end()
      })
    }
    mod.use(
      slashCommand({
        name: 'move',
        description: 'Move this session to another of your machines, which runs it from then on',
        argumentHint: '<machine>',
        reply: async ({ positionals }) => {
          const [machine, ...more] = positionals
          if (machine === undefined || more.length > 0) return 'Name the one machine to move this session to, as in /move devbox. /machines lists your machines.'
          const session = sessions.current.id
          await askProgram<Move>(mod, '/move', { session, machine })
          mod.toast.loading(`Moving to ${machine}…`, { id: `move-${session}` })
          follow()
          return undefined
        },
      }),
    )
  },
})
