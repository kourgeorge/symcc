// T-635, softened by T-645: hooks/engine.ts re-exports engine names, and each value it exports must be the very same
// value as in the file it comes from. The list of names is built from hooks/engine.ts itself (its exports), so no
// table here needs a row per name, and a host starting or stopping to use an engine name never makes this test fail.
// Whether the list still matches what the hosts import is only reported, as a note, by tests/engine-names.mjs.
// SOURCES lists the engine files hooks/engine.ts re-exports from; add one only when hooks/engine.ts gets a new file.
import { expect, test } from 'claude-code/testing'
import * as engine from '../hooks/engine'
import * as m_app_answer from '../hooks/app/answer'
import * as m_app_approve from '../hooks/app/approve'
import * as m_app_ask from '../hooks/app/ask'
import * as m_app_board_mode from '../hooks/app/board-mode'
import * as m_app_branches from '../hooks/app/branches'
import * as m_app_changes from '../hooks/app/changes'
import * as m_app_dam from '../hooks/app/dam'
import * as m_app_evidence from '../hooks/app/evidence'
import * as m_app_lead_news from '../hooks/app/lead-news'
import * as m_app_git from '../hooks/app/git'
import * as m_app_kinds from '../hooks/app/kinds'
import * as m_app_lead from '../hooks/app/lead'
import * as m_app_limits from '../hooks/app/limits'
import * as m_app_logo from '../hooks/app/logo'
import * as m_app_open from '../hooks/app/open'
import * as m_app_org_mem from '../hooks/app/org-mem'
import * as m_app_plan from '../hooks/app/plan'
import * as m_app_projects from '../hooks/app/projects'
import * as m_app_questions from '../hooks/app/questions'
import * as m_app_roles from '../hooks/app/roles'
import * as m_app_scout_edit from '../hooks/app/scout-edit'
import * as m_app_scouts from '../hooks/app/scouts'
import * as m_app_search_parts from '../hooks/app/search-parts'
import * as m_app_session_start from '../hooks/app/session-start'
import * as m_app_settings_save from '../hooks/app/settings-save'
import * as m_app_starts from '../hooks/app/starts'
import * as m_app_state from '../hooks/app/state'
import * as m_app_project_root from '../hooks/app/project-root'
import * as m_app_store from '../hooks/app/store'
import * as m_app_symcc from '../hooks/app/symcc'
import * as m_app_tell from '../hooks/app/tell'
import * as m_app_test_sets from '../hooks/app/test-sets'
import * as m_app_tools from '../hooks/app/tools'
import * as m_app_voice from '../hooks/app/voice'
import * as m_app_workers from '../hooks/app/workers'
import * as m_app_worktree from '../hooks/app/worktree'
import * as m_board from '../hooks/board'
import * as m_core_agents from '../hooks/core/agents'
import * as m_core_ask from '../hooks/core/ask'
import * as m_core_banner from '../hooks/core/banner'
import * as m_core_board_file from '../hooks/core/board-file'
import * as m_core_board_parts from '../hooks/core/board-parts'
import * as m_core_days from '../hooks/core/days'
import * as m_core_def_files from '../hooks/core/def-files'
import * as m_core_def_table from '../hooks/core/def-table'
import * as m_core_details from '../hooks/core/details'
import * as m_core_driver_notice from '../hooks/core/driver-notice'
import * as m_core_live from '../hooks/core/live'
import * as m_core_live_branches from '../hooks/core/live-branches'
import * as m_core_live_orgmem from '../hooks/core/live-orgmem'
import * as m_core_live_seg from '../hooks/core/live-seg'
import * as m_core_live_today from '../hooks/core/live-today'
import * as m_core_logo from '../hooks/core/logo'
import * as m_core_org_mem from '../hooks/core/org-mem'
import * as m_core_origin from '../hooks/core/origin'
import * as m_core_page_header from '../hooks/core/page-header'
import * as m_core_patch_files from '../hooks/core/patch-files'
import * as m_core_path_guard from '../hooks/core/path-guard'
import * as m_core_process_shared from '../hooks/core/process-shared'
import * as m_core_prompts from '../hooks/core/prompts'
import * as m_core_questions from '../hooks/core/questions'
import * as m_core_role_changes from '../hooks/core/role-changes'
import * as m_core_roles from '../hooks/core/roles'
import * as m_core_run_now from '../hooks/core/run-now'
import * as m_core_runs from '../hooks/core/runs'
import * as m_core_scouts from '../hooks/core/scouts'
import * as m_core_search_parts from '../hooks/core/search-parts'
import * as m_core_setting_notes from '../hooks/core/setting-notes'
import * as m_core_stats from '../hooks/core/stats'
import * as m_core_stats_text from '../hooks/core/stats-text'
import * as m_core_task_sections from '../hooks/core/task-sections'
import * as m_core_test_sets_page from '../hooks/core/test-sets-page'
import * as m_core_text from '../hooks/core/text'
import * as m_core_timeline from '../hooks/core/timeline'
import * as m_core_view_slim from '../hooks/core/view-slim'
import * as m_core_width from '../hooks/core/width'
import * as m_core_workflows from '../hooks/core/workflows'
import * as m_host from '../hooks/host'
import * as m_name from '../hooks/name'
import * as m_opencode_board_view from '../hooks/opencode/board-view'
import * as m_process_agents from '../hooks/process/agents'
import * as m_process_claude_runner from '../hooks/process/claude-runner'
import * as m_process_container_runner from '../hooks/process/container-runner'
import * as m_process_record from '../hooks/process/record'
const SOURCES: [string, Record<string, unknown>][] = [
  ['./app/answer', m_app_answer],
  ['./app/approve', m_app_approve],
  ['./app/ask', m_app_ask],
  ['./app/board-mode', m_app_board_mode],
  ['./app/branches', m_app_branches],
  ['./app/changes', m_app_changes],
  ['./app/dam', m_app_dam],
  ['./app/evidence', m_app_evidence],
  ['./app/git', m_app_git],
  ['./app/kinds', m_app_kinds],
  ['./app/lead-news', m_app_lead_news],
  ['./app/lead', m_app_lead],
  ['./app/limits', m_app_limits],
  ['./app/logo', m_app_logo],
  ['./app/open', m_app_open],
  ['./app/org-mem', m_app_org_mem],
  ['./app/plan', m_app_plan],
  ['./app/projects', m_app_projects],
  ['./app/questions', m_app_questions],
  ['./app/roles', m_app_roles],
  ['./app/scout-edit', m_app_scout_edit],
  ['./app/scouts', m_app_scouts],
  ['./app/search-parts', m_app_search_parts],
  ['./app/session-start', m_app_session_start],
  ['./app/settings-save', m_app_settings_save],
  ['./app/starts', m_app_starts],
  ['./app/state', m_app_state],
  ['./app/project-root', m_app_project_root],
  ['./app/store', m_app_store],
  ['./app/symcc', m_app_symcc],
  ['./app/tell', m_app_tell],
  ['./app/test-sets', m_app_test_sets],
  ['./app/tools', m_app_tools],
  ['./app/voice', m_app_voice],
  ['./app/workers', m_app_workers],
  ['./app/worktree', m_app_worktree],
  ['./board', m_board],
  ['./core/agents', m_core_agents],
  ['./core/ask', m_core_ask],
  ['./core/banner', m_core_banner],
  ['./core/board-file', m_core_board_file],
  ['./core/board-parts', m_core_board_parts],
  ['./core/days', m_core_days],
  ['./core/def-files', m_core_def_files],
  ['./core/def-table', m_core_def_table],
  ['./core/details', m_core_details],
  ['./core/driver-notice', m_core_driver_notice],
  ['./core/live', m_core_live],
  ['./core/live-branches', m_core_live_branches],
  ['./core/live-orgmem', m_core_live_orgmem],
  ['./core/live-seg', m_core_live_seg],
  ['./core/live-today', m_core_live_today],
  ['./core/logo', m_core_logo],
  ['./core/org-mem', m_core_org_mem],
  ['./core/origin', m_core_origin],
  ['./core/page-header', m_core_page_header],
  ['./core/patch-files', m_core_patch_files],
  ['./core/path-guard', m_core_path_guard],
  ['./core/process-shared', m_core_process_shared],
  ['./core/prompts', m_core_prompts],
  ['./core/questions', m_core_questions],
  ['./core/role-changes', m_core_role_changes],
  ['./core/roles', m_core_roles],
  ['./core/run-now', m_core_run_now],
  ['./core/runs', m_core_runs],
  ['./core/scouts', m_core_scouts],
  ['./core/search-parts', m_core_search_parts],
  ['./core/setting-notes', m_core_setting_notes],
  ['./core/stats', m_core_stats],
  ['./core/stats-text', m_core_stats_text],
  ['./core/task-sections', m_core_task_sections],
  ['./core/test-sets-page', m_core_test_sets_page],
  ['./core/text', m_core_text],
  ['./core/timeline', m_core_timeline],
  ['./core/view-slim', m_core_view_slim],
  ['./core/width', m_core_width],
  ['./core/workflows', m_core_workflows],
  ['./host', m_host],
  ['./name', m_name],
  ['./opencode/board-view', m_opencode_board_view],
  ['./process/agents', m_process_agents],
  ['./process/claude-runner', m_process_claude_runner],
  ['./process/container-runner', m_process_container_runner],
  ['./process/record', m_process_record],
]

const E = engine as Record<string, unknown>

test('every value hooks/engine.ts exports is defined and the same value as in an engine file it re-exports from', () => {
  const wrong: string[] = []
  for (const name of Object.keys(E).sort()) {
    if (E[name] === undefined) { wrong.push(`${name}: undefined in hooks/engine.ts`); continue }
    const from = SOURCES.filter(([, src]) => name in src)
    if (!from.length) wrong.push(`${name}: in none of the engine files listed in SOURCES (add its file there)`)
    else if (!from.some(([, src]) => src[name] === E[name])) wrong.push(`${name}: hooks/engine.ts differs from ${from.map(([f]) => f).join(', ')}`)
  }
  expect(wrong).toEqual([])
})

test('hooks/engine.ts exports some values (the check above is not empty)', () => {
  expect(Object.keys(E).length > 0).toBe(true)
})
