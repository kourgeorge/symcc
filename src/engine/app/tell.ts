import { cutLine } from '../core/reports'
import { chatPostLine, damGuideCore } from '../core/dam'
import { S, leadQueue, urgentLines, lineKinds, readyLines, meanwhile } from './state'
import { newsHost, publishNews } from './lead-news'
import type { Host } from '../host'

// ---------------- telling the lead ----------------
// Workers and scouts report to the main chat as a prompt from this plugin. Several
// reports close together go in one message, sent when the chat is idle (on a host that can't
// wake the lead, kept until the host takes it on its next hook: takeBoardUpdate).
// The owner's own actions (approve, drop, settings, ...) don't wake the lead: they wait
// as short "Meanwhile": lines at the top of the next update sent for a real reason, or go with the owner's
// next prompt if that comes first (meanwhileForPrompt). Actions the lead may be waiting on (git set up, files allowed or
// not) are told at once with tellLead.

/** The end of a start line (see wakeLine in starts.ts); an update of only such lines asks for no reply. */
export const START_LINE_END = ' Nothing to do for it.'

/** At most this many "Meanwhile" lines go in one update or prompt; the rest wait (never dropped) for the next one. */
export const MEANWHILE_SHOWN = 10
/** Routine lines wait this long so related updates, such as a merge and its org-mem suggestions, arrive together. */
export const ROUTINE_LEAD_WINDOW_MS = 30_000
/** A routine summary is never held through an owner's turn for longer than this. */
export const OWNER_TURN_HOLD_MS = 5 * 60_000
/** The clock the owner's turn is timed by (Date.now); a test that drives a fake host clock sets now to read that clock instead (T-1870). */
export const turnClock = { now: (): number => Date.now() }

/** The "Meanwhile": block for `lines` ('' when there are none). */
export function meanwhileText(lines: readonly string[]): string {
  if (!lines.length) return ''
  return ['Meanwhile (nothing to answer):', ...lines.map(l => `- ${l}`)].join('\n')
}

/**
 * Tells the lead `text` in the next board update. A host that wakes the lead at once (features.wakeLead 'now') sends
 * it in a moment, so several close together go in one message; on any other the update waits until the host takes
 * it (takeBoardUpdate) on its next hook that can carry text. `urgent`: the owner must act on it now (a worker needs
 * them, a worker's time is up); the update it goes in is sent as urgent (LeadSend: OpenCode gives it mid-turn).
 */
/** True when a prompt is symcc's own update to the lead (board update or health check), not the owner's. */
export function isOwnUpdate(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith(`[${S.N.name}] Board update`) || t.startsWith(`[${S.N.name} health check]`)
}

export function tellLead(host: Host, text: string, how?: { urgent?: boolean; kind?: 'done' | 'start' }) {
  if (!S.enabledNow) return // the plugin is disabled: no "[name] Board update" messages
  newsHost(host)
  S.leadHost = host
  ending = false
  // an owner's turn older than its time limit (no timer could be set for it) is over
  if (S.ownerTurnOpen && !S.leadHoldTimer && turnClock.now() - S.ownerTurnAt >= OWNER_TURN_HOLD_MS) S.ownerTurnOpen = false
  leadQueue.push(text)
  // `kind`: 'done' (a plain finished task, nothing to act on) or 'start' (an agent start); no kind = needs a decision
  if (how?.kind) lineKinds.set(text, how.kind)
  else lineKinds.delete(text)
  if (how?.urgent) urgentLines.add(text)
  // an update that failed to send goes out with this one, in a moment, not after the retry wait
  S.leadRetry?.cancel()
  S.leadRetry = null
  if (isRoutine(text)) {
    if (!S.leadRoutineTimer) {
      slotTimer(host, 'leadRoutineTimer', ROUTINE_LEAD_WINDOW_MS, () => {
        if (S.ownerTurnOpen) ensureOwnerTurnLimit(host)
        else sendReady(host, isRoutine)
      })
    }
    if (S.ownerTurnOpen) ensureOwnerTurnLimit(host)
  }
  if (host.features.wakeLead === 'now' && (!isRoutine(text) || leadQueue.some(line => readyLines.has(line))) && !S.leadTimer) {
    slotTimer(host, 'leadTimer', 1500, () => sendReady(host, l => !isRoutine(l)))
  }
}

/** The state slots that hold one of tell's one-shot timers. */
type TimerSlot = 'leadTimer' | 'leadRoutineTimer' | 'leadHoldTimer'

/**
 * Starts a one-shot timer in `slot`: when it fires the slot is emptied first, then `run` runs. A clock that runs the
 * timer at once (inside host.clock.after) leaves the slot empty too, so a later tellLead can start a new one.
 */
