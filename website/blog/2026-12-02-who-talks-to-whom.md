# Who talks to whom: the owner, the lead and the workers

*In symcc, the owner, the lead and the workers never talk in a big group. Each pair has one way to talk. This post shows which, and why nothing gets lost.*

## The short version

- You talk to the **lead**, in your chat. The lead puts tasks on the **board**.
- The lead talks to **workers** only through the board.
- Workers don't message the lead. They hand back a report, and the plugin tells the lead what happened.
- The plugin sends the lead one "Board update" at a time, with everything that happened close together. Urgent lines go in their own update, and an update of only good news is quiet.
- Your own actions on the board don't wake the lead. They ride along with the next update or your next message.
- You never talk to a worker directly.

## Who is who

symcc is an agent organization. These are its members.

| Who | What it is |
|---|---|
| The owner | You, the person |
| The lead | The agent in your chat, the main conversation. It plans and manages. It does not do the tasks' work itself |
| Workers | One agent per task, each in its own copy of the code (its own folder and branch) |
| Checkers | Fresh agents that try to break a worker's change, when the checker is on |
| Scouts | Agents that look for work on a timer and report findings |

The plugin is the part that is not an agent. It runs the board: it starts workers, runs tests, merges and tells the lead.

## The picture

![Who sends what to whom: the owner asks the lead in the chat; the lead changes the board; the plugin starts workers and takes their hand-backs; the plugin sends Board updates to the lead; the owner's board actions wait as Meanwhile lines.](who-talks-to-whom.svg)

## 1. Owner to lead

You type in the chat: "Add a dark mode switch." The lead turns that into one or more tasks on the board (the `symcc add` tool). It writes down your words, and why the task exists. Then workers pick the tasks up.

The lead does not do the work itself. Its job is to plan, answer your questions and decide what happens next.

## 2. Lead to worker

The lead talks to workers only through the board.

- **The brief.** A task's details are the worker's brief. The worker starts with that text and nothing else from your chat.
- **Steering.** The lead can add a note to a running task (`change` with `add_details`). The note goes to the running worker as a message. Same try, no restart ([Steer, don't restart](2026-11-29-steer-dont-restart.md)).
- **Restarting.** Changing the task's files or title, or rewriting its details, restarts the try.
- **Control.** The lead can pause, resume, retry or drop a task.

Workers can't read the board or the `.symcc/` folder. Their folder is their own copy. If a worker needs the answer of an earlier task, the lead gives the task a `from_task` (the earlier report is copied into the worker's folder), or pastes the key facts into the details.

## 3. Worker to lead

Workers do not message the lead. This is on purpose.

- **When a worker finishes**, it hands back a report. The report has a fixed top: a line `Result: done` (or `partial`, or `blocked`), then a line `Done:` with one or two plain sentences on what the whole task has done so far. At the very end it may add a `Learned:` list of short notes for the team's shared notes; those are only suggestions for the lead. The plugin keeps the whole report, the `Done:` line and the `Result:` word on the task. It never uses the `Result:` word to decide anything: the code knows if the work was committed and the tests passed, so the code is the truth.
- **Then the plugin does the rest:** commit, scope check, the checker if it is on, your tests, and the merge. Only then does it tell the lead what happened.
- **The checker** gets its own prompt from the plugin (the task and the diff) and answers in one of two shapes: the word `OK` as its last line, or a final `Problems:` block with one `- ` line per problem. Problems go to a new worker as the next try. If the checker gives no answer at all (stopped, out of time, could not start), the task is still tested, then waits for your review instead of merging.
- **When a worker needs you**, it calls a question tool (`ask_owner`) and stops. The task goes to `waiting`, shows under NEEDS YOU on the board, and with `notify` on you hear "T-5 needs you". The lead is told too, and asks you in the chat, or answers itself only when you already said the answer.

symcc never reads a question out of a worker's hand-back text. A question only counts when the worker used the tool.

## 4. Plugin to lead: the board update

Things the lead should know go into one queue. These include a task merged or failed, a worker's question, a worker's time running out, scout findings and health problems.

- A line is not sent at once. If more lines arrive within about 1.5 seconds, they go together as one prompt that starts with "[symcc] Board update".
- Lines that need you now (a worker's question, a worker out of time) go in their own update, marked urgent. The rest follow in a normal update, so a calm line never rides along as urgent.
- Every line carries a type: `done` (a task finished), `start` (an agent started), or no type (it needs a decision). symcc reads the type, never the words of the line, to decide how loud the update is.
- An update where every line is `done` or `start` is quiet. It asks the lead for one short line per task, like `✓ T-5 merged   what it means`, and nothing else: no questions, no new tasks unless something needs them. (A start line that has "Meanwhile" lines above it is not quiet.)
- Any other update ends by asking the lead to decide what happens next and tell you briefly, one line per task.
- A scout that finds something sends its report as one line of the update. It ends with a reminder: a finding is a rough idea, so before the lead adds a task it should write it properly (files, a "Done when" line, role, kind) and read the code the scout points at, or put it in the backlog. A scout that has nothing sends nothing.
- If the send fails (the lead's session is gone, or the host is busy), the lines go back to the front of the queue. They go out with the next update, or after 2 minutes.

## 5. Your own actions on the board

You can approve, drop, pause, change a setting or answer a question right on the board. These actions do **not** wake the lead. A merge you approved is the same.

The lead still hears about them. Each one becomes a short line:

- at the top of the next update, under "Meanwhile (nothing to answer)", or
- attached to your next message to the lead, if that comes first.

Up to 10 lines go in one message. The rest wait for the next one; none is thrown away.

A few actions the lead may be waiting on are told at once instead: setting up git, and allowing or refusing a worker's files.

## 6. Owner and workers

You never talk to a worker directly. A worker's question comes to you through the board (NEEDS YOU, and the "needs you" sound) or through the lead in the chat. Your answer goes back the same way, and symcc sends it to the same worker as one message when it can ([When a worker needs you](../guide/tasks.md#when-a-worker-needs-you)).

## 7. Which session listens

You can have more than one chat open on the same project. Only one session drives the board. It is named in `.symcc/lead.json`. That session starts workers, merges and runs scouts, and only its lead gets the board updates. Other sessions can read and change the board, but they don't run the work themselves: they send actions such as approve, merge or run now to the driving window, which does them ([Many windows, one driver](2026-12-23-many-windows-one-driver.md)).

## One request, start to finish

The task id below is made up. The steps are real.

1. **You** type: "Add a dark mode switch to the settings page."
2. **The lead** adds `T-41`, "Dark mode switch", with details and a file list. It tells you in the chat that it did.
3. **A worker** starts `T-41` in its own folder. The plugin sends the lead a start line. That is a quiet update: the lead only writes one short line back.
4. You remember something and tell the lead: "also keep the old theme as the default." The lead adds a note to `T-41`. The worker gets it as a message and carries on, same try.
5. **The worker hands back** a report that starts with `Result: done` and a `Done:` line. It never writes to the lead.
6. **The plugin** commits the work, checks the worker stayed inside its files, runs the checker if on, runs your tests and merges.
7. **The plugin tells the lead**: "✓ T-41 merged into main". This is a `done` line, so the update is quiet: it asks for one short line, not for a decision.
8. **The lead** sends you one line in the chat, like `✓ T-41  merged   dark mode switch is in`. You also see `T-41` as done on the board.

If the worker had needed a choice at step 5, it would have called its question tool. `T-41` would go to `waiting`, you would hear "needs you", and the lead would ask you in the chat. Either answer, in the chat or on the board, goes to the same worker.

## What this means for you

You can ignore the board and just talk to the lead. Or you can use the board and answer there. Nothing is lost either way:

- Your board actions reach the lead as "Meanwhile" lines.
- Your chat messages reach the lead directly, with any waiting "Meanwhile" lines attached.
- A worker's question waits for you until you answer.
- If an update can't reach the lead, it is kept and sent again.

Every message in the list, with who sends it and what the receiver does, is in [Messages between agents](../guide/tasks.md#messages-between-agents).
