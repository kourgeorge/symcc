// The groups of VS Code's Tasks tab (T-1898, T-2021), top to bottom. No imports: the VS Code webview loads this file too.
// What runs sits right under Needs you as plain rows, in no fold and with no heading, so it is always in sight; every
// other group folds under its own heading.

/** What a group reads of a task: its status as the board groups it, and whether it needs the owner. */
export type TaskTabTask = { status: 'backlog' | 'todo' | 'doing' | 'paused' | 'waiting' | 'review' | 'failed' | 'done' | 'dropped'; needsYou: boolean }

/** One group: its key (what the owner's open or closed choice is kept under), heading, which tasks it holds, whether
 *  it starts open, and whether it is drawn as plain rows (no heading, no fold, no count) instead. */
export type TaskTabGroup = { key: string; title: string; has: (t: TaskTabTask) => boolean; open: boolean; plain?: true }

export const TASK_TAB_GROUPS: readonly TaskTabGroup[] = [
  { key: 'needs', title: 'Needs you', has: t => t.needsYou, open: true },
  { key: 'running', title: 'Running', has: t => !t.needsYou && t.status === 'doing', open: true, plain: true },
  { key: 'next', title: 'Up next', has: t => !t.needsYou && t.status === 'todo', open: true },
  { key: 'paused', title: 'Paused and waiting', has: t => !t.needsYou && (t.status === 'paused' || t.status === 'waiting' || t.status === 'review'), open: true },
  { key: 'backlog', title: 'Backlog', has: t => t.status === 'backlog', open: false },
  { key: 'done', title: 'Done', has: t => t.status === 'done', open: false },
  { key: 'dropped', title: 'Dropped', has: t => !t.needsYou && (t.status === 'dropped' || t.status === 'failed'), open: false },
]