function slotTimer(host: Host, slot: TimerSlot, ms: number, run: () => void) {
  let fired = false
  const timer = host.clock.after(ms, () => {
    fired = true
    S[slot] = null
    run()
  })
  S[slot] = fired ? null : timer
}

/** Marks the waiting lines `pick` chooses as ready and, on a host that wakes the lead at once, sends them. */
function sendReady(host: Host, pick: (line: string) => boolean) {
  markReady(pick)
  if (host.features.wakeLead === 'now') sendReadyBoardUpdate(host)
}

/** Takes `lines` out of the lead's queue. */
function forget(lines: readonly string[]) {
  for (const line of lines) leadQueue.splice(leadQueue.indexOf(line), 1)
}

/** How long a board update whose send failed waits before it is tried again (unless a new update comes first). */
export const LEAD_RETRY_MS = 2 * 60_000

/**
 * Sends the waiting board update to the lead. If the send fails (the lead's session is gone, the host is busy or
 * restarting), its lines go back to the front of the queue (still urgent if they were) and go out with the next
 * update, or after LEAD_RETRY_MS.
 */
function isRoutine(line: string): boolean {
  // the owner's board answers (answer.ts tells them with kind 'done') still go at once: the lead acts on them
  return lineKinds.has(line) && !urgentLines.has(line) && !line.startsWith(OWNER_ANSWER_START)
}

/** How an owner's board answer to the lead starts (answer.ts, core/questions.ts). */
const OWNER_ANSWER_START = 'The owner answered '

function markReady(pick: (line: string) => boolean) {
  for (const line of leadQueue) if (pick(line)) readyLines.add(line)
}

/** Sets the owner's turn's time limit (OWNER_TURN_HOLD_MS from its start) if none is set: then the turn ends as with leadTurnEnded. */
function ensureOwnerTurnLimit(host: Host) {
  if (S.leadHoldTimer || !S.ownerTurnOpen) return
  const left = Math.max(0, OWNER_TURN_HOLD_MS - (turnClock.now() - S.ownerTurnAt))
  slotTimer(host, 'leadHoldTimer', left, () => leadTurnEnded(host))
}

function sendReadyBoardUpdate(host: Host) {
  const all = leadQueue.filter(l => readyLines.has(l) && (!S.ownerTurnOpen || !isRoutine(l)))
  if (!all.length) return
  forget(all)
  const urgentOnes = all.filter(l => urgentLines.has(l))
  const ordinaryOnes = all.filter(l => !urgentLines.has(l))
  const routineWaiting = ordinaryOnes.some(isRoutine)
  let meanwhileUsed = false
  const sendOne = (lines: string[], urgent: boolean) => {
    if (!lines.length) return
    const includeMeanwhile = !meanwhileUsed && (routineWaiting ? lines.some(isRoutine) : true)
    const before = includeMeanwhile ? meanwhile.splice(0, MEANWHILE_SHOWN) : []
    meanwhileUsed ||= includeMeanwhile
    const update = buildUpdate(lines, before)
    if (!update) return
    publishNews({ urgent, text: update }, host)
    void (urgent ? host.lead.send(update, { urgent: true }) : host.lead.send(update)).then(() => {
      for (const line of lines) {
        if (leadQueue.includes(line)) continue
        readyLines.delete(line)
        urgentLines.delete(line)
        lineKinds.delete(line)
      }
    }, err => {
      if (!S.enabledNow) return
      // the lines go back to the front; only the urgent ones stay urgent
      leadQueue.unshift(...lines)
      if (before.length) meanwhile.unshift(...before)
      host.ui.log(`${S.N.name}: a board update didn't reach the lead (${(err as Error)?.message ?? err}); it goes with the next one`, { to: 'debug' })
      // the routine window or an owner's turn never delays this retry: a failed urgent update is tried again as before
      if (ending || S.leadTimer || S.leadRetry) return
      S.leadRetry = host.clock.after(LEAD_RETRY_MS, () => {
        S.leadRetry = null
        sendReadyBoardUpdate(host)
      })
    })
  }
  sendOne(urgentOnes, true)
  sendOne(ordinaryOnes, false)
}

/** The owner's turn ended: release any held routine lines together as one summary. */
export function leadTurnEnded(host: Host) {
  // a lead turn with no owner's prompt open (one for symcc's own update) leaves routine lines in their window
  if (!S.ownerTurnOpen) return
  S.ownerTurnOpen = false
  S.leadHoldTimer?.cancel()
  S.leadHoldTimer = null
  S.leadRoutineTimer?.cancel()
  S.leadRoutineTimer = null
  sendReady(host, isRoutine)
}

/** Set while the session ends: a failed send then waits in the queue (for leadUpdate) instead of setting a retry timer. */
let ending = false

/**
 * The session ends: every line still held (a routine line's window, an owner's turn) is ready now, and on a host
 * that wakes the lead it is sent at once; on any other, the host's last leadUpdate takes it. Nothing is dropped.
 */
