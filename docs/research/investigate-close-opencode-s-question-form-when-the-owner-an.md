# Investigate: close OpenCode's question form when the owner answers on the board

Kept from task T-1421.

## Question

When the lead asks a question with OpenCode's `question` tool and the owner answers it on the board instead, can symcc close the open question form? And does the open form block the lead's turn until it is closed?

## Answer

Yes. OpenCode 2.3 and newer lets a server plugin close the open question form. Every `question` call is a "form" that can be cancelled or replied to, and either one closes it in the chat. So symcc can do what `popupWaits` does on Claude Code: catch the lead's `question` call, tie it to the board question, and when the board answer comes first, close the form with a message that carries the answer. While the form is open, the lead's turn is blocked.

### What exists (in anomalyco/opencode)

1. **The question tool is a form.** In `packages/core/src/tool/plugin/question.ts` (the same in v2.3.0, v2.4.3 and `dev`), the tool's `execute` calls `forms.ask({ sessionID, title: "Questions", metadata: { kind: "question", tool: { messageID, id } }, fields: q0, q1… })` (lines 72–85) and waits for the answer.
   - Cancelled **with a message**: the tool fails with that message as normal output, and "the model continues instead of the step ending" (lines 91–94).
   - Cancelled with no message: the step ends (line 95).
   - Answered: the result is "User has answered your questions: …" (lines 38–46).
2. **Forms can be listed, answered and cancelled.** `packages/core/src/form.ts` has `list`, `reply` and `cancel` (lines 87–96). Each sends an event: `form.created`, `form.replied` or `form.cancelled` (`packages/schema/src/form.ts`, near the end). If the `ask` call is interrupted, the form is cancelled too (form.ts line ~160).
3. **HTTP routes, in v2.3.0 and newer** (`packages/protocol/src/groups/session.ts`):
   - `GET /api/session/:sessionID/form`
   - `POST …/form/:formID/reply` with body `{ answer }`
   - `DELETE …/form/:formID?message=…` ("optionally telling the asker why it was not answered")
4. **The chat closes the form on either event.** `packages/client/src/solid/data.ts` handles `form.replied` and `form.cancelled` with `removeForm(...)` (v2.4.3 lines 1483–1486, v2.3.0 line 1354). So the form goes away no matter who answered it.
5. **What a server plugin can use:**
   - **On `dev` only:** `ctx.session.form.{list,create,get,reply,cancel}`, added on 2026-12-04 in PR #67863 ("answer a pending form from another surface"). It is only in dev builds (0.0.0-dev-1394 and later), **not in any release yet**. In 2.4.4 and earlier, `SessionDomain` has no `form`.
   - **In 2.3.0 and 2.4.3:**
     - `ctx.tool.transform` has an editor `update(id, fn)` that "updates an existing tool" (`packages/plugin/src/promise/tool.ts` line 47). With it, symcc can wrap the built-in `question` tool's `execute`, the same way `next(e)` is wrapped on Claude Code.
     - The tool's context gives an `AbortSignal` (tool.ts lines 11–19, `adapter.ts` `executePromiseTool`).
     - `ctx.event.subscribe({ types: [...] })` can watch the form events.
     - `tool.hook('execute.after')` can change the result. But `execute.before` can only refuse a call, not answer it (`effect/tool.ts`: "Only execute.before may fail").
6. **The TUI plugin also has the full client.** `packages/plugin/src/tui/context.ts` line 554 has `readonly client: OpenCodeClient`, which includes `session.form.list/reply/cancel`. symcc already uses `ctx.client.session.command` in `hosts/opencode/tui.ts`.

### symcc at the time

- `hosts/opencode/host.ts` sets `askPopup: ''`, so `popupCall` returns at once (`engine/app/questions.ts`).
- `form()` and its comment in `engine/app/questions.ts` say "symcc doesn't see the form".
- `hosts/opencode/ctx.ts` declares only `tool.hook('execute.before')` and `tool.transform(editor.add)`. It has no `update`, no `event` and no `form`.

### Does the open form block the lead's turn?

Yes, going by the code (not checked live).

- The tool's `execute` waits on `Deferred.await` until the form is answered or cancelled.
- The board update goes to the lead with `delivery: 'steer'` (`hosts/opencode/lead.ts`). Steer delivers "before the agent's next model call" (`session-inbox.ts` line 14), and that next call only comes after the tool returns.
- So the lead can't act on the board answer until the form is closed. Closing it with no message also ends the step, which is worse.

### Smallest fix (recommended)

Send OpenCode's `question` call through `popupCall`, the same way `AskUserQuestion` goes on Claude Code:

1. **`hosts/opencode/plugin.ts`:** in the lead's folder, add `t.update('question', tool => { const run = tool.execute; tool.execute = (input, c) => popupCall(host, undefined, input, () => run(input, c), () => {}) … })`. Turn the board-won result into `{ content: "The owner answered on the board (Q-3): …" }`.
   - Simpler: when the board wins, **cancel the form with a message** carrying the answer, through `DELETE /api/session/:id/form/:formID?message=…`. Find the form id with `GET …/form` by matching `metadata.tool.id === c.id`. On `dev`, use `ctx.session.form.cancel`.
   - Cancelling also closes the form in the chat, and the tool hands the lead the message as normal output, so its turn goes on.
2. **`hosts/opencode/ctx.ts`:** declare `update` on the tool editor and the tool context's `signal`. Optionally declare `session.form` too.
3. **`hosts/opencode/host.ts`:** set `askPopup: 'question'`, or add a separate form flag so `optionsVia` keeps its form wording. `popupQuestions` already reads `questions[].question/header/options[].label`, which matches OpenCode's schema (`Question.Prompt`).
4. **`engine/app/questions.ts`:** small changes, mostly comments. The board-won path needs a host-specific "close" step, because OpenCode doesn't close the form just because the wrapper returned early.
   - **Unsure:** whether returning early from a wrapped `execute` without cancelling the inner `ask` leaves the form open. Most likely it does, so call cancel, or stop the inner `ask` through the signal.
5. **Docs and tests:** update `docs/tasks.md` ("On OpenCode: the question form") and `docs/clients.md`, and add a test in `hosts/opencode/tests/opencode-host.spec.ts`.

**Still to confirm with a live probe:** that `editor.update('question', …)` from symcc's plugin really wraps the built-in tool (plugin load order might matter), and how the server plugin reaches the HTTP route on 2.3/2.4. The server plugin context has no URL or client field that was found, so the TUI client is the sure path.

### Fallback

The TUI plugin already watches the board's view file. When a question the lead asked is answered on the board, it calls `ctx.client.session.form.list({ sessionID })` and then `ctx.client.session.form.cancel({ sessionID, formID, message: "Answered on the board: <answer>" })`. That uses only public 2.3.0 client calls and still closes the form and unblocks the lead. Last resort: change the form's wording to "…or answer on the board" and accept that the form stays open.

### Recommended next step

A one-hour probe outside the project, on OpenCode 2.4.3. First confirm that `editor.update('question')` wraps the tool and that cancel-with-message closes the form and lets the lead go on. Then make the change in the four files above.

## How it was found

By reading OpenCode's source on GitHub (anomalyco/opencode, tags v2.3.0 and v2.4.3 and branch `dev`) and symcc's own OpenCode host code. No live probe was run, so the points marked "not checked live" or "unsure" still need one.
