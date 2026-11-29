// The Roles and Task types pages in VS Code's side panel (see surface.ts and vscode.tsx), opened from Settings. As on the
// terminal (T-918), the list is a table, one line per role or task type, its columns lined up (core's def-table.ts):
//   NAME     FROM      MODEL  WEB  WRITES  WHAT IT'S FOR
//   tester   changed   sonnet —    code    writes tests that try hard to break the change
// the name a link that opens it; here the description is never cut, it wraps under itself.
// One role's or kind's page: a "← Roles" link back, the name and its badges, the description, the actions as one line of
// links that wraps (Edit · See the prompt · Turn off · Reset to built-in · Remove), then its parts under headings.
// Removing asks first, inline with no box, with one "Yes, remove" Button and a Cancel link. The edit pages have one Save Button and a
// Cancel link. No key hints.
import { WORKFLOW_NAMES } from '../../core/workflows'
import { canPickWorkflow, ROLE_PLACEHOLDERS, ROLE_SLOT, ROLE_PROMPTS, promptsOfRole, isCheckerRole, type RoleDef, type KindDef, type RolePromptKind } from '../../board'
import { type DefSource, type BrokenDef, brokenLabel } from '../../core/def-files'
import { S } from '../../app/state'
import { type $ } from '../panel'
import { roleView, newRoleFile, changeRole } from '../../app/roles'
import { kindView, kindDraftOf, saveKindDraft, newKindFile, changeKind } from '../../app/kinds'
import type { PaneParts } from './parts'
import { row } from './arrows'
import { vsRowRoom } from './vscode-list'
import { claudeHost } from '../host'
import { vsBadge, vsFooter, vsHref, vsLink, mdLink, vsSection } from './vscode'
import { type PageHeader, vsPageHeader } from './page-header'
import { defActions } from '../../core/page-header'
import { type RolePageFacts, CHANGED_HEADING, changeLines } from '../../core/role-changes'
import { type DefRow, type DefCol, type DefCell, type CodePick, DEF_COL_HEADS, ROLE_COLS, KIND_COLS, TABLE_GAP, CODE_PICKS, CODE_PICK_LABEL, CODE_PICK_HINT, WORKFLOW_HINT, workflowFixedText, defsCountText, defWord, defLayout, defCells, defCellTone, roleWritesLine, codePickOf } from '../../core/def-table'
import { type CodeDraft, roleRows, kindRows, saveRoleEdit } from './role-table'


/** A link that does something on the page (vsHref('do', ...)): its words, its id in the href, what a press does. */
type Action = [label: string, id: string, onPress: () => void]

