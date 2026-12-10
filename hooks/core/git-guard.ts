// The git guard (T-1062, T-1501): one deny list, read from a command's text split into commands and words in one pass
// (T-1116: no big regular expression, so no slow check), used both by the hook
// guard (gitWriteIn) and by the Node host's Claude Code rules (gitDeniedRules). It stops honest
// mistakes; a script that builds its git command at run time still gets through (the merge-time scope check over
// every commit of a try is the backstop for files, T-1053).
import { joinLines, winText } from './path-guard'

/** Every git command (`git --list-cmds=main` of git 2.55, and lfs), so none is missed (`send-pack` is a push by another name). */
const GIT_ALL = `add am annotate apply archimport archive backfill bisect blame branch bugreport bundle cat-file check-attr
check-ignore check-mailmap check-ref-format checkout checkout--worker checkout-index cherry cherry-pick clean
clone column commit commit-graph commit-tree config count-objects credential credential-cache
credential-cache--daemon credential-netrc credential-osxkeychain credential-store cvsexportcommit cvsimport
cvsserver daemon describe diagnose diff diff-files diff-index diff-pairs diff-tree difftool difftool--helper
fast-export fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch
format-rev fsck fsck-objects fsmonitor--daemon gc get-tar-commit-id grep hash-object help history hook
http-backend http-fetch http-push imap-send index-pack init init-db instaweb interpret-trailers jump
last-modified log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file
merge-index merge-octopus merge-one-file merge-ours merge-recursive merge-recursive-ours
merge-recursive-theirs merge-resolve merge-subtree merge-tree mergetool mktag mktree multi-pack-index mv
name-rev notes p4 pack-objects pack-redundant pack-refs patch-id pickaxe prune prune-packed pull push
quiltimport range-diff read-tree rebase receive-pack reflog refs remote remote-ext remote-fd remote-ftp
remote-ftps remote-http remote-https repack replace replay repo request-pull rerere reset restore rev-list
rev-parse revert rm send-email send-pack sh-i18n--envsubst shell shortlog show show-branch show-index
show-ref sparse-checkout stage stash status stripspace submodule submodule--helper subtree switch
symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info upload-archive
upload-archive--writer upload-pack url-parse var verify-commit verify-pack verify-tag version web--browse
whatchanged worktree write-tree lfs`.split(/\s+/)

/** GitWho runs git: a checker, scout or investigation ('reader'), a change task's worker ('worker', one list in any folder), or an errand's worker ('errand'). */
export type GitWho = 'reader' | 'worker' | 'errand'

/** The git commands that only read (and write no file, run no program, reach no other repository). */
const GIT_READS = new Set(`annotate blame cat-file check-attr check-ignore check-mailmap check-ref-format cherry column
count-objects describe diff diff-files diff-index diff-pairs diff-tree fmt-merge-msg for-each-ref get-tar-commit-id grep
help last-modified log ls-files ls-tree merge-base name-rev patch-id range-diff rev-list rev-parse shortlog show
show-branch show-index show-ref status stripspace var verify-commit verify-pack verify-tag version whatchanged`.split(/\s+/))

/** Every other git command: it may write a commit, a ref, the index, the config, the stash, a file, or another repository. Scouts and checkers may run none. */
const GIT_WRITES = new Set(GIT_ALL.filter(c => !GIT_READS.has(c)))

