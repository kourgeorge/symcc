// symcc's slash commands, split out of symcc.ts (T-877): the list a host registers (COMMANDS) and what each one does
// (runCommand). symcc.ts re-exports them; this file imports session-start.ts, never symcc.ts.
import { type Command, hasMergedChanges, boardText, shortHome, notSetUpAnswer, commandNames, parseCommand, settingsText, notifyOf, find, STATUS_WORD, statText, cutDiff, everyText, intoOf, NEW_ROLE_TEMPLATE, NEW_KIND_TEMPLATE, NEW_SCOUT_EVERY, safeScoutFile, hasBuiltIn } from '../board'
import { type Host, type HostFeatures, ALL_FEATURES } from '../host'
import { findArchived } from './archive'
import { ANSWER_COMMAND, answerCommand } from './answer'
import { deleteOrgMem } from './org-mem'
import { setupGit, recheckGit } from './git'
import { publish, driveHere, disableHere, enableHere } from './lead'
import { changedFiles, changesText, DIFF_GONE, mergedChanges, mergedDiff } from './changes'
import { changeRole, leadRoles, roleLists } from './roles'
import { changeKind, leadKinds, kindLists } from './kinds'
import { scheduleScouts, runScoutNow, setScoutPaused, unreadableScoutsText } from './scouts'
import { leadScouts, readScoutFile } from './scout-edit'
import { defTableText, roleTableRows, kindTableRows } from '../core/def-table'
import { mergeRoles } from '../core/roles'
import { mergeKinds } from '../core/kinds'
import { S, scoutState, hasWorker, loadVersion } from './state'
import { updateText } from './update-check'
import { load, startingText } from './store'
import { findRoot } from './project-root'
import { noteForLead, tellLead, brief } from './tell'
import { boardAnswered } from './questions'
import { playable } from './voice'
import { chatTaskText } from '../core/chat-text'
import { runTool, viewText, boardHtmlText, reportHtmlText, type In, taskText, chatArchivedTaskText, latestReport, statsText } from './tools'
import { ownerSettings } from './settings-save'
import { manual } from './manual'
import { openPane } from './open'
import { setSymcc } from './board-mode'
import { doctor } from './doctor'
import { webBoardCommand } from './web-board'
import { guardOnlyText, refreshFresh, initProject } from './session-start'

/** What /symcc answers after opening the board. No Esc hint: Esc doesn't reach the panel (T-158). */
export const BOARD_OPENED = 'Board opened: ↑↓ to move, Enter to open, f to search, t tasks, s scouts, c settings.'
/** BOARD_OPENED with the host's keys that go back to the board panel (HostWords.backToBoard), when it has them. */
export const boardOpened = (): string => (S.W.backToBoard ? `${BOARD_OPENED} (${S.W.backToBoard} goes back to it.)` : BOARD_OPENED)

/** symcc's slash commands, for the host to register: name, description and the hint for its arguments. `features`: the
 * host's (every one on unless given); without a panel, /symcc shows the board as text (OpenCode's panel is in its command palette). */
