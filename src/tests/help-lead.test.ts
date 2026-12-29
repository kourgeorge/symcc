import { expect, test } from 'claude-code/testing'
import { SETTINGS, errandFolders, patchTask, addTask, emptyBoard, find } from '../engine/board'
import { claudePermissions } from '../engine/process/claude-runner'
import { settingWords } from '../engine/core/setting-notes'
import { TOOLS } from '../engine/app/tools'
import * as toolsFile from '../engine/app/tools'
import * as manualFile from '../engine/app/manual'
import { manual, MANUAL, leadGuide } from '../engine/app/manual'
import { ALL_FEATURES } from '../engine/host'
import { createdWithLine } from '../engine/core/commits'
import { S } from '../engine/app/state'
import { SCOUT_EDIT_FIELDS } from '../engine/core/commands'

test('/symcc-help lead names every lead tool and every setting', () => {
  const text = manual('lead')
  for (const t of TOOLS()) expect(text).toContain(t.name)
  for (const s of SETTINGS) expect(text).toContain(s.name)
  expect(text).toContain('scouts · roles · kinds · orgmem · rules · stats · setup_git')
})

test('T-1580: the lead guide says to end a pull request with the symcc line, not Claude Code\'s', () => {
  const text = leadGuide()
  expect(text).toContain(createdWithLine(S.N.name))
  expect(text).toContain('instead of the default "Generated with" line the coding tool adds')
})

test('T-2158: the lead guide says to search the board before adding a task, to avoid duplicates', () => {
  const text = leadGuide()
  const rule = `Keep tasks small; split big wishes. Before adding a task, search the board (${S.N.name} board search with the request's key words and since:1d, and the backlog); if a task already covers it, change that task or link to it with after instead of adding a duplicate.`
  expect(text).toContain(rule)
})

test('T-765: the OpenCode lead help lists open_on_start, as its board opens by itself (T-756)', () => {
  // OpenCode's features (src/hosts/opencode/host.ts OPENCODE_FEATURES): no panel or band in the engine's sense
  const opencode = { ...ALL_FEATURES, panel: false, band: false, planMode: false, startQueue: false }
  const text = manual('lead', opencode)
  expect(text).toContain('open_on_start (OpenCode only: the board panel opens by itself once a')
  const settings = text.slice(text.indexOf('settings: test_sets'))
  expect(settings.indexOf('open_on_start')).toBeGreaterThan(settings.indexOf('archive_days'))
  expect(settings.indexOf('open_on_start')).toBeLessThan(settings.indexOf('notify'))
})

test('T-876: the manual names plain /symcc-enable as the one on switch, never /symcc-enable here', () => {
  const text = Object.values(MANUAL()).join('\n') + leadGuide()
  expect(text).toContain('/symcc-disable here        turn it off in this window only')
  expect(text).toContain('/symcc-enable              the one on switch: symcc on, in this window')
  expect(text).not.toContain('enable here')
})

test('T-876: the manual names every /symcc-scout NAME field word', () => {
  const text = manual('commands')
  for (const field of SCOUT_EDIT_FIELDS) expect(text).toContain(`/symcc-scout NAME ${field} `)
  expect(text).not.toContain('/symcc-scout NAME findings')
})

test('T-876: the lead guide says the [all] button opens all org-mem notes, not an m key', () => {
  const text = leadGuide()
  expect(text).not.toContain('m opens all notes')
  expect(text).toContain('the [all] button next to "newest" opens all notes')
})

test('the lead has no prompts tool: the worker prompts are built-in only', () => {
  expect(TOOLS().map(t => t.name)).not.toContain('prompts')
  expect(manual('lead')).not.toContain('prompts/change.md')
})

test('/symcc-help names only test_sets, and says a set with no when always runs', () => {
  const text = manual('lead') + manual('')
  expect(text).not.toContain('join them with " && "')
  expect(text).toContain('test_sets takes a JSON list of {name, when, commands}')
  expect(text).not.toContain('test_commands')
  expect(manual('lead')).toContain('a set with no "when" always runs')
})

test('the lead help says secret-looking files are left out of a worker\'s commit and merge', () => {
  const text = manual('safety')
  expect(text).toContain('look like secrets')
  expect(text).toContain('are left out')
  expect(text).toContain('left-out/<task>/')
})

test('the kind option text names errand and investigation as not merged', () => {
  const add = TOOLS().find(t => t.name === 'add')!
  const props = (add.inputSchema as unknown as { properties: Record<string, { description?: string }> }).properties
  const text = props.kind!.description!
  expect(text).toContain('Every task type but investigation and errand runs like change')
  expect(text).toContain('errand:')
  expect(text).toContain('nothing is merged')
})

