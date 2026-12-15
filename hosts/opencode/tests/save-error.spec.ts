// T-1454: when symcc can't save (its tools can't start), OpenCode's view file says so and the band shows it; a folder
// with a board.json but no view file gets its own line, not "no board here".
import { test, expect } from 'bun:test'
import { fakeHost, memoryFs, done } from '../../../tests/fake-host'
import { S, saveProblem } from '../../../engine/app/state'
import { viewFilePanel } from '../view'
import { VIEW_FILE, parseViewFile, bandDraw, lineText, NO_BOARD_HINT, NO_VIEW_HINT } from '../../../engine/board-view'
import { boardHere } from '../tui-draw'

const NEEDS = "symcc on Windows needs Git for Windows' tools (mkdir, rm, mv, sh); install Git for Windows"

test('a failed save puts save_error in the view file, the band says it, and a working save clears it', async () => {
  const files = new Map<string, string>()
  let broken = true
  const { host } = fakeHost({
    fs: memoryFs(files),
    run: async argv => {
      if (broken) throw new Error(NEEDS)
      if (argv[0] === 'mv') {
        files.set(argv[3]!, files.get(argv[2]!) ?? '')
        files.delete(argv[2]!)
      }
      return done()
    },
  })
  saveProblem.reason = ''
  saveProblem.told = false
  S.root = '/proj'
  S.fresh = false
  const file = `/proj/${S.N.dir}/${VIEW_FILE}`
  const panel = viewFilePanel(host)
  await panel.updateView(() => ({ tasks: [], working: [], scouts: [], mode: 'auto' }) as never)
  for (let i = 0; i < 200 && !files.has(file); i++) await host.run(['true']).catch(() => undefined)
  const f = parseViewFile(files.get(file) ?? null)
  expect(f?.view.save_error).toBe(NEEDS)
  expect(lineText(bandDraw(f, Date.now(), 200).lines[0]!)).toContain("can't save the board")
  broken = false
  await panel.updateView(() => ({ tasks: [], working: [], scouts: [], mode: 'auto' }) as never)
  for (let i = 0; i < 200 && parseViewFile(files.get(file) ?? null)?.view.save_error; i++) await host.run(['true'])
  expect(parseViewFile(files.get(file) ?? null)?.view.save_error).toBe(undefined)
})

test('the band: a board.json without a view file says it could not write the view; no board.json says no board', async () => {
  const withBoard = async (p: string) => (p === '/a/.symcc/board.json' ? '{}' : Promise.reject(new Error('none')))
  expect(await boardHere('/a', withBoard, 'symcc')).toBe(true)
  expect(await boardHere('/b', withBoard, 'symcc')).toBe(false)
  expect(lineText(bandDraw(null, 0, 200, 6, false, true).lines[0]!)).toBe(NO_VIEW_HINT)
  expect(NO_VIEW_HINT).toContain("couldn't write its board view")
  expect(lineText(bandDraw(null, 0, 200).lines[0]!)).toBe(NO_BOARD_HINT)
})
