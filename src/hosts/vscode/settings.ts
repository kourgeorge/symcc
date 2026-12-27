// The Settings page's part of the board panel's view (./protocol.ts PanelSettings): the board's settings in the board's
// words, as Claude Code's Settings view shows them (src/hosts/claude/ui/settings.tsx, vscode-settings.tsx), the roles and
// task types with where each comes from, the projects, and what limits the agents. Worked out from the published view
// and from what the engine read of the role and task type files (src/engine/app/def-files.ts defLists); the words and the
// rules are the engine's.
import { join } from 'node:path'
import type { PaneView } from '../../engine/engine'
import { SETTING_GROUPS, bestNotify, emptyBoard, groupHint, groupSettings, isFinished, mergeKinds, mergeRoles, settingChoices, settingRowValue, settingShown, settingValue, testSetsShort, viewAsBoard, type Board, type BoardTask, type KindDef, type RoleDef, type SettingInfo, type BrokenDef, type DefSource, brokenLabel, brokenNamed, defNamed, defSource, choiceNote, settingAbout } from '../../engine/engine'
import type { AgentChoice, PanelDefSource, PanelKind, PanelProject, PanelRole, PanelSafety, PanelSetting, PanelSettingGroup, PanelSettings } from './protocol'

/** The role or task type files as the engine read them: symcc's own, the project's that can be used, the project's that can't (with why), and the project's folder of them (".symcc/roles"). */
export type DefLists<D> = { builtIn: D[]; project: D[]; broken: BrokenDef[]; dir: string }

/** What the Settings page's part needs besides the published view. */
export type SettingsFacts = {
  roles: DefLists<RoleDef>
  kinds: DefLists<KindDef>
  /** symcc's own folder (its src/roles/ and src/kinds/) */
  pluginRoot: string
  /** the board's folder */
  root: string
  /** the board's folder is no git repository (src/engine/app/git.ts workspaceNow) */
  workspace: boolean
  safety: PanelSafety
  agents: AgentChoice
  workerAgents?: AgentChoice
}

const SOURCE: Record<DefSource, PanelDefSource> = { 'built-in': 'built-in', replaced: 'replaced', added: 'project' }

/**
 * Setting `x` as the Settings page shows it, read from board `b` (the published view as a board, viewAsBoard);
 * `notifyChoices` is what this machine can play (none known yet: sound 2 is the default, as the engine says then).
 * A notify choice this machine can't play stays among the choices, marked, as Claude Code's VS Code page keeps it.
 */
export function panelSetting(x: SettingInfo, b: Partial<Board>, notifyChoices?: readonly string[]): PanelSetting {
  const now = settingValue(b, x.name)
  const sets = x.kind === 'sets' ? (b[x.name as 'test_sets'] ?? []) : undefined
  const picks = x.kind === 'onoff' ? ['on', 'off'] : settingChoices(x.name, notifyChoices)
  const cantPlay = x.kind === 'notify' && !picks.includes(now)
  const choice = (value: string) => ({ value, label: settingShown(x.name, value), ...(choiceNote(x.name, value) ? { note: choiceNote(x.name, value) } : {}) })
  const best = notifyChoices ? bestNotify({ sound: notifyChoices.includes('sound 2'), voice: notifyChoices.includes('voice') }) : 'sound 2'
  return {
    name: x.name,
    label: x.label,
    kind: x.kind,
    value: sets ? (sets.length ? JSON.stringify(sets) : '') : now,
    shown: sets ? testSetsShort(sets) : settingRowValue(x.name, now),
    about: settingAbout(x.name),
    default: x.default,
    range: x.range,
    ...(x.min !== undefined ? { min: x.min } : {}),
    ...(x.max !== undefined ? { max: x.max } : {}),
    ...(picks.length ? { choices: [...picks.map(choice), ...(cantPlay ? [{ value: now, label: `${now} (can't play here)`, note: "can't play here: nothing plays" }] : [])] } : {}),
    isDefault: now === (x.name === 'notify' ? best : settingValue(emptyBoard(), x.name)),
    ...(x.name === 'enabled' ? { ownerOnly: true } : {}),
  }
}

/**
 * The board's settings in their categories (SETTING_GROUPS), from published view `v`. A category of only the roles and
 * task types (Workers) has no settings, as those are lists of their own, but is kept for its hint (the page shows it
 * under the Workers heading); a category with neither settings nor a hint is left out.
 */
export function settingGroups(v: PaneView): PanelSettingGroup[] {
  const b = viewAsBoard(v)
  return SETTING_GROUPS.map(g => ({ title: g.title, hint: groupHint(g.title), settings: groupSettings(g).map(x => panelSetting(x, b, v.notify_choices)) })).filter(g => g.settings.length || g.hint)
}

