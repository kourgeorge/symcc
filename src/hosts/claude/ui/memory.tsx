// T-2085: the Memory page on the terminal panel (and desktop and mobile), core's memoryPage drawn in its order: the
// title and the counts on one line, a thin rule; then ▍Lead rules (read-only: the three parts of lead.md and its latest
// changes, core's liveLeadRules) and ▍Organizational memory (core's liveOrgMem: "newest [all]", the newest notes, the topics).
// T-2110: it is the Memory tab now (y from any tab, under the tab row; drawn over the Live tab, see parts.tsx's go); b
// goes to the Tasks tab. Enter on [all], a newest note or a topic opens the Organizational memory page (orgmem.tsx)
// there, whose Back comes back here and where x deletes a note.
import { liveIndented, liveBold, liveLeadRules, liveOrgMem, LIVE_INDENT, LIVE_TONE, type LiveSeg, memoryCounts, memoryKeys, memoryPage, textWidth, headerRule, type OrgMemNote } from '../../../engine/engine'
import { type $ } from '../panel'
import type { PaneParts } from './parts'
import { row } from './arrows'
import { newestKey, openOrgMemPage, ORG_MEM_ALL_KEY, topicKey } from './live'

/** The Memory page; `notes`: org-mem's notes, newest first. */
export function memoryPagePane($: $, pane: PaneParts, notes: readonly OrgMemNote[]) {
  const { Box, Text, Button, v, width, C, header, footer, goTab } = pane
  const page = memoryPage(v.lead_rules, notes)
  const [lead, org] = page.parts
  const counts = memoryCounts(lead.count, org.count)
  const rules = liveLeadRules(lead.rules, width)
  const om = liveOrgMem(notes, width)
  const draw = (xs: LiveSeg[]) => xs.map(x => <Text bold={liveBold(x.tone)} color={C(LIVE_TONE[x.tone])}>{x.text}</Text>)
  const under = (xs: LiveSeg[]) => draw(liveIndented(xs))
  const about = (key: string, text: string) => <Text key={key}>{under([{ text, tone: 'dim' }])}</Text>
  return (
    <Box flexDirection="column">
      {header('memory')}
      <Box key="memory-title-row" flexDirection="row">
        <Text bold color={C('text')}>{page.title}</Text>
        <Text>{' '.repeat(Math.max(1, Math.floor(width) - textWidth(page.title) - textWidth(counts)))}</Text>
        <Text color={C('inactive')}>{counts}</Text>
      </Box>
      <Text key="memory-rule" wrap="truncate" color={C('ide')}>{headerRule(width)}</Text>
      <Box key="memory-back-keys" display="none">
        <Button key="memory-back" label="b" hotkey="b" onPress={goTab('tasks')} />
      </Box>
      <Text key="memory-rules-head">{draw(rules.head)}</Text>
      {about('memory-rules-about', lead.about)}
      <Text key="memory-rules-under"> </Text>
      {rules.lines.map((line, i) => <Text key={`memory-rules-${i}`}>{under(line)}</Text>)}
      <Text key="memory-om-blank"> </Text>
      <Text key="memory-om-head">{draw(om.head)}</Text>
      {about('memory-om-about', org.about)}
      <Text key="memory-om-under"> </Text>
      {/* T-866: "  newest [all]": the [all] button (plain, framed like the board's others) opens all notes; ↑↓ reach it */}
      <Box key="memory-om-newest-row" flexDirection="row">
        <Text key="memory-om-newest" color={C('inactive')}>{LIVE_INDENT + om.newestLabel + ' '}</Text>
        <Button key={row(ORG_MEM_ALL_KEY)} plain autoFocus label={om.all.label} onPress={openOrgMemPage($)}>
          <Text color={C('text')}>{om.all.text}</Text>
        </Button>
      </Box>
      {om.empty ? <Text key="memory-om-empty" color={C('inactive')}>{LIVE_INDENT + om.empty}</Text> : null}
      {om.newest.map(x => (
        <Button key={row(newestKey(x.note.n))} plain onPress={openOrgMemPage($, null, x.note)}>
          {under(x.segs)}
        </Button>
      ))}
      {om.grid.length ? <Text key="memory-om-topics" color={C('inactive')}>{LIVE_INDENT + om.topicsLabel}</Text> : null}
      {om.grid.map((r, i) => (
        <Box key={`memory-om-row-${i}`} flexDirection="row">
          {r.map((c, j) => (
            <Button key={row(topicKey(c.topic))} plain onPress={openOrgMemPage($, c.topic)}>
              {j ? draw(c.segs) : under(c.segs)}
            </Button>
          ))}
        </Box>
      ))}
      {footer(memoryKeys(), 'memory-keys')}
    </Box>
  )
}
