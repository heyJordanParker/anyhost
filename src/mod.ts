import { commands, defineMod, device, messageOf, sessions } from '../node_modules/@cmodjs/core/mod.js'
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
type Holder = { readonly machine?: string; readonly problem?: string; readonly untold?: string; readonly move?: Move }

const MACHINES_EVERY_MS = 10_000
const PROMPT_ASK_MS = 1500
const PROMPT_MS = 3000
const MOVING = new Set<Move['step']>(['waiting', 'uploading', 'moving'])

export const anyhost = defineMod({
  name: 'anyhost',
  state: initialState,
  options: {
    uploadEvery: option.number({
      title: 'Upload every',
      description: 'Seconds between uploads of a session to your Cloudflare account. 0 uploads every write.',
      default: 5,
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
    const known = new Map<string, Holder>()
    const following = new Set<string>()
    const check = async (): Promise<Holder | undefined> => {
      const session = sessions.current.id
      if ((await capture.ready().catch(() => undefined)) === undefined) return undefined
      const holder = await askProgram<Holder>(mod, `/claims/${session}`).catch((error: unknown) => {
        if (!(error instanceof NoAnswer)) showOnce('anyhost could not check which machine holds this session', messageOf(error))
        return undefined
      })
      if (holder === undefined) return undefined
      known.set(session, holder)
      if (holder.problem !== undefined) showOnce('anyhost captures nothing on this machine', holder.problem)
      const untold = `untold ${session} ${holder.untold}`
      if (holder.untold !== undefined && !shown.has(untold)) {
        shown.add(untold)
        mod.toast.warning(`${holder.untold} may take one more prompt of this session`, {
          description: `${holder.untold}'s anyhost was not connected when this machine took the session, so it learns that this machine holds the session when it next connects.`,
          duration: Infinity,
        })
      }
      if (holder.move !== undefined && MOVING.has(holder.move.step)) follow()
      return holder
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
    const adopt = (task: { readonly id: string; readonly isBackground?: true; readonly owner: { readonly forkedFrom?: string } }): Promise<void> => {
      if (task.isBackground !== true) return Promise.resolve()
      return askProgram(mod, '/organize', { changes: [{ op: 'parentSession', session: task.id, parent: sessions.current.id, ...(task.owner.forkedFrom === undefined ? {} : { source: task.owner.forkedFrom }) }] }).then(
        () => undefined,
        (error: unknown) => (error instanceof NoAnswer ? undefined : mod.log(`anyhost could not list this session's background agents as its subagents: ${messageOf(error)}`, { level: 'warning' })),
      )
    }
    sessions.current.onSessionStart(async (started) => {
      if (started.source === 'clear' && ended !== '' && ended !== started.session) clearedFrom.set(started.session, ended)
      await check()
      await changed('started')
    })
    sessions.current.onTaskStart(adopt)
    sessions.current.onSessionEnd((end) => {
      ended = end.session
      return changed(end.reason === 'exit' ? 'quit' : end.reason === 'other' ? 'interrupted' : 'ended')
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
    const continuesOn = (machine: string): string => `This session continues on ${machine}, in a terminal of herdr-core there. The anyhost pane of the Herdr app opens it.`
    sessions.current.beforePrompt(
      async () => {
        const session = sessions.current.id
        const answered = await new Promise<Holder | undefined>((resolve) => {
          const late = mod.after(PROMPT_ASK_MS, () => resolve(undefined))
          void check().then((holder) => {
            late.stop()
            resolve(holder)
          })
        })
        const { machine, move } = answered ?? known.get(session) ?? {}
        if (machine === undefined) return undefined
        return { refuse: move?.step === 'moved' ? continuesOn(machine) : `This session continues on ${machine}.` }
      },
      { timeoutMs: PROMPT_MS, onFailure: 'pass' },
    )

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
        known.set(session, holder)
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
          const { to, step, line } = await askProgram<Move>(mod, '/move', { session, machine })
          known.set(session, { ...known.get(session), move: { to, step, line } })
          mod.toast.loading(`Moving to ${machine}…`, { id: `move-${session}` })
          follow()
          return undefined
        },
      }),
    )
  },
})
