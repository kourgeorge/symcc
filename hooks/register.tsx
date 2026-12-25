// symcc (the name comes from plugin.json, see name.ts): the overview is at the top of app/symcc.ts.
//
// This file only wires Claude Code's events to symcc's entry points in app/symcc.ts (which any host can call), with
// claudeHost($) (claude/host.ts) as the Host. What only Claude Code has stays here: its event shapes, its agent
// types (claude/registration.ts), plan mode (claude/plan.ts) and the board panel's render hooks (claude/ui/).
import type { Register } from 'claude-code'
import { isOwnAgentType } from '../src/hosts/claude/agent-types'
import { claudeHost } from '../src/hosts/claude/host'
import { seeMainMode, seeSpawnMode, seeAttachment } from '../src/hosts/claude/plan'
import { registerAll } from '../src/hosts/claude/registration'
import { editTouch, fileTouch } from '../src/hosts/claude/tools'
import { readInsideProjects } from '../src/hosts/claude/project-reads'
import type { $ } from '../src/hosts/claude/panel'
import { usageTokens, turnEnd } from '../src/hosts/claude/usage'
import { noteBackground, stopSeen, takeBackground } from '../src/hosts/claude/background'
import { sessionStarting, sessionStart, sessionCleared, sessionEnd, leadGuideText, ownerTyped, meanwhileForPrompt, toolCall, otherToolDone, toolCallFailed, toolCheck, toolCheckFailed, agentFinished, runCommand, S, useName, damOwnerPrompt, isOwnUpdate, hookFailed, readAllowed, inOwnFolder, popupCall, spawnFailedText, DEFAULT_NAME, cleanName, drainStarts, leadTurn, leadTurnEnded, starterEnded, isOwnAgentName, isStarterName, findRoot, workers } from '../src/engine/engine'
import { renderAbovePrompt } from '../src/hosts/claude/ui/above-prompt'
import { arrowMove, noteFocus } from '../src/hosts/claude/ui/arrows'
import { paneClosing } from '../src/hosts/claude/ui/esc'
import { renderPane } from '../src/hosts/claude/ui/pane'
import { renderStatsOutput } from '../src/hosts/claude/ui/stats-output'
import { drawNow } from '../src/hosts/claude/ui/now'

export { BOARD_OPENED } from '../src/engine/engine'
export { registerAll } from '../src/hosts/claude/registration'

/** The plan mode a main session event carries (see seeMainMode). */
function mainMode($: $, e: { permission_mode?: string; agent_id?: string }) {
  useName(claudeHost($))
  seeMainMode(claudeHost($), e)
}

/**
 * Whether agent type `agent` is one of the plugin's own (a worker or scout type). Checked under every name the
 * plugin may go by (the one in use, the one in plugin.json, the default), so a hook that failed still knows them.
 */
export function symccAgentType($: $, agent: unknown): boolean {
  const names = new Set([DEFAULT_NAME])
  names.add(nameNow())
  try {
    names.add(cleanName($.plugin.name))
  } catch {
    // no plugin name to read
  }
  return [...names].some(n => isOwnAgentType(agent, n))
}

/** The plugin's name in use, or the default one when even that can't be read. */
function nameNow(): string {
  try {
    return S.N.name
  } catch {
    return DEFAULT_NAME
  }
}

/** Logs once that hook `hook` failed and what was done instead (see hookFailed); answers the short reason. Never throws. */
function failed($: $, hook: string, error: { kind?: string; message?: string } | undefined, outcome: string): string {
  try {
    return hookFailed(claudeHost($), hook, error, outcome)
  } catch {
    return 'it failed'
  }
}

/** What the .catch of hook `hook`, whose failure must change nothing, answers: the event goes on as if the plugin weren't there. */
function passOn<E, R>($: $, hook: string, e: E, next: ((e: E) => R) & { readonly error: { kind?: string; message?: string } }): R {
  failed($, hook, next.error, "it was passed on as if symcc weren't there")
  return next(e)
}

