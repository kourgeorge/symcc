// T-650: notify has sound sets, so the owner can tell which project chimed; T-695: they are the notify choices
// "sound 1" to "sound 7" (there is no sound_set setting any more; T-1406 added sets 4 to 7).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs } from './fake-host'
import { S, type PaneView } from '../engine/app/state'
import { publish } from '../engine/app/lead'
import { type Players, findPlayers, playsFor, playSample, playBoardSound, pageBoardSound, sayDone, sayNext, MAC_SETS, FD_SETS, WIN_SETS } from '../engine/app/voice'
import { saveBoard } from '../engine/app/store'
import { runCommand } from '../engine/app/symcc'
import { readOld } from './old-data-fixture'
import { type SoundSet, SOUND_SETS, SETTING_GROUPS, SETTING_NAMES, applySettings, emptyBoard, groupSummaryParts, leadSettingsText, notifyChoices, notifyOf, parseBoard, readBoard, parseSettingValue, settingChoices, settingValue, settingsText, soundNotify, soundSetFor } from '../engine/board'

const MAC = '/System/Library/Sounds'
const FD = '/usr/share/sounds/freedesktop/stereo'
const ALL_NOTIFY = ['voice', 'sound 1', 'sound 2', 'sound 3', 'sound 4', 'sound 5', 'sound 6', 'sound 7', 'off']
const ALL_MAC = Object.values(MAC_SETS).flat().map(n => `${MAC}/${n}.aiff`)
const ALL_FD = Object.values(FD_SETS).flat().map(n => `${FD}/${n}.oga`)

/** A machine with `programs` and only the sound files in `files`; `ran` keeps every command run. */
function machine(os: 'Darwin' | 'Linux' | '', programs: string[], files: string[]) {
  const ran: string[][] = []
  const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
  const no = () => ({ exitCode: 1, stdout: '', stderr: '' })
  const $ = fakeHost({
    run: async argv => {
      ran.push([...argv])
      const [cmd, ...rest] = argv
      if (cmd === 'uname') return os ? ok(os + '\n') : no()
      if (cmd === 'cmd') return os ? no() : ok('Microsoft Windows [Version 10]')
      if (cmd === 'sh') return ok(rest.slice(3).filter(p => programs.includes(p)).join('\n'))
      if (cmd === 'where') return programs.includes(rest[0]!) ? ok() : no()
      return ok()
    },
    fs: { exists: async (p: string) => files.includes(p) },
  }).host
  S.players = findPlayers($) as Promise<Players>
  return { $, ran }
}

const chime = async ($: Parameters<typeof playsFor>[0], set: SoundSet, needsYou: boolean) => (await playsFor($, soundNotify(set), [needsYou ? '?T-5' : 'T-3'])).map(p => p.argv)

test('on macOS each sound set plays its own done and needs-you sounds, all different', async () => {
  const { $ } = machine('Darwin', ['afplay'], ALL_MAC)
  const seen: string[] = []
  for (const set of SOUND_SETS) {
    const done = await chime($, set, false)
    const needs = await chime($, set, true)
    expect(done).toEqual([['afplay', `${MAC}/${MAC_SETS[set][0]}.aiff`]])
    expect(needs).toEqual([['afplay', `${MAC}/${MAC_SETS[set][1]}.aiff`]])
    seen.push(done[0]![1]!, needs[0]![1]!)
  }
  expect(new Set(seen).size).toBe(SOUND_SETS.length * 2)
  // set 1 is the chime every project played before
  expect(MAC_SETS[1]).toEqual(['Glass', 'Ping'])
  // a missing file falls back to set 1's sound for the same moment
  const missing = machine('Darwin', ['afplay'], ALL_MAC.filter(f => !f.includes('Hero') && !f.includes('Funk')))
  expect(await chime(missing.$, 2, false)).toEqual([['afplay', `${MAC}/Glass.aiff`]])
  expect(await chime(missing.$, 2, true)).toEqual([['afplay', `${MAC}/${MAC_SETS[2][1]}.aiff`]])
  expect(await chime(missing.$, 3, true)).toEqual([['afplay', `${MAC}/Ping.aiff`]])
  // only Glass there: every set plays Glass
  const glass = machine('Darwin', ['afplay'], [`${MAC}/Glass.aiff`])
  for (const set of SOUND_SETS) expect(await chime(glass.$, set, true)).toEqual([['afplay', `${MAC}/Glass.aiff`]])
})