export function COMMANDS(features: HostFeatures = ALL_FEATURES): { name: string; description: string; argumentHint?: string }[] {
  return [
    { name: S.N.name, description: (features.panel ? `Open the ${S.N.name} board panel: tasks and scouts` : `Show the ${S.N.name} board as text (the panel: ctrl+p, "${S.N.name} board")`) + `; tasks lists the open tasks in the chat, status shows the Live tab as text, html writes the board as a web page and opens it`, argumentHint: '[tasks|status|html]' },
    { name: `${S.N.name}-task`, description: `Open one ${S.N.name} task (/${S.N.name}-task T-3), or do one of its page's actions: /${S.N.name}-task T-3 approve (a task in review: merge it), reject <reason> (a task in review), diff [file] (what it changed), report [N] (its latest report, or try N's, as a formatted page in your browser), pause, resume, retry, drop [reason], merged (already merged by hand), review on|off, stash (to the backlog), todo (out of the backlog), role <name>, analyze (an answered investigation: Analyze by leader), note (an answered investigation: Keep as a note in repo), or run [anyway] (start it now, even over the agent limit or on a paused board; anyway when it waits on unfinished tasks)`, argumentHint: '<T-id> [approve|reject <reason>|diff [file]|report [N]|pause|resume|retry|drop [reason]|merged|review on|off|stash|todo|role <name>|analyze|note|run [anyway]]' },
    ANSWER_COMMAND(),
    { name: `${S.N.name}-scout`, description: `With no name, open the ${S.N.name} board panel on the scouts view and reload the scout files; run a scout now (/${S.N.name}-scout <name>), pause or resume it (/${S.N.name}-scout <name> pause|resume), reset a built-in one the project's file replaces (/${S.N.name}-scout <name> reset), or change it (/${S.N.name}-scout <name> every 30, cron <5 fields|none>, agents <cursor|copilot|none> (only the VS Code/Cursor extension uses it), model <model|none>, projects <names|none>, prompt <instructions>); a new one: /${S.N.name}-scout <name> new <instructions>; delete one: /${S.N.name}-scout <name> remove (it asks first; remove yes deletes its file)`, argumentHint: '[<name> [pause|resume|every N|cron CRON|agents A|model M|projects NAMES|prompt TEXT|new TEXT|remove [yes]|reset]]' },
    { name: `${S.N.name}-settings`, description: `See and change the ${S.N.name} settings: /${S.N.name}-settings opens them; /${S.N.name}-settings max_parallel 5 sets one; /${S.N.name}-settings mode paused|review|auto sets the board mode (paused: nothing runs, review = approve merge, auto = auto merge); /${S.N.name}-settings role tester off (or type, with on, off, reset or remove) changes a role or task type, roles (or types) lists them as a table, role <name> (or type <name>) shows one in full, role <name> add makes one, role <name> edit <field> <value> changes one part of it (save {"field":"value",...} several at once); /${S.N.name}-settings project <name> test_sets <JSON|none> sets one project's own test sets (none clears them); /${S.N.name}-settings orgmem delete N deletes org-mem note number N; /${S.N.name}-settings git setup sets up git (as the lead's setup_git)`, argumentHint: '[name value | roles|types | role|type <name> | role|type <name> on|off|reset|remove | role|type <name> add | role|type <name> edit <field> <value> | role|type <name> save {json} | project <name> test_sets <JSON|none> | orgmem delete N | git setup]' },
    { name: `${S.N.name}-stats`, description: `Show ${S.N.name} time and token stats: the whole team (lead, workers, scouts), totals, averages per task and per try, time per stage, outcomes, by role, origin and day, with bar charts; inside (with a day range) counts only the work inside it; html writes them as a web page with charts and opens it: /${S.N.name}-stats [full|html] [7d [inside]|T-100..T-130]`, argumentHint: '[full|html] [7d [inside]|T-1..T-9]' },
    { name: `${S.N.name}-doctor`, description: `Check ${S.N.dir}/ and git: old migration backups, task branches already merged, leftover task folders, files near the 4 MB limit, a stuck board; lists them with sizes and cleans up only with /${S.N.name}-doctor fix (all) or fix b-T-5 m-1101-1000 (the items with those ids); for a dropped task, fix also deletes its folder with unsaved changes and its unmerged branch (they can't be got back); for other tasks such work is only listed`, argumentHint: '[fix [all|id ...]]' },
    { name: `${S.N.name}-disable`, description: `Disable ${S.N.name} for this project: ${S.W.assistant} works as normal, nothing runs; the board is kept; "here" turns it off in this window only`, argumentHint: '[here]' },
    { name: `${S.N.name}-enable`, description: `Turn ${S.N.name} on in this window: the project too if it was disabled, in the mode the board had` },
    { name: `${S.N.name}-init`, description: `Set up ${S.N.name} in this folder, like git init: makes ${S.N.dir}/ here, turns it on and opens the board; a folder that is not a repo becomes a control center that works with projects; set up git afterwards (the board's Set up git button, /${S.N.name}-settings git setup, or a yes to the lead); where a board exists it changes nothing` },
    { name: `${S.N.name}-drive`, description: `Make this session drive the ${S.N.name} board (start workers, merge, run scouts); another driving session hands over first` },
    { name: `${S.N.name}-update`, description: `Check GitHub for a newer ${S.N.name} and update it for this client (or print the steps)` },
    { name: `${S.N.name}-web`, description: `Start the ${S.N.name} web board for this project in the background (a browser tab, a phone on the same Wi-Fi) and show its URLs; it stops when this session ends (keep: it runs until stopped); when it already runs, show its URLs (keep switches it to running until stopped); stop stops it; bind shows this same chat on the web, where the client can; tunnel on|off sets whether each start also makes a link from anywhere (a Cloudflare Quick Tunnel, no account); --tunnel makes one for this start`, argumentHint: '[keep|stop|bind|--tunnel|tunnel on|off]' },
    { name: S.N.help, description: `Show the ${S.N.name} manual: how the board, lead, workers and scouts work, and every command`, argumentHint: '[topic]' },
  ]
}

