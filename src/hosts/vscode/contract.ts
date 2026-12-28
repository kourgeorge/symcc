// The contract between serve (editor/serve.mjs, built from ./main.ts) and an editor extension that runs it. It is all
// the extension may rely on: the command line, the lines on stdin and stdout, and the few webview messages the
// extension handles itself. What else passes between the board's webview and serve goes through the extension unread
// (./protocol.ts, internal: serve and the webview ship together).
//
// A change an extension speaking the old PROTOCOL couldn't follow raises PROTOCOL. src/tests/editor-contract.sh (run by
// scripts/typecheck.sh) fails when this file changes while contract.sha256 still holds the old hash: reconsider the
// number, then record the new hash.
//
// Files, in the symcc folder: editor/serve.mjs; editor/serve.json, {"protocol": PROTOCOL}; and the webview's
// editor/webview/webview.js, webview.css and codicons/codicon.css (with the font beside it). The version is
// .claude-plugin/plugin.json's. The extension writes the page: those three linked in, a <body data-surface="panel|side">
// holding <div id="root">, and acquireVsCodeApi for the messages.
//
// Command line: node serve.mjs --root <project> [--agents <name>] [--worker-agents <name>] [--lead-model <id>] [--worker-model <id>]
//               [--state-dir <folder>] [--plugin-root <symcc>] [--sandbox on] [--sandbox-writable <folders>]
//               [--tool-list off] [--check-calls off] [--undo-check off] [--models stdin]
//   --agents         whose agents run the lead (and workers when --worker-agents is absent; "cursor" when absent); serve lists the choices (AgentChoice)
//   --worker-agents  whose agents run workers, checkers and scouts whose role or scout file names none (same as --agents when absent)
//   --state-dir   where serve keeps the window's chat and the lead's settings (the editor's storage for the workspace)
//   --sandbox     "on": each worker's shell commands run in a sandbox where they can write only in its own folder and
//                 /tmp, for Cursor's agents on Linux (bubblewrap) and macOS; where there is none, serve says why in a
//                 notice, and its ready line says which it is ("off" when absent)
//   --sandbox-writable  more folders those commands may write: full paths joined by ":" (";" on Windows), ~ for home
//   --tool-list   "off": Cursor's agents get all of the SDK's tools but the few symcc never gives (as 0.6.8 and earlier did),
//                 not symcc's short list ("on" when absent)
//   --check-calls "off": an agent's shell commands and file writes run without symcc's check before them; the checks
//                 when a worker hands back and before a merge stay ("on" when absent)
//   --undo-check  "off": a worker that changed files outside its task's files hands back as it is, without a turn to
//                 undo them; the merge then refuses its try ("on" when absent)
//   --models      "stdin": the extension's first line on stdin is a models line (ExtensionLine "models": the owner's
//                 own providers, their keys and the Cursor API key); serve waits for it a few seconds before it
//                 starts an agent. Keys travel only that way, never on the command line or in the environment.
// Environment:  HTTPS_PROXY, HTTP_PROXY, NO_PROXY (and lower case): the proxy serve's network calls go through.
//               CURSOR_RIPGREP_PATH: the editor's ripgrep, for the Cursor agents' search tool.
//               COPILOT_CLI_PATH: the GitHub Copilot CLI to run Copilot's agents with (else copilot on the PATH).
//               SYMCC_CACHE: where serve keeps the Cursor SDK it fetches on first use (else the system's cache folder);
//               SYMCC_NPM_REGISTRY: an npm mirror to fetch it from.
//               SYMCC_DEBUG: debug lines on stderr. stderr is the log; stdout carries only JSON lines.
//               SYMCC_EDITOR_WEB_BIND: "1": the extension does the web-bind action (T-1988); without it serve answers
//               /symcc-web bind with "update the symcc extension". serve drops it from its environment, so no
//               process serve starts (a web board's own serve) inherits it.

/** The number of this contract. */
export const PROTOCOL = 1

/** The board's two surfaces: the panel (an editor tab) and the sidebar in the activity bar. */
export type Surface = 'panel' | 'side'

