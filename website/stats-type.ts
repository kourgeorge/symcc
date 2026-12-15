// The shape of website/data/symcc-stats.json, as the site build reads it. A copy of SiteStats in
// src/engine/core/site-stats.ts (which scripts/site-stats.ts uses to write the file): website/ imports nothing from src/,
// so the website can be split from the code. When the shape changes, change both.
export type SiteCount = { key: string; label: string; n: number }
export type SiteTokens = { all: number; billed: number }
export type SiteStats = {
  /** the first commit's day and the day the script ran */
  from: string
  to: string
  days: number
  tasks: { done: number; dropped: number; answered: number; errands: number; total: number }
  tries: { total: number; firstTry: number; changeTasksWithData: number; firstTryRate: number | null }
  endedHow: SiteCount[]
  failedTries: SiteCount[]
  workMs: number
  tokens: { workers: SiteTokens; lead: SiteTokens | null; scouts: SiteTokens; total: SiteTokens }
  perDone: { medianMs: number | null; avgMs: number | null; medianTokens: number | null; avgTokens: number | null; medianBilled: number | null; avgBilled: number | null }
  stages: { stage: string; label: string; avgMs: number }[]
  roles: { role: string; n: number }[]
  origins: { key: string; label: string; n: number }[]
  scouts: { name: string; found: number; merged: number; dropped: number; open: number; tokens: number }[]
  perDay: { day: string; done: number }[]
}