export function releaseHeldLeadLines(host: Host) {
  ending = true
  S.ownerTurnOpen = false
  for (const t of [S.leadTimer, S.leadRoutineTimer, S.leadHoldTimer]) t?.cancel()
  S.leadTimer = null
  S.leadRoutineTimer = null
  S.leadHoldTimer = null
  if (!leadQueue.length) return
  sendReady(host, () => true)
}

/**
 * The board update waiting for the lead, taken from the queue (with the "Meanwhile": lines at its top);
 * undefined when nothing waits (only "Meanwhile" lines don't make one) or the plugin is disabled.
 */
export function takeBoardUpdate(): string | undefined {
  const lines = leadQueue.filter(l => !isRoutine(l) || (!S.ownerTurnOpen && readyLines.has(l)))
  if (!lines.length) return undefined
  forget(lines)
  const before = meanwhile.splice(0, MEANWHILE_SHOWN)
  const update = buildUpdate(lines, before)
  for (const line of lines) {
    readyLines.delete(line)
    urgentLines.delete(line)
    lineKinds.delete(line)
  }
  if (update) publishNews({ urgent: false, text: update })
  return update
}

/** One update text from `lines` (with the waiting "Meanwhile": lines at its top); undefined when there are none or the plugin is disabled. */
function buildUpdate(lines: string[], meanwhileLines: string[]): string | undefined {
  const body = lines.join('\n\n')
  if (!body || !S.enabledNow) return undefined
  const before = meanwhileText(meanwhileLines)
  const kinds = lines.map(l => lineKinds.get(l))
  // only news: every line is a finished task or an agent start (a start line with "Meanwhile" lines above it is not)
  const quiet = kinds.every(k => k === 'done' || k === 'start') && (!before || !kinds.includes('start'))
  const ending = quiet
    ? 'Reply with one short line per task, like "✓ T-5 merged   what it means". Nothing else; no questions, no new tasks unless something above needs them.'
    : `Lead: decide what happens next on the board (use the ${S.N.name} tools), then tell the owner briefly.\nReply shape: one line per task ("✓ T-5  merged   what it means"); a routine update with no news is one short line at most.`
  // an update with only the health check's text opens with that label, not with "Board update:" (the text carries its own)
  const label = !before && body.split('\n\n').every(l => l.startsWith(`[${S.N.name} health check]`)) ? '' : `[${S.N.name}] Board update:\n\n`
  return `${label}${before ? `${before}\n\n` : ''}${body}\n\n${ending}${quiet ? '' : damEnding()}`
}

/**
 * T-922: in a DAM session (run from Slack) a board update that wants a reply also carries the guide's core (prompt.compose
 * may be skipped there) and ends with the line telling the lead to post its reply to Slack; '' in any other session.
 */
const damEnding = () => (S.chat ? `${S.chat === 'dam' ? `\n\n${damGuideCore(S.N.name)}` : ''}\n\n${chatPostLine(S.chat)}` : '')

/** An answer cut to one short line, for a "Meanwhile" line. */
export const brief = (text: string) => cutLine(text, 200)

/** The owner's own action (or a merge they approved): no message now; one short line in the next board update. */
export function noteForLead(text: string) {
  if (!S.enabledNow) return
  meanwhile.push(text.trim())
}

/**
 * The owner sent the lead a prompt: routine board lines wait until the lead's turn ends (leadTurnEnded), or at most
 * OWNER_TURN_HOLD_MS from now. Each prompt starts the limit again.
 */
export function ownerTurnStarted() {
  S.ownerTurnOpen = true
  S.ownerTurnAt = turnClock.now()
  S.leadHoldTimer?.cancel()
  S.leadHoldTimer = null
  if (S.leadHost) ensureOwnerTurnLimit(S.leadHost)
}

/**
 * T-968: the owner sent the lead a prompt: the "Meanwhile" lines waiting, as one block for the host to attach to that
 * prompt (Claude Code's prompt context, a message beside it on OpenCode, Copilot's added context), so they stay in the
 * chat once. They leave the queue, so no later board update repeats them; `back` puts them back at the front (in order)
 * when that prompt never reaches the chat (dropped, or the host failed), so the next board update still carries them.
 * `text` is '' when none wait or symcc is off.
 */
export function meanwhileForPrompt(): { text: string; back: () => void } {
  const lines = meanwhile.splice(0, MEANWHILE_SHOWN)
  if (!lines.length || !S.enabledNow) return { text: '', back: () => {} }
  let put = false
  const back = () => {
    if (put) return
    put = true
    meanwhile.unshift(...lines)
  }
  return { text: `[${S.N.name}] ${meanwhileText(lines)}\n(Happened since your last message; take it into account.)`, back }
}