/** A page of the board panel. */
export type BoardPage = 'now' | 'board' | 'trees' | 'scouts' | 'memory' | 'settings' | 'guide'

/**
 * serve's first line on stdout: which symcc it is and which contract it speaks. `sandbox` is there only when serve was
 * started with --sandbox on: whether the workers' shell commands run in the sandbox (false: they can't here, and a
 * notice says why). A symcc from before the sandbox takes no notice of --sandbox and sends no `sandbox`: an extension
 * that asked for it then tells the owner. `safety` says what became of --tool-list, --check-calls and --undo-check
 * (true: on); a symcc from before them sends none and keeps all three on, which an extension that turned one off tells
 * the owner. `models` true: serve takes models lines; a symcc from before them sends none and runs only the agents'
 * own models, which an extension with providers or a Cursor API key set tells the owner. `notes` true (T-2023): serve
 * takes note lines; to a symcc from before them the extension says it in a notice instead.
 */
export type ReadyEvent = { event: 'ready'; version: string; protocol: number; sandbox?: boolean; safety?: { toolList: boolean; checkCalls: boolean; undoCheck: boolean }; models?: boolean; notes?: boolean }

/** What serve asks the editor to do. */
export type EditorAction =
  /** open a file beside the board, at `line` (from 1); a folder shows in the file explorer */
  | { do: 'open-file'; path: string; line?: number; folder?: boolean }
  /** show text in a read-only tab named `name`: a diff, or an agent's session */
  | { do: 'show-text'; name: string; language: 'diff' | 'markdown'; content: string }
  /** compare `file` in worktree `dir` with its base (the extension asks for it with worktree-base); only the base when the file is gone */
  | { do: 'diff'; dir: string; file: string; title: string; gone?: boolean }
  /**
   * T-1953: a done task's merged files in the editor's own diff, `before` (main before the merge) against `after` (the
   * merged commit) of repository `repo`, each side read with git-show: one file in the side-by-side diff, `all` of them
   * in the multi-file diff
   */
  | { do: 'diff-ref'; repo: string; before: string; after: string; title: string; files: DiffRefFile[]; all?: boolean }
  /** a terminal named `name` in folder `cwd` */
  | { do: 'terminal'; cwd: string; name: string }
  /** a folder in a new window */
  | { do: 'open-folder'; path: string }
  /** a file or folder in the system's file manager */
  | { do: 'reveal'; path: string }
  | { do: 'copy'; text: string }
  /** a notice; with `board` it says something needs the owner: shown only while no board is in view and symcc.notify is on, with a button that opens the board */
  | { do: 'notify'; text: string; level?: 'info' | 'warning'; board?: { page?: BoardPage; task?: string } }
  /** a few seconds in the status bar */
  | { do: 'toast'; text: string }
  /** the status bar item (`text` may hold $(icon) names, `tooltip` is Markdown) and the sidebar's badge (`needs`, none at 0) */
  | { do: 'status'; text: string; tooltip: string; tone?: 'warning'; needs: number }
  /** show the board panel at `page` (`quiet`: without taking the focus) */
  | { do: 'open-board'; page?: BoardPage; task?: string; quiet?: boolean }
  /** a modal question with one button besides Cancel; the extension answers {"op":"confirmed","id":…,"ok":…} */
  | { do: 'confirm'; id: number; text: string; detail?: string; button: string }
  /**
   * T-1988: serve the web board on this serve, the same chat (the extension's "symcc: Open this chat on the web"), for
   * /symcc-web bind; sent only to an extension that set SYMCC_EDITOR_WEB_BIND
   */
  | { do: 'web-bind' }
  /** change one of symcc's settings (symcc.proxy, symcc.agents): serve restarts with it */
  | { do: 'setting'; key: 'proxy' | 'agents'; value: string }

/** T-1953: a file of a diff-ref, by its path after (`old`: before, when renamed); an added file has no left side, a deleted one no right side. */
export type DiffRefFile = { path: string; old?: string; status: 'added' | 'deleted' | 'modified' | 'renamed' }

