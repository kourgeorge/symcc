// T-635, softened by T-645: src/engine/engine.ts re-exports engine names, and each value it exports must be the very same
// value as in the file it comes from. The list of names is built from src/engine/engine.ts itself (its exports), so no
// table here needs a row per name, and a host starting or stopping to use an engine name never makes this test fail.
// Whether the list still matches what the hosts import is only reported, as a note, by src/tests/engine-names.mjs.
// SOURCES lists the engine files src/engine/engine.ts re-exports from; add one only when src/engine/engine.ts gets a new file.
// T-1894: a task that adds an `export ... from './core/new-file'` line to src/engine/engine.ts must add that file here too
// (as T-1826 did for core/scout-settings); otherwise this test fails in that task's merge run, not by test order.
import { expect, test } from 'claude-code/testing'
import * as engine from '../engine/engine'
import * as m_app_answer from '../engine/app/answer'
import * as m_app_approve from '../engine/app/approve'
import * as m_app_ask from '../engine/app/ask'
import * as m_app_board_mode from '../engine/app/board-mode'
import * as m_app_branches from '../engine/app/branches'
import * as m_app_changes from '../engine/app/changes'
import * as m_app_dam from '../engine/app/dam'
import * as m_app_evidence from '../engine/app/evidence'
import * as m_app_lead_news from '../engine/app/lead-news'
import * as m_app_git from '../engine/app/git'
import * as m_app_kinds from '../engine/app/kinds'
import * as m_app_lead from '../engine/app/lead'
import * as m_app_limits from '../engine/app/limits'
import * as m_app_logo from '../engine/app/logo'
import * as m_app_open from '../engine/app/open'
import * as m_app_org_mem from '../engine/app/org-mem'
import * as m_app_plan from '../engine/app/plan'
import * as m_app_projects from '../engine/app/projects'
import * as m_app_questions from '../engine/app/questions'
import * as m_app_roles from '../engine/app/roles'
import * as m_app_scout_edit from '../engine/app/scout-edit'
import * as m_app_scouts from '../engine/app/scouts'
import * as m_app_search_parts from '../engine/app/search-parts'
import * as m_app_session_start from '../engine/app/session-start'
import * as m_app_settings_save from '../engine/app/settings-save'
import * as m_app_starts from '../engine/app/starts'
import * as m_app_state from '../engine/app/state'
import * as m_app_project_root from '../engine/app/project-root'
import * as m_app_store from '../engine/app/store'
import * as m_app_symcc from '../engine/app/symcc'
import * as m_app_tell from '../engine/app/tell'
import * as m_app_test_sets from '../engine/app/test-sets'
import * as m_app_tools from '../engine/app/tools'
import * as m_app_voice from '../engine/app/voice'
import * as m_app_workers from '../engine/app/workers'
import * as m_app_worktree from '../engine/app/worktree'
import * as m_board from '../engine/board'
import * as m_core_agents from '../engine/core/agents'
import * as m_core_ask from '../engine/core/ask'
import * as m_core_banner from '../engine/core/banner'
import * as m_core_board_file from '../engine/core/board-file'
import * as m_core_board_parts from '../engine/core/board-parts'
import * as m_core_days from '../engine/core/days'
import * as m_core_def_files from '../engine/core/def-files'
import * as m_core_def_table from '../engine/core/def-table'
import * as m_core_dep_facts from '../engine/core/dep-facts'
import * as m_core_details from '../engine/core/details'
import * as m_core_driver_notice from '../engine/core/driver-notice'
import * as m_core_live from '../engine/core/live'
import * as m_core_live_branches from '../engine/core/live-branches'
import * as m_core_live_orgmem from '../engine/core/live-orgmem'
import * as m_core_live_lead_rules from '../engine/core/live-lead-rules'
import * as m_core_memory_page from '../engine/core/memory-page'
import * as m_core_live_seg from '../engine/core/live-seg'
import * as m_core_live_today from '../engine/core/live-today'
import * as m_core_logo from '../engine/core/logo'
import * as m_core_model_pick from '../engine/core/model-pick'
import * as m_core_org_mem from '../engine/core/org-mem'
import * as m_core_origin from '../engine/core/origin'
import * as m_core_page_header from '../engine/core/page-header'
import * as m_core_patch_files from '../engine/core/patch-files'
import * as m_core_path_guard from '../engine/core/path-guard'
import * as m_core_process_shared from '../engine/core/process-shared'
import * as m_core_prompts from '../engine/core/prompts'
import * as m_core_questions from '../engine/core/questions'
import * as m_core_role_changes from '../engine/core/role-changes'
import * as m_core_roles from '../engine/core/roles'
import * as m_core_run_now from '../engine/core/run-now'
import * as m_core_runs from '../engine/core/runs'
import * as m_core_scout_settings from '../engine/core/scout-settings'
import * as m_core_scouts from '../engine/core/scouts'
import * as m_core_search_parts from '../engine/core/search-parts'
import * as m_core_setting_notes from '../engine/core/setting-notes'
import * as m_core_stages from '../engine/core/stages'
import * as m_core_stats from '../engine/core/stats'
import * as m_core_stats_text from '../engine/core/stats-text'
import * as m_core_task_sections from '../engine/core/task-sections'
import * as m_core_test_sets_page from '../engine/core/test-sets-page'
import * as m_core_text from '../engine/core/text'
import * as m_core_timeline from '../engine/core/timeline'
import * as m_core_tries_table from '../engine/core/tries-table'
import * as m_core_view_slim from '../engine/core/view-slim'
import * as m_core_width from '../engine/core/width'
import * as m_core_workflows from '../engine/core/workflows'
import * as m_host from '../engine/host'
import * as m_name from '../engine/name'
import * as m_board_view from '../engine/board-view'
import * as m_process_agents from '../engine/process/agents'
import * as m_process_claude_runner from '../engine/process/claude-runner'
import * as m_process_container_runner from '../engine/process/container-runner'
import * as m_process_record from '../engine/process/record'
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
  ['./core/dep-facts', m_core_dep_facts],
  ['./core/details', m_core_details],
  ['./core/driver-notice', m_core_driver_notice],
  ['./core/live', m_core_live],
  ['./core/live-branches', m_core_live_branches],
  ['./core/live-orgmem', m_core_live_orgmem],
  ['./core/live-lead-rules', m_core_live_lead_rules],
  ['./core/memory-page', m_core_memory_page],
  ['./core/live-seg', m_core_live_seg],
  ['./core/live-today', m_core_live_today],
  ['./core/logo', m_core_logo],
  ['./core/model-pick', m_core_model_pick],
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
  ['./core/scout-settings', m_core_scout_settings],
  ['./core/scouts', m_core_scouts],
  ['./core/search-parts', m_core_search_parts],
  ['./core/setting-notes', m_core_setting_notes],
  ['./core/stages', m_core_stages],
  ['./core/stats', m_core_stats],
  ['./core/stats-text', m_core_stats_text],
  ['./core/task-sections', m_core_task_sections],
  ['./core/test-sets-page', m_core_test_sets_page],
  ['./core/text', m_core_text],
  ['./core/timeline', m_core_timeline],
  ['./core/tries-table', m_core_tries_table],
  ['./core/view-slim', m_core_view_slim],
  ['./core/width', m_core_width],
  ['./core/workflows', m_core_workflows],
  ['./host', m_host],
  ['./name', m_name],
  ['./board-view', m_board_view],
  ['./process/agents', m_process_agents],
  ['./process/claude-runner', m_process_claude_runner],
  ['./process/container-runner', m_process_container_runner],
  ['./process/record', m_process_record],
]

const E = engine as Record<string, unknown>

test('every value engine/engine.ts exports is defined and the same value as in an engine file it re-exports from', () => {
  const wrong: string[] = []
  for (const name of Object.keys(E).sort()) {
    if (E[name] === undefined) { wrong.push(`${name}: undefined in engine/engine.ts`); continue }
    const from = SOURCES.filter(([, src]) => name in src)
    if (!from.length) wrong.push(`${name}: in none of the engine files listed in SOURCES; your change made src/engine/engine.ts re-export it from a file src/tests/engine.test.ts does not list: add an import and a SOURCES row for that file there`)
    else if (!from.some(([, src]) => src[name] === E[name])) wrong.push(`${name}: engine/engine.ts differs from ${from.map(([f]) => f).join(', ')}`)
  }
  expect(wrong).toEqual([])
})

test('engine/engine.ts exports some values (the check above is not empty)', () => {
  expect(Object.keys(E).length > 0).toBe(true)
})
