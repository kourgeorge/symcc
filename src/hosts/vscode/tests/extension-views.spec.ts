import { test, expect } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

test('the Activity Bar board view is named Tasks', async () => {
  const extension = JSON.parse(await readFile(resolve(root, 'src/hosts/vscode/extension/package.json'), 'utf8'))
  const board = extension.contributes.views.symcc.find((view: { id: string }) => view.id === 'symcc.side')
  expect(board?.name).toBe('Tasks')
})