const DEFAULT_BRANCHES = new Set(['main', 'master'])
const branchName = (r: string) => r.replace(/^(refs\/)?heads\//i, '').toLowerCase()

/** Options of push that force, delete, or push more than one branch (the default branch among them). */
const PUSH_BAD_OPTION = ['force', 'force-with-lease', 'force-if-includes', 'delete', 'mirror', 'all', 'prune', 'receive-pack', 'exec']

/**
 * What stops an errand's git command `sub` with words `args` (T-1312): an errand works like a subagent and may run any
 * git command anywhere, but it never pushes to the default branch (main or master) or forces a push, and never moves
 * a default branch (branch, update-ref, symbolic-ref naming main or master). Undefined: allowed.
 */
/** What stops a push with words `args` forced, deleting, mirroring, no named branch, or to main or master. */
function pushBad(args: string[]): string | undefined {
  const words = args.filter(a => !a.startsWith('-'))
  const opts = args.filter(a => a.startsWith('-'))
  if (opts.some(a => (a.startsWith('--') ? PUSH_BAD_OPTION.some(n => longStart(a, n)) : /^-[a-zA-Z]*[fd]/.test(a)))) return 'git push with that option'
  // the remote and the branch must be named; the branch is not the default one and not forced (+)
  if (words.length < 2) return 'git push without a branch name'
  for (const r of words.slice(1)) {
    if (r.startsWith('+')) return 'git push --force'
    if (r.includes('*')) return 'git push with a wildcard'
    const [src, dst] = r.split(':')
    if (src === 'HEAD' && dst === undefined) return 'git push HEAD without a branch name'
    if (src === '') return 'git push that deletes a branch'
    if (DEFAULT_BRANCHES.has(branchName(dst ?? src!))) return 'git push to the default branch'
  }
  return undefined
}

function errandBad(sub: string, args: string[]): string | undefined {
  const words = args.filter(a => !a.startsWith('-'))
  if (sub === 'push') return pushBad(args)
  // fetch and pull may write a local branch (`git pull . HEAD:main`): a refspec whose target is main or master
  if (sub === 'fetch' || sub === 'pull') {
    for (const w of words) {
      const dst = w.includes(':') ? w.slice(w.indexOf(':') + 1).replace(/^\+/, '') : undefined
      if (dst !== undefined && DEFAULT_BRANCHES.has(branchName(dst))) return `git ${sub} into the default branch`
    }
  }
  if (sub === 'config' && args.some(a => /alias\./i.test(a))) return 'git config alias (it can hide a push)'
  if (['branch', 'update-ref', 'symbolic-ref'].includes(sub) && words.some(w => DEFAULT_BRANCHES.has(branchName(w)))) return `git ${sub} on the default branch`
  return undefined
}

/** `git config` words that only read. */
const CONFIG_READ = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l', 'get', 'list'])

/**
 * What stops a change worker's git command `sub` with words `args` (T-1501), in any folder: the errand rules (errandBad),
 * and what protects the .git its folder shares with the owner's: a git config that writes, the stash, worktrees, and
 * pushes by another name. Everything else is allowed. Undefined: allowed.
 */
function workerBad(sub: string, args: string[]): string | undefined {
  if (['stash', 'worktree', 'send-pack', 'http-push', 'receive-pack'].includes(sub)) return `git ${sub}`
  if (sub === 'config' && !(args.some(a => a.startsWith('-') && CONFIG_READ.has(a)) || args[0] === 'get' || args[0] === 'list')) return 'git config'
  if (sub === 'push') return pushBad(args) && 'git push'
  // any merge is fine: it moves only your own branch (a worker can't get onto main or master)
  if (sub === 'merge') return undefined
  // one blunt rule: any word naming main or master refuses (also as a refspec side, `HEAD:main`). Words that don't count:
  // paths after the -- of checkout and restore (and, with paths after it, checkout's tree word), --source/-s values, a word after --detach
  const end = sub === 'checkout' || sub === 'restore' ? args.indexOf('--') : -1
  const tree = sub === 'checkout' && end >= 0 && end < args.length - 1
  const words = end < 0 ? args : args.slice(0, end)
  for (let i = 0; i < words.length; i++) {
    const a = words[i]!
    if (/^(-s|--source)$/.test(a) || (sub === 'checkout' || sub === 'switch') && /^(--detach|-d)$/.test(a)) i++
    else if (!tree && !a.startsWith('--source=') && a.replace(/^-[bBcC]|^--[^=]*=/, '').replace(/^\+/, '').split(':').some(p => DEFAULT_BRANCHES.has(branchName(p)))) return `git ${sub} naming main or master (workers never change or switch onto them)`
  }
  return undefined
}

/** Whether option word `a` is `--<name>` or a start of it (git takes `--upd` for `--update-refs`). */
const longStart = (a: string, name: string) => {
  const long = /^--([^=]+)/.exec(a)?.[1]
  return !!long && long.length > 1 && name.startsWith(long)
}

/** `git branch` options that only list branches (and their `=value` forms). */
const BRANCH_LIST = new Set(['--list', '-l', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--show-current', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format', '--color', '--no-color', '-i', '--ignore-case', '--column', '--no-column', '--omit-empty', '--abbrev', '--no-abbrev'])

/** The options that make `git branch` list, so its other words are patterns or commits, never new branch names. */
const BRANCH_LIST_MODE = new Set(['--list', '-l', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at'])

/** `git tag` options that only list or verify tags (T-1478; `-n<lines>` counts as `-n`). */
const TAG_LIST = new Set(['--list', '-l', '-n', '--sort', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--column', '--no-column', '--format', '--color', '--no-color', '-i', '--ignore-case', '--omit-empty', '-v', '--verify'])

/** The options that make `git tag` list or verify, so its other words are patterns, commits or tags to verify, never new tags. */
const TAG_LIST_MODE = new Set(['--list', '-l', '-n', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '-v', '--verify'])

/** Whether `git branch` or `git tag` with words `args` only lists: only `list` options, and other words only in a `mode` one. */
const listsOnly = (args: string[], list: ReadonlySet<string>, mode: ReadonlySet<string>) => {
  const opts = args.filter(a => a.startsWith('-')).map(a => (/^-n\d*$/.test(a) ? '-n' : a.split('=')[0]!))
  return opts.every(o => list.has(o)) && (opts.length === args.length || opts.some(o => mode.has(o)))
}

/** git's own options (before the command name) that change nothing; any other (-C, -c, --git-dir, --work-tree, --exec-path, --config-env...) is refused. */
const GIT_OPTION_OK = new Set(['--no-pager', '-P', '-p', '--paginate', '--no-optional-locks', '--version', '--help'])

/** Words put in front of a command that run the words after them (with their options): sudo, env, xargs, if, then, zsh's `-`... */
const SUDO_WORDS = new Set(['sudo', 'doas'])
const WRAPPERS = new Set([...SUDO_WORDS, ...`env command exec time timeout gtimeout nice ionice nohup setsid xargs parallel caffeinate watch stdbuf
unbuffer chronic if then do else elif while until noglob nocorrect coproc builtin repeat ! -`.split(/\s+/)])
/** Shells whose words are a script (`sh -c 'git push'`, `bash -lc ...`): each word after the options is read as commands. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
/** Letters of wrapper short options that take the next word (sudo -u, env -u, timeout -s, xargs -I...; either case). Sudo and doas also -r role, -t type, -R folder, -T timeout. */
const VALUE_LETTERS = 'ugcdhpskieaofwjnl'
/** Long wrapper options that take the next word (`sudo --user root`, `timeout --signal KILL`). */
const LONG_VALUES = new Set(['--user', '--group', '--other-user', '--chdir', '--role', '--type', '--host', '--prompt', '--close-from', '--command-timeout', '--unset', '--split-string', '--signal', '--kill-after', '--adjustment', '--max-args', '--max-lines', '--max-chars', '--max-procs', '--delimiter', '--arg-file', '--process-slot-var', '--input', '--output', '--error', '--class', '--classdata', '--interval'])
/** find's options that run the words after them as a command (`find . -exec git push \;`). */
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const SETTING = /^\w+\+?=/
const NUMBER = /^\d[\w.]*$/
/** The shell's redirect operators, longest first. */
const REDIRECTS = ['&>>', '&>', '<<<', '<<-', '<<', '<>', '<&', '<(', '>>', '>&', '>|', '>(', '<', '>']

/** What gitWriteIn returns when a command is too big or too deeply nested to read in time (it is refused). */
const TOO_COMPLEX = 'a command too complex to read'

/** How much reading is left (characters), so that `eval`/`sh -c` inside each other can't make a check slow. */
type Budget = { left: number }

/** What gitWriteIn returns when git's command word is made by the shell (`git $(echo push)`, `git $X`): refused. */
const BUILT = 'a git command built by the shell'

/**
 * For each command splitCommands makes: the places whose word the shell builds ($(...), `...`, $X, ${X}), as word
 * indexes; an empty substitution word, which is left out, marks the index of the word after it.
 */
const BUILT_AT = new WeakMap<readonly string[], ReadonlySet<number>>()

/** words.slice(a, b), keeping the built-word places (BUILT_AT). */
const sliceWords = (words: string[], a: number, b = words.length): string[] => {
  const part = words.slice(a, b)
  const at = BUILT_AT.get(words)
  if (at) BUILT_AT.set(part, new Set([...at].filter(k => k >= a && k <= b).map(k => k - a)))
  return part
}

/** Whether `$` at s[p] starts a variable ($X, ${X}, $1, $@...), not $'...' or a lone `$`. */
const isVar = (s: string, p: number) => /[A-Za-z_0-9{@*#?$!-]/.test(s[p + 1] ?? '')

/** The name a command word runs: its last path piece, in lower case (macOS finds `GIT` and `/usr/bin/git` alike). */
const nameOf = (w: string) => w.slice(w.lastIndexOf('/') + 1).toLowerCase()
const isGit = (w: string) => {
  const n = nameOf(w)
  return n === 'git' || n.startsWith('git-')
}
/** Whether word `w` runs the words after it as a command: git, a wrapper, a shell or eval (so it is no option's value). */
const runsCommand = (w: string) => {
  const n = nameOf(w)
  return isGit(w) || WRAPPERS.has(n) || SHELLS.has(n) || n === 'eval'
}

/**
 * Splits shell text `s` into its simple commands, each a list of words with quotes taken out, in one pass (no
 * regular expression, so no slow case), and adds them to `out`. Commands end at ; & && || | newline ( ) and a `{`
 * or `}` that starts a word. '...' is literal; "..." and \ escape as the shell does. Redirects (`>x`, `2>x`, `> x`,
 * `<x`, `&>x`, `>&2`, `<<EOF`) and their target word are left out of the words. The commands inside $(...), `...`,
 * <(...) and >(...) are added too; a here-document's lines are each read as commands. A `#` that starts a word
 * starts a comment to the line's end.
 */
function splitCommands(s: string, out: string[][], budget: Budget): void {
  budget.left -= s.length + 1
  if (budget.left < 0) throw new Error(TOO_COMPLEX)
  let p = 0
  /** Here-documents waiting for the next line end: their end word, and whether leading tabs are dropped (`<<-`). */
  const docs: { end: string; tabs: boolean }[] = []

  const backquote = () => {
    let inner = ''
    let q = p + 1
    for (; q < s.length && s[q] !== '`'; q++) {
      if (s[q] === '\\' && '`$\\'.includes(s[q + 1] ?? '')) q++
      inner += s[q] ?? ''
    }
    p = q + 1
    splitCommands(inner, out, budget)
  }

  const docLines = () => {
    for (const doc of docs) {
      while (p < s.length) {
        const e = s.indexOf('\n', p)
        const stop = e < 0 ? s.length : e
        const line = s.slice(p, stop)
        p = stop + 1
        if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.end) break
        splitCommands(line, out, budget)
      }
    }
    docs.length = 0
  }

  /** Whether the word being read had a command substitution: its output is unknown, so it counts as empty. */
  let subst = false
  /** Whether the word being read had a variable ($X, ${X}): the shell makes its text. */
  let built = false

  const doubleQuoted = () => {
    let v = ''
    p++
    while (p < s.length && s[p] !== '"') {
      const c = s[p]!
      if (c === '\\' && '$`"\\'.includes(s[p + 1] ?? '')) {
        v += s[p + 1]
        p += 2
      } else if (c === '`') {
        backquote()
        subst = true
      } else if (c === '$' && s[p + 1] === '(') {
        p += 2
        list(true)
        subst = true
      } else {
        if (c === '$' && isVar(s, p)) built = true
        v += c
        p++
      }
    }
    p++
    return v
  }

  /** One word from p, and whether it had no quote or escape (so `2` in `2>x` is a file number). */
  const word = () => {
    subst = false
    built = false
    let v = ''
    let plain = true
    let braces = 0
    while (p < s.length) {
      const c = s[p]!
      if (braces === 0 && ' \t\r\n;&|()<>'.includes(c)) break
      if (c === '\\') {
        v += s[p + 1] ?? ''
        p += 2
        plain = false
      } else if (c === "'") {
        const e = s.indexOf("'", p + 1)
        const stop = e < 0 ? s.length : e
        v += s.slice(p + 1, stop)
        p = stop + 1
        plain = false
      } else if (c === '"') {
        v += doubleQuoted()
        plain = false
      } else if (c === '`') {
        backquote()
        subst = true
        plain = false
      } else if (c === '$' && s[p + 1] === '(') {
        p += 2
        list(true)
        subst = true
        plain = false
      } else if (c === '$' && s[p + 1] === "'") {
        // $'...': backslash escapes, ends at an unescaped quote
        p += 2
        while (p < s.length && s[p] !== "'") {
          if (s[p] === '\\') p++
          v += s[p] ?? ''
          p++
        }
        p++
        plain = false
      } else if (c === '$' && s[p + 1] === '{') {
        built = true
        braces++
        v += '${'
        p += 2
      } else {
        if (c === '}' && braces > 0) braces--
        if (c === '$' && isVar(s, p)) built = true
        v += c
        p++
      }
    }
    return { v, plain, subst, built: subst || built }
  }

  /** Commands from p to the text's end, or (`nested`) to the `)` that closes a $( or <(. */
  function list(nested: boolean): void {
    let cmd: string[] = []
    /** cmd's built-word places (BUILT_AT). */
    let at = new Set<number>()
    let depth = 0
    /** After a redirect, the next word is its target, not part of the command. */
    let target = false
    /** After `<<`, the next word ends a here-document (`true`: `<<-`, leading tabs dropped). */
    let docEnd: boolean | undefined
    const end = () => {
      if (cmd.length) {
        if (at.size) BUILT_AT.set(cmd, at)
        out.push(cmd)
      }
      cmd = []
      at = new Set()
      target = false
    }
    while (p < s.length) {
      const c = s[p]!
      if (c === '\n') {
        end()
        p++
        if (docs.length) docLines()
      } else if (c === ' ' || c === '\t' || c === '\r') p++
      else if (c === '#') {
        const e = s.indexOf('\n', p)
        p = e < 0 ? s.length : e
      } else if (c === ')' && nested && depth === 0) {
        end()
        p++
        return
      } else if (c === '(' || c === ')') {
        end()
        depth += c === '(' ? 1 : depth > 0 ? -1 : 0
        p++
      } else if (c === ';' || c === '|' || (!target && (c === '{' || c === '}') && ' \t\r\n;&|()<>'.includes(s[p + 1] ?? ' ')) || (c === '&' && s[p + 1] !== '>')) {
        // a `{` or `}` right after a redirect is its file name (`git >} push` writes a file named }), not a break
        end()
        p++
      } else if (c === '<' || c === '>' || c === '&') {
        const op = REDIRECTS.find(o => s.startsWith(o, p))!
        p += op.length
        if (op === '<(' || op === '>(') {
          // like $(...), its text counts as empty, so `<(true)git push` is read as `git push`
          list(true)
          if (target) target = false
        } else {
          target = true
          if (op === '<<' || op === '<<-') docEnd = op === '<<-'
        }
      } else {
        const { v, plain, subst: had, built } = word()
        // a file number right before a redirect (`2>x`) belongs to it
        if (plain && /^\d+$/.test(v) && (s[p] === '<' || s[p] === '>')) continue
        if (docEnd !== undefined) {
          docs.push({ end: v, tabs: docEnd })
          docEnd = undefined
        }
        // a substitution's output is unknown: it counts as nothing, so `$(true)git push` is git push, and so is
        // `$(true) git push`, where the empty word goes away
        if (target) target = false
        else {
          if (built) at.add(cmd.length)
          if (!(had && v === '')) cmd.push(v)
        }
      }
    }
    end()
  }

  list(false)
}

/** The first git command in shell text `text` that `who` may not run, as gitWriteIn returns it. */
function checkText(text: string, who: GitWho, budget: Budget): string | undefined {
  const commands: string[][] = []
  splitCommands(text, commands, budget)
  for (const words of commands) {
    const bad = checkCommand(words, who, budget, true)
    if (bad) return bad
  }
  return undefined
}

/**
 * The refused git call in one command's `words`: settings (`A=1`) and wrapper words with their options, option values
 * and numbers are skipped (`sudo -u root`, `timeout -s KILL 5`, `nice -n 5`); the first word left is the command. The
 * script after `sh -c`, `eval`, `watch` and `env -S` is read as commands again, and so is the command after find's -exec.
 */
function checkCommand(words: string[], who: GitWho, budget: Budget, findExec: boolean): string | undefined {
  if (findExec)
    for (let j = 0; j < words.length; j++) {
      if (!FIND_EXEC.has(words[j]!)) continue
      // the command runs to `;`, `+` or the next -exec
      let e = j + 1
      while (e < words.length && words[e] !== ';' && words[e] !== '+' && !FIND_EXEC.has(words[e]!)) e++
      const bad = checkCommand(sliceWords(words, j + 1, e), who, budget, false)
      if (bad) return bad
    }
  let i = 0
  /** Whether the next command word came right after a wrapper option that takes a value, and is a shell. */
  let valueShell = false
  for (;;) {
    while (i < words.length && SETTING.test(words[i]!)) i++
    if (i >= words.length) return undefined
    const name = nameOf(words[i]!)
    // bash and zsh take a `--` right after eval as the end of its options (`eval -- git push` runs git push)
    if (name === 'eval') return checkText(words.slice(words[i + 1] === '--' ? i + 2 : i + 1).join(' '), who, budget)
    if (SHELLS.has(name)) {
      for (const a of words.slice(i + 1)) {
        const bad = /^[-+]/.test(a) ? undefined : checkText(a, who, budget)
        if (bad) return bad
      }
      // without -c the words after the shell's options are read as a command too (`sh git push` was refused on main
      // as well); a shell right after a wrapper option that takes a value was read that way already (valueShell)
      if (valueShell) return undefined
      let j = i + 1
      while (j < words.length && /^[-+]/.test(words[j]!)) j++
      if (words.slice(i + 1, j).some(o => /^-[a-zA-Z]*c/.test(o))) return undefined
      const rest = sliceWords(words, j)
      budget.left -= rest.length + 1
      if (budget.left < 0) throw new Error(TOO_COMPLEX)
      return rest.length ? checkCommand(rest, who, budget, true) : undefined
    }
    if (!WRAPPERS.has(name)) break
    const wrapper = words[i]!
    valueShell = false
    i++
    const letters = SUDO_WORDS.has(name) ? VALUE_LETTERS + 'rt' : VALUE_LETTERS
    while (i < words.length) {
      const a = words[i]!
      if (SETTING.test(a) || NUMBER.test(a)) {
        i++
        continue
      }
      if (a.length < 2 || a[0] !== '-') break
      i++
      // env -S splits its text into words that stand in its place (`env -S '-i git push'` runs `env -i git push`)
      let split: string | undefined
      if (name === 'env' && /^-[a-zA-Z]*S./.test(a)) split = a.slice(a.indexOf('S') + 1)
      else if (name === 'env' && a.startsWith('--split-string=')) split = a.slice(15)
      // a short option (or a group of them, `-iu`) ending in a value letter, or a long one, takes the next word; a
      // word that runs a command (git, a wrapper, a shell, eval) never is a value, it is the next command (as main did)
      // A value never starts with "-" (as main): such a word is the next option (`sudo -i -u root`); only env -S's
      // text may (`env -S '-i git push'`)
      const splitNext = name === 'env' && (a.endsWith('S') || a === '--split-string')
      const takes =
        split === undefined &&
        ((/^-[a-zA-Z]+$/.test(a) && letters.includes(a[a.length - 1]!.toLowerCase())) || LONG_VALUES.has(a)) &&
        i < words.length &&
        (splitNext || !words[i]!.startsWith('-'))
      // watch joins its words into one script, so a quoted value's first word counts (`watch -c 'git push'`)
      const value = name === 'watch' && i < words.length ? words[i]!.trim().split(/\s+/)[0]! : words[i] ?? ''
      if (takes && !runsCommand(value)) {
        if (splitNext) split = words[i]
        i++
      } else if (takes && i < words.length && SHELLS.has(nameOf(words[i]!))) {
        // a shell name may be the value too (`env -u sh git push`, `timeout -s ksh 5 git push`): that reading is
        // checked here, and the reading as the next command goes on below
        // the wrapper and the words after the shell name: words[i] is put back as the wrapper
        const rest = sliceWords(words, i)
        rest[0] = wrapper
        budget.left -= rest.length
        if (budget.left < 0) throw new Error(TOO_COMPLEX)
        const bad = checkCommand(rest, who, budget, false)
        if (bad) return bad
        valueShell = true
        break
      }
      if (split !== undefined) {
        const parts: string[][] = []
        splitCommands(split, parts, budget)
        // env reads no `;` or `|`: any later command in the text is checked too, the first one's words go in place
        for (const more of parts.slice(1)) {
          const bad = checkCommand(more, who, budget, true)
          if (bad) return bad
        }
        const rest = words.slice(i)
        budget.left -= rest.length + 1
        if (budget.left < 0) throw new Error(TOO_COMPLEX)
        const first = parts[0] ?? []
        const at = [...(BUILT_AT.get(first) ?? []), ...[...(BUILT_AT.get(words) ?? [])].filter(k => k >= i).map(k => k - i + first.length)]
        words = [...first, ...rest]
        if (at.length) BUILT_AT.set(words, new Set(at))
        i = 0
      }
    }
    if (name === 'watch') return checkText(words.slice(i).join(' '), who, budget)
  }
  return gitCall(words, i, who)
}

/** The refused git call when `words[i]` is the command: `git` (also by a path, `\git`, `"git"`) or git-<command>. */
function gitCall(words: string[], i: number, who: GitWho): string | undefined {
  const n = nameOf(words[i]!)
  let sub: string | undefined
  let j = i + 1
  if (n === 'git') {
    // a command word the shell builds (`git $(echo push)`, `git ${A} push`, `git "$(echo reset)"`) can be any
    // command, so it is refused for everyone (T-1138); one among git's options counts too
    const at = BUILT_AT.get(words)
    for (; words[j]?.startsWith('-'); j++) {
      if (at?.has(j)) return BUILT
      // an errand may use any option; a worker `-C <dir>` and `-c <setting>` (bashOutside refuses a -C that names the
      // owner's folder), which take the next word: it is not the command
      const valued = words[j] === '-C' || (who !== 'reader' && words[j] === '-c')
      if (who !== 'errand' && !valued && !GIT_OPTION_OK.has(words[j]!)) return `git ${words[j]!.split('=')[0]}`
      if (valued) {
        if (words[j] === '-c' && /^alias\./i.test(words[j + 1] ?? '')) return 'git -c alias (it can hide a push)'
        j++
        if (at?.has(j)) return BUILT
      }
    }
    if (at?.has(j)) return BUILT
    sub = words[j++]?.toLowerCase()
  } else if (n.startsWith('git-') && GIT_ALL.includes(n.slice(4))) sub = n.slice(4)
  // a word that is no command name (`a.ts`) is not seen, and `git-x` counts only as one of git's own programs
  if (!sub || !/^[a-z][a-z0-9-]*$/.test(sub)) return undefined
  const args = words.slice(j)
  // `git grep -O<program>` runs that program (a hidden `git push`)
  if (sub === 'grep' && args.some(a => /^-[a-zA-Z]*O/.test(a) || longStart(a, 'open-files-in-pager'))) return 'git grep -O'
  if (GIT_READS.has(sub)) return undefined
  // `git stash list` and `git stash show` only read the stash; every other stash command writes it
  if (sub === 'stash' && (args[0] === 'list' || args[0] === 'show')) return undefined
  if ((sub === 'branch' && listsOnly(args, BRANCH_LIST, BRANCH_LIST_MODE)) || (sub === 'tag' && listsOnly(args, TAG_LIST, TAG_LIST_MODE))) return undefined
  if (who === 'errand') return errandBad(sub, args)
  // a reader may run only the reads (T-1062); for everyone else but an errand a name that is not one of git's own
  // (an alias such as `git co`, which can hide a push, or an add-on) is refused too
  if (who === 'reader' || !GIT_ALL.includes(sub)) return `git ${sub}`
  return workerBad(sub, args)
}

/**
 * The first git command in Bash `command` that `who` may not run, as `git <command>` (or the option or setting that
 * refuses it), or undefined. The text is split into commands and words first (splitCommands), so every git call where
 * a command starts counts (also after `&&`, `|`, a wrapper like sudo or env, inside `$(...)` and `sh -c '...'`), and a
 * git inside a quoted word (`grep "git push"`, `git commit -m "make git simpler"`) is none. Refused for everyone: a
 * GIT_ setting, core.hooksPath, a look-up of git's own folder (--git-dir, --git-common-dir...), any git option before
 * the command but GIT_OPTION_OK, and a command too big or nested to read. 'reader' (a scout, a checker, an
 * investigation) may run only GIT_READS (and `git branch` or `git tag` only listing); 'worker' (a change worker, in
 * any folder) anything workerBad allows, with `-C` and `-c` but no GIT_ setting; 'errand' anything errandBad allows. For
 * all but an errand, a name that is not one of git's own (an alias such as `git co`, an add-on) is refused.
 */
export function gitWriteIn(text: unknown, who: GitWho = 'reader'): string | undefined {
  if (typeof text !== 'string') return undefined
  // the shell joins a backslash at a line's end with the next line (`git \` + newline + `push` runs `git push`)
  const joined = winText(joinLines(text), true)
  const flat = joined.replace(/["'\\]/g, '')
  if (who !== 'errand' && /(?<![\w])GIT_\w*=/.test(flat)) return 'a GIT_ setting'
  if (/core\.hookspath/i.test(flat)) return 'core.hooksPath'
  // git's own folder holds every branch as a file (`--output=$(git rev-parse --git-common-dir)/refs/heads/main`)
  if (/--(?:git-common-dir|absolute-git-dir|git-path|git-dir)(?![\w-])/.test(flat)) return "git's own folder"
  try {
    return checkText(joined, who, { left: 20 * joined.length + 100_000 })
  } catch {
    // too much to read (the budget) or nested too deep (the call stack): refused, never let through
    return TOO_COMPLEX
  }
}

/**
 * workerBad as rules that match how a command starts (after `git `): the stash, worktrees, pushes by another name and
 * `git config` whole (a rule can't tell a read from a write); a push to main or master, forced, deleting or mirroring;
 * and a branch, update-ref or symbolic-ref naming main or master.
 */
const WORKER_NODE = [
  'stash:*', 'worktree:*', 'send-pack:*', 'http-push:*', 'receive-pack:*', 'config:*',
  // main or master as a word or refspec side after these commands; a rule can't tell what workerBad allows (`checkout main -- a.ts`, `--source main`, `--detach main`)
  ...['checkout', 'switch', 'branch', 'rebase', 'reset', 'update-ref', 'symbolic-ref', 'cherry-pick', 'revert', 'restore', 'tag', 'push', 'pull', 'fetch'].flatMap(c =>
    ['main', 'master'].flatMap(n => [n, `refs/heads/${n}`, `*:${n}`, `*:refs/heads/${n}`].flatMap(w => [`${c} ${w}`, `${c} ${w} *`, `${c} * ${w}`, `${c} * ${w} *`]))),
  ...['-f*', '--force*', '+*', '--delete*', '-d*', '--mirror*', '--all*', '--prune*'].flatMap(o => [`push ${o}`, `push * ${o}`]),
]

/** Programs often put in front of git; the Node host's rules refuse git after them. */
const GIT_WRAPPERS = ['env', 'sudo', 'command', 'exec', 'xargs', 'nohup', 'time', 'nice', 'caffeinate', 'watch', 'stdbuf', 'noglob', 'nocorrect', 'coproc', 'builtin', 'repeat', '-']

/**
 * The same deny list as Claude Code rules for every `claude -p` agent (the Node host has no symcc hook; a deny rule
 * beats any allow rule). A worker (`worker` true) is denied what workerBad refuses, as far as a rule that matches how a
 * command starts can say it (WORKER_NODE); anyone else every git command but the reads. Every git call that starts with an option (`git -c`...) is denied for
 * everyone; `git -C <folder>` too for a worker, but a reader may use it before a read (each write after it is denied).
 * Git after the usual wrappers, and GIT_ settings at the start stay denied for everyone. Claude Code's rules can't say
 * "every git command but these", so the owner's git aliases (`aliases`, see gitAliases) are denied by name; an add-on
 * program (`git foo` running git-foo) is not seen.
 */
export function gitDeniedRules(worker = false, aliases: readonly string[] = []): string[] {
  const subs = [...(worker ? [] : GIT_WRITES), ...aliases.filter(a => /^[\w-]+$/.test(a) && !GIT_ALL.includes(a))]
  return [
    ...[...subs.map(c => `${c}:*`), ...(worker ? WORKER_NODE : [])].map(r => `Bash(git ${r})`),
    // a worker: every option before the command; a reader may use `-C <folder>` before a read (each write after it is denied)
    ...(worker ? ['Bash(git -*)', 'Bash(git -C:*)'] : ['Bash(git --*)', ...[...'abcdefghijklmnopqrstuvwxyzABDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => `Bash(git -${l}*)`), ...subs.flatMap(c => [`Bash(git -C * ${c} *)`, `Bash(git -C * ${c})`])]),
    // a redirect before the command (`git 2>/dev/null push`, `git >out push`)
    ...['>', '<', '&', ...'0123456789'].map(c => `Bash(git ${c}*)`),
    ...['-c', '--git-dir', '--work-tree', '--exec-path', '--config-env'].map(o => `Bash(git ${o}:*)`),
    // (a reader may put `-C <folder>` before them, so they also come with it, and a second -C)
    ...(worker ? [] : ['-C', '-c', '--git-dir', '--work-tree', '--exec-path', '--config-env'].map(o => `Bash(git -C * ${o}*)`)),
    // also with the wrapper's options in between (`watch -n1 git push`)
    ...GIT_WRAPPERS.flatMap(w => [`Bash(${w} git:*)`, `Bash(${w} * git *)`]),
    'Bash(GIT_*)',
    // (a reader may put `-C <folder>` before them, so they also come with it)
    ...(worker ? [''] : ['', '-C * ']).flatMap(p => [`Bash(git ${p}rev-parse *--git-*)`, `Bash(git ${p}rev-parse *--absolute-git-dir*)`]),
    // `git grep -O<program>` runs that program; `find -exec git ...` runs git
    ...(worker ? [''] : ['', '-C * ']).flatMap(p => [`Bash(git ${p}grep *-O*)`, `Bash(git ${p}grep *--op*)`]),
    'Bash(find * -exec* git *)', 'Bash(find * -ok* git *)',
  ]
}

/** The alias names in `git config --get-regexp ^alias\.` output `out` (lines like `alias.co checkout`). */
export const gitAliases = (out: string): string[] =>
  out.split('\n').map(l => /^alias\.([^\s]+)/i.exec(l.trim())?.[1]?.toLowerCase()).filter((a): a is string => !!a)

/** What every git refusal adds: how the text is read. */
const PLAIN_TEXT = 'Every git call where a command starts counts (also after &&, ;, |, $( and in sh -c "...").'

/** The reason a checker reads when its Bash command runs git command `what` (from gitWriteIn), which may change something. */
export const gitWriteText = (what: string) =>
  `Refused: ${what} may change the repository, and the checker may only read with git (diff, log, show, status, blame, grep, rev-parse, ls-files, branch --list, tag --list), without git options before the command (only -C <folder> is fine) or GIT_* settings. Check the work without changing any branch, commit, tag or the stash. ${PLAIN_TEXT} Any other git command (an alias too) is refused.`

/**
 * The reason a worker reads when its Bash command runs git command `what` (from gitWriteIn) that
 * changes more than its own branch: branches, the stash and the config are shared with the owner's folder (T-1501).
 */
export const workerGitWriteText = (what: string) =>
  `Refused: ${what} may change more than your own branch. Your folder is a git worktree: it shares branches, the stash and the config with the owner's folder. Use git freely, but never push to main or master or force a push, never move main or master (any git merge into your own branch is fine), and don't change git config, the stash, worktrees or hooks; git options before the command are only -C and -c, and GIT_* settings and aliases are refused. An errand's worker may use git freely and anywhere except: it never pushes to main or master, never forces a push and never moves main or master. ${PLAIN_TEXT}`

/** T-1479: whether `what` (from gitWriteIn) says the guard could not read the command; such a command can't be allowed by the owner. */
export const gitUnreadable = (what: string): boolean => what === TOO_COMPLEX || what === BUILT

/**
 * T-1490: whether command text `command` has a `$` or a backquote (a variable, $(...) or `...`): the same text may run
 * another command later (`git push origin $(cat b)` once b says main), so the owner can't allow it.
 */
export const gitTextExpands = (command: string): boolean => /[$`]/.test(command)

/** T-1479: what a worker reads when its git command was refused and sent to the owner to allow. */
export const gitAskedText = (what: string): string =>
  `${workerGitWriteText(what)} The owner can allow this exact command: it was sent to them as a request. Stop now and hand back (say in your report that you wait for it); a new try can run it once they allow it. Don't run another command to get around it.`

/** T-1479: what a worker reads when its git command was refused and can't be sent to the owner: the guard can't read it, or the text has a `$` or a backquote (gitTextExpands). */
export const gitUnreadableText = (what: string): string =>
  `Refused: ${what}. The guard can't read this command, or its text may change when it runs, so the owner can't allow it. Write the git command plainly (one command, no $, backquotes or very long scripts) and try again.`

/** T-1490: what a worker's ask_owner call is answered while the try's git request (gitAskedText) waits for the owner: nothing is sent. */
export const GIT_PENDING_TEXT =
  "Refused: this question was not sent, because your refused git command is already with the owner as a request, and the task waits on that first. Stop now and hand back: say in your report that you wait for the git request, and put this question there too; a new try can ask it once the owner answers."

/**
 * The reason a scout reads when its Bash command runs git command `what` (from gitWriteIn), which may change
 * something: a scout runs in the owner's own folder, so a git write there changes the owner's branch, files or stash.
 */
export const scoutGitWriteText = (what: string) =>
  `Refused: ${what} may change the repository, and a scout may only read with git (diff, log, show, status, blame, grep, rev-parse, ls-files, branch --list, tag --list). You run in the owner's own folder: don't commit, push, merge, reset, switch branches, stash or move any branch or tag. Report what you find instead. ${PLAIN_TEXT} Any other git command (an alias too) is refused.`
