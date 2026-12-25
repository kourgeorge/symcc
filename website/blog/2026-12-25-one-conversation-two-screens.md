# One conversation, two screens: carry on with VS Code's chat in your browser, with no second agent

*You start a task in VS Code, then you leave your desk. When you open the board on your phone, it should carry on the chat you already have, not start a new agent beside it. symcc now does that: one lead, one queue, each question answered once, and a clear stop.*

## Two screens, two minds

You plan a fix with symcc's lead in the VS Code panel, then go make coffee. On your phone you open the web board.

If the phone starts an agent of its own, you have two leads. The one in VS Code knows what you agreed; the one on the phone doesn't. Both can act on the board. Each knows half the conversation.

Until now, `/symcc-web` worked like that: its board is [a client of its own](../guide/clients.md#a-host-of-its-own), with its own lead chat and agents. Fine with no editor open, confusing with one.

## Continue, don't copy

The fix is simple to say: show one conversation in two places.

What you type in a browser tab joins the panel's chat, as if you had typed it in VS Code. The lead's answer shows in both. A tab you open later gets the whole chat, so you can pick up where you left off.

| | A separate web lead (before) | Bound to VS Code (now) |
|---|---|---|
| Lead | its own lead and agents, beside VS Code's | VS Code's lead, the only one |
| Chat history | its own, saved in `.symcc/web/`; it doesn't know what you said in VS Code | the panel's chat; a tab opened later gets all of it |
| Questions | VS Code's questions stay in VS Code | asked on every screen; the first answer counts |
| Settings | its own, changed on the web Settings page | VS Code's, shown read-only as "set in VS Code" |
| Stop | when the session that started it ends, or `/symcc-web stop` | when VS Code closes, or **symcc: Stop web board** |

## How symcc does it

In VS Code (or Cursor), run **symcc: Open this chat on the web** from the command palette. It asks one thing: **This machine only**, or **Also phone on Wi-Fi**. The second one shows a warning first, because anyone on your network who has the link can control the board.

Then the VS Code window serves the web board itself, from its own engine (the part of symcc that keeps the board and runs the agents). So there is no second symcc. The window shows the links, token included, with **Copy** and **Open**.

The page says "the same chat as VS Code". The board, settings, agents and keys stay the window's. The page shows the settings read-only, each marked "set in VS Code".

## A question is answered once

Sometimes symcc must ask you first, for example before it removes a task's folder. While a browser tab is open, that question goes to every screen: the tabs, and VS Code as a notice instead of a pop-up dialog.

The first answer counts; later ones are dropped. If a tab answered first, VS Code's status bar says so (close the notice yourself).

## A clear end

The bound board has one owner, the VS Code window, and ends with it:

- **When VS Code closes,** the board stops too. Its `.symcc/web.json` file (where symcc keeps the board's links) is removed, and the open page says that VS Code closed.
- **To stop it sooner,** run **symcc: Stop web board**.
- **`/symcc-web stop` won't stop it.** It tells you to stop it in VS Code instead. `/symcc-web` on a bound board just shows its links and says it is bound to VS Code.
- **One board per project.** If a board that `/symcc-web` started is already running, VS Code stops it first and tells you.

Same idea as [Stop by changing the board](2026-12-24-stop-by-changing-the-board.md) and [Many windows, one driver](2026-12-23-many-windows-one-driver.md): one place owns the work, so a stop really stops.

## Where others are better, and what's next

[Claude Code Remote Control](https://code.claude.com/docs/en/remote-control) already continues one Claude Code session from your phone or another browser. Its docs say the conversation "stay[s] in sync across all connected devices", it can send push notifications when a task finishes or needs a decision, and it routes messages through the Anthropic API, so it works away from your Wi-Fi.

symcc's bound board does less there:

- **It needs your Wi-Fi, or a VPN.** It is plain http with no relay. From outside, use a VPN such as [Tailscale](https://tailscale.com); never open a port on your router.
- **No push.** You see a question only when you open the page.
- **Only from the VS Code or Cursor panel, for now.** Shared chat for the other clients is parked in the backlog (T-1973 to T-1975).
- **Codex can only watch.** A live check (T-1983, kept in [docs/research/](../../docs/research/host-check-can-each-client-s-lead-take-a-message-typed-in-an.md)) found that Codex over MCP can't take a message typed in another screen, so with Codex the web board can only show the board.

What you get in return is the whole board next to the one chat. The phone options are compared in [Your agents on your phone](2026-12-20-your-agents-on-your-phone.md); the steps are in the guide, [VS Code's own chat on the web](../guide/clients.md#vs-codes-own-chat-on-the-web).
