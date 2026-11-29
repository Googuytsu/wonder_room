---
description: Automatically maintain workshop README lessons when exercise implementation changes.
trigger: always_on
---

# Automatic tutorial maintenance

Treat the root README tutorial as part of completing development work in this
repository. The user should not need to invoke the tutorial skill manually.

- Write README lessons in French for beginners, with short sentences and only
  the explanations needed to follow the exercise. Keep commands and identifiers
  unchanged. Explain essential technical terms when first introduced.
- Keep lessons relevant to the current implementation. Remove obsolete steps,
  unused features, and repetition while preserving the steps needed to recreate
  the result. Keep session history and agent verification reports out of the
  README; report verification in the response to the user.
- During coding tasks, compare the relevant exercise's current implementation
  and available changes with its lesson in the root `README.md`. Include manual
  changes encountered in the affected folder that have not yet been documented.
- When a meaningful change requires a lesson update, invoke `project-tutorial`
  and apply it to the affected exercise folders. Its instructions are available
  at `.devin/skills/project-tutorial/SKILL.md`.
- Meaningful changes include new exercise folders, setup or dependency changes,
  new or changed objects/components, state and event logic, interactions, major
  visual behavior, run/build commands, and fixes that change the teaching steps.
- Update the relevant lesson after a coherent milestone and reconcile it with
  the final implementation before reporting the coding task complete. Batch
  related edits; do not rewrite the tutorial after every file save or tool call.
- Preserve existing lessons and notes. Update the lesson index for new folders.
  Do not invent historical steps or present planned features as implemented.
- When an exercise has visual output, capture its actual running result and embed
  it in the root README. Add a missing overview screenshot during lesson updates
  and refresh it when the visible result changes. Follow the screenshot workflow
  in `project-tutorial`; do not request a separate manual skill invocation.
- Keep one useful overview per exercise, with an additional interaction or milestone
  screenshot only when it helps beginners understand the lesson. Save images in
  `docs/images/<exercise-folder>/` with stable descriptive names, link them using
  relative Markdown paths, and add short French alt text and captions.
- Inspect saved images before linking them. Capture only the relevant application
  view after it has loaded. Replace outdated views rather than accumulating nearly
  identical screenshots. Keep these README assets available to Git even though
  the maintenance rule and skill are ignored.
- If the application cannot run or available tools cannot save a screenshot, finish
  the useful text updates and report the specific limitation to the user. Never
  substitute a fabricated image, add a broken image link, or claim a capture succeeded.
- Skip tutorial edits for formatting-only changes, generated output, dependency
  internals, agent configuration, or changes already accurately documented.
  Editing the README itself must not trigger a repeated maintenance cycle.
- Respect an explicit request to skip documentation or to perform read-only work.
  Do not expand an unrelated question into a repository-wide documentation task.
- Briefly mention tutorial updates and any unverified instructions in the final
  response. Do not claim a background process is running: this rule applies while
  the agent handles a task, and external changes are reconciled on the next
  relevant coding task.
