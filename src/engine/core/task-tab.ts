// The groups of VS Code's Tasks tab (T-1898), top to bottom. No imports: the VS Code webview loads this file too.
// Like Claude Code's terminal Tasks tab (src/hosts/claude/ui/list.tsx), what runs and what waits to run sit together
// in one section, after Needs you: here as "Active", holding Running and Up next as folding subsections of their own.

/** What a group reads of a task: its status as the board groups it, and whether it needs the owner. */
export type TaskTabTask = { status: 'backlog' | 'todo' | 'doing' | 'paused' | 'waiting' | 'review' | 'failed' | 'done' | 'dropped'; needsYou: boolean }

/** One group: its key (what the owner's open or closed choice is kept under), heading, which tasks it holds, whether
 *  it starts open, and the subsections it holds instead of rows of its own. */
export type TaskTabGroup = { key: string; title: string; has: (t: TaskTabTask) => boolean; open: boolean; subs?: TaskTabGroup[] }

const RUNNING: TaskTabGroup = { key: 'running', title: 'Running', has: t => !t.needsYou && t.status === 'doing', open: true }
const UP_NEXT: TaskTabGroup = { key: 'next', title: 'Up next', has: t => !t.needsYou && t.status === 'todo', open: true }

/** The section that holds Running and Up next. */
export const ACTIVE_SECTION = 'Active'

export const TASK_TAB_GROUPS: readonly TaskTabGroup[] = [
  { key: 'needs', title: 'Needs you', has: t => t.needsYou, open: true },
  { key: 'active', title: ACTIVE_SECTION, has: t => RUNNING.has(t) || UP_NEXT.has(t), open: true, subs: [RUNNING, UP_NEXT] },
  { key: 'paused', title: 'Paused and waiting', has: t => !t.needsYou && (t.status === 'paused' || t.status === 'waiting' || t.status === 'review'), open: true },
  { key: 'backlog', title: 'Backlog', has: t => t.status === 'backlog', open: false },
  { key: 'done', title: 'Done', has: t => t.status === 'done', open: false },
  { key: 'dropped', title: 'Dropped', has: t => !t.needsYou && (t.status === 'dropped' || t.status === 'failed'), open: false },
]