/** A line serve writes on stdout. */
export type ServeLine =
  | ReadyEvent
  /** a message for the board's webview: only to `surface`, else to both */
  | { event: 'webview'; message: unknown; surface?: Surface }
  | { event: 'editor'; action: EditorAction }
  /** the answer to a request with an id */
  | { id: number; ok: true; text: string; ref?: string }
  | { id: number; ok: false; error: string }

/** A line the extension writes on serve's stdin. */
export type ExtensionLine =
  /**
   * a message from the board's webview `surface`, passed on unread. `web` (T-1999): it came from a web board's browser
   * tab (src/hosts/web/web-front.ts), which opens pages itself, maybe on another device: a page a command writes is
   * not opened on serve's machine.
   */
  | { op: 'webview'; surface: Surface; message: unknown; web?: true }
  /** the owner's answer to a confirm */
  | { op: 'confirmed'; id: number; ok: boolean }
  /** the owner's message to the lead from an editor command */
  | { op: 'say'; text: string }
  /**
   * T-2023: a note of the extension's in the chat (Markdown `text`), such as the web board's links: then each of `links`
   * on its own line with a Copy button and the first with Open, and `after` (Markdown) under them; only to a serve
   * whose ready line had notes
   */
  | { op: 'note'; text: string; links?: string[]; after?: string }
  /** file `file` as it was where worktree `path` is compared from (a diff's left side); answers text and ref */
  | { id: number; op: 'worktree-base'; path: string; file: string }
  /** T-1953: file `file` at commit `ref` of repository `path` (a diff-ref's side); answers its text, '' when the commit has no such file */
  | { id: number; op: 'git-show'; path: string; ref: string; file: string }
  /** a slash command of symcc's (without the slash, e.g. symcc-init); answers its text */
  | { id: number; op: 'command'; name: string; args?: string }
  /**
   * the owner's own providers and the keys: first when serve was started with --models stdin, then again whenever one
   * changes; agents started after it use it, the running ones keep theirs. A symcc from before answers it with an error.
   */
  | ({ op: 'models' } & ModelsConfig)
  | { op: 'stop' }

/** The API a provider of the owner's own speaks, as the GitHub Copilot runtime names it ("openai": any OpenAI-compatible server). */
export type ProviderType = 'openai' | 'azure' | 'anthropic' | 'google'

/** One model of a provider. `id`: the name the endpoint knows it by (on Azure, its deployment's). */
export type ProviderModel = {
  id: string
  /** the name the menus show (`id` when none) */
  name?: string
  /** its context window and the most tokens of one answer, for a model the runtime doesn't know by `id` */
  contextTokens?: number
  outputTokens?: number
  /** whether it takes pictures; every model must call tools, as symcc's agents work through them */
  vision?: boolean
  /** the reasoning efforts it takes (low, medium, high, ...); none: it has no such choice */
  efforts?: string[]
}

/**
 * A model provider of the owner's own (symcc.providers, a machine setting): an endpoint and its models, picked as
 * "<id>/<model id>". Its key is not here: the extension keeps it in the editor's secret storage.
 */
export type Provider = {
  /** a short name that never changes: 1 to 40 lower-case letters, digits and - */
  id: string
  name: string
  type: ProviderType
  /** the endpoint, up to its version ("https://host/v1"; on Azure the resource, "https://name.openai.azure.com") */
  baseUrl: string
  /** the OpenAI API it speaks: chat completions (most servers; the default) or responses (OpenAI's newest models) */
  wireApi?: 'completions' | 'responses'
  /** Azure's api-version for the deployment route; none: Azure's v1 route */
  azureApiVersion?: string
  /** more HTTP headers on each request, as the endpoint needs; never a key */
  headers?: Record<string, string>
  models: ProviderModel[]
  /** kept, but its models aren't listed and no agent runs on them */
  off?: boolean
}

/** A models line's content: the providers, their keys by provider id, and the Cursor API key when the owner keeps one in the editor. */
export type ModelsConfig = { providers: Provider[]; keys: Record<string, string>; cursorKey?: string }

/** Where serve is, as the extension tells the webview (it can't tell before serve is up). */
export type EngineState = { state: 'starting' | 'ready' | 'stopped' | 'failed'; text?: string }