export const register: Register = on => {
  // Every hook starts with useName(host), so S.N (the plugin's name) and S.W (Claude Code's words, claude/host.ts) are right everywhere.
  on('session.start', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    sessionStarting()
    // T-1699: stuck-call times come from Claude Code's clock (this session's $, the one its timers use), so a test can move it
    S.clockNow = () => drawNow($)
    // Register the agent types, tools and commands first, before anything that can wait or throw.
    await registerAll($)
    const result = await next(e)
    await sessionStart(host)
    // agents start only inside session.start, the main loop's turn.start and turn.complete (see app/starts.ts)
    await drainStarts(host)
    return result
  })

  on('session.end', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    // /clear ends the session, but the process goes on under a new session id (see sessionCleared).
    if ((e as { reason?: string }).reason === 'clear') {
      const result = await next(e)
      await sessionCleared(host)
      return result
    }
    await sessionEnd(host)
    return next(e)
  })

  // The lead's guide, appended to the system prompt (prompt.compose is not cached: read on every render).
  on('prompt.compose', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    const r = await next(e)
    const text = await leadGuideText(host)
    return text === undefined ? r : { sections: [...r.sections, { id: `${S.N.name}:lead`, text, scope: 'session' as const }] }
  })

  // Only the message's own opening frame counts (a report that quotes the starter's frame must still arrive).
  const starterFrame = (text: string) => isStarterName(S.N.name, fromOf(text))

  // A peer message's text without Claude Code's optional "Another Claude session sent a message:" lead-in.
  const PEER = /^\s*Another Claude session sent a message:\s*/
  const framed = (text: string) => text.replace(PEER, '').trimStart()
  const isAgentMessage = (text: string) => framed(text).startsWith('<agent-message ')

  // The sender named in the message's own opening frame ('' when it does not open with one).
  const fromOf = (text: string) => framed(text).match(/^<agent-message from="([^"]*)"/)?.[1] ?? ''

  const agentReportFrame = (text: string) => isOwnAgentName(S.N.name, fromOf(text))

  // The owner's typed prompt (terminal or phone/web bridge); slash commands, hidden prompts and symcc's own board updates are left out.
  on('prompt.submit', async ($, e, next) => {
    useName(claudeHost($))
    const kind = e.origin?.kind
    // T-922: an "sdk" prompt is the owner's too (a Slack message through DAM), unless it is symcc's own board update or an agent's message
    const owners = kind === 'composer' || kind === 'bridge' || kind === 'channel' || (kind === 'sdk' && !isOwnUpdate(e.text) && !isAgentMessage(e.text))
    // The owner's own visible words: not a slash command, not a hidden prompt
    const ownersWords = owners && !e.command && !e.isMeta
    // T-837: the hidden starter's end ("OK") reaches the lead's chat as a message; dropped here so it wakes no turn
    if (!owners && !e.command && starterFrame(e.text)) return { drop: '▸ agent started' }
    // T-1173: a symcc agent's report (worker, checker, scout, also a debrief answer) is muted while symcc is on: the board
    // updates, Meanwhile lines and the digest tell the lead what it needs. Matched by the agent's name, before turn.complete.
    if (S.enabledNow && !owners && !e.command && agentReportFrame(e.text)) return { drop: '▸ agent report' }
    // T-968: the owner's board actions waiting as "Meanwhile" lines go beside their prompt (its context, kept in the chat
    // once, not in the system prompt); attached on the way down, as context added after next() is not
    // (put back on the queue when the prompt never reaches the chat: a drop, or a later hook throws)
    const meanwhile = ownersWords ? meanwhileForPrompt() : undefined
    let r: Awaited<ReturnType<typeof next>>
    try {
      r = await next(meanwhile?.text ? { ...e, context: [...(e.context ?? []), meanwhile.text] } : e)
    } catch (err) {
      meanwhile?.back()
      throw err
    }
    if (r && typeof r === 'object' && 'drop' in r) meanwhile?.back()
    if (ownersWords && 'text' in r && typeof r.text === 'string') {
      // T-929: in a DAM image, an owner's sdk prompt means this is a Slack session (not a DAM terminal window)
      if (kind === 'sdk') damOwnerPrompt()
      // T-1098: a chat app's message turns chat mode on (its server's name); the next terminal prompt turns it off
      if (e.origin?.kind === 'channel') S.chat = e.origin.server
      else if (kind === 'composer') S.chat = ''
      ownerTyped(r.text)
    }
    return r
  }).catch(($, e, next) => passOn($, 'prompt.submit', e, next))

  // Workers and scouts only reach the agents through the plugin itself (the name is only known once a hook runs).
  on('agent.offer', ($, e, next) => {
    useName(claudeHost($))
    return isOwnAgentType(e.agent, S.N.name) ? { isOffered: false } : next(e)
  }).catch(($, e, next) => {
    // Failed: symcc's types are still hidden (else the lead's model could start a "worker" itself); any other is offered as usual.
    const ours = symccAgentType($, e?.agent)
    failed($, 'agent.offer', next.error, ours ? "symcc's agent type was hidden" : 'the agent type was offered as usual')
    return ours ? { isOffered: false } : next(e)
  })

  // One tool.call hook for every tool: symcc's own run in toolCall; any other runs, then otherToolDone looks at what it changed.
  on('tool.call', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    const call = e as unknown as Record<string, unknown>
    const ours = await toolCall(host, e.tool, e.agentId, call)
    if (ours) return ours
    // T-579: the lead's AskUserQuestion also goes on the board; whichever the owner answers first closes the other (see popupCall)
    if (!e.agentId && e.tool === S.W.askPopup) {
      const notice = (text: string | undefined) => {
        try {
          if (e.tool_use_id) $.ui.notice(e.tool_use_id, text)
        } catch {
          // no line under the dialog: the board still takes the answer
        }
      }
      return (await popupCall(host, e.agentId, call, () => next(e), notice)) as Awaited<ReturnType<typeof next>>
    }
    // T-1512: a worker's or checker's Bash command starts in its own folder (Claude Code's shell starts in the owner's folder every time)
    const own = e.agentId && e.tool === 'Bash' && typeof call.command === 'string' ? await inOwnFolder(host, e.agentId, call.command) : undefined
    // T-1697: a worker's Bash call that never comes back (likely an approval prompt nobody sees) is noted while it is open
    const w = e.agentId && e.tool === 'Bash' && typeof call.command === 'string' && call.run_in_background !== true ? workers.get(e.agentId) : undefined
    const callKey = e.tool_use_id || String(Math.random())
    // T-1699: its time comes from the clock the regular check compares with (S.clockNow, set at session start)
    if (w) (w.calls ??= new Map()).set(callKey, { at: S.clockNow ? await S.clockNow() : Date.now(), label: String(call.command).replace(/\s+/g, ' ').trim().slice(0, 120) })
    let r: Awaited<ReturnType<typeof next>>
    try {
      r = await next(own !== undefined && own !== call.command ? ({ ...e, command: own } as typeof e) : e)
    } finally {
      w?.calls?.delete(callKey)
    }
    // a Bash command an agent sent to the background: noted as its own (see claude/background.ts)
    noteBackground(e.agentId, call, r)
    otherToolDone(host, fileTouch(call))
    return r
  }).catch(($, e, next) => {
    // The hook threw or ran out of time. Once it had passed the call on (next), that answer stands.
    if (next.called) return next(e)
    useName(claudeHost($))
    return toolCallFailed(claudeHost($), e.tool, e.agentId, next.error) ?? next(e)
  })

  // A worker's edit outside its files, or reaching the owner's copy, is refused (see toolCheck); everything else is decided as usual.
  on('tool.check', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    // an error in toolCheck is not swallowed here: the .catch below refuses the call of symcc's own agents
    const deny = await toolCheck(host, e.agentId, editTouch(e.tool, e.input))
    if (deny) return { decision: 'deny', reason: deny }
    // T-1200: a symcc agent's plain read inside a project's repo path is allowed (no prompt a background agent can't answer)
    // T-1211: each path is looked up on disk first, so a link out of a project repo gets no allow
    return (await readAllowed(host, e.agentId, (roots, look) => readInsideProjects(e.tool, e.input, roots, look))) ? { decision: 'allow' } : next(e)
  }).catch(($, e, next) => {
    if (next.called) return next(e)
    useName(claudeHost($))
    const deny = toolCheckFailed(claudeHost($), e.agentId, next.error)
    return deny ? { decision: 'deny', reason: deny } : next(e)
  })

  // The main loop's turn starts (the owner's prompt, or symcc's own board update that woke the lead): queued agents start here.
  on('turn.start', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    const r = await next(e)
    if (!e.agentId) {
      leadTurn(true)
      await drainStarts(host)
    }
    return r
  })

  // An agent's run ended: its final answer arrives here, with why it ended (e.reason).
  on('turn.complete', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    const r = await next(e)
    // T-831: the hidden starter's end only gives this hook: no bookkeeping, then the queue below
    if (!(await starterEnded(host, e.agentId))) agentFinished(host, e.agentId, { answer: e.answer, end: turnEnd(e, takeBackground(e.agentId)), isAborted: e.isAborted, tokens: usageTokens(e.usage) })
    if (!e.agentId) {
      leadTurn(false)
      // T-1743: the lead's own turn ended: routine board lines held while the owner's prompt was open go out as one
      leadTurnEnded(host)
    }
    // any turn's end (the lead's or an agent's) starts the queued agents (see app/starts.ts)
    await drainStarts(host)
    return r
  })

  // symcc's slash commands are registered under the plugin's name, so matched in runCommand.
  on('command.run', async ($, e, next) => {
    const host = claudeHost($)
    useName(host)
    return (await runCommand(host, e.command, e.args)) ?? next(e)
  }).catch(($, e, next) => passOn($, 'command.run', e, next))

  // Plan mode (see core/plan.ts): Claude Code has no call for the mode and no event when it changes, so it is
  // read from these events of the main session (never a worker's or scout's). Each passes the event on unchanged.
  on('classic.UserPromptSubmit', async ($, e, next) => (mainMode($, e), next(e))).catch(($, e, next) => passOn($, 'classic.UserPromptSubmit', e, next))
  on('classic.Stop', async ($, e, next) => (mainMode($, e), next(e))).catch(($, e, next) => passOn($, 'classic.Stop', e, next))
  on('classic.SessionStart', async ($, e, next) => (mainMode($, e), next(e))).catch(($, e, next) => passOn($, 'classic.SessionStart', e, next))
  // A subagent stops: its own background commands still running (of the session's list) are kept for its turn.complete.
  on('classic.SubagentStop', async ($, e, next) => (stopSeen(e.agent_id, e.background_tasks), next(e))).catch(($, e, next) => passOn($, 'classic.SubagentStop', e, next))
  on('agent.spawn', async ($, e, next) => (useName(claudeHost($)), seeSpawnMode(claudeHost($), e), next(e))).catch(($, e, next) => {
    // Failed before passing it on: the start of one of symcc's own agent types is refused, any other goes on.
    if (next.called) return next(e)
    const ours = symccAgentType($, e?.subagentType)
    const reason = failed($, 'agent.spawn', next.error, ours ? "the start of symcc's agent type was refused" : 'the agent started as usual')
    return ours ? { deny: spawnFailedText(nameNow(), reason) } : next(e)
  })
  on('prompt.attachment', async ($, e, next) => (useName(claudeHost($)), seeAttachment(claudeHost($), e), next(e)))

  // The band above the prompt: the board, always in view inside Claude Code's own screen.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    useName(claudeHost($))
    await findRoot(claudeHost($))
    return renderAbovePrompt($, e, next)
  })

  // T-768: /<name>-stats's row in the chat, drawn in colors from its figures (see claude/ui/stats-output.tsx); any
  // other command's row, or a failure here, is drawn by the engine as it is.
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    useName(claudeHost($))
    return renderStatsOutput($, e, next)
  }).catch(($, e, next) => passOn($, 'ui.render CommandOutput', e, next))

  // The board panel closing: Esc goes one step back and keeps it open (see paneClosing).
  on('ui.close', async ($, e, next) => {
    useName(claudeHost($))
    if (e.id !== S.N.pane) return next(e)
    return (await paneClosing($, e.origin.kind)) ? { value: undefined } : next(e)
  }).catch(($, e, next) => passOn($, 'ui.close', e, next))

  // The board panel: the list (each task a button), or one task with its actions.
  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    useName(claudeHost($))
    await findRoot(claudeHost($))
    return renderPane($, e, next)
  })

  // ↑↓ on the board panel's lists move the focus to the row above or below; see ui/arrows.ts.
  on('ui.focus', { component: 'Pane' }, async ($, e, next) => {
    useName(claudeHost($))
    return noteFocus($, e, next)
  }).catch(($, e, next) => passOn($, 'ui.focus', e, next))
  on('ui.scroll', { component: 'Pane' }, async ($, e, next) => {
    useName(claudeHost($))
    return arrowMove($, e, next)
  }).catch(($, e, next) => passOn($, 'ui.scroll', e, next))
}
