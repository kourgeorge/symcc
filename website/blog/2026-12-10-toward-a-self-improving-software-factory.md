# Toward a self-improving software factory

*Organizational intelligence and continual learning in symcc*

What if an AI software factory could learn not only how to build better software, but also how to become a better software factory?

Today, much of the progress in agentic AI is about making single agents better: their reasoning, memory, tool use, planning, and ability to carry out complex tasks. But when agents work together, another kind of intelligence appears: the organization itself.

How agents are organized, how work is shared out, how workflows are set up, how knowledge is kept, and how failures are handled can all change how well the group performs.

This raises a basic question:

**Can an organization of AI agents learn to reorganize itself to become more effective over time?**

This is a research direction we want to explore with symcc.

The conversations with the lead quoted in this post are imagined. They show abilities we want to explore, not features symcc has today. Where a small form of an idea already exists, we say so and link to it.

## 1. From coding agents to agent organizations

symcc turns a coding agent into an [organization of cooperating agents](2026-11-29-what-is-an-agent-organization.md), which you run by talking to one of them.

The organization already has several important parts ([README](../../README.md), [Tasks](../guide/tasks.md)):

- A **lead** that plans, sets priorities, hands out work, and coordinates it.
- **Workers** that work on tasks at the same time, each in its own copy of the code.
- A **checker** that can try to break each change before it merges.
- **Scouts** that look for problems and chances to improve on a timer, while you are away ([Scouts](../guide/scouts.md)).
- **Task types**, each with a workflow (code, investigation or errand) that sets how its tasks run ([Task types](../guide/tasks.md#task-types)).
- **Organizational memory** (org-mem): short notes that agents suggest and the lead keeps for the next agents and sessions.
- A **history of runs** that records each task's tries, steps, checker verdicts and outcome.

symcc is also used to build itself: 995 tasks merged in 19 days, 915 of them on their own, with no review needed ([Built with symcc](https://kourgeorge.github.io/symcc/built-with-symcc.html)).

But building itself is not the same as improving itself as an organization.

An agent organization can make thousands of changes while still working with the same structure, rules and processes its human designer first gave it.

The next step is to let the organization help improve those processes.

## 2. Two loops of intelligence

A self-improving software factory can be seen as running two loops that feed each other.

**The operational loop** does the organization's actual work. Agents get tasks, build solutions, review changes, run tests, fix failures, and deliver software. The organization works the way it is currently set up.

**The organizational learning loop** watches and improves the organization itself. It spots problems that keep coming back, finds waste, forms hypotheses, proposes changes to the structure, and checks whether those changes make the group work better.

![Two loops, joined, drawn as two lanes. The operational loop improves the product: a task comes from you or a scout, a worker builds it in its own copy, the checker and the tests check it, and it merges. The organizational learning loop improves the organization: it observes the task history, states a hypothesis with a prediction, makes a change only after your yes, and measures it to keep it or undo it. The history of every run flows down into the second loop, and better roles, scouts and notes flow back up into the first.](two-loops.svg)

| Operational learning | Organizational learning |
|---|---|
| Fix a software defect | Improve how defects are found |
| Resolve a merge conflict | Improve the merge process |
| Complete a task | Improve how tasks are carried out |
| Apply existing knowledge | Reorganize the organization's knowledge |
| Assign an agent | Rethink who is responsible for what |

The operational loop improves the product.

The organizational learning loop improves the organization that makes it.

## 3. When the organization sees it needs a new scout

Picture an organization that keeps finding gaps between its documentation and its code.

Today, a person might notice this pattern and set up a documentation scout.

But why should the person be the one to discover this gap in the organization?

Imagine the symcc lead reading its history of runs and starting this conversation:

> I noticed that several recently completed tasks needed later corrections because the documentation was not updated.
>
> Our current scouts focus on code quality and testing, but none of them checks that the documentation stays consistent.
>
> I propose adding a documentation scout that looks at changes from time to time and finds where the code and the documentation disagree.
>
> Shall I set it up and measure how well it works over the next development cycle?

This is more than finding tasks on its own.

The organization is spotting a missing ability in its own structure and proposing a way to fill it.

The scout itself becomes a change to the organization that can be judged:

- Does it reduce documentation defects?
- Does it find problems that matter?
- Does it create duplicate tasks?
- Is it worth what it costs to run?

Depending on the results, the organization could keep the scout, change its instructions, change how often it runs, or suggest retiring it.

The organization is learning how to organize its resources.

A small form of this exists today. symcc's org-reflection scout reads the task history once a day, and one of the changes it may propose is a scout change ([symcc fixes its own organization](2026-12-08-symcc-fixes-its-own-organization.md)). Its first report made the version-reminder scout run every 3 hours instead of once a day, after a yes from the person running symcc. It does not yet invent whole new scouts on its own.

## 4. When the organization questions its own workflows

Workflows make work predictable, coordinated and reliable. They stop agents from deciding at random how work should be done.

But workflows can also make an organization slow or wasteful.

Picture a kind of task that keeps getting stuck at the merge step. Each time, a person steps in and fixes it by hand.

A usual agent organization treats these incidents one by one. It fixes each failure without seeing that the same problem keeps coming back.

A self-improving organization should see the pattern.

Imagine the lead asking:

> I found a pattern in the history of runs. Tasks of this type often get stuck at the merge, even after they passed the build, the review and the tests.
>
> Each time, you fixed it by hand in much the same way.
>
> Instead of needing you every time, I propose a special recovery path for this kind of task. The checks it must pass would stay the same.
>
> Shall we try this other workflow?

Here, the organization is not just solving a task. It is asking whether its current way of working is the right one.

This brings up an important difference between the organization's **rules** and its **invariants**.

Rules describe how the organization works now. Invariants describe what must stay true no matter how it works.

A particular merge procedure can be replaced. Required checks, limits on what an agent may do, and other key safeguards must not be quietly dropped.

A mature organization must be able to question its own rules without giving up its basic guarantees.

## 5. Making workflows robust and flexible

Today, symcc is mainly built for software development, and its task types follow set patterns: every task type runs one of three workflows ([Task types](../guide/tasks.md#task-types)).

These set processes are a big reason symcc is reliable. But as the organization grows, fixed workflows may start to hold it back.

An investigation needs a different process from building a feature. An architecture decision may benefit from several separate investigations followed by a step that brings them together. A problem that keeps coming back may need its own recovery procedure.

Instead of building every possible workflow into the harness (the code that runs the agents), we could describe workflows as combinations of reusable building blocks:

- Steps in order and steps in parallel.
- Branches on a condition.
- Repeating and recovering.
- Handing out work and coordinating it.
- Independent checks.
- Asking a person to approve, and escalating to them.
- Producing and using artifacts (files, reports, results).

The engine would still make sure the workflow is followed, while the workflow itself would become something explicit that you can read and, perhaps, change: a resource of the organization.

This split would let the organization propose new workflows without changing its own code.

But flexibility alone is not enough. Changes to workflows must be checked, versioned, measured, and possible to undo.

Existing tasks should keep running in a clear, known way. A broken workflow description should be refused. The key invariants should be enforced no matter which workflow runs.

The goal is not to remove structure, but to make structure adaptable without losing robustness.

## 6. Organizational memory as a way to keep learning

Organizational memory is already an important part of symcc.

Agents can suggest lessons from their work, and the lead keeps the useful ones for later agents.

This lets knowledge outlive any single agent session.

But organizational memory should not only remember facts about a codebase. It should also hold what the organization learns about itself.

We can tell apart several kinds of organizational knowledge:

| Knowledge type | Example |
|---|---|
| Domain knowledge | This repository uses a particular testing framework. |
| Procedural knowledge | Database migrations need a particular check. |
| Organizational knowledge | Large tasks often fail because their scope is not clear. |
| Governance knowledge | Some kinds of changes need a person's approval. |
| Experiential knowledge | Adding one more review step reduced defects that kept coming back. |

A self-improving organization should also be able to manage how its memory changes over time.

Imagine the lead starting another conversation:

> Our organizational memory has several overlapping instructions about database changes. Some were written before the recent architecture change and may no longer apply.
>
> I propose merging them into one reusable procedure, keeping the evidence behind the decisions that still matter, and archiving the old guidance.

This is organizational learning by consolidating knowledge.

Memory should not become an ever-growing pile of instructions. It should be a changing picture of what the organization has learned, open to review, revision and forgetting.

The organization must learn not only what to remember, but also what is no longer worth remembering.

Part of this exists today in a small form. Each role's checklist changes one line at a time: an agent suggests a line to add, replace or remove, you say Apply or Skip, and git keeps every change ([Checklists that get better](2026-12-07-checklists-that-get-better.md)). Removing a line is a small kind of forgetting.

## 7. Beyond memory: changing the organization itself

Organizational memory is one way to keep experience. But not every lesson should become one more instruction in an agent's context.

Some lessons should lead to changes in structure.

If the organization keeps finding that workers misunderstand what was asked, it might add a step that checks the requirements first.

If some tasks always need special expertise, it might add a dedicated skill or role.

If separate investigations keep finding the same things, it might change how exploration is shared out.

If a check is expensive and rarely finds real problems, it might propose a more targeted one, as long as the organization's quality bar still holds.

So learning can show up as changes to different parts of the organization:

- Memory and knowledge.
- Skills and abilities.
- Roles and responsibilities.
- Workflows and the ways agents coordinate.
- How resources are shared out.
- Working rules.
- Checking and recovery procedures.

The organization's setup becomes a form of lasting knowledge that can change.

This is a wider idea of continual learning than just piling up memories or updating a model's weights.

## 8. Could ontologies help?

An interesting question is whether explicit ontological knowledge could help agents reason about their organization. An ontology here means a written map of the concepts in a domain and how they relate.

An organizational ontology could describe tasks, roles, skills, workflows, artifacts, dependencies, permissions and required checks, and the links between them.

Instead of finding out about the organization only through tool descriptions, instructions and code, agents could read an explicit model of the setting they work in.

This might help the lead reason more carefully about questions like:

- Which abilities is the organization missing?
- Which responsibilities overlap?
- Which links between workflow steps cause bottlenecks?
- Which other processes would change if a particular rule changed?
- Can another workflow keep all the organization's invariants?

But an ontology is not necessarily needed before an organization can adapt.

Declarative workflows, structured histories of runs, settings that agents can find, and well-defined interfaces may already give enough information for useful improvements.

Whether ontologies add anything should be tested by experiment, not assumed.

The main research goal is to find out whether agent organizations can improve themselves. Which ways of representing knowledge help most with that is a related but separate research question.

## 9. Changing the organization as an experiment

An organization should not adopt a change just because an intelligent agent explains it well.

Changes to the organization should be treated as hypotheses.

A proposed workflow, scout, skill or memory reorganization is a hypothesis about how the organization could do better.

We can judge such changes through a set experimental cycle:

1. **Observe:** collect evidence about how the organization behaves.
2. **Diagnose:** find failures that repeat, waste, or missing abilities.
3. **Propose:** state one specific change to the organization.
4. **Validate:** check the change against the organization's invariants.
5. **Experiment:** try the new setup on typical tasks.
6. **Compare:** measure how it does against the old setup.
7. **Keep or undo:** keep changes that work and undo those that don't.
8. **Remember:** keep the evidence and the reasoning behind the result.

![The experimental cycle for changing the organization, drawn as a circle of eight steps. 1. Observe: collect the evidence. 2. Diagnose: find the pattern. 3. Propose: one specific change. 4. Validate: check that the change keeps the safeguards. 5. Experiment: try it on real tasks. 6. Compare: with how it was before. 7. Keep or undo: keep what works and undo what does not. 8. Remember: write down why. Then the cycle starts again. In the middle: an organizational change is a hypothesis, tested before it is kept.](experiment-cycle.svg)

The last step matters most. Even a failed experiment can teach the organization something.

An organization that remembers which changes failed, and why, is less likely to make the same mistakes again.

symcc already runs a small version of this cycle. The org-reflection scout reads the task history and reports each hypothesis with its evidence, a prediction (a number, and how far it should move), and how to check it. It follows up on its earlier hypotheses and keeps a list of rejected ones so they are not proposed again ([symcc fixes its own organization](2026-12-08-symcc-fixes-its-own-organization.md)). A real example from 2026-12-09: the scout found that 6 of 21 recent bug fixes needed a follow-up task for the same cause on another code path. It proposed one change to the bug task type's text, "fix that cause on every path that reaches it", together with a number to measure, and it was applied after a yes. The next runs will show whether that number moves.

What does not exist yet is the rest of the cycle: trying a change on chosen tasks side by side with the old setup, checking it against written invariants, and undoing it on its own when it fails. That part is still a research direction.

## 10. Measuring organizational intelligence

Software development is a good place to study organizational learning, because much of how well the work goes can be measured.

symcc already records histories of runs and the outcome of each task ([the board numbers](../data/symcc-stats.json)), which makes it a natural starting point for such experiments.

Possible measures include:

- Task success, and success on the first try.
- Software quality, and defects found only after a merge.
- How often a person has to step in.
- Workflow failures, and how often they are recovered.
- Throughput and time to finish.
- Compute and token use.
- Coordination overhead.
- Keeping to the organization's rules and limits.

But organizational intelligence can't be boiled down to one number.

Raising throughput by weakening checks is not really an improvement. Using fewer tokens while needing the person more often may just move work back to the person.

Real organizational learning means balancing effectiveness, efficiency, reliability and autonomy.

It also means checking whether an improvement holds beyond the tasks that led to it.

Otherwise, the organization may just overfit its processes to its recent experience.

## 11. Continual learning without changing model weights

Much of the research on continual learning is about changing a model's parameters as new experience comes in.

Agent organizations offer another option.

Picture an organization whose models never change, but whose workflows, skills, memory, division of work and ways of coordinating keep evolving.

The group may get better even though no single agent becomes more capable by itself.

The learning happens at the level of the organization.

This matters because what an agent organization can do depends not only on how intelligent its agents are, but also on how that intelligence is coordinated.

An organization may be able to gather experience, adapt its structure, and improve how the group behaves, without retraining its models.

We call this research direction **organizational continual learning**.

## 12. From a software factory to a self-improving organization

Software development is a very useful place to start exploring these ideas. It has complex shared tasks, measurable outcomes, explicit checks, and rich histories of runs.

But the ideas underneath are not specific to software.

An adaptable way of organizing agents could also support scientific research, chip design, knowledge discovery, and other complex shared work.

The longer-term vision is an agent organization that can reason about its own structure, learn from what it has done together, and steadily improve how it works.

This does not mean unlimited self-modification. Changes to the organization should stay visible, based on evidence, governed, and possible to undo.

The central research question is:

**Can an organization of AI agents steadily improve its collective intelligence by learning to reorganize itself?**

symcc already builds itself.

The next step is to help it learn how to build itself better.

---

Explore the project: [GitHub](https://github.com/kourgeorge/symcc) · [symcc website](https://kourgeorge.github.io/symcc/)