/**
 * The extension's own settings (symcc.<key> in the editor's settings), as it tells the webview, whose Settings page
 * shows and changes them. The paths, the source and the safety.* ones are machine settings, so a project's settings
 * can't change them; agents, the models, the proxy, the paths, the source and the safety.* ones restart serve when
 * they change.
 */
export type EditorSettings = {
  agents: string
  /** whose agents run workers, checkers and scouts whose role or scout file names none ('' inherits `agents`); an extension from before sends none */
  workerAgents?: string
  leadModel: string
  workerModel: string
  proxy: string
  pluginPath: string
  /** the harness whose symcc runs while pluginPath is empty ('auto': the newest that fits from any); an extension from before sends none */
  source?: 'auto' | 'claude-code' | 'copilot-cli' | 'opencode'
  nodePath: string
  notify: boolean
  'safety.toolList': boolean
  'safety.checkCalls': boolean
  'safety.undoCheck': boolean
  'safety.sandbox': boolean
  'safety.sandboxWritable': string[]
}
export type EditorSettingKey = keyof EditorSettings

/** The webview messages the extension handles itself (ready also goes on to serve, which answers with what to show). */
export type WebviewToExtension =
  | { type: 'ready' }
  | { type: 'restart' }
  | { type: 'log' }
  | { type: 'open-board'; page?: BoardPage; task?: string }
  /** write symcc.<key> in the owner's own settings (one serve runs with restarts it); an extension from before ignores it */
  | { type: 'editor-setting'; key: EditorSettingKey; value: string | boolean | string[] }
  /** ask the owner for a folder: the extension answers with a reply whose text is its full path ('' when cancelled) */
  | { type: 'pick-folder'; id: number; title: string }
  /**
   * T-2103, the web board only: a new token for the board's link (the port kept); every tab on the old one is closed.
   * The reply's text is the asking tab's new link. The editor's own panel never sends it.
   */
  | { type: 'new-link'; id: number }
  /** open the editor's own Settings at symcc.<key> (at all of symcc's without a key) */
  | { type: 'open-settings'; key?: EditorSettingKey }
  /** ask the owner which symcc to use, in the editor's own picker; an extension from before ignores it */
  | { type: 'choose-symcc' }
  /** update the symcc in use, in the editor's terminal; serve restarts from the updated copy once that worked */
  | { type: 'update-symcc' }
  /** write symcc.providers (the extension keeps only what is well formed); an extension from before ignores it */
  | { type: 'providers-set'; providers: Provider[] }
  /**
   * ask the owner for the key of provider `provider` ("cursor": the Cursor API key) in the editor's own masked input,
   * and keep it in the editor's secret storage; `forget`: drop it instead. The key never comes back to the webview.
   */
  | { type: 'api-key'; provider: string; forget?: boolean }

/**
 * What the extension sends the webview itself: where serve is, the page to show after the panel opened (`go`; on the
 * Settings page, its `task` names the section to open at, such as "models"), the answer to a
 * pick-folder, and `editor`: its version, its settings, the workspace's folders (the first is the board's) and the
 * symcc it runs (its version, where it came from: a harness or symcc.pluginPath, and its folder), after the webview's
 * ready and whenever one changes. An extension from before sends no `editor`: the Settings page then shows no way to
 * change the extension's settings; one from before `symcc` sends none, nor does one that runs no symcc. `models`: the
 * owner's own providers as symcc.providers holds them (well formed only), which of them have a key kept (never the key
 * itself), whether a Cursor API key is kept, and why some of symcc.providers was left out; an extension from before
 * sends none, and the Settings page then shows no way to add a provider.
 */
export type ExtensionToWebview =
  | { type: 'engine'; engine: EngineState }
  | { type: 'go'; page: BoardPage; task?: string }
  | { type: 'reply'; id: number; ok: boolean; text: string }
  | {
      type: 'editor'
      version: string
      settings: EditorSettings
      folders: string[]
      symcc?: { version: string; from: string; root: string }
      models?: { providers: Provider[]; keys: Record<string, boolean>; cursorKey: boolean; problems: string[] }
    }