test('T-1129: the kind option text says change is a general coding task and errand is work outside the project', () => {
  const add = TOOLS().find(t => t.name === 'add')!
  const props = (add.inputSchema as unknown as { properties: Record<string, { description?: string }> }).properties
  const text = props.kind!.description!
  expect(text).toContain('a general coding task')
  expect(text).toContain('errand: work outside the project or with nothing to merge')
  expect(text).toContain('name an outside folder in its files')
})

test('T-1129: an errand worker may edit an absolute folder outside the project (Claude Code // rule)', () => {
  const allowed = claudePermissions({ kind: 'worker', files: ['/Users/me/Desktop/talk/', 'notes.md'] }, true).allowed
  expect(allowed).toContain('Edit(//Users/me/Desktop/talk/**)')
  expect(allowed).toContain('Write(//Users/me/Desktop/talk/**)')
  expect(allowed).toContain('Edit(./notes.md)')
  expect(claudePermissions({ kind: 'worker' }, true).allowed).toContain('Edit(./**)')
})

test('T-1129: errandFolders drops the project, its board and .git, / and the home folder, and expands ~/', () => {
  const root = '/proj'
  const home = '/Users/me'
  expect(errandFolders(['/proj/.symcc/', '/proj', '/proj/.git/', '/', home, '/Users/me/'], root, home)).toEqual([])
  expect(errandFolders(['//', '///', '/Users/me/.', '/Users/me/./', '/users/me/', '/PROJ/x', '/a/../b'], root, home)).toEqual([])
  expect(errandFolders(['~/Desktop/t/', '/Users/me/Desktop/x/', 'rel/'], root, home)).toEqual(['/Users/me/Desktop/t/', '/Users/me/Desktop/x/'])
  const rule = claudePermissions({ kind: 'worker', files: errandFolders(['~/Desktop/t/'], root, home) }, true).allowed
  expect(rule).toContain('Edit(//Users/me/Desktop/t/**)')
})

test('T-1129: changing an errand to another kind drops its absolute files', () => {
  const [b, t] = addTask(emptyBoard(), { title: 'talk', kind: 'errand', files: ['/Users/me/Desktop/talk/', 'a.md'], origin: { why: 'a test' } }, '2026-01-01T00:00:00Z', '.symcc')
  expect(find(b, t.id)!.files).toEqual(['/Users/me/Desktop/talk/', 'a.md'])
  const c = patchTask(b, t.id, { kind: 'change' }, '2026-01-01T00:00:01Z')
  expect(find(c, t.id)!.files).toEqual(['a.md'])
})

test('T-1442: the settings tool says a test set\'s when takes globs', () => {
  const tool = TOOLS().find(t => t.name === 'settings')!
  const sets = (tool.inputSchema as unknown as { properties: { test_sets: { items: { properties: { when: { description: string } } } } } }).properties.test_sets
  expect(sets.items.properties.when.description).toContain('glob')
  expect(tool.description).toContain('glob')
})

test('the checker texts say it runs before the merge queue, not after the tests pass; a test time-out is a normal failed try', () => {
  const view = settingWords('checker')
  const tool = TOOLS().find(t => t.name === 'settings')!
  const props = (tool.inputSchema as unknown as { properties: Record<string, { description?: string }> }).properties
  const help = manual('lead') + manual('')
  for (const text of [view, help, tool.description, props.checker!.description!]) {
    expect(text).not.toContain('whose tests passed')
    expect(text).not.toContain('after its tests pass')
  }
  expect(view).toContain('before it joins the merge queue')
  expect(help).toContain('before a change joins the merge queue')
  expect(tool.description).toContain('before a change task joins the merge queue')
  expect(props.checker!.description).toContain('before it joins the merge queue')
  // T-605: the merge queue's words, and a row's later try as "(n)" after its time (T-604)
  expect(help).not.toContain('merge line')
  expect(help).not.toContain('tester · try 2')
  // T-642: since T-628 only the band (and the task page) show the try, not the list rows
  // T-939: every client's band writes a later try as "↺3"; the checker's send-backs on Live rows are "⌕ × N"
  expect(help).toContain('The list rows show no try number; the band above the prompt (in every client) shows a later try as "↺3" right after the step\'s time ("T-5 ⊛ 3m ↺3"; nothing on try 1)')
  expect(help).toContain('"⌕ × 2" means the checker sent the task back twice')
  expect(help).not.toContain('(try 3)')
  expect(help).not.toContain('3m (3)')
  expect(help).not.toContain('shows a later try as "(n)"')
  // T-896: the band shows the step only as its icon, no step word, in the manual's example too
  for (const word of ['test', 'queue', 'prep', 'merge', 'checker']) expect(help).not.toContain(`T-5 ⊛ ${word} `)
  expect(help).not.toContain('Claude') // T-814: the manual names no host's band by its host name (src/tests/host-words.test.ts)
  expect(help).toContain('the task page shows "try 3/4"')
  expect(help).not.toContain('A later try shows as "(n)"')
  const minutes = tool.description.slice(tool.description.indexOf('test_minutes ('), tool.description.indexOf('max_parallel'))
  expect(minutes).toContain('fails like a failing test')
  expect(minutes).not.toContain('run again')
  expect(minutes).not.toContain('owner is asked')
})

