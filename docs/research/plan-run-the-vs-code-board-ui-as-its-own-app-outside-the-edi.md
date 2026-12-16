# Plan: run the VS Code board UI as its own app, outside the editor

Kept from task T-1736.

## Question

Can the board that the VS Code and Cursor extension shows run as its own app, with no editor? What does the extension do for the board today, what would replace each part, where does the lead chat run, and which way of building it (a local web server, a desktop wrapper, or something else) is best?

## Answer

### Short answer

Yes. The board can run on its own in a normal browser tab, and it was seen working. A 90-line throwaway server ran the real `editor/serve.mjs` against a fresh project, served the built `editor/webview/webview.js` unchanged, and swapped the VS Code link for a stand-in in the page. The real Now page came up in headless Chrome: tabs, header, Needs you / Running / Paused / Up next / Dependencies, the lead chat and the input box. "Set up symcc here" (`symcc-init`) worked from the browser.

Recommendation: build option (a), a small local web server that opens the board in a browser tab. Leave a desktop wrapper for later, if ever.

### What exists today

- **The UI's only link to VS Code is `src/hosts/vscode/extension/webview/bridge.ts`**, `window.acquireVsCodeApi?.()`. It uses `postMessage` plus `getState`/`setState`, which only save the draft and the selected task (`webview/state.ts`). Messages come back in through `window.addEventListener('message')`. The browser preview already relies on this: `extension/preview/main.tsx` just loads `./fake` and then `../webview/main`.
- **Colours come from VS Code.** The page needs the `--vscode-*` theme values and a `vscode-dark`/`vscode-light` class on `<body>`. `extension/preview/index.html` already copies VS Code's Dark Modern and Light Modern values, and that block can be reused as is.
- **serve already works without an editor.** `editor/serve.mjs` (built from `src/hosts/vscode/main.ts`) talks in JSON lines on stdin and stdout, as described in `src/hosts/vscode/contract.ts`. In the test run it printed `{"event":"ready","version":"0.7.12","protocol":1,…}`, took `{op:'webview', surface:'panel', message}` lines, and sent back webview messages and `editor` actions.
- **How the extension talks to serve.** `extension/src/engine.ts` starts serve and restarts it if it crashes (at most 3 times). A standalone server can reuse most of it; only `ELECTRON_RUN_AS_NODE` and `process.execPath` assume the editor's own Node.
- **`src/hosts/vscode/daemon.ts`** runs the lead and the engine with no editor. It is text only (no board) and is not in the editor build.

### 1. What the extension does for the board, and what replaces it

From `extension/src/extension.ts` (`fromWebview` and `editor()`) and `contract.ts`.

**Messages from the board that the extension handles itself:**

| Message | What it does in VS Code | Standalone replacement |
|---|---|---|
| `ready` | sends engine state, `editor` info and the `go` page | the server sends `{type:'engine'}` and an `editor` message it builds itself (version, settings, `folders: [root]`) |
| `restart` | restarts serve | the server restarts its child process |
| `log` | shows the Output channel | a `/log` page, or a log file |
| `open-board` | opens or reveals the panel | change pages in the same tab (send `{type:'go'}` back) |
| `editor-setting` | writes `symcc.*` VS Code settings | a settings file (for example `~/.config/symcc/app.json`); restart serve when one changes, as the extension does |
| `open-settings` | opens VS Code's Settings | drop it, or show the settings file path |
| `pick-folder` | native folder dialog | browser: a text field (serve already answers `NO_FOLDER_PICKER` itself, in `board.ts`); desktop: a native dialog |
| `choose-symcc` / `update-symcc` | quick pick of installed copies, update run in a terminal | first version: drop it (the app runs from its own copy). Later: reuse `find.ts`/`update.ts`, which are mostly plain Node |
| `providers-set` | writes `symcc.providers` | the same settings file, then send serve a `models` line |
| `api-key` | masked input box plus VS Code secret storage | macOS Keychain (`security add-generic-password`) or a file only you can read (mode 600); ask in a password field on the page. The key must never go back to the page (the contract already promises this) |
| `session`, `open-file`, `models-for`, `worktrees`, `lead-set`… | passed on to serve (`board.ts`) | passed on as is; serve then sends the editor actions below |

