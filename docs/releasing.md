# Releasing

For people who release symcc. symcc has two things to release, on two tracks:

| What | Where it lives | How people get it | How you release it |
|---|---|---|---|
| The plugin | the whole repository | Claude Code, Copilot CLI or OpenCode installs it | bump its version, merge to `main` |
| The extension (`kourgeorge.symcc`) | `src/hosts/vscode/extension/` | the VS Code Marketplace or Open VSX, or the VSIX on its GitHub release | bump its version, merge, then **Run workflow** in Actions |

The plugin is the product. The extension is only a client: it finds the plugin a harness installed, runs that copy's
`editor/serve.mjs`, and shows that copy's `editor/webview/`. So most changes need only a plugin release, and the
extension is released rarely. See [The editor extension](architecture.md#the-editor-extension).

![Two things to release: the plugin for most changes, through the harnesses' updates; the extension rarely, through the stores; when the protocol number is raised, the extension first](editor-releases.svg)

## I changed X, so I release Y

| I changed | Release |
|---|---|
| The engine (`src/engine/core/`, `src/engine/app/`, `src/engine/process/`, `src/prompts/`, `src/kinds/`, `src/roles/`) | The plugin. Run `sh scripts/build-editor.sh` and `sh scripts/build-copilot.sh` first, since both bundle the engine. |
| Claude Code's or OpenCode's parts (`src/hosts/claude/`, `hooks/register.tsx`, `src/hosts/opencode/`, `opencode/`) | The plugin. |
| The Copilot CLI host (`src/hosts/copilot/`) | The plugin, after `sh scripts/build-copilot.sh`. Also `sh scripts/build-editor.sh`: serve uses its edit guard. |
| serve or the board in the editor (`src/hosts/vscode/*.ts`) | The plugin, after `sh scripts/build-editor.sh`. Not the extension. |
| The web board's server (`src/hosts/web/`) | The plugin, after `sh scripts/build-editor.sh`: it also builds `editor/serve-web.mjs`, which `/symcc-web` runs with Node, and `editor/claude-bind.mjs`, which `/symcc-web bind` runs in Claude Code. |
| The board's webview (`src/hosts/vscode/extension/webview/`) | The plugin, after `sh scripts/build-editor.sh`. It is built into `editor/webview/`, not into the extension. |
| The extension's own code (`src/hosts/vscode/extension/src/`, its `package.json`, `media/`, `README.md`) | The extension. |
| The contract (`src/hosts/vscode/contract.ts`) | See [The protocol number](#the-protocol-number). |

`sh scripts/build-editor.sh --check` and `sh scripts/build-copilot.sh --check` say whether the committed builds are up
to date. `sh scripts/typecheck.sh` prints the first as a note.

## Releasing the plugin

1. Run `sh scripts/build-editor.sh --check` and `sh scripts/build-copilot.sh --check`. If one says "out of date", run
   it without `--check` and commit what it wrote.
2. If the release changes the data shape (new or renamed fields in `board.json` and the like), raise `DATA_VERSION`
   in `src/engine/core/board-file.ts` and add the matching step to `src/engine/core/old-data.ts`. An older symcc then sees the
   higher `data_version` in the file and refuses to write over it.
3. The owner refreshes the website's numbers: run `bun scripts/site-stats.ts` in your own project folder (it reads
   the board in `.symcc/`, which a worker can't see) and commit `website/data/symcc-stats.json`.
4. Bump the version in `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`, and add an entry to
   `CHANGELOG.md`.
5. Merge to `main`. People update with their harness:
   - Claude Code: `claude plugin marketplace update symcc && claude plugin update symcc@symcc`
   - Copilot CLI: `copilot plugin marketplace update symcc`, then `copilot plugin update symcc@symcc`
   - OpenCode: `opencode plugin update`, or `git pull` in the clone they linked
6. In the editor, **symcc: Restart symcc** picks up the new copy.

## Releasing the extension

The extension's version is always symcc's version (`.claude-plugin/plugin.json`), so the tag is
`vscode-v<symcc version>`, for example `vscode-v0.6.8`. A test fails when the two differ.

1. In the release commit, bump `version` in `src/hosts/vscode/extension/package.json` together with the plugin's, run
   `npm install --package-lock-only` there, and rename or add the matching `## <version>` section in
   `src/hosts/vscode/extension/CHANGELOG.md`.
2. Try it: `npm run package` in `src/hosts/vscode/extension` writes `symcc-<version>.vsix`. Install it with
   `code --install-extension symcc-<version>.vsix` (or `cursor --install-extension`).
3. Merge to `main`.
4. In `kourgeorge/symcc`, Actions, release-extension, **Run workflow**: keep the branch `main` and **publish** ticked,
   and run it.
5. `.github/workflows/release-extension.yml` checks that the extension's version is symcc's, that the CHANGELOG has its
   section, and that no other commit has the tag `vscode-v<version>` yet (if one has, it stops: "bump the version
   first"). It type-checks, runs the lookup tests, packages one VSIX for all platforms and keeps it as the run's
   artifact. Then it tags the commit `vscode-v<version>`, makes a GitHub release for that tag with the VSIX attached
   and the CHANGELOG's section as its notes, and publishes the VSIX to the VS Code Marketplace and to Open VSX. vsce
   and ovsx are pinned in the workflow. Open VSX is optional: when the secret `OVSX_PAT` is not set, that step is
   skipped (with a notice in the run) and only the VS Code Marketplace gets the release. Cursor users then have no
   store to install from.
6. Check both pages a few minutes later:
   [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=kourgeorge.symcc) and
   [Open VSX](https://open-vsx.org/extension/kourgeorge/symcc). Installed copies update on their own.

Tagging by hand still works in place of step 4: tag the merged commit and push the tag
(`git tag vscode-v<version> && git push origin vscode-v<version>`). The run checks that the tag matches the version,
then does the rest the same way.

With **publish** unticked, the run only builds and checks the VSIX of the branch you chose and keeps it as the run's
artifact (on the run's page, under Artifacts, until it expires). It tags nothing, publishes nothing and makes no
GitHub release: use it to try a branch.

People who want the VSIX itself, to install it by hand, download it from the GitHub release of its tag
`vscode-v<version>` on the [Releases](https://github.com/kourgeorge/symcc/releases) page, then run
`code --install-extension symcc-<version>.vsix` (or `cursor --install-extension`).

When one store fails (a wrong policy or an expired Open VSX token, say), fix it and use **Re-run failed jobs**. Only the
stores' job runs again: the version already published is skipped, and the other store gets it. The tag and the GitHub
release are made before the stores, so a store that fails doesn't lose them.

## One-time setup

George owns the publisher and the secrets. Once:

1. **VS Code Marketplace.**
   - Make sure the publisher `kourgeorge` exists at
     [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) (create it there if not).
   - Add a Trusted Publishing policy: open the publisher, choose **Trusted Publishing**, expand **Create**. Fill in
     repository owner `kourgeorge`, repository `symcc`, workflow `release-extension.yml`, and leave Environment empty
     (the workflow uses none). No token is stored anywhere: the workflow's publish job has `id-token: write`, and
     `vsce publish --oidc` swaps GitHub's one-time OIDC token for a Marketplace credential that lasts 15 minutes.
     It works in vsce 4.1.1, the pinned version (its `publish` has the `--oidc` option).
   - If the repository is private, the workflow must run within 48 hours of making the policy; the first good run
     makes it permanent.
   - First upload: the docs don't say whether the extension must already exist. If the first release run fails for
     that reason, upload `symcc-<version>.vsix` once by hand (it is on the GitHub release the run made) at the
     publisher's page on [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage), then use
     **Re-run failed jobs** so that Open VSX gets it too.
   - Sources: [Publishing Extensions, Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
     and the [Microsoft announcement](https://developer.microsoft.com/blog/trusted-publishing-visual-studio-marketplace).
     The docs name no minimum vsce version; that 4.1.1 has `--oidc` was checked in its published package.
2. **Open VSX** (optional; without it Cursor users have no store to install from).
   - Sign in at [open-vsx.org](https://open-vsx.org) with GitHub. In your profile, log in with an Eclipse account and
     sign the Open VSX Publisher Agreement.
   - Make an access token (Settings, Access Tokens).
   - Create the namespace: `npx ovsx@1.4.0 create-namespace kourgeorge -p <token>`.
3. **GitHub.** In `kourgeorge/symcc`, Settings, Secrets and variables, Actions, add one repository secret:
   `OVSX_PAT` (the Open VSX token; leave it out to skip Open VSX). The Marketplace needs no secret. The tag and the
   GitHub release need none either: the workflow makes them with its own token, which may write only in that one job.
   If a ruleset protects tags, it must let the workflow create `vscode-v*` tags.

## The protocol number

The extension and serve talk through a small contract, `src/hosts/vscode/contract.ts`, which has a number, `PROTOCOL`.
serve says its number in its ready line and in `editor/serve.json`. The extension speaks a range (`SPEAKS` in
`src/hosts/vscode/extension/src/extension.ts`: `low` up to the `PROTOCOL` it was built with), and it only runs a copy
whose number is in that range. The rule for when to raise the number is in
[The contract and its number](architecture.md#the-contract-and-its-number).

When you raise it from N to N+1:

1. Make the extension handle N+1, and keep handling N where it can. Keep `low` at the oldest number it still handles.
2. Release the extension first. It speaks up to N+1, so it still runs the plugin people have now.
3. Then release the plugin. Anyone whose extension hasn't updated yet sees "newer than this extension: update the
   symcc extension" until it does.

Never release a plugin whose number no published extension speaks.

## The editors it supports

`engines.vscode` in the extension's `package.json` is `^1.101.0`. symcc needs Node 22.13 or newer, and VS Code 1.101
was the first on Node 22 (Electron 35, Node 22.15.1). That fact is from VS Code's release notes as remembered, not
checked from the build machine. What was checked (November 2026): Cursor 3.26 to 3.31 report VS Code 1.128.0, Cursor
3.32.4 reports VS Code 1.147.0, and all of them run Node 24.22.1. Windsurf wasn't checked. When an editor reports a
lower VS Code version, it can't install the extension, so check Windsurf before raising this further.
