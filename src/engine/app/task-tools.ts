// The lead's task-action tools (retry, ask, pause, resume, reject, run now), split out of runTool in tools.ts.
import { isFinished, waitsForLead, makeAsk, waitsForFiles, find, failedOnClash, patchTask, rejectTask, stoppedEntry, stoppedLine, leadAskedLine, waitsForOwner, withTimeline, type TimelineAdd, inPlan, endedBy, isAnswered, askMoreTask, modeOf, isProjectName } from '../board'
import { workspaceNow, plainTask, noProjectText, taskGitReady, projectGone } from './git'
import { workflowOf } from '../core/workflows'
import { S, agentsBusy, starting, hasWorker } from './state'
import { type Host } from '../host'
import { load, change, now } from './store'
import { pump, startNow, checkingNow, CHECKING_TEXT, mergingNow, MERGING_TEXT } from './workers'
import { stopAsked } from './limits'
import { fullAnswer } from './finish'
import { mergeWaiting } from './approve'
import { sendToDriver, anotherDrives } from './driver-requests'
import { stopWorker, stopTask } from './board-mode'
import { haltChecker } from './checker'
import { canPause, pauseRefusal, canAsk, askRefusal } from '../core/task-actions'
import { canRunNow, runNowLine, runNowPlanText, runNowQuestion, runNowRefusal, runNowShares, runNowWaits } from '../core/run-now'
import { type In, str, taskOrThrow } from './tool-args'
import { leadLine } from './change-tool'

export async function retryTool($: Host, id: string): Promise<string> {
  const t = await taskOrThrow($, id)
  if (t.status === 'doing') return `${t.id} is already running`
  if (t.status === 'done') return `${t.id} is already done`
  if (mergingNow(t.id, t)) return MERGING_TEXT(t.id)
  if (checkingNow(t.id, t)) return `${CHECKING_TEXT(t.id)}; retry it again when that ends`
  // Finished work that waited only for the owner's files: just the merge runs again, no worker.
  if (waitsForFiles(t)) return mergeWaiting($, t.id)
  // Its automatic retries start over; if it last failed on a clash, the new worker merges main first.
  // T-703: so does one a change, pause or the backlog moved on from such a failure (it kept merge_main).
  const clashed = failedOnClash(t) || (t.status !== 'failed' && !!t.merge_main)
  const fromDropped = t.status === 'dropped'
  await change($, x => {
    const cur = find(x, t.id)
    const timeline = fromDropped && cur ? withTimeline(cur.timeline, now(), ['retried', 'brought back from dropped']) : undefined
    return patchTask(x, t.id, { status: 'todo', note: fromDropped ? 'brought back from dropped; queued' : 'queued', test_tries: 0, merge_main: clashed || undefined, ...(timeline ? { timeline } : {}) }, now())
  })
  void pump($)
  return fromDropped ? `${t.id} brought back from dropped and queued` : `${t.id} queued${clashed ? '; its new worker merges the latest main first' : ''}`
}