/** The pieces the Roles and Task types pages draw with. */
function kit($: $, pane: PaneParts) {
  const { Box, Text, C, vs } = pane
  const redraw = () => $.ui.invalidate('ui.render')
  const plain = (key: string, text: string, color = 'inactive', bold?: true) => (
    <Text key={key} wrap="wrap" bold={bold} color={C(color)}>
      {text}
    </Text>
  )
  /** One line of links that wraps: "Edit · Turn off · Remove". */
  const links = (key: string, actions: (Action | false)[]) => {
    const shown = actions.filter(Boolean) as Action[]
    const href = (id: string) => vsHref('do', `${key}/${id}`)
    return shown.length ? vsLink(vs, key, shown.map(([label, id]) => mdLink(label, href(id))).join('  ·  '), shown.map(([, id, on]) => [href(id), on])) : null
  }
  /** "← Roles": a link back. */
  const back = (key: string, to: string, onPress: () => void) => {
    const href = vsHref('page', `back/${key}`)
    return vsLink(vs, key, mdLink(`← ${to}`, href), [[href, onPress]])
  }
  /** Where it comes from as plain dim words (T-1008, no pills): "replaced", "off", or "can't be read" (red) for a broken file;
   *  `said`: the source's words when they say more ("replaced · model", T-871). */
  const badges = (key: string, source: DefSource | undefined, off: boolean, broken = false, said?: string) => (
    <Box key={key} flexDirection="row" flexWrap="wrap" columnGap={1} alignItems="center">
      {broken ? vsBadge(vs, `${key}-broken`, "can't be read", 'error') : source ? vsBadge(vs, `${key}-source`, said ?? source, 'inactive') : null}
      {off ? vsBadge(vs, `${key}-off`, 'off', 'inactive') : null}
    </Box>
  )
  /** The confirm step of Remove (or Reset), inline with no box (T-1008): the question, then the one "Yes, remove" Button
   *  and a Cancel link on one row. */
  const confirm = (key: string, what: string, yes: () => void, no: () => void, yesLabel = 'Yes, remove') => (
    <Box key={key} flexDirection="column">
      {plain(`${key}-what`, what, 'text')}
      <Box key={`${key}-yes-row`} flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
        <pane.Button key={`${key.replace(/-box$/, '')}-yes`} label={yesLabel} variant="primary" autoFocus onPress={yes} />
        {links(`${key.replace(/-box$/, '')}-cancel`, [['Cancel', 'cancel', no]])}
      </Box>
    </Box>
  )
  /** A part of a page under its heading. */
  const section = (key: string, label: string, body: unknown[]) => (
    <Box key={`vs-sec-${key}`} flexDirection="column">
      {vsSection(vs, `vs-sec-${key}-head`, label)}
      {body.filter(Boolean) as never}
    </Box>
  )
  /** The "New role" / "New kind" Button, or (once pressed) the box for its name with a Cancel link. */
  const newBox = (noun: 'role' | 'kind', naming: { name: string; error: string } | null, start: () => void, make: (name: string) => () => void, cancel: () => void) =>
    naming ? (
      <Box key={`${noun}-new-box`} flexDirection="column">
        <pane.Input
          key={`${noun}-new-name`}
          label={`New ${defWord(noun)}'s name`}
          placeholder="letters, digits, - and _"
          value={naming.name}
          autoFocus
          submitLabel="Make it"
          onInput={value => void (naming.name = value)}
          onSubmit={value => (value.trim() ? make(value)() : cancel())}
        />
        {naming.error ? plain(`${noun}-new-error`, naming.error, 'error') : null}
        {plain(`${noun}-new-about`, `Make it writes ${S.N.dir}/${noun}s/<name>.md and opens it.`)}
        {links(`${noun}-new-cancel`, [['Cancel', 'cancel', cancel]])}
      </Box>
    ) : (
      <Box key={`vs-${noun}-new-row`} flexDirection="row">
        <pane.Button key={`${noun}-new`} label={`+ New ${defWord(noun)}`} variant="secondary" onPress={start} />
      </Box>
    )
  /** The file a page shows at its bottom. */
  const fileSection = (file: string) => section('file', 'File', [plain('vs-file', file, 'autoAccept')])
  return { Box, Text, C, vs, redraw, plain, links, back, badges, confirm, section, newBox, fileSection }
}

/** The header of a list page: the banner and tabs, a link back to Settings, then the heading with its count beside it
 *  ("Roles  8 roles · 2 changed by you", T-918). */
function listTop(pane: PaneParts, k: ReturnType<typeof kit>, noun: 'Roles' | 'Task types', count: string, onBack: () => void) {
  const { Box, Text, C } = k
  const slug = noun === 'Roles' ? 'roles' : 'kinds'
  return [
    ...pane.header(slug),
    <Box key={`vs-${slug}-top`} flexDirection="column">
      {k.back(`${slug}-back`, 'Settings', onBack)}
      <Text key={`vs-${slug}-head`} wrap="wrap">
        <Text bold color={C('text')}>{noun}</Text>
        <Text color={C('inactive')}>{`  ${count}`}</Text>
      </Text>
    </Box>,
  ]
}

/** T-918: the Roles or Kinds table in VS Code: the column heads (dim), then one line per role or task type, each column a
 *  Box of its width (core's defLayout at the row room VS Code's narrower text font gives, vsRowRoom: MODEL, WEB and
 *  WRITES go when narrow); the name a link that opens it (dim when off). As every VS Code page, nothing is cut with
 *  "…": the description (or why a file can't be read) fills the rest of the line and wraps under itself when long. */