test('the help, the lead guide and the settings tool call the stopped board mode paused, never off', () => {
  const settings = TOOLS().find(t => t.name === 'settings')!
  const text = Object.values(MANUAL()).join('\n') + leadGuide() + settings.description
  expect(text).toContain('one mode: paused (nothing runs)')
  expect(text).toContain('The mode (paused, review, auto)')
  expect(text).toContain('going from paused to review or auto')
  for (const old of ['mode: off', 'never to off', 'also off.', '(off, review, auto)', 'from off to review']) expect(text).not.toContain(old)
})

test('/symcc-help commands names the newer command forms and the l (Live) key', () => {
  const text = manual('commands')
  for (const form of [
    '-scout NAME every N', '-scout NAME model M', '-scout NAME prompt TEXT', '-scout NAME new TEXT',
    '-settings role|type NAME on|off|reset|remove|add', '-settings role|type NAME edit FIELD VALUE', '-settings role|type NAME save {json}',
    '-settings git setup', '-settings project NAME test_sets JSON|none', '-settings orgmem delete N [KEY]', 'On the board: t tasks · l live',
    '-answer T-5 ANSWER', '-answer Q-3 ANSWER',
  ]) expect(text).toContain(form)
  // T-1967: git check and sound are only the board's buttons, so the help leaves them out
  for (const gone of ['-settings sound', '-settings git check']) expect(text).not.toContain(gone)
  for (const f of [ALL_FEATURES, { ...ALL_FEATURES, panel: false }]) for (const form of ['/symcc html', '/symcc tasks', '/symcc status', '-task T-5 approve', '-task T-5 reject REASON', '-task T-5 diff [FILE]', '-settings mode paused|review|auto']) expect(manual('commands', f)).toContain(form)
})

test('T-885: the manual says a worker that symcc itself stopped goes on with the same try instead of failing (T-883)', () => {
  const text = leadGuide()
  expect(text).toContain('A worker whose run ended on a passing API error')
  expect(text).toContain('using one of the auto_retries. Don\'t offer or start a retry while that pause runs. A second API error in a row, a usage, login or context-limit error, a refusal, or no retries left fails its try')
  expect(manual('')).toContain('auto_retries (new tries on their own\n  after failing tests or a passing API error')
  expect(text).toContain('when symcc itself stopped that worker (a reload, a takeover, driving moved to another session), the try does not fail: a new worker goes on with the same try')
})

test('T-1212: errandFolders also drops folders inside a project repo', () => {
  expect(errandFolders(['/code/api/', '/code/api/src/', '/code/apix/', '/elsewhere/'], '/proj', '/Users/me', ['/code/api'])).toEqual(['/code/apix/', '/elsewhere/'])
})

test('T-812: the help and lead-guide wording lives in engine/app/manual.ts, not in tools.ts', () => {
  for (const n of ['MANUAL', 'manual', 'leadGuide', 'REVIEW_ADD_REMINDER']) {
    expect(n in manualFile).toBe(true)
    expect(n in toolsFile).toBe(false)
  }
})

test('T-1509: /symcc-help workers gives the new git rule list, not the old refused words', () => {
  // the topic wraps its lines, so read it as one line
  const text = manual('workers').replace(/\s+/g, ' ').toLowerCase()
  expect(text).toContain('a forced push, any git command that is not read-only and names main or master (merging into its own branch is fine), git config writes')
  expect(text).toContain('the stash, worktree, core.hookspath and git_* settings')
  expect(text).not.toContain('must begin with cd')
  expect(text).not.toContain('pull, other branches')
  expect(text).not.toContain('remotes, tags')
  expect(text).not.toContain('stash and gc')
  expect(text).not.toContain('git credential')
})

test('T-1480: the lead is told to update a task with main by a new try (stage: work), and a typed yes does not change the guard', () => {
  const text = leadGuide()
  expect(text).toContain('with stage: work')
  expect(text).toContain('never tell a worker to run git merge')
  expect(text).toContain('does not change the guard')
})