test('on Linux each sound set plays its own freedesktop sounds, and a missing one falls back to set 1', async () => {
  const { $ } = machine('Linux', ['paplay', 'canberra-gtk-play'], ALL_FD)
  const seen: string[] = []
  for (const set of SOUND_SETS) {
    const [done, needs] = FD_SETS[set]
    expect(await chime($, set, false)).toEqual([['paplay', `${FD}/${done}.oga`], ['canberra-gtk-play', '-i', done]])
    expect(await chime($, set, true)).toEqual([['paplay', `${FD}/${needs}.oga`], ['canberra-gtk-play', '-i', needs]])
    seen.push(done, needs)
  }
  expect(new Set(seen).size).toBe(SOUND_SETS.length * 2)
  // only set 1's files: sets 2 and 3 play them too
  const few = machine('Linux', ['paplay'], [`${FD}/complete.oga`, `${FD}/bell.oga`])
  expect(await chime(few.$, 3, false)).toEqual([['paplay', `${FD}/complete.oga`]])
  expect(await chime(few.$, 3, true)).toEqual([['paplay', `${FD}/bell.oga`]])
  // only one sound on the machine: everything plays it
  const one = machine('Linux', ['paplay'], [`${FD}/complete.oga`])
  expect(await chime(one.$, 2, true)).toEqual([['paplay', `${FD}/complete.oga`]])
})

test('on Windows sets 2 and 3 play media files, falling back to set 1 system sounds inside the script', async () => {
  const { $ } = machine('', ['powershell'], [])
  expect((await chime($, 1, false))[0]![4]).toContain('[System.Media.SystemSounds]::Asterisk.Play()')
  const two = (await chime($, 2, false))[0]![4]!
  expect(two).toContain('tada.wav')
  expect(two).toContain('[System.Media.SystemSounds]::Asterisk.Play()')
  expect((await chime($, 3, true))[0]![4]).toContain('notify.wav')
  expect((await chime($, 2, true))[0]![4]).not.toBe((await chime($, 3, true))[0]![4])
})

