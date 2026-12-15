// T-1470: saving settings (saveSettings, ownerSettings and their helpers) moved out of src/engine/app/tools.ts into
// src/engine/app/settings-save.ts. Each name lives in settings-save.ts only; the lead's settings tool (runTool in tools.ts)
// still uses them, and src/engine/engine.ts re-exports ownerSettings from the new file.
import { expect, test } from 'claude-code/testing'
import * as settingsSave from '../engine/app/settings-save'
import * as toolsFile from '../engine/app/tools'
import * as engine from '../engine/engine'
import { runTool } from '../engine/app/tools'
import type { Host } from '../engine/host'

const MOVED = ['SOUND_SET_GONE', 'ownerSettings', 'playOwnerSound', 'saveSettings', 'unknownSetting']

test('T-1470: settings-save.ts exports the settings-saving names, and only those (WORK_SETTINGS stays private)', () => {
  expect(Object.keys(settingsSave).sort()).toEqual(MOVED)
})

test('T-1470: tools.ts no longer exports them, and engine/engine.ts re-exports ownerSettings from settings-save.ts', () => {
  for (const name of MOVED) expect(name in toolsFile).toBe(false)
  expect((engine as Record<string, unknown>).ownerSettings).toBe(settingsSave.ownerSettings)
})

test("T-1470: the lead's settings tool still answers with the moved refusals before touching the board", async () => {
  // both answers come before the tool reads anything, so no host is needed
  const none = {} as Host
  expect(await runTool(none, 'settings', { sound_set: '1' })).toBe(settingsSave.SOUND_SET_GONE)
  const old = await runTool(none, 'settings', { test_commands: ['npm test'] })
  expect(old).toBe(settingsSave.unknownSetting({ test_commands: ['npm test'] }))
  expect(old).toContain('test_commands is not a setting')
})
