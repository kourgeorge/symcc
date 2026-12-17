// The board panel's page for one question for the owner (see core/questions.ts): the question, one button per
// option and "Answer…" for their own words (the same answer box as a waiting task's page). An answer closes it,
// the lead hears it in its next board update, and the page goes back to the list.
import { answerChoices, type OwnerQuestion, type KeyHint, S, when, answerOnBoard } from '../../../engine/engine'
import { type $, panelValues } from '../panel'
import type { PaneParts } from './parts'
import { answerBox } from './answer-box'
import { vsChoices, vsHref, vsLink, mdLink } from './vscode'
import { claudeHost } from '../host'

/** The keys at the bottom of a question's page: only b back; the answer keys are told under the buttons (choiceKeysHint). */
export const questionKeys = (): KeyHint[] => [{ key: 'b', word: 'back' }]

/** T-1794: the options picked so far on a multiSelect question's page, by question id (kept over redraws until sent). */
const picked = new Map<string, Set<string>>()

/** T-1794: the marks before a multiSelect question's options: picked or not. */
export const PICK_MARK = { on: '[x] ', off: '[ ] ' } as const

/** T-1794: the choice that sends a multiSelect question's picks. */
export const SEND_PICKS = 'Send picks'

/** T-1794: a multiSelect answer: the picked options in their order, then the owner's own words, joined with ", " (as the pop-up joins them). */
export const joinPicks = (options: readonly string[], picks: ReadonlySet<string>, typed = ''): string =>
  [...options.filter(o => picks.has(o)), typed.trim()].filter(Boolean).join(', ')

/** One question for the owner opened: what the lead asks, with a button per option and Answer…. A multiSelect
 *  question (T-1794): each option is ticked or unticked by its button, Send picks sends the picks together, and
 *  words typed in Answer… are sent after the picks. */
export function questionPage($: $, pane: PaneParts, q: OwnerQuestion) {
  const { Box, Text, Button, act, C, footer, buttonRows } = pane
  const multi = !!q.multiSelect && !q.notice
  const picks = picked.get(q.id) ?? new Set<string>()
  const options = multi ? [...q.options.map(o => `${picks.has(o) ? PICK_MARK.on : PICK_MARK.off}${o}`), SEND_PICKS] : q.options
  const choices = q.notice ? [...q.options] : answerChoices(false, options)
  if (S.answering !== null && S.answering !== q.id) S.answering = null
  const typing = !choices.length || (!q.notice && S.answering === q.id)
  const back = act(async () => ((S.answering = null), await panelValues($).updateOpened(() => '')))
  const cancelAnswer = () => ((S.answering = null), $.ui.invalidate('ui.render'))
  const send = (text: string) =>
    act(async () => {
      if (!text.trim()) return choices.length ? cancelAnswer() : back()
      S.answering = null
      $.ui.toast(S.N.toast(await answerOnBoard(claudeHost($), q.id, text)))
      picked.delete(q.id)
      await panelValues($).updateOpened(() => '')
    })
  /** what the owner typed: with picks, sent after them */
  const sendTyped = (value: string) => send(multi && value.trim() ? joinPicks(q.options, picks, value) : value)
  /** option `i` of a multiSelect question: ticks it, or unticks it */
  const toggle = (i: number) => () => {
    const o = q.options[i]!
    const next = new Set(picks)
    if (next.has(o)) next.delete(o)
    else next.add(o)
    picked.set(q.id, next)
    $.ui.invalidate('ui.render')
  }
  const sendPicks = () => (picks.size ? send(joinPicks(q.options, picks))() : $.ui.toast(S.N.toast('pick one or more options first')))
  const pickPress = (i: number) => (i < q.options.length ? toggle(i) : sendPicks)
  if (pane.vscode) return questionPageVs(pane, q, q.notice ? choices : choices.slice(0, -1), back, multi ? pickPress : i => send(choices[i]!), sendTyped)
  const choicePress = (i: number) => (!q.notice && i === choices.length - 1 ? () => ((S.answering = q.id), $.ui.invalidate('ui.render')) : multi ? pickPress(i) : send(choices[i]!))
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text wrap="wrap">
          <Text bold color={C('claude')}>{q.id}</Text>
          <Text bold color={C('text')}>{q.notice ? '  Notice for you' : '  Question for you'}</Text>
        </Text>
        <Text color={C('inactive')}>{`asked by the lead · ${when(q.asked_at)}`}</Text>
      </Box>
      {buttonRows([<Button key="back" label="Back" hotkey="b" onPress={back} />], 'question-actions')}
      {answerBox(pane, { id: q.id, redraw: () => $.ui.invalidate('ui.render'), question: q.text, choices, typing, onChoice: choicePress, onSubmit: value => sendTyped(value)(), onCancel: cancelAnswer })}
      {footer(questionKeys(), 'question-keys')}
    </Box>
  )
}

/** The question's page in VS Code (T-1009): a "‹ Tasks" link back, the id (dim) and title, the question as plain bold
 *  words, its answers as numbered links (keys 1-9 work too) and a "Your answer" box. No border, no hint. */
function questionPageVs(pane: PaneParts, q: OwnerQuestion, answers: string[], back: () => void, onChoice: (i: number) => () => void, send: (text: string) => () => void) {
  const { Box, Text, Input, C, vs } = pane
  const backHref = vsHref('page', 'back/question-back')
  return (
    <Box flexDirection="column" gap={1}>
      {vsLink(vs, 'question-back', mdLink('‹ Tasks', backHref), [[backHref, back]])}
      <Box key="vs-question-head" flexDirection="column">
        <Text key="vs-question-title" wrap="wrap">
          <Text color={C('inactive')}>{q.id}</Text>
          <Text bold color={C('text')}>{q.notice ? '  Notice for you' : '  Question for you'}</Text>
        </Text>
        <Text key="vs-question-asked" wrap="wrap" color={C('inactive')}>{`asked by the lead · ${when(q.asked_at)}`}</Text>
      </Box>
      <Text key="vs-question" wrap="wrap" bold color={C('text')}>{q.text}</Text>
      {answers.length ? vsChoices(vs, answers, onChoice) : null}
      {q.notice ? null : <Input key="answer" label="Your answer" submitLabel="Send" placeholder={answers.length ? 'or type your own answer' : 'type your answer'} autoFocus={answers.length ? undefined : true} onSubmit={value => send(value)()} />}
    </Box>
  )
}