**Editor actions that serve asks for** (`EditorAction` in `contract.ts`):

| Action | Replacement |
|---|---|
| `open-file` (a file at a line, or a folder) | open it in your editor (`code -g path:line`, or `open`); for a folder, `open` in Finder |
| `show-text` (a diff, an agent's session as markdown) | a read-only panel or tab in the page; the text is already in the message |
| `diff` (worktree file against its base) | one new server endpoint that calls serve's `worktree-base` (the op already exists), plus a simple diff view in the page. Quickest first version: `show-text` of the whole worktree diff, which `board.ts` already makes |
| `terminal` | open Terminal.app at that folder (`open -a Terminal <dir>`), or drop it |
| `open-folder` / `reveal` | `code <dir>` / `open -R <path>` |
| `copy` | `navigator.clipboard` in the page |
| `notify`, `toast` | a toast in the page; a system notification (Web Notifications) for "needs you" while the tab is hidden |
| `status` (status bar text and badge count) | the tab title or a favicon badge (for example "(2) symcc") |
| `confirm` (remove a worktree, start anyway, delete a note…) | a dialog in the page that answers `{op:'confirmed', id, ok}`. **This one is required**, or those buttons hang |
| `setting` (proxy, agents) | write the settings file, restart serve |

**Smaller differences:**

- The sidebar view (`data-surface="side"`) can be dropped. The panel is the whole app.
- VS Code puts the proxy and `CURSOR_RIPGREP_PATH` into serve's environment. Standalone, use the shell's `HTTPS_PROXY`; ripgrep comes from the PATH or is dropped.
- The VS Code page blocks any outside content (`boardHtml` in `extension.ts`). The local server should send the same kind of content-security rules.

### 2. Where the lead chat runs, and what you need installed

The lead runs **inside serve**, as it does in VS Code (`openCursorSession` and `leadChat`, in `src/hosts/vscode/session.ts` and `lead.ts`), on one of:

- the **Cursor SDK**. serve downloads it on first use into `SYMCC_CACHE`. You sign in through Cursor's own sign-in or a Cursor API key (passed on the `models` line);
- **GitHub Copilot** (`--agents copilot`). It needs the `copilot` command and `copilot login`.

The daemon's `--agents direct` lead (any OpenAI-compatible provider, key from `SYMCC_KEY_<ID>`) exists only in `daemon.ts`. serve (`AGENT_CHOICES` in `main.ts`) offers only cursor and copilot, so a web app on serve gets the same choices the VS Code board has today. Your own providers (bring your own key) also work through the `models` line, so the server only has to store the providers and keys and send them to serve.

**What you need installed:** Node 22 or newer, a symcc copy (the plugin folder with `editor/` in it), and a Cursor sign-in or `copilot login`. VS Code itself is not needed.

### 3. Options

| | (a) Local web server + browser tab | (b) Desktop wrapper (Electron / Tauri) | (c) Other |
|---|---|---|---|
| What it is | a Node script (for example `symcc app --root <project>`) that runs serve, serves `editor/webview/`, and links the two with an event stream (SSE) plus POST, or a WebSocket; opens `http://127.0.0.1:<port>` | the same, inside a native window | (c1) Cursor's "Simple Browser" (still an editor); (c2) a PWA "install" of (a), for its own window and dock icon |
| Reused as is | the webview bundle, `serve.mjs`, `contract.ts`, `protocol.ts`, the preview's theme CSS; most of `engine.ts` | the same, plus native folder dialogs, Keychain and notifications | (c2): all of (a) |
| New code | about 300–600 lines of server and bridge, plus page parts for confirm, show-text and toasts (a guess) | (a) plus packaging, code signing and auto update. Electron: about 150 MB, but runs serve as a child process like the extension. Tauri: small, but serve still needs Node, so it ships a Node sidecar | (c2): a manifest file and an icon |
| Effort | small | medium to large | tiny on top of (a) |
| Risk | **a local port that can start agents.** Listen on 127.0.0.1 only, require a random token in the URL, check the Origin header. Two tabs at once are fine: serve already sends to every surface | packaging and signing on macOS; it also inherits (a)'s design | none beyond (a) |

Recommended: **(a) now, and (c2) later for an app-like window.** Each piece of (a) is something Electron would need anyway, so (b) can wrap (a) later without throwing anything away.

### 4. Task split

1. **T1: the smallest first step that shows the real board.** A new `src/hosts/web/serve-web.mjs` (or `.ts`) plus `src/hosts/web/page.html` with a stand-in `acquireVsCodeApi` (SSE in, POST out), reusing the theme CSS from `extension/preview/index.html`. It starts serve with `--root`, sends the `editor` message on `ready`, listens on 127.0.0.1 only and requires a token in the URL. It answers `confirm` with a plain `window.confirm`, `show-text` with a new tab of plain text, and `open-file` with `code -g`. A test starts it against a temporary git project and checks that `/` loads and a webview `ready` gets a `view` back. Waits on nothing.
2. **T2: key and settings store.** `src/hosts/web/settings.ts`: a settings file, keys in Keychain or a mode-600 file, `editor-setting`, `providers-set`, `api-key` and the `models` line. Waits on T1.
3. **T3: page dialogs** for `confirm`, `show-text`, `diff`, toasts and the folder text field. Probably a small `webview/host-ui.tsx` that only shows when the page is not inside VS Code, so the extension doesn't change. Waits on T1.
4. **T4: notices and status.** A tab title badge and system notifications for "needs you". Waits on T3.
5. **T5: one command and docs.** For example `symcc-app` (opens the browser), and a line in the "Engine and clients" section of [docs/architecture.md](../architecture.md). Waits on T1–T3.
6. **T6 (later): optional PWA or Electron wrapper.** Waits on T5.

Only T3 touches the webview, and only by adding things. `contract.ts` and `protocol.ts` stay as they are, so `contract.sha256` doesn't change.

### Next step

Queue T1 as a change task: the probe turned into a real, token-protected local server with one test. It gives you the board in a browser tab on a real project.

## How it was found

- **Read:** `bridge.ts`, `state.ts`, `contract.ts`, `protocol.ts`, `extension/src/extension.ts`, `engine.ts`, `main.ts`, `daemon.ts`, `board.ts` (its message handling and editor actions), `preview/index.html`, `preview/fake.ts`, `extension/build.mjs`, and the earlier notes [Design: standalone symcc](standalone-app.md) and [Plan: standalone symcc with its own long-running lead](plan-standalone-symcc-with-its-own-long-running-lead-from-th.md).
- **Ran:** a throwaway server in `/tmp` against a fresh git project, then headless Chrome screenshots. The first showed "Set up symcc in project"; the second, after `symcc-init` from the page, showed the full Now page. The Cursor SDK download was blocked on purpose, so the board showed "symcc couldn't get the Cursor SDK…" as a notice and no model quota was spent. No project files were changed.
- **Not checked:**
  - a real lead turn (no SDK, so no quota spent);
  - Copilot sign-in;
  - real tasks: two `symcc-add` commands sent as raw `command` messages added none ("No tasks yet"), and why wasn't looked into;
  - the diff, terminal and confirm paths from the browser;
  - the light theme;
  - the line counts and effort figures for (a) and (b), which are guesses;
  - the committed `editor/` bundle was v0.7.12 and may be older than the source, which is normal before a release.