export async function askTool($: Host, id: string, a: In): Promise<string> {
  const t = await taskOrThrow($, id)
  if (isFinished(t)) throw new Error(`${t.id} is ${t.status}; retry it first if it needs more work`)
  if (mergingNow(t.id, t)) throw new Error(MERGING_TEXT(t.id))
  if (t.status === 'waiting' && t.ask && t.ask.by !== 'lead' && !waitsForLead(t)) {
    const open = t.ask.text.length > 150 ? `${t.ask.text.slice(0, 150)}…` : t.ask.text
    throw new Error(`${t.id} already waits for the owner on: ${open}. Ask the owner about that one in the chat (header ${t.id}), or add your words with change add_details.`)
  }
  if (!canAsk(t)) throw new Error(askRefusal(t))
  if (checkingNow(t.id, t)) stopAsked.set(t.id, 'sent to the owner')
  let queued = false
  if (!checkingNow(t.id, t) && t.status === 'doing') queued = await stopWorker($, t.id, 'waiting for the owner')
  const asked = t.status === 'doing' && !checkingNow(t.id, t) && !queued
  // T-732: a to-do task asked about gets a line too, so the stats count the wait as waiting for the owner
  // T-1641: a file request the lead hands on keeps its files, so the owner still gets Allow / Don't allow; a checker stop keeps its choices
  const fileAsk = waitsForLead(t) ? t.ask! : null
  const question = (str(a.question) ?? '').slice(0, 1000)
  const askedLine = leadAskedLine(str(a.question) ?? '')
  const stopped = stoppedEntry(t, 'the lead asked the owner a question')
  const line: TimelineAdd | null = asked ? leadLine([stopped[0], stoppedLine(t, askedLine), stopped[2]]) : t.status === 'todo' || queued ? ['asked', askedLine, { by: 'lead' }] : null
  await change($, x0 => stopTask(x0, t.id, queued, 'the lead asked the owner a question', x => ({ status: 'waiting', ask: fileAsk ? { ...fileAsk, for_lead: undefined, lead: { text: question } } : makeAsk('lead', question, now()), note: 'waiting for you', ...(failedOnClash(t) ? { merge_main: true } : {}), ...(line ? { timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), line) } : {}) })))
  await haltChecker($, t.id, 'the task was sent to the owner')
  const remote = t.status === 'doing' && !queued && (await anotherDrives($))
  return `${t.id} now waits for the owner${remote ? `; ${S.followOnly ? 'symcc serve' : 'the driving window'} stops its work within a few seconds` : ''}`
}

export async function pauseTool($: Host, id: string, a: In): Promise<string> {
  const t = await taskOrThrow($, id)
  if (mergingNow(t.id, t)) return MERGING_TEXT(t.id)
  const checking = checkingNow(t.id, t)
  if (!checking && !canPause(t)) return pauseRefusal(t)
  const reason = str(a.reason)
  const paused = `paused${reason ? `: ${reason}` : ''}`
  if (checking) {
    stopAsked.set(t.id, 'paused')
    await change($, x => patchTask(x, t.id, { status: 'paused', note: paused, ...endedBy(find(x, t.id), now(), 'stopped', paused) }, now()))
    await haltChecker($, t.id, 'the task was paused')
    return `${t.id} paused; ${CHECKING_TEXT(t.id)}, so that stops before the merge (if the merge already happened, it is done); ${S.N.name} resume ${t.id} continues it`
  }
  const wasDoing = t.status === 'doing'
  const queued = wasDoing ? await stopWorker($, t.id, reason ?? 'the lead paused this task') : false
  // T-737: a to-do task's pause gets its own line too ("paused: <reason>"), so the stats can tell an owner-wait pause
  const line: TimelineAdd | null = wasDoing && !queued ? stoppedEntry(t, paused) : t.status === 'todo' || queued ? ['stopped', paused, waitsForOwner(paused) ? { owner: true } : {}] : null
  await change($, x0 => stopTask(x0, t.id, queued, paused, x => ({ status: 'paused', note: paused, ...(failedOnClash(t) ? { merge_main: true } : {}), ...(line ? { timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), line) } : {}) })))
  void pump($)
  // T-1927: in a window that follows while another drives, the worker runs there: that window stops it
  const stopped = !wasDoing || queued ? '' : S.followOnly ? ' (symcc serve stops its worker within a few seconds)' : (await anotherDrives($)) ? ' (the driving window stops its worker within a few seconds)' : ' (its worker was stopped)'
  return `${t.id} paused${stopped}; ${S.N.name} resume ${t.id} continues it`
}

export async function resumeTool($: Host, id: string): Promise<string> {
  const t = await taskOrThrow($, id)
  if (t.status !== 'paused') return `${t.id} is not paused (it is ${t.status})`
  await change($, x => patchTask(x, t.id, { status: 'todo', note: 'resumed', timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), ['resumed', 'resumed after a pause']) }, now()))
  void pump($)
  return `${t.id} resumed`
}

