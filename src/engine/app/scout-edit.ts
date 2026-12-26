// Editing scout files: the panel's edit mode and the lead's scouts tool (moved out of scouts.ts, T-935).
import type { SymccScout } from '../../types'
import { scoutCronError, scoutCronOf } from '../core/scout-settings'
import { type ScoutDef, BUILT_IN_REMOVE_TEXT, hasBuiltIn, cleanAgents, parseScout, scoutNameError, scoutDraftError, scoutText, scoutProjectNames, scoutProjectsError, everyMinutesOf, leadScoutNameError, leadScoutText, leadScoutsText, safeScoutFile, SCOUT_FILE_NAME_RULE, scoutFileNameError, scoutFile, everyText } from '../board'
import { publish } from './lead'
import { S, scoutState, updateScoutOpen, type ScoutDraft } from './state'
import type { Host } from '../host'
import { path, load } from './store'
import { scheduleScouts, loadScouts, pausedNow, runScoutNow, scoutRunsWithTasks, builtInScoutText } from './scouts'

/** A scout file's text, or null when there is none (or it can't be read). */
export async function readScoutFile(host: Host, scout: string): Promise<string | null> {
  const rel = safeScoutFile(scout, S.N.name)
  if (rel === null) return null
  const file = path(rel)
  return (await host.fs.exists(file).catch(() => false)) ? await host.fs.read(file).catch(() => null) : null
}

/** T-2014: the text a scout's edit starts from: the project's file, else the built-in one's in the plugin (an edit
 *  then writes the project's file, which replaces the built-in). Null when neither is there. */
export async function scoutTextFor(host: Host, scout: string): Promise<string | null> {
  return (await readScoutFile(host, scout)) ?? (await builtInScoutText(host, scout))
}

/** The panel's edit mode with its Cron box (T-1826): the cron as typed, '' or "none" for none. */
type ScoutEditDraft = ScoutDraft & { cron?: string }

/** The edit mode open now, with its Cron box, or null. */
const scoutEditDraft = (): ScoutEditDraft | null => S.draft

/** Opens the panel's edit mode for scout `sc`, filled from its file (or from what the panel knows). */
export async function editScout(host: Host, sc: SymccScout) {
  const text = await scoutTextFor(host, sc.name)
  const def = text === null ? null : parseScout(sc.name, text)
  const draft: ScoutEditDraft = { scout: sc.name, isNew: false, every: def?.bad_every ?? String(def?.bad_cron_every ?? def?.every_minutes ?? sc.every_minutes), cron: def ? (def.cron ?? def.bad_cron ?? '') : (sc.cron ?? ''), model: def?.model ?? sc.model ?? '', summary: def?.summary ?? sc.summary ?? '', projects: (def?.projects ?? sc.projects ?? []).join(', '), body: def?.prompt ?? sc.prompt ?? '', error: '' }
  S.draft = draft
  host.ui.refresh()
}

/** Starts a new scout named as typed: refused when the name is bad or taken; else opens the edit mode. */
export async function newScout(host: Host, name: string, shown: string[] = []) {
  const s = name.trim()
  const have = [...shown, ...scoutState.keys(), ...(await loadScouts(host).catch(() => [] as ScoutDef[])).map(d => d.name)]
  let err = scoutNameError(s, have)
  if (!err && (await readScoutFile(host, s)) !== null) err = `a scout named ${s} already exists`
  if (err) {
    S.naming = { name: s, error: err }
  } else {
    S.naming = null
    const draft: ScoutEditDraft = { scout: s, isNew: true, every: '60', cron: '', model: '', summary: '', projects: '', body: '', error: '' }
    S.draft = draft
  }
  host.ui.refresh()
}