type TaskDo = Extract<Command, { kind: 'task-do' }>

/** The lead's tool (and its input) that does /<name>-task T-5 <verb>: the same calls as the task page's buttons. */
export function taskDoTool(id: string, c: TaskDo): [string, In] {
  switch (c.verb) {
    case 'pause':
      return ['pause', { task: id, reason: 'paused by the owner' }]
    case 'resume':
    case 'retry':
      return [c.verb, { task: id }]
    case 'drop':
      return ['drop', { task: id, reason: c.reason || 'dropped by the owner' }]
    case 'merged':
      return ['merged', { task: id, by: 'the owner' }]
    case 'review':
      return ['change', { task: id, needs_review: !!c.on }]
    case 'stash':
    case 'todo':
      return ['change', { task: id, backlog: c.verb === 'stash' }]
    case 'role':
      return ['change', { task: id, role: c.role ?? '' }]
    case 'analyze':
      return ['approve', { task: id, analyze: true }]
    case 'note':
      return ['approve', { task: id, keep_note: true }]
    case 'run':
      return ['run', { task: id, ...(c.anyway ? { anyway: true } : {}) }]
  }
}

/** What the lead is told the owner did with /<name>-task T-5 <verb> (the tool's answer follows). */
function taskDoLine(id: string, c: TaskDo): string {
  switch (c.verb) {
    case 'pause': return `The owner paused ${id}`
    case 'resume': return `The owner resumed ${id}`
    case 'retry': return `The owner retried ${id}`
    case 'drop': return `The owner dropped ${id}${c.reason ? ` ("${brief(c.reason)}")` : ''}`
    case 'merged': return `The owner marked ${id} done: its work was already merged outside the board`
    case 'review': return `The owner turned needs_review ${c.on ? 'on' : 'off'} for ${id}`
    case 'stash': return `The owner moved ${id} to the backlog`
    case 'todo': return `The owner moved ${id} from the backlog to todo`
    case 'role': return `The owner set the role of ${id} to ${c.role}`
    case 'analyze': return `The owner chose Analyze by leader for ${id}`
    case 'note': return `The owner chose Keep as a note in repo for ${id}`
    case 'run': return `The owner ran ${id} now${c.anyway ? ' (start anyway)' : ''}`
  }
}

/** What a slash command answers: its text, and whether it is only shown to the owner (not given to the lead). */
export type CommandAnswer = { text: string; isTextDisplayOnly?: true }

/** How a slash command runs. `web: true` (T-2138): it came from a web board's tab (maybe on a phone), so a page it
 *  writes is not opened on this machine and its answer links to the page as the web board serves it, not a path here.
 *  `opens: false` (T-1999): a page it writes is not opened on this machine; alone it still means a web tab. */
export type CommandRun = { opens?: boolean; web?: boolean }

/**
 * A slash command runs (`command` without the slash, and its arguments). Every one of symcc's starts with its name
 * (see parseCommand): /<name> opens the panel, /<name>-<word> does one thing. null: not symcc's, the host runs it.
 */
