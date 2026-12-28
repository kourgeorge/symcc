// The logo in the board's header (../extension/webview/logo.ts): two clicks soon after each other play the board's sound
// once (the page asks the engine with /symcc-settings sound); one click, or two slow ones, do not.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { DOUBLE_CLICK_MS, logoAnswer, logoArgs, logoClicks } from '../extension/webview/logo'

test("T-2133: the web board's logo asks for the sound and plays it in the page; VS Code's asks the engine to play it", () => {
  expect(logoArgs(false)).toBe('sound')
  expect(logoArgs(true)).toBe('sound page')
  const played: unknown[] = []
  const play = (s: unknown) => (played.push(s), '')
  const sound = { notify: 'sound 3', set: 3, line: 'symcc: web app' }
  expect(logoAnswer(JSON.stringify({ page_sound: sound, said: 'played sound 3' }), play)).toBe('played sound 3')
  expect(played).toEqual([sound])
  // the page could not play it: it says why
  expect(logoAnswer(JSON.stringify({ page_sound: sound, said: 'played sound 3' }), () => 'sound is off on this device')).toBe('sound is off on this device')
  // off, muted and the machine's own answers show as they are, and play nothing in the page
  for (const t of ['sound is off', 'sound is muted', 'played sound 3', '{not json', 'first\nsecond']) expect(logoAnswer(t, play)).toBe(t.split('\n')[0]!)
  expect(played.length).toBe(1)
})

test('T-1434: two clicks on the logo within the time window play once; one click or two slow clicks do not', () => {
  let t = 1000
  let played = 0
  const click = logoClicks(() => void (played += 1), () => t)
  // one click
  expect(click()).toBe(false)
  expect(played).toBe(0)
  // a second click after the window is a first click again
  t += DOUBLE_CLICK_MS + 1
  expect(click()).toBe(false)
  expect(played).toBe(0)
  // a second click inside the window plays once
  t += 150
  expect(click()).toBe(true)
  expect(played).toBe(1)
  // a third right after starts a new pair; the fourth plays again
  t += 50
  expect(click()).toBe(false)
  expect(played).toBe(1)
  t += 50
  expect(click()).toBe(true)
  expect(played).toBe(2)
})
