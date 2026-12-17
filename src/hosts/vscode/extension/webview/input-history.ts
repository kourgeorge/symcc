// The composer's input history, with no React: the owner's past messages, and the step ArrowUp/ArrowDown take
// through them while keeping multiline cursor movement and an in-progress draft intact.
import type { ChatItem } from '../../protocol'

export type InputHistoryState = {
  /** Index into `history` (0 = oldest, length - 1 = newest), or null when not browsing history. */
  index: number | null
  /** In-progress draft captured when history browsing started. */
  draft: string
  /** Exact text placed in the input by the last history recall, to detect user edits. */
  recalled: string | null
}

export const INITIAL_INPUT_HISTORY: InputHistoryState = { index: null, draft: '', recalled: null }

/** Submitted owner messages in chronological order (oldest first), skipping blank and consecutive duplicates. */
export function ownerHistory(chat: readonly ChatItem[]): string[] {
  const out: string[] = []
  for (const c of chat) {
    if (c.who !== 'owner') continue
    if (!c.text.trim()) continue
    if (out[out.length - 1] === c.text) continue
    out.push(c.text)
  }
  return out
}

const onFirstLine = (value: string, caret: number) => !value.slice(0, caret).includes('\n')
const onLastLine = (value: string, caret: number) => !value.slice(caret).includes('\n')
const firstLineEnd = (value: string) => {
  const nl = value.indexOf('\n')
  return nl === -1 ? value.length : nl
}

export type InputHistoryStep =
  | { handled: false; state: InputHistoryState }
  | { handled: true; state: InputHistoryState; text?: string; caret?: number }

/**
 * Pure step for ArrowUp/ArrowDown composer history navigation.
 * Recalls previous/next submitted owner messages while preserving an in-progress draft, and leaves normal multiline
 * cursor movement intact whenever a selection is active or the caret is not on the relevant first/last line.
 */
export function stepInputHistory(
  state: InputHistoryState,
  history: readonly string[],
  input: { key: 'ArrowUp' | 'ArrowDown'; value: string; selectionStart: number; selectionEnd: number },
): InputHistoryStep {
  if (input.selectionStart !== input.selectionEnd) return { handled: false, state }
  const active: InputHistoryState = state.index !== null && input.value !== state.recalled ? INITIAL_INPUT_HISTORY : state

  if (input.key === 'ArrowUp') {
    if (!onFirstLine(input.value, input.selectionStart)) return { handled: false, state: active }
    if (!history.length) return { handled: false, state: active }
    if (active.index === null) {
      const idx = history.length - 1
      const text = history[idx]!
      return { handled: true, state: { index: idx, draft: input.value, recalled: text }, text, caret: firstLineEnd(text) }
    }
    const clamped = Math.min(active.index, history.length - 1)
    if (clamped <= 0) {
      const text = history[0]!
      if (text === input.value) return { handled: true, state: { ...active, index: 0, recalled: text } }
      return { handled: true, state: { index: 0, draft: active.draft, recalled: text }, text, caret: firstLineEnd(text) }
    }
    const idx = clamped - 1
    const text = history[idx]!
    return { handled: true, state: { index: idx, draft: active.draft, recalled: text }, text, caret: firstLineEnd(text) }
  }

  if (active.index === null) return { handled: false, state: active }
  if (!onLastLine(input.value, input.selectionEnd)) return { handled: false, state: active }
  if (active.index >= history.length - 1) {
    const text = active.draft
    return { handled: true, state: INITIAL_INPUT_HISTORY, text, caret: text.length }
  }
  const idx = active.index + 1
  const text = history[idx]!
  return { handled: true, state: { index: idx, draft: active.draft, recalled: text }, text, caret: text.length }
}