function vsTable(pane: PaneParts, k: ReturnType<typeof kit>, noun: 'role' | 'kind', rows: (DefRow & { warning?: string })[], cols: readonly DefCol[], open: (name: string) => () => void) {
  const { Box, Text, C, vs } = k
  const layout = defLayout(rows, cols, vsRowRoom(vs.width))
  const cell = (key: string, c: DefCol, last: boolean, child: unknown) =>
    last ? (
      <Box key={key} flexGrow={1} flexShrink={1}>{child as never}</Box>
    ) : (
      <Box key={key} width={layout.widths[c] + TABLE_GAP} flexShrink={0}>{child as never}</Box>
    )
  const line = (key: string, r: DefRow | 'head', parts: DefCell[]) => (
    <Box key={key} flexDirection="row">
      {parts.map((p, i) => {
        const last = i === parts.length - 1
        const text = p.col === 'about' && r !== 'head' ? (r.broken ? `— ${r.broken}` : r.cells.about ?? '') : p.text.trimEnd()
        if (r === 'head') return cell(`${key}-${p.col}`, p.col, last, <Text key="t" bold wrap="wrap" color={C('inactive')}>{DEF_COL_HEADS[p.col]}</Text>)
        if (p.col === 'name') {
          const href = vsHref(noun, r.name)
          return cell(`${key}-name`, 'name', last, vsLink(vs, row(`${noun}Row:${r.name}`), r.off || r.broken ? mdLink(r.name, href) : `**${mdLink(r.name, href)}**`, [[href, open(r.name)]], r.off || !!r.broken))
        }
        const tone = p.col === 'from' && !r.broken ? { color: 'inactive', bold: undefined } : defCellTone(r, p.col)
        const warn = last && 'warning' in r && r.warning ? ' ⚠' : ''
        return cell(`${key}-${p.col}`, p.col, last, <Text key="t" wrap="wrap" bold={tone.bold} color={C(tone.color)}>{text}{warn}</Text>)
      })}
    </Box>
  )
  return (
    <Box key={`vs-${noun}s-list`} flexDirection="column">
      {line(`vs-${noun}s-cols`, 'head', defCells(layout, 'head'))}
      {rows.map(r => line(`vs-${noun}-${r.name}`, r, defCells(layout, r)))}
    </Box>
  )
}

// ---------------- roles ----------------

const roleFileOf = (name: string) => `${S.N.dir}/roles/${name}.md`

/** The Roles page in VS Code (T-918): "Roles  8 roles · 2 changed by you", then the table (vsTable), then + New role. */
export function rolesPageVs($: $, pane: PaneParts, roles: RoleDef[], builtIn: RoleDef[], project: RoleDef[], broken: BrokenDef[]) {
  const k = kit($, pane)
  const { Box } = k
  const open = (name: string) => () => ((roleView.open = name), (roleView.confirmRemove = false), (roleView.naming = null), k.redraw())
  const cancel = () => ((roleView.naming = null), k.redraw())
  const rows = roleRows(roles, builtIn, project, broken)
  return (
    <Box flexDirection="column" gap={1}>
      {listTop(pane, k, 'Roles', defsCountText('role', rows), () => ((roleView.list = false), (roleView.naming = null), k.redraw()))}
      {vsTable(pane, k, 'role', rows, ROLE_COLS, open)}
      {k.newBox('role', roleView.naming, () => ((roleView.naming = { name: '', error: '' }), k.redraw()), name => pane.act(async () => {
        const said = await newRoleFile(claudeHost($), name)
        if (said) $.ui.toast(S.N.toast(said))
      }), cancel)}
      {vsFooter(k.vs, 'roles-keys')}
    </Box>
  )
}

/** One role's page in VS Code (T-871): the shared page header (vsPageHeader, made by settings.tsx's roleHeader), what its
 *  file changed from the built-in role (each difference as before → after, a checklist's changed lines only, the file's
 *  date; Reset to built-in asks first), then its front matter and checklist. `run` sends a change and redraws. */