/** Where a role or task type of the project is: its file as the owner reads it, and in full. */
const projectFile = (root: string, file: string) => ({ file, path: join(root, file) })

/**
 * The roles, as Claude Code's Roles page lists them (src/hosts/claude/ui/role-table.ts roleRows): each one in use, then the
 * project's files that can't be read. A built-in role whose project file can't be read is in use as symcc's, and shows
 * that file, replaced, with why.
 */
export function panelRoles(l: DefLists<RoleDef>, o: Pick<SettingsFacts, 'pluginRoot' | 'root'>): PanelRole[] {
  const shown = mergeRoles(l.builtIn, l.project)
  const role = (r: Pick<RoleDef, 'name' | 'description' | 'agents' | 'model' | 'skills' | 'tools' | 'code' | 'off' | 'prompt'>, source: PanelDefSource, at: { file: string; path: string }, warning?: string): PanelRole => ({
    name: r.name,
    description: r.description,
    ...(r.agents ? { agents: r.agents } : {}),
    ...(r.model ? { model: r.model } : {}),
    skills: [...r.skills],
    web: (r.tools ?? []).includes('web'),
    prose: r.code === false,
    off: !!r.off,
    prompt: r.prompt,
    source,
    ...at,
    ...(warning ? { warning } : {}),
  })
  return [
    ...shown.map(r => {
      const bad = brokenNamed(l.broken, r.name)
      if (bad) return role(r, 'replaced', projectFile(o.root, bad.file), brokenLabel(bad))
      const source = defSource(r.name, l.builtIn, l.project) ?? 'built-in'
      const at = source === 'built-in' ? { file: `src/roles/${r.name}.md`, path: join(o.pluginRoot, 'src', 'roles', `${r.name}.md`) } : projectFile(o.root, `${l.dir}/${r.name}.md`)
      return role(r, SOURCE[source], at, r.warning)
    }),
    ...l.broken.filter(b => !defNamed(shown, b.name)).map(b => role({ name: b.name, description: '', skills: [], prompt: '' }, 'project', projectFile(o.root, b.file), brokenLabel(b))),
  ]
}

/** The task types, as the roles (panelRoles): symcc's own are texts in its src/kinds/ folder. */
export function panelKinds(l: DefLists<KindDef>, o: Pick<SettingsFacts, 'pluginRoot' | 'root'>): PanelKind[] {
  const shown = mergeKinds(l.builtIn, l.project)
  const kind = (k: KindDef, source: PanelDefSource, at: { file: string; path: string }, warning?: string): PanelKind => ({
    name: k.name,
    description: k.description,
    body: k.body,
    off: !!k.off,
    ...(k.workflow && k.workflow !== 'code' ? { workflow: k.workflow } : {}),
    source,
    ...at,
    ...(warning ? { warning } : {}),
  })
  return [
    ...shown.map(k => {
      const bad = brokenNamed(l.broken, k.name)
      if (bad) return kind(k, 'replaced', projectFile(o.root, bad.file), brokenLabel(bad))
      const source = defSource(k.name, l.builtIn, l.project) ?? 'built-in'
      const at = source === 'built-in' ? { file: `src/kinds/${k.name}.ts`, path: join(o.pluginRoot, 'src', 'kinds', `${k.name}.ts`) } : projectFile(o.root, `${l.dir}/${k.name}.md`)
      return kind(k, SOURCE[source], at)
    }),
    ...l.broken.filter(b => !defNamed(shown, b.name)).map(b => kind({ name: b.name, description: '', body: '' }, 'project', projectFile(o.root, b.file), brokenLabel(b))),
  ]
}

/** The board's project table, each project with its own test commands and how many open tasks name it. */
export function panelProjects(v: PaneView): PanelProject[] {
  const open = ((v.tasks ?? []) as BoardTask[]).filter(t => !isFinished(t))
  return Object.entries(v.projects ?? {}).map(([name, p]) => ({ name, path: p.path ?? '', testSets: (p.test_sets ?? []).map(s => ({ name: s.name, ...(s.when?.length ? { when: [...s.when] } : {}), commands: [...s.commands] })), openTasks: open.filter(t => t.project === name).length }))
}

/** The Settings page's part of the panel view of published view `v`. */
export function panelSettings(v: PaneView, o: SettingsFacts): PanelSettings {
  return { groups: settingGroups(v), roles: panelRoles(o.roles, o), kinds: panelKinds(o.kinds, o), projects: panelProjects(v), workspace: o.workspace, root: o.root, safety: o.safety, agents: o.agents, ...(o.workerAgents ? { workerAgents: o.workerAgents } : {}) }
}
