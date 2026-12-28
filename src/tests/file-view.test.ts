import { expect, test } from 'claude-code/testing'
import { fileLinkWords, webViewBlock } from '../engine/core/file-view'

const root = '/Users/me/proj'

test('file-view: on the web board a project file reads View and works', () => {
  expect(fileLinkWords('.symcc/org-mem.md', { web: true })).toEqual({ word: 'View', title: 'View .symcc/org-mem.md', disabled: false })
  expect(fileLinkWords(`${root}/.symcc/roles/x.md`, { web: true, root }).disabled).toBe(false)
  expect(fileLinkWords('src/a.ts', { web: true, line: 12 }).title).toBe('View src/a.ts')
})

test('file-view: on the web board a folder or a file outside the project shows disabled, with why', () => {
  const folder = fileLinkWords('.symcc/sessions', { web: true, folder: true })
  expect(folder.disabled).toBe(true)
  expect(folder.title).toContain('a folder')
  expect(webViewBlock('.symcc/worktrees/')).toContain('a folder')
  for (const path of ['~/.claude/x.md', '/opt/plugin/roles/general.md', '../other/x.md', 'a/../../x.md', `${root}-2/x.md`])
    expect(fileLinkWords(path, { web: true, root }).disabled).toBe(true)
  expect(fileLinkWords('a/../x.md', { web: true }).disabled).toBe(false)
  expect(fileLinkWords('/opt/x.md', { web: true, root }).title).toContain('outside the project')
})

test('file-view: a full path with no project root known (Markdown, session rows) is left to the server: View, not disabled', () => {
  expect(fileLinkWords(`${root}/src/a.ts`, { web: true })).toEqual({ word: 'View', title: `View ${root}/src/a.ts`, disabled: false })
  expect(fileLinkWords('/opt/x.md', { web: true }).disabled).toBe(false)
})

test('file-view: in an editor every file link still reads Open', () => {
  expect(fileLinkWords('.symcc/org-mem.md', { web: false })).toEqual({ word: 'Open', title: 'Open .symcc/org-mem.md', disabled: false })
  expect(fileLinkWords('src/a.ts', { web: false, line: 3 }).title).toBe('Open src/a.ts at line 3')
  expect(fileLinkWords('/opt/x.md', { web: false, folder: true }).disabled).toBe(false)
})