/** Saves the edit mode to .<name>/scouts/<scout>.md, keeping the other front matter keys, and reloads the scouts. */
export async function saveScout(host: Host) {
  const d = scoutEditDraft()
  if (!d) return
  // T-1826: the Cron box, in the lead's scouts tool's words; '' or "none" removes it
  const cron = d.cron === undefined ? undefined : scoutCronOf(d.cron)
  const err = scoutDraftError(d) || (cron ? scoutCronError(cron) : '')
  if (err) {
    d.error = err
    host.ui.refresh()
    return
  }
  const rel = safeScoutFile(d.scout, S.N.name)
  if (rel === null) {
    d.error = scoutFileNameError(d.scout)
    host.ui.refresh()
    return
  }
  const projects = scoutProjectNames(d.projects)
  if (projects.length) await load(host).catch(() => undefined) // the board's current project list
  const badProjects = scoutProjectsError(projects, S.projects)
  if (badProjects) {
    d.error = badProjects
    host.ui.refresh()
    return
  }
  const own = await readScoutFile(host, d.scout)
  if (d.isNew && own !== null) {
    d.error = `a scout named ${d.scout} already exists`
    host.ui.refresh()
    return
  }
  // T-2014: a built-in scout's edit keeps the rest of its front matter; the project's file then replaces it
  const old = own ?? (d.isNew ? null : await builtInScoutText(host, d.scout))
  const text = scoutText(old, { every_minutes: everyMinutesOf(d.every)!, cron, model: modelOf(d.model), summary: d.summary, projects }, d.body)
  await host.run(['mkdir', '-p', path(S.N.scouts)])
  await host.fs.write(path(rel), text)
  S.draft = null
  // The same path as a Write to a scout file: reschedule, so the new timing applies now.
  await scheduleScouts(host)
  await publish(host, await load(host))
  await updateScoutOpen(host, () => d.scout)
  host.ui.toast(S.N.toast(`saved ${scoutFile(d.scout, S.N.name)}`))
  host.ui.refresh()
}

/** What the lead's scouts tool gets: action (list by default), name, every_minutes, agents, model, prompt. */
export type LeadScoutInput = { action?: unknown; name?: unknown; every_minutes?: unknown; cron?: unknown; agents?: unknown; model?: unknown; projects?: unknown; prompt?: unknown }

/** The Model box as typed: empty or "none" (any case) means the session's model, so no model line. */
const modelOf = (v: string): string => (v.trim().toLowerCase() === 'none' ? '' : v.trim())


/** every_minutes as the lead gave it (a whole number, 0 or more), or null. */
const leadEvery = (v: unknown): number | null => (typeof v === 'number' ? (Number.isSafeInteger(v) && v >= 0 ? v : null) : typeof v === 'string' ? everyMinutesOf(v) : null)

/**
 * The lead's scouts tool: list (default; with name, one scout in full), add, edit, remove, reset, run.
 * add and edit write .<name>/scouts/<scout>.md like the panel's editor (T-2014: an edit of a built-in scout writes
 * that file from the built-in one, which it then replaces); add, edit, remove and reset reschedule the scouts so the
 * board shows the change at once. remove refuses a built-in scout (pause it instead); reset removes the project's
 * file of a replaced built-in, so the built-in comes back. run is the owner's "run now". Pause and resume are
 * refused: only the owner does those.
 */
