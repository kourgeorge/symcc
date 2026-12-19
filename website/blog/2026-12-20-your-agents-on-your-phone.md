# Your agents on your phone: a conversation or the whole board

*Your agents keep working when you leave the desk. There are two ways to follow them from a phone: a chat with one session, or a board that shows everything at once. Here is how the main options compare, how symcc, an agent organization for coding, puts its board on your phone, and where the other tools do better.*

## Away from the desk, the agents keep going

You step out for lunch. A worker asks a question. A merge fails. A test breaks. Nobody sees it for an hour, and the work waits.

Many coding tools now answer this with a phone app. In every one of them the agents still run on your computer (or in the tool's cloud). The phone is only a window.

## Two ways to follow agents

**A chat with one session.** You see one conversation. You read its answers, reply, approve a command, steer it. This is good when you work with one agent, or with one lead that runs the rest.

**A board.** You see every task, every worker, every open question and every scout at once. This is good when many things run at the same time and you want to know the state of all of them.

| Option | What you see | Push to your phone | Outside your Wi-Fi | Login |
|---|---|---|---|---|
| [Claude Code Remote Control](https://code.claude.com/docs/en/remote-control) | One Claude Code session, as a chat | Yes | Yes, through the Anthropic API | claude.ai plan (Pro, Max, Ultra, Team, Enterprise); no API key |
| [Codex in the ChatGPT app](https://learn.chatgpt.com/docs/remote-connections.md) | Your Codex chats on a computer running the ChatGPT desktop app | Notifies you when a task ends or needs you | Yes, through OpenAI's relay | ChatGPT account with Codex access |
| [Cursor Mobile](https://cursor.com/changelog/ios-mobile-app) | Cloud agents, and a local agent you hand over with Remote Control | Yes | Yes | A paid Cursor plan |
| [JetBrains Air](https://www.jetbrains.com/help/air/air-on-mobile.html) | The conversation of Air's agents in your JetBrains IDE, or its cloud tasks | Yes | Not stated in its docs | JetBrains Account |
| [OpenCode web](https://opencode.ai/docs/web/) | Your OpenCode session, in a browser or OpenCode's app | Not mentioned in its docs | Yes, with `opencode pair --remote`, through a public relay | OpenCode's server password |
| [symcc's web board](../guide/clients.md#7-the-web-board-in-your-phones-browser) | The whole board: tasks, workers, questions, scouts | No | Only through a VPN | A link with a token |

The first five rows come from each tool's own docs, linked in the first column.

## How symcc does it

symcc's web board is the same board you see in VS Code, in a plain browser tab. There is nothing to install on the phone.

- **One command.** Type `/symcc-web` in Claude Code, OpenCode, Copilot CLI or VS Code chat. It starts the board for this project in the background and answers with its links.
- **The same links again.** Type `/symcc-web` later, even in a new session, and you get the same links back. `/symcc-web stop` stops it.
- **A link per network address.** One link is for this computer. The others use the computer's network addresses (such as `http://192.168.1.5:8123/?token=…`). On a phone on the same Wi-Fi, you open one of those.
- **Built for a small screen.** Every page of the board was checked at phone width, and what broke was fixed.

The details are in [From your phone, option 7](../guide/clients.md#7-the-web-board-in-your-phones-browser) and the [`/symcc-web` row of the reference](../guide/reference.md).

## Keeping it safe

A board you can open from another device is a board someone else could open too. So:

- **Every request needs the link's token.** The token is new each time the board starts.
- **Every request must name this computer**, by one of its own addresses or its hostname. So another web site can't reach the board through your browser.
- **`--local` keeps it on this computer.** If you start it yourself with `--local`, it listens only on 127.0.0.1.
- **It is plain http.** The link, token and all, travels unencrypted over your network. Use it on your own Wi-Fi. From outside, use a VPN such as [Tailscale](https://tailscale.com) and open the link with the computer's VPN address. Never open a port on your router.

Still, anyone on your network who has the link can control the board. Treat the link like a password.

## Where the others are better

- **No push.** Remote Control, Codex in the ChatGPT app and Cursor Mobile tell your phone when something needs you. The web board shows it only when you open the page.
- **No relay.** Those three work from anywhere through their own servers. The web board needs a VPN once you leave your Wi-Fi.
- **The computer must stay on, with every option.** In all of them, the agents run on your machine (or in the tool's cloud), not on the phone. Remote Control's docs [say it plainly](https://code.claude.com/docs/en/remote-control): your computer has to stay on and the `claude` process has to keep running.

You can combine them. Use [Remote Control with push](../guide/clients.md#1-claude-code-remote-control-with-push-recommended), or a [Telegram channel](../guide/clients.md#2-claude-code-channels-with-telegram-or-imessage), to get pinged and to talk to the lead. Then open the web board when you want the full picture.

## What this means for you

Pick the board when you run many tasks and want to know their state: what runs, what failed, what waits for you.

Pick a chat when you want to talk to one session: answer it, steer it, approve its next step.

If you use symcc, you don't have to choose. The lead in your chat and the board on your phone read the same board, so a push can bring you to the chat, and one look at the board tells you what else is going on.
