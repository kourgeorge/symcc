import { describe, expect, test } from 'claude-code/testing'
import { reportBlock } from '../engine/board'

describe('reportBlock', () => {
  test('reads Result and Done', () => {
    expect(reportBlock('Result: partial\nDone: it split two files.')).toEqual({ result: 'partial', done: 'it split two files.' })
  })
  test('markdown around the words', () => {
    expect(reportBlock('**Result:** done')).toEqual({ result: 'done', done: '' })
  })
  test('no Result line, unknown word, or too far down gives null', () => {
    expect(reportBlock('Done: x')).toBe(null)
    expect(reportBlock('Result: great')).toBe(null)
    expect(reportBlock('a\nb\nc\nd\ne\nResult: done')).toBe(null)
  })
  test('checker endings', () => {
    expect(reportBlock('Looks fine.\nOK')?.result).toBe('ok')
    expect(reportBlock('Checked.\nProblems:\n- one\n- two')?.result).toBe('problems')
    expect(reportBlock('Result: blocked\nProblems:\n- one')?.result).toBe('blocked')
  })
  test('never throws', () => {
    expect(reportBlock('')).toBe(null)
    expect(reportBlock('x\n'.repeat(100000))).toBe(null)
  })
})