export async function runCommand(host: Host, command: string, args: string, how: CommandRun = {}): Promise<CommandAnswer | null> {
  // T-2138: decided once here: a web tab never opens a page on this machine
  const web = how.web ?? how.opens === false
  const opens = !web && how.opens !== false
  if (!commandNames(S.N.name).includes(command)) return null
  const cmd = parseCommand(command, args, S.N.name)
  if (!cmd) return null
  const say = (text: string) => ({ text, isTextDisplayOnly: true as const })
  // T-1967: /<name>-answer T-5|Q-3 <answer>, in every host (answer.ts checks the project folder itself)
  if (cmd.kind === 'answer') return answerCommand(host, command, cmd.args)
  // T-2139: from a web tab these two would close the very page they were typed on
  if (web && cmd.kind === 'update') return say(`Update ${S.N.name} on the computer (it restarts ${S.N.name} and this page).`)
  const webWord = cmd.kind === 'web' ? cmd.args.trim().toLowerCase().split(/\s+/)[0] : ''
  if (web && webWord === 'stop') return say(`That would close this page. Run /${S.N.name}-web stop on the computer.`)
  // T-2161: the web board's own serve has no editor to bind, and its page has no web-bind handler
  if (web && webWord === 'bind')
    return say(`This page is already a web board. To show a client's own chat on the web, run /${S.N.name}-web bind on the computer, in that client.`)
  // T-1284: needs no board and no project folder
  if (cmd.kind === 'update') {
    await loadVersion(host)
    return say(await updateText(host).catch((err: Error) => `Could not update: ${err.message}`))
  }
  // Before session start set the project folder (a plugin reload): learn it from the session first;
  // if it still isn't known, answer and write nothing (never a board or lock path from "/").
  if (!(await findRoot(host))) return say(startingText())
  if (S.guardOnly) return say(guardOnlyText())
  // T-858: with no board nothing is read or written (no stats file, no git): both point to /<name>-init
  if (cmd.kind === 'stats' || cmd.kind === 'doctor' || cmd.kind === 'web') {
    await refreshFresh(host)
    if (S.fresh) return say(notSetUpAnswer(S.N.name))
    // /<name>-web (T-1829): starts the web board for this project (or answers the running one's URLs); stop stops it
    if (cmd.kind === 'web') return say(await webBoardCommand(host, cmd.args, web).catch((err: Error) => `Could not run the web board: ${err.message}`))
    // /<name>-stats: a read-only text report (see statsText); it changes nothing on the board.
    if (cmd.kind === 'stats') return say(await statsText(host, cmd.args, undefined, false, opens, web).catch((err: Error) => `Could not build the stats: ${err.message}`))
    // /<name>-doctor (T-676): checks .<name>/ and git; cleans up only with "fix" (all) or "fix <id> ..." (those)
    return say(await doctor(host, cmd.args).catch((err: Error) => `${S.N.name} doctor failed: ${err.message}`))
  }
  // A broken board.json makes load throw (it is never written over): the commands that don't need the
  // board (help, opening the panel, a usage line) still work; the others answer with the reason.
  // T-844: a window that started with no board looks again: another window may have made the board since
  if (cmd.kind !== 'bad' && cmd.kind !== 'help') await refreshFresh(host)
  // T-844: /<name>-init comes before anything reads the session's board: a broken board above never blocks it
  if (cmd.kind === 'init') return say(await initProject(host, t => tellLead(host, t)))
  const loaded = await load(host).then(
    board => ({ board, broken: '' }),
    (err: Error) => ({ board: null, broken: err.message }),
  )
  if (!loaded.board && !['bad', 'help', 'open', 'board'].includes(cmd.kind)) return say(`${loaded.broken} Then try again.`)
  const b = loaded.board!
  // T-795: in a folder with no board only /<name>-init (and help) work; everything else points to it
  if (S.fresh && !['bad', 'help'].includes(cmd.kind)) return say(notSetUpAnswer(S.N.name))
  switch (cmd.kind) {
    case 'bad':
      return say(cmd.message)
    case 'help':
      return say(manual(cmd.topic, host.features, web))
    case 'tasks':
      // T-901: every client prints the open tasks as a short list in the chat; no panel opens. T-2141: a web tab gets the chat shape
      return say(await viewText(host, b, 'tasks', 1, web))
    case 'status':
      // T-902: the Live tab's picture as text in the chat, in every client; no panel opens. T-2141: a web tab gets the chat shape
      return say(await viewText(host, b, 'status', 1, web))
    case 'board':
      return say(!loaded.board ? `${loaded.broken} Then try again.` : await boardHtmlText(host, b, opens, web).catch((err: Error) => `Could not build the board page: ${err.message}`))
    case 'open':
      // a host with no panel: the text board, as the board tool answers it (or why the board can't be read)
      if (!host.features.panel) return say(loaded.board ? boardText(b, Date.now(), shortHome(S.root, S.home), S.N.name, undefined, { driving: S.driving, chat: !!S.chat }, S.version) : `${loaded.broken} Then try again.`)
      await openPane(host, { tab: 'live' })
      // T-2140: a web tab (maybe a phone) has no keyboard for the key hints
      return say(web ? 'Board opened.' : boardOpened())
    case 'scouts': {
      const defs = await scheduleScouts(host)
      await publish(host, await load(host))
      // Open the panel on the Scouts view; the text list below is the fallback when it can't be placed.
      const placed = await openPane(host, { tab: 'scouts' }).then(r => r?.isPlaced ?? false).catch(() => false)
      const skipped = unreadableScoutsText()
      const withSkipped = (text: string) => (skipped ? `${text}\n${skipped}` : text)
      if (placed) return say(withSkipped(web ? 'Scouts opened.' : `Scouts opened: Enter opens a scout, t tasks, b goes back to the tasks.`))
      if (!defs.length && skipped) return { text: skipped }
      if (!defs.length) return { text: `No scouts yet. Add one as ${S.N.scouts}/<name>.md:\n---\nevery_minutes: 30\n---\nLook for missing tests around risky code.` }
      return { text: defs.map(d => `${d.name}${defs.some(hasBuiltIn) && d.source ? ` (${d.source})` : ''}: ${everyText(d.every_minutes, d.cron)}${d.projects?.length ? ` (projects: ${d.projects.join(', ')})` : ''}${d.warning ? ` (${d.warning})` : ''}${scoutState.get(d.name)?.last_run ? `, last ran ${scoutState.get(d.name)!.last_run!.slice(11, 16)}` : ''}${scoutState.get(d.name)?.running ? ' (running now)' : ''}${scoutState.get(d.name)?.paused ? ' (paused)' : ''}`).join('\n') + (skipped ? `\n${skipped}` : '') }
    }
    case 'scout':
      return { text: await runScoutNow(host, cmd.name) }
    case 'scout-pause':
      return say(await setScoutPaused(host, cmd.name, cmd.paused))
    case 'scout-edit': {
      // the same edit as the lead's scouts tool: the other parts of the file are kept, the scouts are rescheduled
      const part = cmd.field === 'every' ? { every_minutes: cmd.value } : cmd.field === 'cron' ? { cron: cmd.value } : cmd.field === 'agents' ? { agents: cmd.value } : cmd.field === 'model' ? { model: cmd.value } : cmd.field === 'projects' ? { projects: cmd.value } : { prompt: cmd.value }
      return say(await leadScouts(host, { action: 'edit', name: cmd.name, ...part }))
    }
    case 'scout-new': {
      // the lead's scouts tool's add, with the panel's new scout's timer (NEW_SCOUT_EVERY)
      const r = await leadScouts(host, { action: 'add', name: cmd.name, every_minutes: NEW_SCOUT_EVERY, prompt: cmd.prompt })
      if (r.startsWith('added')) noteForLead(`The owner added scout ${cmd.name}: ${brief(r)}`)
      return say(r)
    }
    case 'scout-remove': {
      // as the board's Remove: ask first; with yes, the lead's scouts tool's remove (the file goes, the scouts are rescheduled)
      if (cmd.yes) {
        const r = await leadScouts(host, { action: 'remove', name: cmd.name })
        if (r.startsWith('removed')) noteForLead(`The owner removed scout ${cmd.name}: ${brief(r)}`)
        return say(r)
      }
      const file = safeScoutFile(cmd.name, S.N.name)
      if (file === null) return say(await leadScouts(host, { action: 'remove', name: cmd.name }))
      const defs = await scheduleScouts(host)
      // T-2014: a built-in scout is refused at once (no question first)
      if (defs.some(d => d.name === cmd.name && hasBuiltIn(d))) return say(await leadScouts(host, { action: 'remove', name: cmd.name }))
      if ((await readScoutFile(host, cmd.name)) === null && !defs.some(d => d.name === cmd.name)) return say(`no scout named ${cmd.name} (have: ${defs.map(d => d.name).join(', ') || 'none'})`)
      return say(`Remove scout ${cmd.name} and delete ${file}? yes: /${S.N.name}-scout ${cmd.name} remove yes`)
    }
    case 'scout-reset': {
      // T-2014: the lead's scouts tool's reset: the project's file of a built-in scout goes, the built-in comes back
      const r = await leadScouts(host, { action: 'reset', name: cmd.name })
      if (r.startsWith('reset')) noteForLead(`The owner reset scout ${cmd.name}: ${brief(r)}`)
      return say(r)
    }
    case 'def-list': {
      // the Roles or Task types page's table, as text (a host without a panel)
      const text =
        cmd.def === 'role'
          ? await roleLists(host).then(l => defTableText('role', roleTableRows(mergeRoles(l.builtIn, l.project), l.builtIn, l.project, l.broken), S.N.name))
          : await kindLists(host).then(l => defTableText('kind', kindTableRows(mergeKinds(l.builtIn, l.project), l.builtIn, l.project, l.broken), S.N.name))
      return say(text)
    }
    case 'def-show':
      // one in full: the lead's roles or kinds tool's list with a name
      return say(cmd.def === 'role' ? await leadRoles(host, { action: 'list', name: cmd.name }) : await leadKinds(host, { action: 'list', name: cmd.name }))
    case 'def':
    case 'def-add':
    case 'def-edit':
    case 'def-save': {
      // the lead's roles and task types tools (changeRole, changeKind); add starts from the panel's template, edit changes
      // one field, save several in one edit (as the panel's Save: a bad value saves none)
      const input =
        cmd.kind === 'def' ? { action: cmd.action, name: cmd.name }
        : cmd.kind === 'def-add' ? { action: 'add', name: cmd.name, ...(cmd.def === 'role' ? NEW_ROLE_TEMPLATE : NEW_KIND_TEMPLATE) }
        : cmd.kind === 'def-save' ? { action: 'edit', name: cmd.name, ...cmd.fields }
        : { action: 'edit', name: cmd.name, [cmd.field]: cmd.value }
      const r = await (cmd.def === 'role' ? changeRole : changeKind)(host, input)
      if (r.ok) {
        // T-970: no Meanwhile line: the lead's instructions show the new roles and task types every turn
        // the board's view carries the roles and task types for a panel that draws from it (OpenCode's view.json)
        await publish(host, await load(host))
      }
      return say(r.text)
    }
    case 'check-git':
      return say(await recheckGit(host))
    case 'setup-git':
      // the lead's setup_git; it publishes the board and tells the lead itself
      return say(await setupGit(host, 'you'))
    case 'orgmem-delete': {
      const r = await deleteOrgMem(host, cmd.n, undefined, cmd.key)
      // the board's view carries the notes for a panel that draws from it (OpenCode's view.json)
      if (r.ok) await publish(host, await load(host))
      return say(r.text)
    }
    case 'settings': {
      S.settingEdit = null
      S.settingPick = null
      const placed = await openPane(host, { tab: 'settings' }).then(r => r?.isPlaced ?? false).catch(() => false)
      if (placed) return say(web ? 'Settings opened.' : `Settings opened: Enter on a row changes it, t tasks, s scouts, b goes back to the tasks.`)
      return say(settingsText({ ...b, notify: notifyOf(b, await playable(host)) }, S.N.name))
    }
    case 'set':
      return say(await ownerSettings(host, cmd.input, `with /${S.N.name}-settings`))
    case 'disable':
    case 'enable':
      // T-875: /<name>-enable means "on, in this window"; only disable has a one-window form
      if (cmd.kind === 'enable') return say(await enableHere(host, t => tellLead(host, t)))
      // T-2140: "here" is this editor window or terminal; a web tab is neither
      if (cmd.here && web) return say(`/${S.N.name}-disable here only works in an editor window or terminal; /${S.N.name}-disable turns ${S.N.name} off for the whole project.`)
      return say(cmd.here ? await disableHere(host) : await setSymcc(host, false))
    case 'drive': {
      // a window turned off on purpose (/<name>-disable here) stays off
      // T-984: said plainly why /<name>-drive does not turn it on
      if (S.offHere) return say(`${S.N.name} is off in this window because you ran /${S.N.name}-disable here, so /${S.N.name}-drive leaves it off. /${S.N.name}-enable turns it on here; then /${S.N.name}-drive can make this window drive.`)
      return say(await driveHere(host))
    }
    case 'show': {
      const t = find(b, cmd.id)
      if (!t) {
        // not on the board: it may have been moved to archive.json (read-only, shown as text)
        const old = await findArchived(host, cmd.id)
        if (!old) return say(`${cmd.id} is not on the board.`)
        if (S.chat) return say(chatArchivedTaskText(old, cmd.page))
        return say(`${old.id} is archived (in ${S.N.archiveFile}; read-only).\n${taskText(old, false, b.tasks, undefined, b.archived_done)}`)
      }
      await openPane(host, { tab: 'tasks', task: t.id })
      if (S.chat) return say(chatTaskText(t, await latestReport(host, t), Date.now(), cmd.page))
      return say(taskText(t, hasWorker(t.id), b.tasks, await latestReport(host, t), b.archived_done))
    }
    case 'task-do': {
      const t = find(b, cmd.id)
      if (!t) return say((await findArchived(host, cmd.id)) ? `${cmd.id} is archived.` : `${cmd.id} is not on the board.`)
      const r = await runTool(host, ...taskDoTool(t.id, cmd)).catch((err: Error) => `error: ${err.message}`)
      const line = `${taskDoLine(t.id, cmd)}: ${brief(r)}`
      // T-1423: a drop, Analyze by leader or Keep as a note in repo answers a question of the lead's open form for this task
      if ((cmd.verb === 'drop' || cmd.verb === 'note' || cmd.verb === 'analyze') && !r.startsWith('error')) {
        if (!boardAnswered(t.id, cmd.verb === 'note' ? 'Keep as a note in repo' : cmd.verb === 'analyze' ? 'Analyze by leader' : `Drop${cmd.reason ? `: ${cmd.reason}` : ''}`, () => noteForLead(line))) noteForLead(line)
      } else noteForLead(line)
      return say(r)
    }
    case 'approve':
    case 'reject': {
      const t = find(b, cmd.id)
      if (!t) return say((await findArchived(host, cmd.id)) ? `${cmd.id} is archived.` : `${cmd.id} is not on the board.`)
      if (t.status !== 'review') return say(`${t.id} is not ready for review (it is ${STATUS_WORD[t.status]}).`)
      const r = await runTool(host, cmd.kind, cmd.kind === 'reject' ? { task: t.id, reason: cmd.reason } : { task: t.id }).catch((err: Error) => `error: ${err.message}`)
      const line = cmd.kind === 'approve' ? `The owner approved ${t.id}: ${brief(r)}` : `The owner rejected ${t.id} ("${brief(cmd.reason)}"): ${brief(r)}`
      // T-1423: approve / reject answers a review question of the lead's open form for this task
      if (r.startsWith('error')) noteForLead(line)
      else if (!boardAnswered(t.id, cmd.kind === 'approve' ? 'Approve' : `Reject: ${cmd.reason}`, () => noteForLead(line))) noteForLead(line)
      return say(r)
    }
    case 'report': {
      // T-1972: the report as a formatted page, opened in the browser; its full path where nothing opens
      const t = find(b, cmd.id) ?? (await findArchived(host, cmd.id))
      if (!t) return say(`${cmd.id} is not on the board.`)
      return say(await reportHtmlText(host, t, cmd.try, opens).catch((err: Error) => `Could not build the report page: ${err.message}`))
    }
    case 'diff': {
      const t = find(b, cmd.id)
      if (!t) return say((await findArchived(host, cmd.id)) ? `${cmd.id} is archived.` : `${cmd.id} is not on the board.`)
      // T-1086: a done change task shows what its merge brought into the branch, from git
      if (hasMergedChanges(t)) {
        const got = await mergedChanges(host, t).catch(() => null)
        if (!got) return say(DIFF_GONE)
        if (!cmd.file) return say(statText(t.id, got.files, S.N.name))
        const f = cmd.file.replace(/^\.\//, '')
        if (!got.files.some(x => x.file === f)) return say(`${t.id} did not change ${f}. Changed: ${got.files.map(x => x.file).join(', ')}`)
        const text = await mergedDiff(host, t, f)
        return say(text === DIFF_GONE ? text : cutDiff(text, t.id, 5000, f, S.N.name).join('\n') || `${f}: no text changes (binary?)`)
      }
      if (t.status !== 'review') return say(`${t.id} is not ready for review (it is ${STATUS_WORD[t.status]}); /${S.N.name}-task ${t.id} diff shows the changes of a task in review.`)
      try {
        const files = await changedFiles(host, intoOf(t), t)
        if (!cmd.file) return say(statText(t.id, files, S.N.name))
        const f = cmd.file.replace(/^\.\//, '')
        if (!files.some(x => x.file === f)) return say(`${t.id} did not change ${f}. Changed: ${files.map(x => x.file).join(', ') || 'nothing'}`)
        const text = await changesText(host, intoOf(t), t, f)
        return say(cutDiff(text, t.id, 5000, f, S.N.name).join('\n') || `${f}: no text changes (binary?)`)
      } catch (err) {
        return say(`Could not read the changes of ${t.id}: ${(err as Error).message}`)
      }
    }
  }
  return null
}