export async function rejectTool($: Host, id: string, a: In): Promise<string> {
  const reason = str(a.reason) ?? ''
  const t = await taskOrThrow($, id)
  if (mergingNow(t.id, t)) throw new Error(MERGING_TEXT(t.id))
  // An answered investigation: Ask more. The reason is the follow-up question; a fresh try gets it and the earlier answer.
  if (isAnswered(t)) {
    const full = await fullAnswer($, t)
    await change($, x => askMoreTask(x, id, reason, full.text, full.file, now()))
    void pump($)
    return `${t.id} asked more: back to "todo"; a fresh try gets the follow-up question and the earlier answer`
  }
  await change($, x => rejectTask(x, id, reason, now()))
  void pump($)
  return `${find(await load($), id)?.id ?? id} rejected: back to "todo"; a fresh worker picks it up with the reason`
}

/**
 * T-954: Run now (the lead's run tool, the task pages' Run now, /<name>-task T-5 run [anyway]): the to-do task `id`'s worker starts at once, past max_parallel and a paused board.
 * A task that waits on unfinished tasks only starts with `anyway` (the owner's "Start anyway"); else the reply is the
 * question and nothing changes. Never in plan mode; a window that doesn't drive the board sends it to the one that does (T-1911).
 */
export async function runNowTool($: Host, id: string, anyway: boolean): Promise<string> {
  const t = await taskOrThrow($, id)
  if (!canRunNow(t)) return runNowRefusal(t)
  if (mergingNow(t.id, t)) return MERGING_TEXT(t.id)
  if (checkingNow(t.id, t)) return `${CHECKING_TEXT(t.id)}; run it now again when that ends`
  // plan mode: nothing starts, not even a run now (T-964); the task is left as it is (a backlog one stays there)
  if (inPlan(S.plan)) return runNowPlanText(t.id)
  const b = await load($)
  const waits = runNowWaits(b, t)
  if (waits.length && !anyway) return `${runNowQuestion(t.id, waits)} Nothing started. To start it without waiting: ${S.N.name} run with anyway: true (the owner: /${S.N.name}-task ${t.id} run anyway).`
  // T-1720, T-1911: a session that doesn't drive never starts work; the driving one runs it, through these same checks
  if (!S.driving) return sendToDriver($, { action: 'run', id: t.id, ...(anyway ? { anyway: true } : {}) })
  if (workspaceNow() && !isProjectName(t.project ?? '') && workflowOf(t).end === 'merge') return `${noProjectText({ ...b, tasks: [t] })}; nothing started`
  if (projectGone(t)) return `${t.id} didn't start: ${projectGone(t)}`
  if (S.gitState === 'no-git' || (!plainTask(t) && !(await taskGitReady($, b, t)))) return `${t.id} didn't start: git isn't set up ${t.project ? `in ${t.project}` : 'here'} yet`
  const busy = agentsBusy()
  const over = busy >= b.max_parallel ? { busy, max: b.max_parallel } : undefined
  const paused = modeOf(b) === 'paused'
  await change($, x => {
    const cur = find(x, t.id)
    if (!cur || !canRunNow(cur)) return x
    return patchTask(x, t.id, { note: 'started now by the owner' }, now())
  })
  const line = runNowLine({ waits: anyway ? waits : [], ...(over ? { over } : {}), paused })
  const claimed = await startNow($, t.id, line)
  const after = claimed ? undefined : find(await load($), t.id)
  // its start failed outright (startNow failed the task): say so, not "it starts when there is room"
  if (after?.status === 'failed') return `${t.id} failed: ${after.note ?? "couldn't start"}`
  // another start (e.g. a second Run now at the same moment) has it: it is starting or running
  const started = claimed || after?.status === 'doing' || starting.has(t.id) || hasWorker(t.id)
  if (!started) return `${t.id} is to do now but couldn't start at once${paused ? ' (the board is paused)' : ''}; ${paused ? `${S.N.name} run ${t.id} again tries once more` : 'it starts when there is room'}`
  const shares = runNowShares((await load($)).tasks, t)
  return [
    `${t.id} started now`,
    anyway && waits.length ? ` without waiting for ${waits.map(w => w.id).join(', ')}` : '',
    over ? `; it runs one over the limit (${busy + 1}/${b.max_parallel} agents busy), and nothing else starts until the count is back under` : '',
    paused ? '; the board stays paused: only this task runs' : '',
    shares.length ? `; note: it shares files with ${shares.join(', ')} (running)` : '',
  ].join('')
}
