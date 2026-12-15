// The extension's version must equal symcc's (.claude-plugin/plugin.json), so a release can't bump only one.
import { test, expect } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

test('the extension version equals the symcc version', async () => {
  const plugin = JSON.parse(await readFile(resolve(root, '.claude-plugin/plugin.json'), 'utf8'))
  const ext = JSON.parse(await readFile(resolve(root, 'src/hosts/vscode/extension/package.json'), 'utf8'))
  expect(ext.version).toBe(plugin.version)
})
