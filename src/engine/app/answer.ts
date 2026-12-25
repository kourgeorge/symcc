// The owner's answer from a board panel that runs apart from the engine (OpenCode's TUI part, Cursor's webview): a
// waiting task's answer, its Allow / Don't allow for the files it asked for, or a board question's answer.
import type { Host } from '../host'
import type { CommandAnswer } from './symcc'
import { S } from './state'
import { allowAskedFiles, refuseAskedFiles, runTool } from './tools'
import { answerOnBoard, boardAnswered } from './questions'
import { tellLead, brief } from './tell'
import { load } from './store'
import { findRoot } from './project-root'
import { boardAnswering } from './change-tool'
import { normId } from '../core/board-file'
import { normQid } from '../core/questions'
import { asksAllow } from '../core/questions'
import { answeredLeadLine } from '../core/commands'
import { notSetUpAnswer } from '../board'
import { refreshFresh } from './session-start'

/**
 * The slash command that answers a waiting task or a board question (T-466), in every host's COMMANDS (T-1967): the
 * owner types it, and a panel that runs apart from the engine sends what the owner chose as "/<name>-answer <T-id or
 * Q-id> <answer>". Claude Code's panel calls the same handlers directly (task-page.tsx's sendAnswer and choicePress,
 * question-page.tsx).
 */
export const ANSWER_COMMAND = () => ({ name: `${S.N.name}-answer`, description: `Answer a waiting task or a question for you: /${S.N.name}-answer T-5 <answer>, or /${S.N.name}-answer Q-3 <answer> (the board panel sends the same)`, argumentHint: '<T-id|Q-id> <answer>' })

/**
 * Runs /<name>-answer: a question (Q-3) is answered on the board (answerOnBoard: the lead is told at once); a waiting
 * task's Allow or Don't allow (for the files it asked for, see answerChoices) allows or refuses them; any other answer
 * goes to the task through the change tool, and the lead reads it next turn, as the Claude panel's answer does.
 */
export async function answerCommand(host: Host, _command: string, args: string): Promise<CommandAnswer> {
  const say = (text: string) => ({ text: S.N.toast(text), isTextDisplayOnly: true as const })
  const m = /^(\S+)\s+([\s\S]+)$/.exec(args.trim())
  const use = `use /${S.N.name}-answer T-5 <answer> (or Q-3 <answer>)`
  if (!m) return say(use)
  const rawId = m[1]!
  const text = m[2]!.trim()
  if (!(await findRoot(host)) || S.guardOnly) return say(`answer from the session in the project's main folder`)
  // T-1982: with no board nothing is written (no board lock): point to /<name>-init, as the other commands do
  await refreshFresh(host)
  if (S.fresh) return { text: notSetUpAnswer(S.N.name), isTextDisplayOnly: true }
  if (/^q-?\d+$/i.test(rawId)) return say(await answerOnBoard(host, normQid(rawId), text).catch((err: Error) => err.message))
  if (!/^t-?\d+$/i.test(rawId)) return say(use)
  const id = normId(rawId)
  return say(await answerTask(host, id, text))
}

/**
 * Answers a waiting task (or its "more time?" question) for the owner: Allow / Don't allow for the files it asked for,
 * else the change tool's answer. The lead hears of it once, and only when the answer really changed the task: through
 * the pop-up it has open for that task, else at once as a board update (T-1508). Returns the text to show the owner.
 */
export async function answerTask(host: Host, id: string, text: string): Promise<string> {
  boardAnswering.add(id)
  try {
    return await answerTaskNow(host, id, text)
  } finally {
    boardAnswering.delete(id)
  }
}

async function answerTaskNow(host: Host, id: string, text: string): Promise<string> {
  const t = (await load(host)).tasks.find(x => x.id === id)
  if (!t) return `there is no ${id} on the board`
  if (t.status === 'waiting' && asksAllow(t.ask) && (text === 'Allow' || text === "Don't allow")) return (text === 'Allow' ? allowAskedFiles(host, id, true) : refuseAskedFiles(host, id, true)).catch((err: Error) => err.message)
  let result: string
  try {
    result = await runTool(host, 'change', { task: id, answer: text })
  } catch (err) {
    return (err as Error).message
  }
  // the change tool's plain "already answered, nothing changed" texts change nothing
  const after = (await load(host)).tasks.find(x => x.id === id) as typeof t | undefined
  const answered = (t.status === 'waiting' && after?.status !== 'waiting') || (!!t.live?.time_ask && !after?.live?.time_ask)
  if (answered && !result.startsWith('error')) {
    const line = t.live?.time_ask ? `The owner answered ${id}'s "more time?" question: "${brief(text)}".` : answeredLeadLine(t, text, brief)
    const tell = () => tellLead(host, line, { kind: 'done' })
    if (!boardAnswered(id, text, tell)) tell()
  }
  return result
}
