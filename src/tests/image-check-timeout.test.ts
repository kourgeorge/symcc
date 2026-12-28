// T-2102: on a host with no sync commands (Claude Code, VS Code/Cursor) an image check that runs out of time still removes its container.
import { expect } from 'claude-code/testing'
import { imageChecker, containerProgram } from '../engine/process/container-runner'
import { hostProcessSystem } from '../engine/process/host-system'
import { fakeHost, done } from './fake-host'
import { pause } from './fakes'
import { test } from './reset'

test('T-2102: a timed-out image check on hostProcessSystem sends `podman rm -f symcc-check-…` to the host', async () => {
  const calls: string[] = []
  const { host } = fakeHost({
    clock: { sleep: ms => pause(ms) },
    run: async argv => {
      calls.push(argv.join(' '))
      // the check's `podman run ... sh -s` never ends
      if (argv.includes('run') && argv.at(-1) === '-s') return new Promise(() => undefined)
      return done()
    },
  })
  const hs = hostProcessSystem(() => host, () => '/repo/.symcc/agent-io')
  expect(await hs.settle(() => containerProgram(hs.system))).toBe('podman')
  const check = imageChecker(hs.system, 50, { unique: () => 'u1' })
  expect(await check('img')).toBe("the container image img can't be checked: the check did not run (it took over 1 minute)")
  for (let i = 0; i < 50 && !calls.some(c => c.endsWith('podman rm -f symcc-check-u1')); i++) await pause(10)
  expect(calls.some(c => c.endsWith('podman rm -f symcc-check-u1'))).toBe(true)
  // the next check still runs (a new container, removed again)
  const again = imageChecker(hs.system, 50, { unique: () => 'u2' })
  expect(await again('img')).toBe("the container image img can't be checked: the check did not run (it took over 1 minute)")
  for (let i = 0; i < 50 && !calls.some(c => c.endsWith('podman rm -f symcc-check-u2')); i++) await pause(10)
  expect(calls.some(c => c.endsWith('podman rm -f symcc-check-u2'))).toBe(true)
})
