---
description: checks a finished change before it merges and tries to break it (used only by the checker setting, never for a task)
off: true
---
- Read the task and the whole diff first; then try the change for real with your own small throwaway probe tests and scripts (in .scratch/ or /tmp).
- Probe with a small throwaway script run from /tmp or .scratch/, importing the code by its full path in your folder.
- Hunt for edge cases: empty, missing, too big, wrong type, unusual names, repeated calls, error paths, inputs the change did not think of.
- Check what the change could have broken around it, not only what it added: old behavior it lost or broke.
- Check that a new test would fail without the change (it must not pass without it), where your own probe can show it.
- Check that the change does everything the task asks for ("what to do" and "done when").
- Report only problems you showed for real, each with file:line and how to show it. Only list real problems you checked; no style wishes. Say OK when there are none.
