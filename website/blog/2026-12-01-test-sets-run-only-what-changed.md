# Run only the tests a change needs: how symcc's test sets work

*A repo with an app, a site and docs does not need every test for every change. Test sets let symcc run only the tests a change needs.*

## Two bad choices

Say your repo has three parts: an app, a website in `site/`, and docs in `docs/`. You use symcc, an agent organization for coding, and every task ends with tests before the merge.

You have two simple options.

- **Run everything every time.** A one-line docs fix now waits for the full app suite. Merges go one at a time per repo, so a slow suite makes a queue. Every task behind it waits too.
- **Run only a few tests, or none.** The queue is fast. But a change to the site can break the site build, and nobody finds out until after the merge.

Test sets are the middle road.

## What a test set is

A test set has a name, a `when` list and some commands. Here is one:

```json
{"name": "site", "when": ["site/", "docs/"], "commands": ["sh tests/build-site.sh"]}
```

This says: if a task changed anything in `site/` or `docs/`, run `sh tests/build-site.sh`.

The `when` list takes two kinds of entry:

- A folder with a trailing slash, like `site/`.
- One file, like `README.md`.

There are no globs, so `docs/*.md` does not work. A set with no `when` always runs.

You set them in the `test_sets` board setting, next to `test_commands`.

## What runs for a change

When a task is ready to merge, symcc catches up with the target branch. Then it works out which commands to run:

1. `test_commands` run first. They always run.
2. Then every set whose `when` matches a changed file, in the order you listed them.
3. A command listed twice runs once.
4. The first failure fails the try, like any failing test.
5. A change that matches no set runs only `test_commands`.

| The task changed | What runs |
|---|---|
| Only `src/app.ts` | `test_commands` |
| Only `docs/intro.md` | `test_commands`, then the `site` set |
| `site/index.html` and `src/app.ts` | `test_commands`, then the `site` set |

![Which tests run for three changes with one site set that runs when site/ or docs/ changed: a change to src/app.ts runs only test_commands, while a change to docs/intro.md, or to site/index.html and src/app.ts, runs test_commands and then the site set.](test-sets-what-runs.svg)

Keep `test_commands` small and cheap. Put the slow, specific checks in sets.

There are limits: up to 10 sets, and up to 5 commands in each. A value over a limit is cut to it, and the answer says so.

## Per project, and time limits

If you add a repo as a project, it can have its own sets. A project's sets replace the board's sets. They do not add to them. A project with no sets of its own runs none.

Each command may run for `test_minutes`. The whole merge turn may take `test_minutes` for each command, plus 5 minutes for git and the board. Each different command counts once. A turn that runs over is one normal failed try.

A bad value is refused with a clear message, so you find out when you set it, not in the middle of a merge.

## Docs-only changes

Some task roles only write prose, such as docs. For them, symcc runs `test_commands` plus the sets whose `when` matches the changed files. So a docs-only change runs only the sets that list docs. If your docs have a build check, give it a set with `"when": ["docs/"]`, and it runs exactly when docs change.

## Where other tools are better

Test sets are small on purpose. Two other tools do parts of this job better.

- **GitHub Actions path filters.** The `paths` filter runs a workflow only when certain files change. It works well for jobs that are not required. But if a workflow is skipped by a path filter and it is a required check, the check stays "Pending" and blocks the merge. GitHub's advice is to avoid requiring workflows that can be skipped. See [Troubleshooting required status checks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks). symcc's sets have no such trap: a set that does not match simply does not run.
- **`nx affected`.** Nx looks at which files changed and picks the tasks that depend on them, using the real links between your projects. If you have a big monorepo, that is better than a hand-written `when` list. See [Nx: affected](https://nx.dev/ci/features/affected).

For a repo with a few parts, a short list of sets is enough. The settings are listed in the [Reference](../guide/reference.md), and the merge steps in [Tasks](../guide/tasks.md).