export function rolePageVs($: $, pane: PaneParts, r: RoleDef, source: DefSource, facts: RolePageFacts, header: PageHeader, run: (input: Parameters<typeof changeRole>[1], after?: () => void) => () => void) {
  const k = kit($, pane)
  const { Box, Text, C, vs } = k
  const { Markdown } = vs
  const isChecker = isCheckerRole(r.name)
  const { canReset, canRemove } = defActions('role', r.name, source, false, [])
  const set = (f: () => void) => () => (f(), k.redraw())
  const cancel = set(() => ((roleView.confirmRemove = false), (roleView.confirmReset = false)))
  return (
    <Box key="vs-role-page" flexDirection="column" gap={1}>
      {vsPageHeader(pane, {
        ...header,
        color: header.color === 'inactive' ? 'inactive' : 'text',
        // T-1008: the source and "off" are plain dim words, not colored marks
        state: header.state.map(g => g.map(x => ({ ...x, color: 'inactive' as const, bold: false }))),
      })}
      <Box key="vs-role-notes" flexDirection="column">
        {/* T-918: always says what the role writes */}
        {k.plain('role-writes', roleWritesLine(r), 'text')}
        {r.warning ? k.plain('vs-role-warning', r.warning, 'warning') : null}
        {isChecker ? k.plain('role-checker-setting', `Never a task's role, and not turned on or off here: the checker setting runs it (Settings → checker, now ${facts.checker ? 'on' : 'off'}).`) : null}
      </Box>
      {roleView.confirmRemove && canRemove ? k.confirm('role-remove-box', `Remove role ${r.name} and delete ${roleFileOf(r.name)}?`, run({ action: 'remove', name: r.name }, () => (roleView.open = '')), cancel) : null}
      {source !== 'built-in'
        ? k.section('role-changes', CHANGED_HEADING, [
            ...changeLines(source, facts.changes, facts.at).map((l, i) => k.plain(`role-change-${i}`, l.text.trim(), l.tone)),
            roleView.confirmReset && canReset ? k.confirm('role-reset-box', `Reset role ${r.name} to the built-in one and delete ${roleFileOf(r.name)}?`, run({ action: 'reset', name: r.name }), cancel, 'Yes, reset') : null,
          ])
        : null}
      {k.section('model', 'Model', [k.plain('vs-model', r.model || "(none: the session's model)", r.model ? 'text' : 'inactive')])}
      {k.section('skills', 'Skills', [k.plain('vs-skills', r.skills.join(', ') || '(none)', r.skills.length ? 'text' : 'inactive')])}
      {k.section('tools', 'Tools', [k.plain('vs-tools', (r.tools ?? []).join(', ') || '(none: the base tools only)', r.tools?.length ? 'text' : 'inactive')])}
      {k.section('checklist', 'Checklist', [r.prompt.trim() ? <Markdown key="vs-checklist" text={r.prompt.trim()} /> : k.plain('vs-checklist-none', '(none: a plain worker)')])}
      {k.section('placeholders', 'Placeholders', [
        k.plain('vs-holders-about', 'The checklist may use these; each is filled in for the task (any other {{word}} is left as written).'),
        ...Object.entries(ROLE_PLACEHOLDERS).map(([p, m]) => (
          <Text key={`role-holder-${p}`} wrap="wrap">
            <Text bold color={C('ide')}>{`{{${p}}}`}</Text>
            <Text color={C('inactive')}>{` ${m}`}</Text>
          </Text>
        )),
      ])}
      {k.fileSection(source === 'built-in' ? `roles/${r.name}.md (in the plugin; Edit copies it to ${roleFileOf(r.name)})` : roleFileOf(r.name))}
      {vsFooter(vs, 'role-keys')}
    </Box>
  )
}

/** The page of a role whose file can't be read, in VS Code: why, then only Reset to built-in or Remove. */
export function brokenRolePageVs($: $, pane: PaneParts, b: BrokenDef, builtIn: RoleDef[]) {
  const k = kit($, pane)
  const { Box, Text, C } = k
  const run = (input: Parameters<typeof changeRole>[1]) => pane.act(async () => {
    const res = await changeRole(claudeHost($), input)
    if (res.ok) roleView.open = ''
    roleView.confirmRemove = false
    $.ui.toast(S.N.toast(res.text))
    k.redraw()
  })
  const { canReset, canRemove } = defActions('role', b.name, undefined, true, builtIn)
  const out = canReset ? 'Reset to built-in deletes it (the built-in role is used meanwhile)' : canRemove ? 'Remove deletes it' : ''
  const set = (f: () => void) => () => (f(), k.redraw())
  return (
    <Box key="vs-role-page" flexDirection="column" gap={1}>
      <Box key="vs-role-top" flexDirection="column">
        {k.back('role-back', 'Roles', set(() => ((roleView.open = ''), (roleView.confirmRemove = false))))}
        <Box key="vs-role-title" flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text key="name" wrap="wrap" bold color={C('inactive')}>{b.name}</Text>
          {k.badges('vs-role-badges', undefined, false, true)}
        </Box>
        {k.plain('vs-role-why', brokenLabel(b), 'error')}
        {k.plain('vs-role-fix', `Fix the file by hand: ${b.file}${out ? `; or ${out}` : ''}.`, 'text')}
      </Box>
      {k.links('role-actions', [canReset && ['Reset to built-in', 'reset', run({ action: 'reset', name: b.name })], canRemove && ['Remove', 'remove', set(() => (roleView.confirmRemove = true))]])}
      {roleView.confirmRemove && canRemove ? k.confirm('role-remove-box', `Remove role ${b.name} and delete ${b.file}?`, run({ action: 'remove', name: b.name }), set(() => (roleView.confirmRemove = false))) : null}
      {k.fileSection(b.file)}
      {vsFooter(k.vs, 'role-keys')}
    </Box>
  )
}

