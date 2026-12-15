// The logo in the board's header (../extension/webview/logo.ts): two clicks soon after each other play the board's sound
// once (the page asks the engine with /symcc-settings sound); one click, or two slow ones, do not.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { DOUBLE_CLICK_MS, logoClicks } from '../extension/webview/logo'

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
