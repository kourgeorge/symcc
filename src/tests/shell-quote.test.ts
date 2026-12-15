// T-1536: the shell-quote helpers (src/engine/core/text.ts) every guard and the Cursor sandbox share.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { shQuote, shellQuote } from '../engine/core/text'

test("quoting: shQuote puts any word in single quotes (a ' closed, escaped and opened again); shellQuote leaves a plain word as it is", () => {
  expect(['plain', 'a b', "it's"].map(shQuote)).toEqual(["'plain'", "'a b'", "'it'\\''s'"])
  expect(['plain', '/usr/bin/bwrap', '--ro-bind', 'a=b', 'x,y:z@1%+_'].map(shellQuote)).toEqual(['plain', '/usr/bin/bwrap', '--ro-bind', 'a=b', 'x,y:z@1%+_'])
  expect(['a b', "it's", '', '=ls', '~/x', '*', 'two\nlines', 'say "hi" $(id) `id` \\n'].map(shellQuote)).toEqual(["'a b'", "'it'\\''s'", "''", "'=ls'", "'~/x'", "'*'", "'two\nlines'", "'say \"hi\" $(id) `id` \\n'"])
})