/** A built-in prompt a role is put into, view only, in VS Code: links to the role and its other prompts, then the text. */
export function rolePromptPageVs($: $, pane: PaneParts, r: RoleDef, kind: RolePromptKind) {
  const k = kit($, pane)
  const { Box, Text, C } = k
  const show = (p: RolePromptKind | '') => () => ((roleView.prompt = p), k.redraw())
  return (
    <Box key="vs-role-prompt-page" flexDirection="column" gap={1}>
      <Box key="vs-role-prompt-top" flexDirection="column">
        {k.back('role-prompt-back', r.name, show(''))}
        <Box key="vs-prompt-title" flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text key="name" wrap="wrap" bold color={C('text')}>{`${kind} prompt`}</Text>
          {vsBadge(k.vs, 'vs-prompt-badge', 'built-in, view only', 'inactive')}
        </Box>
        {k.plain('vs-prompt-about', `${kind === 'checker' ? 'What a checker is told' : `What a worker on a ${kind} task is told`}; role ${r.name}'s checklist goes where ${ROLE_SLOT} is.`)}
      </Box>
      {k.links('role-prompts', promptsOfRole(r.name).filter(p => p !== kind).map(p => [`The ${p} prompt`, p, show(p)] as Action))}
      {k.section('prompt-text', 'Text', ROLE_PROMPTS[kind].trimEnd().split('\n').map((line, i) => {
        if (!line.includes(ROLE_SLOT)) return <Text key={`role-prompt-line-${i}`} wrap="wrap">{line || ' '}</Text>
        const [before, ...after] = line.split(ROLE_SLOT)
        return (
          <Text key={`role-prompt-line-${i}`} wrap="wrap">
            {before}
            <Text bold color={C('warning')}>{ROLE_SLOT}</Text>
            {after.join(ROLE_SLOT)}
            <Text color={C('warning')}>{`  ◀ role ${r.name}'s checklist goes here`}</Text>
          </Text>
        )
      }))}
      {vsFooter(k.vs, 'role-prompt-keys')}
    </Box>
  )
}

/** The edit page's top in VS Code: the name with an "editing" badge, notes, then the one Save Button and a Cancel link. */
function editTop(pane: PaneParts, k: ReturnType<typeof kit>, noun: 'role' | 'kind', name: string, notes: string[], save: () => void, cancel: () => void, error: string) {
  const { Box, Text, C } = k
  return [
    <Box key={`vs-${noun}-edit-top`} flexDirection="column">
      <Box key="vs-edit-title" flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Text key="name" wrap="wrap" bold color={C('text')}>{name}</Text>
        {vsBadge(k.vs, 'vs-edit-badge', 'editing', 'inactive')}
      </Box>
      {notes.map((n, i) => k.plain(`vs-edit-note-${i}`, n))}
    </Box>,
    <Box key={`vs-${noun}-edit-actions`} flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
      <pane.Button key={`${noun}-save`} label="Save" variant="primary" onPress={save} />
      {k.links(`${noun}-edit-cancel`, [['Cancel', 'cancel', cancel]])}
    </Box>,
    error ? k.plain(`vs-${noun}-edit-error`, error, 'error') : null,
  ]
}