test('the default sound set comes from the project folder name and stays the same', async () => {
  expect(soundSetFor('/a/symcc')).toBe(soundSetFor('/other/place/symcc/'))
  expect(soundSetFor('C:\\code\\symcc')).toBe(soundSetFor('/a/symcc'))
  for (let i = 0; i < 5; i++) expect(soundSetFor('/work/my-app')).toBe(soundSetFor('/work/my-app'))
  // fixed values, so a change to the hash (which would move every project's chime) shows up here
  expect(['repo', 'symcc', 'web', 'api', 'site'].map(n => soundSetFor(`/x/${n}`))).toEqual([1, 3, 2, 3, 1])
  // many names spread over sets 1-3 only: sets 4-7 are never a default
  const sets = new Set(['a', 'b', 'c', 'web', 'api', 'site', 'alpha', 'beta'].map(n => soundSetFor(`/x/${n}`)))
  expect(sets.size).toBe(3)
  for (const n of ['a', 'b', 'c', 'web', 'api', 'site', 'alpha', 'beta', 'repo', 'symcc', 'my-app', 'docs', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9']) expect([1, 2, 3]).toContain(soundSetFor(`/x/${n}`))
  // names keep the set they had before sets 4-7 existed (hash over sets 1-3 only)
  expect(['web', 'api', 'site', 'alpha', 'beta', 'a', 'b', 'c', 'repo', 'symcc', 'my-app', 'docs'].map(n => soundSetFor(`/x/${n}`))).toEqual([2, 3, 1, 3, 3, 2, 2, 3, 1, 3, 1, 1])
  // with no notify saved on a machine that can only chime, the default is sound 2
  expect(notifyOf({}, { voice: false, sound: true })).toBe('sound 2')
  expect(notifyOf({}, { voice: true, sound: true })).toBe('sound 2')
  expect(notifyOf({}, { voice: false, sound: false })).toBe('off')
  const { $ } = machine('Darwin', ['afplay'], ALL_MAC)
  S.root = '/x/web'
  expect((await playsFor($, null, ['T-1'])).map(p => p.argv)).toEqual([['afplay', `${MAC}/${MAC_SETS[2][0]}.aiff`]])
  // the default is sound 2 for every folder
  S.root = '/x/symcc'
  expect((await playsFor($, null, ['T-1'])).map(p => p.argv)).toEqual([['afplay', `${MAC}/${MAC_SETS[2][0]}.aiff`]])
})

test('T-695: notify takes voice, sound 1 to sound 7 or off, and nothing else; there is no sound_set', async () => {
  for (const v of ALL_NOTIFY) expect(parseSettingValue('notify', v)).toEqual({ ok: true, input: { notify: v } })
  // typed loosely: case and spaces do not matter
  expect(parseSettingValue('notify', 'Sound2')).toEqual({ ok: true, input: { notify: 'sound 2' } })
  for (const v of ['sound', 'sound 8', 'sound 0', 'loud', '2']) expect(parseSettingValue('notify', v)).toEqual({ ok: false, message: 'notify must be voice, sound 1, sound 2, sound 3, sound 4, sound 5, sound 6, sound 7 or off' })
  expect(settingChoices('notify', notifyChoices({ sound: true, voice: true }))).toEqual(ALL_NOTIFY)
  expect(notifyChoices({ sound: true, voice: false })).toEqual(ALL_NOTIFY.slice(1))
  expect((SETTING_NAMES as readonly string[]).includes('sound_set')).toBe(false)
  expect(SETTING_GROUPS.find(g => g.title === 'Board and alerts')!.items).toEqual(['notify', 'open_on_start', 'archive_days'])
  const b = emptyBoard()
  const r = applySettings(b, { notify: 'sound 3' })
  expect(r.board.notify).toBe('sound 3')
  expect(r.changes.map(c => [c.name, c.value])).toEqual([['notify', 'sound 3']])
  expect(applySettings(b, { notify: 'sound' }).changes).toEqual([])
  expect(applySettings(b, { notify: 'sound 8' }).changes).toEqual([])
  // kept in the board file; a bad value is dropped
  expect(parseBoard(JSON.stringify({ ...b, notify: 'sound 2' })).notify).toBe('sound 2')
  expect(parseBoard(JSON.stringify({ ...b, notify: 'sound 9' })).notify).toBe(undefined)
  // shown in the settings lists
  expect(settingValue({ notify: 'sound 1' }, 'notify')).toBe('sound 1')
  const text = settingsText({ notify: 'sound 2' }, 'symcc')
  expect(text).toMatch(/notify\s+sound 2\s+\(default sound 2 \(else voice if this computer can only speak, else off\) · voice \/ sound 1 \/ sound 2 \/ sound 3 \/ sound 4 \/ sound 5 \/ sound 6 \/ sound 7 \/ off\)/)
  expect(text).toContain('sound 1: a short chime, sound set 1')
  expect(text).not.toContain('sound_set')
  const lead = leadSettingsText({}, { sound: true, voice: false })
  expect(lead).toContain('notify: sound 2 (default sound 2')
  expect(lead).toContain('this machine can play: sound 1, sound 2, sound 3, sound 4, sound 5, sound 6, sound 7, off')
  expect(lead).not.toContain('sound_set')
  expect(groupSummaryParts(SETTING_GROUPS.find(g => g.title === 'Board and alerts')!, { notify: 'sound 2' }, 200).values).toContain('notify sound 2')
  // the choice changes the files played
  const { $ } = machine('Darwin', ['afplay'], ALL_MAC)
  S.root = '/x/web'
  const files = await Promise.all(SOUND_SETS.map(async set => (await playsFor($, `sound ${set}`, ['T-1']))[0]!.argv[1]))
  expect(files).toEqual(SOUND_SETS.map(set => `${MAC}/${MAC_SETS[set][0]}.aiff`))
})

test('T-695: an old board with notify "sound" is upgraded by migrate-data to "sound N": its sound_set, else the project set', async () => {
  const b = emptyBoard()
  const old = (x: object) => readOld(JSON.stringify({ ...b, ...x }), '/x/web')
  expect(old({ notify: 'sound', sound_set: 2 }).board.notify).toBe('sound 2')
  expect(old({ notify: 'sound', sound_set: 3 }).board.notify).toBe('sound 3')
  expect(old({ notify: 'sound' }).board.notify).toBe(`sound ${soundSetFor('/x/web')}`)
  expect(readOld(JSON.stringify({ ...b, notify: 'sound' }), '/x/symcc').board.notify).toBe(`sound ${soundSetFor('/x/symcc')}`)
  // a bad old sound_set: the project's set
  expect(old({ notify: 'sound', sound_set: 9 }).board.notify).toBe('sound 2')
  // not a fixed (bad) value
  expect(old({ notify: 'sound', sound_set: 2 }).fixed).toEqual([])
  // an old sound_set next to voice or off is dropped
  const v = old({ notify: 'voice', sound_set: 3 })
  expect(v.board.notify).toBe('voice')
  expect('sound_set' in v.board).toBe(false)
  expect(old({ notify: 'off', sound_set: 1 }).board.notify).toBe('off')
  // read without the upgrade (a plain load), the old "sound" is a bad value: the default
  expect(readBoard(JSON.stringify({ ...b, notify: 'sound' })).fixed).toEqual(['notify'])
})

test("playing a sample plays the set's done chime once, and nothing where there is no player", async () => {
  const { $, ran } = machine('Darwin', ['afplay'], ALL_MAC)
  expect(await playSample($, 3)).toEqual({ argv: ['afplay', `${MAC}/${MAC_SETS[3][0]}.aiff`] })
  expect(ran.filter(a => a[0] === 'afplay')).toEqual([['afplay', `${MAC}/${MAC_SETS[3][0]}.aiff`]])
  const none = machine('Darwin', [], [])
  expect(await playSample(none.$, 2)).toBe(null)
})

test("a double click on the logo plays this board's sound now (T-1434)", async () => {
  S.root = '/x/web-app'
  S.driving = false
  // sound 3 on macOS: the set's done chime, even in a session that doesn't drive
  const { $, ran } = machine('Darwin', ['afplay', 'say'], ALL_MAC)
  const r = await playBoardSound($, 'sound 3')
  expect(r).toEqual({ line: '', play: { argv: ['afplay', `${MAC}/${MAC_SETS[3][0]}.aiff`] } })
  expect(ran.filter(a => a[0] === 'afplay')).toEqual([['afplay', `${MAC}/${MAC_SETS[3][0]}.aiff`]])
  // voice: says the name and the project
  const said = await playBoardSound($, 'voice')
  expect(said.play).toEqual({ argv: ['say', '-r', '200', 'symcc: web app'] })
  // off: nothing runs, the line says so
  const before = ran.length
  expect(await playBoardSound($, 'off')).toEqual({ line: 'sound is off', play: null })
  expect(ran.length).toBe(before)
  // muted (SYMCC_MUTE): nothing plays
  const quiet = machine('Darwin', ['afplay'], ALL_MAC)
  const mutedHost = { ...quiet.$, env: async (n: string) => (n === 'SYMCC_MUTE' ? '1' : undefined) } as typeof quiet.$
  expect((await playBoardSound(mutedHost, 'sound 3')).play).toBe(null)
  expect(quiet.ran.filter(a => a[0] === 'afplay')).toEqual([])
  // a machine with no player says why
  const none = machine('Darwin', [], [])
  const nope = await playBoardSound(none.$, 'sound 2')
  expect([nope.play, nope.line.length > 0]).toEqual([null, true])
})

test("T-2133: the web board's logo (/symcc-settings sound page) gets the sound to play in the page; nothing plays on this machine", async () => {
  S.root = '/x/web-app'
  S.driving = false
  const m = machine('Darwin', ['afplay', 'say'], ALL_MAC)
  const ran = m.ran
  // the board file is kept in memory (saved through a temp file and mv); the sound files are there as in machine()
  let tick = 0
  const files = new Map<string, string>()
  const mem = memoryFs(files, () => ++tick)
  S.writing = Promise.resolve()
  const run: typeof m.$.run = async (argv, o) => {
    if (argv[0] === 'mv' && files.has(argv[2]!)) {
      files.set(argv[3]!, files.get(argv[2]!)!)
      files.delete(argv[2]!)
    }
    return m.$.run(argv, o)
  }
  const $ = { ...m.$, run, fs: { ...mem, exists: async (p: string) => ALL_MAC.includes(p) || (await mem.exists(p)) } } as typeof m.$
  const players = () => ran.filter(a => a[0] === 'afplay' || a[0] === 'say')
  const page = async (notify: string) => {
    await saveBoard($, { ...emptyBoard(), notify: notify as never })
    return (await runCommand($, 'symcc-settings', 'sound page'))!.text
  }
  expect(JSON.parse(await page('sound 3'))).toEqual({ page_sound: { notify: 'sound 3', set: 3, line: 'symcc: web app' }, said: 'played sound 3' })
  expect(JSON.parse(await page('voice'))).toEqual({ page_sound: { notify: 'voice', set: soundSetFor('/x/web-app'), line: 'symcc: web app' }, said: 'played voice' })
  expect(await page('off')).toBe('sound is off')
  expect(players()).toEqual([])
  // muted: the same line as the machine's logo, no sound
  const mutedHost = { ...$, env: async (n: string) => (n === 'SYMCC_MUTE' ? '1' : undefined) } as typeof $
  expect(await pageBoardSound(mutedHost, 'sound 3')).toEqual({ line: 'sound is muted', sound: null })
  // the machine's logo (VS Code, the terminal) still plays here
  await saveBoard($, { ...emptyBoard(), notify: 'sound 3' })
  expect((await runCommand($, 'symcc-settings', 'sound'))!.text).toBe('played sound 3')
  expect(players()).toEqual([['afplay', `${MAC}/${MAC_SETS[3][0]}.aiff`]])
})

test('a queued chime plays the set its notify names', async () => {
  const { $, ran } = machine('Darwin', ['afplay'], ALL_MAC)
  S.root = '/x/web'
  S.driving = true
  sayDone($, { ...emptyBoard(), notify: 'sound 3' }, 'T-3')
  S.sayTimer = null
  await sayNext($)
  sayDone($, { ...emptyBoard(), notify: 'sound 1' }, 'T-4')
  S.sayTimer = null
  await sayNext($)
  S.driving = false
  expect(ran.filter(a => a[0] === 'afplay')).toEqual([['afplay', `${MAC}/${MAC_SETS[3][0]}.aiff`], ['afplay', `${MAC}/${MAC_SETS[1][0]}.aiff`]])
})

test('the board view the Settings pages read has notify (with its set) and the five choices, and no sound_set', async () => {
  const f = fakeHost()
  S.root = '/x/web'
  await publish(f.host, { ...emptyBoard(), notify: 'sound 3' })
  const v = f.panel.view() as PaneView
  expect(v.notify_now).toBe('sound 3')
  expect('sound_set' in v).toBe(false)
})

test('T-1406: sound 4 to sound 7 are valid notify values; sound 8 is refused', () => {
  for (const n of [4, 5, 6, 7]) {
    expect(parseSettingValue('notify', `sound ${n}`)).toEqual({ ok: true, input: { notify: `sound ${n}` } })
    expect(applySettings(emptyBoard(), { notify: `sound ${n}` as never }).board.notify).toBe(`sound ${n}`)
    expect(parseBoard(JSON.stringify({ ...emptyBoard(), notify: `sound ${n}` })).notify).toBe(`sound ${n}`)
  }
  expect(parseSettingValue('notify', 'Sound7')).toEqual({ ok: true, input: { notify: 'sound 7' } })
  expect(parseSettingValue('notify', 'sound 8').ok).toBe(false)
  expect(SOUND_SETS).toEqual([1, 2, 3, 4, 5, 6, 7])
})

test('T-1406: sets 4 to 7 use these macOS sounds, each pair different, none used by another set', () => {
  const FIXED = ['Basso', 'Blow', 'Bottle', 'Frog', 'Funk', 'Glass', 'Hero', 'Morse', 'Ping', 'Pop', 'Purr', 'Sosumi', 'Submarine', 'Tink']
  expect([4, 5, 6, 7].map(n => MAC_SETS[n as SoundSet])).toEqual([['Bottle', 'Tink'], ['Purr', 'Sosumi'], ['Blow', 'Morse'], ['Frog', 'Basso']])
  const all = Object.values(MAC_SETS).flat()
  for (const n of all) expect(FIXED).toContain(n)
  expect(new Set(all).size).toBe(all.length)
  for (const set of SOUND_SETS) {
    expect(MAC_SETS[set][0]).not.toBe(MAC_SETS[set][1])
    expect(FD_SETS[set][0]).not.toBe(FD_SETS[set][1])
    expect(WIN_SETS[set][0]).not.toBe(WIN_SETS[set][1])
  }
  expect(new Set(Object.values(FD_SETS).flat()).size).toBe(14)
  expect(new Set(Object.values(WIN_SETS).flat()).size).toBe(14)
})

test('T-1406: on Windows sets 4 to 7 play their own media files and fall back to set 1 system sounds', async () => {
  const { $ } = machine('', ['powershell'], [])
  const seen = new Set<string>()
  for (const set of [4, 5, 6, 7] as SoundSet[]) {
    for (const needs of [false, true]) {
      const script = (await chime($, set, needs))[0]![4]!
      expect(script).toContain(WIN_SETS[set][needs ? 1 : 0])
      expect(script).toContain(needs ? '[System.Media.SystemSounds]::Exclamation.Play()' : '[System.Media.SystemSounds]::Asterisk.Play()')
      seen.add(script)
    }
  }
  expect(seen.size).toBe(8)
})
