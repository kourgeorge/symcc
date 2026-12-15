# Choose a model for each job: the lead, the workers, the checker and the scouts

*symcc lets each kind of agent run on its own model: one `model:` line in a role, a scout or the checker's role. Here is how to set it in each host, how to bring your own models in VS Code and Cursor, and the catches.*

## Not every job needs the biggest model

A symcc board runs several kinds of agents: the lead plans and talks to you, workers do the tasks, the checker reads each finished change, and scouts look for work on a timer. Fixing a typo in a guide is not like redesigning a module, and a scout runs again and again, so its cost adds up.

Here are the numbers from symcc's own board, from 9 November to 2 December 2026 ([website/data/symcc-stats.json](../data/symcc-stats.json)):

- Of 1,380 tasks, 953 used the `general` role and 126 the `docs` role.
- Workers used about 2.9 billion tokens, the lead about 3.9 billion, and scouts about 0.39 billion.
- Scouts came up with 365 of the tasks, more than a quarter.

So scouts find a lot of work for a small share of the tokens. A cheaper model may be enough for them, and for docs tasks.

## One `model:` line per role, scout and checker

symcc picks the model **per role, not per task**. The lead picks each task's role, so it picks the model too, without thinking about models at all.

- **A role** is one Markdown file, and its top lines can say `model:`. The built-in `docs` role has `model: sonnet`. Your own roles go in `.symcc/roles/<name>.md`. You can also just ask the lead: "make the tester use haiku" ([Worker roles](../guide/tasks.md#worker-roles)).
- **A scout** file can say `model:` too ([Scouts](../guide/scouts.md)). `/symcc-scout <name> model <model|none>` changes it; `none` clears it, so the scout uses the default model ([reference](../guide/reference.md)).
- **The checker** takes its model from the `checker` role ([clients](../guide/clients.md#how-workers-run-in-opencode)).

![How a job gets its model, in three columns: the job, its role or file, and the model. Fixing a typo gets the docs role, which says model: sonnet, so it runs on sonnet. Redesigning a module gets the general role, which has no model line, so it runs on the default model. Checking a change uses the checker role's model line, and a scout uses the model line in its own scout file.](model-per-role.svg)

To see what it costs, `/symcc-stats` shows average tokens by role and the tokens of each scout. It shows **no dollars**, because symcc doesn't know your model's prices ([running on its own](../guide/running-on-its-own.md)).

## What each host does with that line

The line is the same everywhere; each host reads it its own way. **Claude Code** uses it as the subagent's model.

**OpenCode** ([clients](../guide/clients.md#how-workers-run-in-opencode)):

- A Claude name like `sonnet` or `opus` runs on OpenCode's Claude Agent provider, with your Claude Code login.
- Any other model is written `provider/model`, for example `model: openai/gpt-5`. You can mix them: Claude for `general`, a cheaper model for scouts.
- With no line, the agent runs on the model your lead session is using. Only if symcc can't find it does it fall back to `claude-agent/sonnet` for workers and `claude-agent/haiku` for checkers and scouts.

**Copilot CLI** ([clients](../guide/clients.md#your-own-model-provider-byok)):

- The `COPILOT_PROVIDER_*` and `COPILOT_MODEL` variables you start Copilot with reach symcc's workers, scouts and checkers too.
- The `model:` line is passed to Copilot as it is. To map `sonnet` or `haiku` to your own model ids, set `SYMCC_COPILOT_MODELS="sonnet=<id>,haiku=<id>"`.

## Your own models in VS Code and Cursor

The editor extension now takes your own model providers ([clients](../guide/clients.md#your-own-models)):

- Add one with **symcc: Add a model provider…** or in the **Models** section of the Settings page. It can be an OpenAI-compatible server (vLLM, LiteLLM, LM Studio, a gateway), OpenAI, Azure OpenAI, Anthropic, Google Gemini or Ollama.
- **Fetch models** asks the server for its list. **Test connection** has one of its models answer a line.
- The model menus list your models for the lead and for each role, as `<provider id>/<model id>`, such as `lab/qwen3`.
- Keys go in the editor's secret storage. symcc gets them on its input, never on its command line, in its environment, in a log or in a file.

## The catches, said plainly

- **Your own models need the Copilot CLI.** They run on GitHub Copilot's runtime, even with Cursor's agents, because the Cursor SDK takes no endpoint of your own. You don't need a GitHub sign-in ([clients](../guide/clients.md#your-own-models)).
- **No sandbox for them.** symcc's sandbox wraps only Cursor's agents. A worker on your own model runs its shell commands without it, and the board says so.
- **A local model must be able to use tools.** GitHub's docs say the model needs tool calling and streaming ([GitHub Docs](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/use-byok-models)). GitHub's launch note adds: "For best results, use a model with at least a 128k token context window" ([GitHub changelog](https://github.blog/changelog/2026-04-07-copilot-cli-now-supports-byok-and-local-models/)).
- **The Claude login on OpenCode is an open question.** Whether your Claude subscription may be used through OpenCode's Claude Agent provider is not settled by Anthropic. `provider/model` names with that provider's own key avoid the question ([clients](../guide/clients.md#how-workers-run-in-opencode)).

## Which host, which way

| Host | How you set a model | Your own models? | The catch |
|---|---|---|---|
| Claude Code | `model:` in the role, scout or `checker` role | No, Claude's models | Claude Code's force switch (below) overrides every subagent's `model:` |
| OpenCode | `model:` with a Claude name or `provider/model` | Yes, any model OpenCode knows | The Claude login question isn't settled |
| Copilot CLI | `model:`, mapped by `SYMCC_COPILOT_MODELS`; `COPILOT_PROVIDER_*` for the provider | Yes | Copilot asks once before symcc may see your key |
| VS Code / Cursor | The board's model menus, for the lead and each role | Yes, six kinds of provider | Needs the Copilot CLI; no sandbox on your own models |

## How others do it

**Claude Code subagents** take a `model:` field too: `sonnet`, `opus`, `haiku`, a full model id, or `inherit`. Setting `CLAUDE_CODE_SUBAGENT_MODEL` with `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` puts one model on every subagent, and then the `model` field is ignored ([Claude Code docs](https://code.claude.com/docs/en/sub-agents)).

**Copilot CLI** has taken your own key and local models since April 2026. It works with Azure OpenAI, Anthropic, and any OpenAI-compatible endpoint, including Ollama and vLLM ([GitHub changelog](https://github.blog/changelog/2026-04-07-copilot-cli-now-supports-byok-and-local-models/)).

**What symcc adds**: the model belongs to the role, so the lead's choice of role is also a choice of model. And the stats show tokens by role and by scout, so you can see whether a cheaper model pays off.

## Not yet

Running the checker on another model family is still an idea in the backlog (T-666), not a feature.