export async function leadScouts(host: Host, a: LeadScoutInput): Promise<string> {
  const action = typeof a.action === 'string' && a.action.trim() ? a.action.trim().toLowerCase() : 'list'
  const name = typeof a.name === 'string' ? a.name.trim() : ''
  if (action === 'pause' || action === 'resume') return 'only the owner pauses or resumes scouts'
  // Every action that takes a name checks it before any file is touched: the name goes into a file path. Only add
  // keeps the strict rule for new names; the others take any scout that is there, as long as its file is safely
  // inside the scouts folder (so "../x" never reaches a file outside it).
  if (action === 'add') {
    const bad = leadScoutNameError(name)
    if (bad) return bad
  } else if (name) {
    if (safeScoutFile(name, S.N.name) === null) return `"${name}" is not a valid scout name: ${SCOUT_FILE_NAME_RULE} (and no "." or ".." alone)`
  } else if (action !== 'list' && action !== 'run') return `say which scout to ${action} (name)`
  const defs = await scheduleScouts(host)
  const have = () => `have: ${defs.map(d => d.name).join(', ') || 'none'}`
  const known = defs.some(d => d.name === name)
  if (action === 'list') {
    if (!name) return leadScoutsText([...scoutState.values()], Date.now(), S.N.scouts)
    const st = scoutState.get(name)
    if (!st || !known) return `no scout named ${name} (${have()})`
    await pausedNow(host, st).catch(() => undefined)
    return leadScoutText(st, Date.now(), true, await scoutRunsWithTasks(host, name).catch(() => []))
  }
  if (action === 'run') {
    if (!name) return 'say which scout to run (name)'
    return runScoutNow(host, name)
  }
  if (action !== 'add' && action !== 'edit' && action !== 'remove' && action !== 'reset') return `unknown action "${action}": use list, add, edit, remove, reset or run`
  // The name was checked above (add: leadScoutNameError, a stricter rule; edit, remove and reset: safeScoutFile), so this is a file.
  const file = safeScoutFile(name, S.N.name)!
  const own = await readScoutFile(host, name)
  // T-2014: a built-in scout (as it comes, or replaced by the project's file)
  const source = defs.find(d => d.name === name)?.source
  if (action === 'reset') {
    if (source === 'built-in') return `${name} is already the built-in scout`
    if (source !== 'replaced') return `${name} is not a built-in scout, so it has nothing to reset to (built-in: ${defs.filter(hasBuiltIn).map(d => d.name).join(', ') || 'none'})`
    const r = await host.run(['rm', '-f', '--', path(file)])
    if (r.exitCode !== 0) return `could not remove ${file}: ${r.stderr || r.stdout || `exit ${r.exitCode}`}`
    await scheduleScouts(host)
    await publish(host, await load(host))
    host.ui.refresh()
    return `reset scout ${name} to the built-in one (removed ${file}); its runs are kept`
  }
  if (action === 'remove') {
    if (source && hasBuiltIn({ source })) return `${BUILT_IN_REMOVE_TEXT}${source === 'replaced' ? ` (or reset it to the built-in one: removes ${file})` : ''}`
    if (own === null && !known) return `no scout named ${name} (${have()})`
    // An argument list (no shell), with "--" so the path can never be read as an option.
    const r = await host.run(['rm', '-f', '--', path(file)])
    if (r.exitCode !== 0) return `could not remove ${file}: ${r.stderr || r.stdout || `exit ${r.exitCode}`}`
    await scheduleScouts(host)
    await publish(host, await load(host))
    host.ui.refresh()
    return `removed scout ${name} (${file})`
  }
  if (action === 'add' && (own !== null || known)) return `a scout named ${name} already exists; use action "edit" to change it`
  // T-2014: a built-in scout's edit starts from its built-in file
  const old = own ?? (action === 'edit' && source === 'built-in' ? await builtInScoutText(host, name) : null)
  if (action === 'edit' && old === null) return `no scout named ${name} (${have()})`
  const def = old === null ? null : parseScout(name, old)
  // T-1356: cron (5 fields, local time): left out keeps the file's, "" (or "none") removes it
  const cronGiven = a.cron !== undefined && a.cron !== null
  const cron = scoutCronOf(cronGiven ? String(a.cron) : (def?.cron ?? ''))
  const cronBad = cronGiven ? scoutCronError(cron) : ''
  if (cronBad) return cronBad
  const everyGiven = a.every_minutes !== undefined && a.every_minutes !== null && a.every_minutes !== ''
  // with a cron and no every_minutes anywhere, the cron alone sets the times (every_minutes 0)
  const every = everyGiven ? leadEvery(a.every_minutes) : (def && !def.bad_every ? (def.bad_cron_every ?? def.every_minutes) : cron ? 0 : null)
  if (every === null) return everyGiven || action === 'add' ? 'every_minutes must be a whole number: 0 for only on demand, or 1 or more' : `${name}'s every_minutes in its file is not valid; give every_minutes`
  const prompt = typeof a.prompt === 'string' && a.prompt.trim() ? a.prompt : (def?.prompt ?? '')
  if (!prompt.trim()) return 'prompt is missing: say in plain words what the scout looks for'
  const agents = typeof a.agents === 'string' ? (cleanAgents(a.agents) ?? '') : (def?.agents ?? '')
  const model = typeof a.model === 'string' ? a.model.trim() : (def?.model ?? '')
  // T-1200: projects as a list or a text ("api, web"); empty or "none" clears; every name must be in the project table
  const given = a.projects === undefined || a.projects === null ? undefined : scoutProjectNames(Array.isArray(a.projects) ? a.projects.join(' ') : String(a.projects)).filter(n => n.toLowerCase() !== 'none')
  const projects = given ?? def?.projects ?? []
  if (given?.length) {
    const bad = scoutProjectsError(given, S.projects)
    if (bad) return `projects refused: ${bad}`
  }
  await host.run(['mkdir', '-p', path(S.N.scouts)])
  await host.fs.write(path(file), scoutText(old, { every_minutes: every, cron: cronGiven ? cron : undefined, agents, model, projects }, prompt))
  await scheduleScouts(host)
  await publish(host, await load(host))
  host.ui.refresh()
  return `${action === 'add' ? 'added' : 'saved'} scout ${name} (${file}${source === 'built-in' ? ', now replacing the built-in one' : ''}): runs ${everyText(every, cron)}${agents ? `, agents ${agents}` : ''}${model ? `, model ${model}` : ''}${projects.length ? `, projects ${projects.join(', ')}` : ''}`
}

/** T-2014: Reset to built-in on a scout's page (and /<name>-scout <name> reset): the lead's scouts tool's reset. */
export const resetScout = (host: Host, name: string): Promise<string> => leadScouts(host, { action: 'reset', name })

/** Leaves the edit mode (and the new scout name box) without saving. */
export function cancelScoutEdit(host: Host) {
  S.draft = null
  S.naming = null
  host.ui.refresh()
}
