// T-2096: a question's answer choices, one look everywhere they show (the task page's header, Needs you, the question
// dock): one column of full-width rows, all the same (none looks recommended), then the owner's own answer as the last
// row, a field shown right away with a Send button (Enter sends). A multiSelect question ticks its rows and sends them
// with Send picks. The caller keeps the state (sending, ticks, the typed words) and says what each press sends.
import { Icon } from './parts'
import { Button, Textfield, valueOf } from './ui'

/** core's last choice, a box for the owner's own words; here it is the own-answer row, never a choice row */
export const OWN_ANSWER = 'Answer…'

export type ChoicesProps = {
  /** the choices to show as rows, without "Answer…" */
  choices: readonly string[]
  /** what is being sent (a choice's words while it goes), so its row spins and the others wait */
  sending: string | null
  /** a single-choice press: send these words */
  onChoice: (choice: string) => void
  /** multiSelect: the ticked rows, a tick's toggle and Send picks */
  multi?: { picks: readonly string[]; onToggle: (choice: string) => void; onSend: () => void; sendingPicks: boolean }
  /** the own-answer row; none for a question with no box (a notice) */
  own?: { text: string; onText: (text: string) => void; onSend: () => void; nudge?: boolean; sendingOwn: boolean }
}

export function Choices({ choices, sending, onChoice, multi, own }: ChoicesProps) {
  const busy = !!sending
  return (
    <div className="choices" role="group" aria-label="Answers">
      {!!choices.length && (
        <div className="choice-list">
          {choices.map(c => {
            const ticked = !!multi?.picks.includes(c)
            return (
              <button
                key={c}
                type="button"
                className={`choice${ticked ? ' ticked' : ''}`}
                data-choice={c}
                disabled={busy}
                onClick={() => (multi ? multi.onToggle(c) : onChoice(c))}
                {...(multi ? { 'aria-pressed': ticked } : {})}
              >
                {multi && <Icon name={ticked ? 'pass-filled' : 'circle-large-outline'} />}
                {!multi && sending === c && <Icon name="loading" />}
                {c}
              </button>
            )
          })}
        </div>
      )}
      {multi && (
        <div className="choice-send">
          <Button disabled={busy || !multi.picks.length} onClick={multi.onSend} {...(multi.sendingPicks ? { icon: 'loading', iconSpin: true } : {})}>
            Send picks
          </Button>
        </div>
      )}
      {own && (
        <div className="choice-own">
          <Textfield
            aria-label="Your answer"
            invalid={!!own.nudge}
            placeholder={own.nudge ? 'Type your answer here first' : choices.length ? 'Or type your own answer…' : 'Type your answer…'}
            value={own.text}
            disabled={busy}
            onInput={e => own.onText(valueOf(e))}
            onKeyDown={e => e.key === 'Enter' && own.onSend()}
          />
          <Button disabled={busy} onClick={own.onSend} {...(own.sendingOwn ? { icon: 'loading', iconSpin: true } : {})}>
            Send
          </Button>
        </div>
      )}
    </div>
  )
}
