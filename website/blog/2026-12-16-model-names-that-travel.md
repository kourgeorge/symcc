# Model names that travel

*A role's `model:` setting can make sense in more than one client. But a familiar name is a request, not a promise that every host can run the same model.*

## A role does not choose a model in a vacuum

You can put a `model:` line in a role, scout or checker role. That line follows the work between clients, but each client has its own catalog of models. One host may list `anthropic/claude-sonnet-4-5`; another may list `claude-sonnet-4-5` or not offer it at all.

symcc's shared [model picker](../../src/engine/core/model-pick.ts) receives the requested name, the host's available models (if it has a list), and the lead's model. It tries a few ways to match the request. This makes names more useful across hosts without pretending their catalogs are the same. The [client guide](../guide/clients.md#how-workers-run-in-opencode) explains which clients provide a list.

## How the picker reads a name

It starts with the simplest case: no name, `inherit` or `default` means use the lead's model. If the lead has no known model, the picker leaves the choice to the client.

When a client provides a model list, an exact match wins first. The name can match a listed model's id, or its full `provider/id` label. This is the most precise choice when you know the model's exact name in that host.

If there is no exact match, the picker looks for a Claude family word: `opus`, `sonnet`, `haiku` or `fable`. It chooses from the listed models whose ids contain that family name. It prefers the lead's provider, then the newest version it can read from the id. Date stamps do not count as versions, and a regular model is preferred over a preview or beta when versions tie. If several choices still tie, their names decide the order. So `sonnet` means “choose a listed Sonnet,” not one fixed release.

Next, the picker checks whether a listed name ends with `/<requested name>`. For example, `gpt-5` can match `openai/gpt-5`. This is useful when providers add a prefix to an otherwise familiar model id. The lead's provider is preferred when more than one listed name has that tail.

If none of those matches work, the picker falls back to the lead's model, or to the first model in the host's list. It records why it substituted a different choice. If the host has no listed models and no lead model to use, it can send no model choice.

## What “portable” does and does not mean

The shared rules only resolve names against the information a client supplies. Claude Code and `symcc serve` do not supply a model list, so symcc passes the requested name through as written. Claude Code must then recognize it. OpenCode uses its model list; Cursor and VS Code use the list available through their SDK; Copilot uses its list when available, and `SYMCC_COPILOT_MODELS` mappings take precedence. See the [client-by-client details](../guide/clients.md#how-workers-run-in-opencode) and the earlier guide to [choosing a model for each job](2026-12-04-a-model-for-each-job.md).

That means a family name such as `sonnet` is often more adaptable than a release-specific id: a host can select a matching version it lists. A provider/model tail can help when provider prefixes differ. But neither form guarantees the same provider or version on every client. A host without a list cannot do these lookups at all, and a chosen name is not a guarantee that the host can start the model successfully.

Use an exact `provider/model` name when you need to be specific and know that client's catalog. Use a family name when choosing among the client's listed versions is acceptable. In either case, check the host's model settings and the result it reports; the shared picker makes a best match from what it knows, not a universal model promise.