/** A role's edit page in VS Code: a labelled box per part of its file. */
export function roleEditPageVs($: $, pane: PaneParts, r: RoleDef, source: DefSource | undefined) {
  const k = kit($, pane)
  const d = roleView.draft! as CodeDraft
  const now = d.code ?? codePickOf(r)
  const pick = (p: CodePick) => () => ((d.code = p), k.redraw())
  const box = (key: keyof typeof d, label: string, placeholder: string, more: Record<string, unknown> = {}) => (
    <pane.Input key={`role-${key}`} label={label} value={String(d[key])} placeholder={placeholder} submitLabel="Keep" {...more} onInput={value => void ((d as Record<string, string>)[key] = value)} onSubmit={value => void ((d as Record<string, string>)[key] = value)} />
  )
  return (
    <k.Box key="vs-role-edit-page" flexDirection="column" gap={1}>
      {editTop(pane, k, 'role', d.role, [
        `Save writes ${roleFileOf(d.role)}${source === 'built-in' ? ' (a copy of the built-in role; Reset to built-in undoes it).' : '.'}`,
        `The name is the file's name: to rename the role, rename ${roleFileOf(d.role)}.`,
      ], pane.act(async () => {
        const said = await saveRoleEdit(claudeHost($), r)
        if (said) $.ui.toast(S.N.toast(said))
      }), () => ((roleView.draft = null), k.redraw()), d.error)}
      {box('description', 'Description', 'what the role is for, in a few words', { autoFocus: true })}
      {box('model', 'Model', "empty: the session's model")}
      {box('skills', 'Skills', 'skill names joined with ", " (empty: none)')}
      {box('tools', 'Tools', 'extra tools: web, to search and read the web (empty: none)')}
      {/* T-918: what the role writes, a pick of two (code: false is prose only) */}
      {k.section('role-code', 'Writes', [
        k.links('role-code', CODE_PICKS.map(p => [`${p === now ? '●' : '○'} ${CODE_PICK_LABEL[p]}`, p, pick(p)] as Action)),
        k.plain('vs-role-code-hint', CODE_PICK_HINT),
      ])}
      {box('checklist', 'Checklist', 'what a worker with this role checks, one line each', { rows: 8 })}
      {vsFooter(k.vs, 'role-edit-keys')}
    </k.Box>
  )
}

// ---------------- kinds ----------------

const kindFileOf = (name: string) => `${S.N.dir}/kinds/${name}.md`

/** The Kinds page in VS Code (T-918): "Kinds  6 kinds", then the table (NAME, FROM, WHAT IT'S FOR), then + New kind. */
export function kindsPageVs($: $, pane: PaneParts, kinds: KindDef[], builtIn: KindDef[], project: KindDef[], broken: BrokenDef[]) {
  const k = kit($, pane)
  const { Box } = k
  const open = (name: string) => () => ((kindView.open = name), (kindView.confirmRemove = false), (kindView.naming = null), k.redraw())
  const cancel = () => ((kindView.naming = null), k.redraw())
  const rows = kindRows(kinds, builtIn, project, broken)
  return (
    <Box flexDirection="column" gap={1}>
      {listTop(pane, k, 'Task types', defsCountText('kind', rows), () => ((kindView.list = false), (kindView.naming = null), k.redraw()))}
      {vsTable(pane, k, 'kind', rows, KIND_COLS, open)}
      {k.newBox('kind', kindView.naming, () => ((kindView.naming = { name: '', error: '' }), k.redraw()), name => pane.act(async () => {
        const said = await newKindFile(claudeHost($), name)
        if (said) $.ui.toast(S.N.toast(said))
      }), cancel)}
      {vsFooter(k.vs, 'kinds-keys')}
    </Box>
  )
}

