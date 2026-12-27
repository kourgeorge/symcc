// The lead chat's own slash commands (/model, /plan, /agent, /summarize, /stop, /clear) and what each one does.
import type { LeadSettings, SlashItem } from '../../protocol'
import { notInClaude } from '../../../web/web-words'
import { ask, boundClient, tell } from './bridge'

export type Say = (text: string, bad?: boolean) => void

export const CHAT_COMMANDS: SlashItem[] = [
  { name: 'model', description: "Choose the model the lead's turns run on", kind: 'chat' },
  { name: 'plan', description: 'Plan mode: the lead thinks it through and changes no files', kind: 'chat' },
  { name: 'agent', description: 'Agent mode: the lead works as usual', kind: 'chat' },
  { name: 'summarize', description: "Condense the chat so far, to free the lead's memory", kind: 'chat' },
  { name: 'stop', description: "Stop the lead's running turn", kind: 'chat' },
  { name: 'clear', description: 'Clear the chat and start the lead on a new conversation', kind: 'chat' },
]

/** T-2067: the chat's own commands offered here: none on a board bound to a Claude Code session (its lead is steered in the terminal). */
export const chatCommands = (): SlashItem[] => (boundClient() === 'claude' ? [] : CHAT_COMMANDS)

let openModels: (() => void) | undefined

/** Sets what /model does: opens the model picker that is on screen (undefined when none is). */
export function setOpenModels(open: (() => void) | undefined) {
  openModels = open
}

/** Runs one of the chat's own commands (/model, /plan, ...); false when `text` is none of them. */
export function runChatCommand(text: string, o: { settings: LeadSettings; onSay: Say }): boolean {
  const name = /^\/(\w+)$/.exec(text.trim())?.[1]
  if (!name || !CHAT_COMMANDS.some(c => c.name === name)) return false
  if (boundClient() === 'claude') {
    o.onSay(notInClaude(`/${name}`), true)
    return true
  }
  if (name === 'model') openModels?.()
  else if (name === 'plan' || name === 'agent') {
    tell({ type: 'lead-set', settings: { ...o.settings, mode: name } })
    o.onSay(name === 'plan' ? 'Plan mode: the lead changes no files.' : 'Agent mode: the lead works as usual.')
  } else if (name === 'stop') tell({ type: 'lead-stop' })
  else if (name === 'summarize' || name === 'clear')
    void ask({ type: name === 'clear' ? 'chat-clear' : 'summarize' }).then(
      () => undefined,
      (err: Error) => o.onSay(err.message, true),
    )
  return true
}
