// T-1651: archiveFiles lists the archive files that are there, in order, stopping at the first one missing.
import { expect } from 'claude-code/testing'
import { archiveFiles } from '../engine/app/archive'
import { S } from '../engine/app/state'
import { fakeHost, memoryFs } from './fake-host'
import { test } from './reset'

const ROOT = '/repo'

function hostWith(...names: string[]) {
  const files = new Map<string, string>(names.map(n => [`${ROOT}/.symcc/${n}`, '{"version":1,"tasks":[]}']))
  return fakeHost({ fs: memoryFs(files) }).host
}

test('T-1651: archiveFiles returns the files there, in order, up to the first gap', async () => {
  S.root = ROOT
  expect(await archiveFiles(hostWith())).toEqual([])
  expect(await archiveFiles(hostWith('archive.json', 'archive-2.json', 'archive-3.json'))).toEqual([`${ROOT}/.symcc/archive.json`, `${ROOT}/.symcc/archive-2.json`, `${ROOT}/.symcc/archive-3.json`])
  // archive-3.json after a missing archive-2.json is not read
  expect(await archiveFiles(hostWith('archive.json', 'archive-3.json'))).toEqual([`${ROOT}/.symcc/archive.json`])
})

test('T-1651: archiveFiles looks in the folder it is given', async () => {
  S.root = '/elsewhere'
  expect(await archiveFiles(hostWith('archive.json'), ROOT)).toEqual([`${ROOT}/.symcc/archive.json`])
})