/** One kind's page in VS Code; a kind whose file can't be read (`broken`) shows why, and only Reset or Remove. */
export function kindPageVs($: $, pane: PaneParts, x: KindDef | undefined, source: DefSource | undefined, broken: BrokenDef | undefined, builtIn: KindDef[]) {
  const k = kit($, pane)
  const { Box, Text, C, vs } = k
  const { Markdown } = vs
  const name = x?.name ?? broken!.name
  const run = (input: Parameters<typeof changeKind>[1], after?: () => void) => pane.act(async () => {
    const res = await changeKind(claudeHost($), input)
    if (res.ok && after) after()
    kindView.confirmRemove = false
    $.ui.toast(S.N.toast(res.text))
    k.redraw()
  })
  const { canEdit, canOff, canReset, canRemove } = defActions('kind', name, source, !!broken, builtIn)
  const file = broken ? broken.file : source === 'built-in' ? `kinds/${name}.ts (in the plugin; Edit copies it to ${kindFileOf(name)})` : kindFileOf(name)
  const off = !!x?.off
  const set = (f: () => void) => () => (f(), k.redraw())
  return (
    <Box key="vs-kind-page" flexDirection="column" gap={1}>
      <Box key="vs-kind-top" flexDirection="column">
        {k.back('kind-back', 'Task types', set(() => ((kindView.open = ''), (kindView.confirmRemove = false))))}
        <Box key="vs-kind-title" flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text key="name" wrap="wrap" bold color={C(broken || off ? 'inactive' : 'text')}>{name}</Text>
          {k.badges('vs-kind-badges', source, off, !!broken)}
        </Box>
        {broken ? k.plain('vs-kind-why', brokenLabel(broken), 'error') : null}
        {broken ? k.plain('vs-kind-fix', `Fix the file by hand: ${broken.file}.`, 'text') : k.plain('vs-kind-about', x!.description, 'text', true)}
        {!broken && !canOff ? k.plain('vs-kind-always', 'Always on: a task needs this task type.') : null}
      </Box>
      {k.links('kind-actions', [
        canEdit && ['Edit', 'edit', set(() => ((kindView.draft = kindDraftOf(x!)), (kindView.confirmRemove = false)))],
        canOff && [x!.off ? 'Turn on' : 'Turn off', 'off', run({ action: x!.off ? 'on' : 'off', name })],
        canReset && ['Reset to built-in', 'reset', run({ action: 'reset', name }, broken ? () => (kindView.open = '') : undefined)],
        canRemove && ['Remove', 'remove', set(() => (kindView.confirmRemove = true))],
      ])}
      {kindView.confirmRemove && canRemove ? k.confirm('kind-remove-box', `Remove task type ${name} and delete ${broken ? broken.file : kindFileOf(name)}?`, run({ action: 'remove', name }, () => (kindView.open = '')), set(() => (kindView.confirmRemove = false))) : null}
      {x ? k.section('body', 'Body', [x.body.trim() ? <Markdown key="vs-kind-body" text={x.body.trim()} /> : k.plain('vs-kind-body-none', '(none)')]) : null}
      {k.fileSection(file)}
      {vsFooter(vs, 'kind-keys')}
    </Box>
  )
}

/** A kind's edit page in VS Code: a labelled box for its description and its body. */
export function kindEditPageVs($: $, pane: PaneParts, source: DefSource | undefined) {
  const k = kit($, pane)
  const d = kindView.draft!
  const box = (key: 'description' | 'body', label: string, placeholder: string, more: Record<string, unknown> = {}) => (
    <pane.Input key={`kind-${key}`} label={label} value={d[key]} placeholder={placeholder} submitLabel="Keep" {...more} onInput={value => void (d[key] = value)} onSubmit={value => void (d[key] = value)} />
  )
  return (
    <k.Box key="vs-kind-edit-page" flexDirection="column" gap={1}>
      {editTop(pane, k, 'kind', d.kind, [`Save writes ${kindFileOf(d.kind)}${source === 'built-in' ? ' (a copy of the built-in task type; Reset to built-in undoes it).' : '.'}`], pane.act(async () => {
        const said = await saveKindDraft(claudeHost($))
        if (said) $.ui.toast(S.N.toast(said))
      }), () => ((kindView.draft = null), k.redraw()), d.error)}
      {box('description', 'Description', 'what this task type is, in a few words', { autoFocus: true })}
      {k.section('kind-workflow', 'Workflow', canPickWorkflow(d.kind)
        ? [
            k.links('kind-workflow', WORKFLOW_NAMES.map(w => [`${w === d.workflow ? '●' : '○'} ${w}`, w, () => ((d.workflow = w), k.redraw())] as Action)),
            k.plain('vs-kind-workflow-hint', WORKFLOW_HINT),
          ]
        : [k.plain('vs-kind-workflow-fixed', workflowFixedText(d.workflow))])}
      {box('body', 'Body', 'free text about the task type', { rows: 6 })}
      {vsFooter(k.vs, 'kind-edit-keys')}
    </k.Box>
  )
}
