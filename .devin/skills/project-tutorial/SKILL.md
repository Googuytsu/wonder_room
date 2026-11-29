---
name: project-tutorial
description: Write and maintain a concise French README tutorial for beginners, folder by folder. Use after meaningful exercise changes or when documenting the project. Keep only relevant setup steps, implementation milestones, object logic, and simple checks.
argument-hint: "[optional project folder]"
triggers:
  - user
  - model
---

# Project tutorial

Act as a teacher preparing a practical creative-coding lesson for this repository.
Write the main steps needed to recreate each exercise in the root `README.md`,
organized by project folder. Explain both what students do and why it works.
Produce the documentation, rather than just suggesting an outline.

## Language, simplicity, and relevance

Always write README explanations, headings, and instructional comments in French
for beginners. Keep commands, paths, code identifiers, and quoted interface labels
exactly as required by the application or tools.

Use short sentences and concrete actions. Explain a new technical term in plain
French only when students need it to complete the current step. Prefer a short
explanation of the actual interaction to a catalogue of programming concepts.

Keep only information that helps students run, recreate, understand, or check the
current exercise. Remove obsolete instructions and repetition as the project evolves.
Preserve setup steps and design decisions still needed to recreate the current
result; do not retain discarded approaches or starter-template details once unused.
Preserve useful manual notes, but correct notes that no longer match the code.

Do not include session logs, agent verification reports, machine-specific tool
versions, exit codes, exhaustive asset inventories, or unrelated template features.
Report checks and their limitations in the response to the user instead.
Include tool versions only when necessary for compatibility or reproducible setup.
Keep troubleshooting limited to a few actionable issues relevant to the exercise.

The structure below is a guide, not a requirement to fill every section. Merge
overlapping explanations, omit optional experiments and recaps unless requested,
and keep each lesson proportional to the implemented exercise. Before finishing,
ask of each paragraph: does a beginner need this to follow the lesson?

## Scope and discovery

1. Read repository instructions and the existing root README. Preserve useful
   content and relevant manual notes. Translate existing explanations into French
   when updating a lesson.
2. If the user specifies a folder, document that folder and update its entry in
   the root lesson index. Otherwise, cover all exercise folders, ordered naturally
   by their numeric prefixes (for example, `1.ThreeJSButton` before lesson 2).
3. Inspect each folder's source, entry points, assets, package manifests, lockfiles,
   configuration, and existing documentation. Explain meaningful internal folders
   such as `src` and `public` within their parent lesson. Exclude dependencies,
   generated output, version-control internals, and agent configuration from lessons.
4. Consult available session changes and relevant Git history to recover the main
   creation steps and decisions. Include uncommitted work by inspecting the current
   files. Do not assume the folder name describes implemented functionality.
5. Ground every claim in the implementation or available history. If the original
   creation order or scaffolding command is unknown, present a clearly labeled
   suggested reconstruction sequence. Never portray inferred commands, versions,
   decisions, or features as observed facts. Identify incomplete features briefly.

## Maintain the lesson as development progresses

When this skill is active during development, update the affected lesson after
each meaningful completed milestone: scaffolding, dependency installation,
scene or object creation, interaction, styling, or verification. Before finishing
the task, reconcile the lesson with the final code.

Keep one coherent lesson per exercise folder. Integrate new steps into its teaching
sequence instead of appending a chat transcript or duplicate changelog. Preserve
important design decisions and explain why a significant fix was needed when that
helps students understand the result. Repeated runs should refine existing sections.

This skill runs when invoked by the user or selected by the agent; it is not a
background watcher and cannot observe work performed outside its available context.
The companion always-on rule at `.devin/rules/tutorial-maintenance.md` instructs
the agent to invoke it automatically for meaningful exercise changes during coding
tasks. Reconcile relevant manual edits on the next coding task, using the current
source as evidence. Batch related changes into coherent lesson updates and skip
rewrites when the README already describes the implementation accurately.

## Teaching sequence for each folder

Use the following structure, adapting detail to the exercise. Omit sections that
do not apply rather than filling them with invented functionality.

### Learning goal and visible result

Describe what students will build, what they should see or interact with, and the
concepts they will learn. State prerequisites and verified tool requirements.
Separate required knowledge from concepts introduced in this lesson.

### Setup and installation

Provide copyable fenced shell commands with the working directory explicitly stated.
Use the package manager supported by the folder's manifests and lockfiles, and actual
script names. Explain each important dependency's role.

Distinguish these two paths when both are useful:

- **Run the existing exercise:** start from the repository root, enter the exercise
  folder, install dependencies, and run the actual development command.
- **Recreate the exercise:** show the supported scaffolding or manual setup sequence
  in a fresh location, then the dependency additions and configuration changes.
  Label reconstructed instructions when historical evidence is unavailable.

Do not send students through scaffolding in an existing populated folder. Keep shell
blocks internally consistent about their current directory. Avoid unsupported version
claims and instructions that rely silently on a global dependency.

### Screenshots of the actual result

When an exercise has visual output, illustrate the lesson with a screenshot of
the running application. During lesson updates, add an overview if missing and
refresh existing screenshots when the visible result has changed.

1. Inspect the exercise's run command and available browser/capture tools. Reuse
   a running local server when it serves the correct project, or start the
   development/preview server as needed. Use its actual URL and wait for readiness.
2. Open the application, wait for assets and rendering to finish, and select a
   representative state. For a canvas or Three.js scene, verify that the scene is
   visible before capturing. Use a consistent viewport across related captures.
3. Save a real screenshot using available capture tooling. A browser preview URL
   or screenshot shown only in the conversation is not a saved README image.
   Prefer the application viewport or a meaningful element over the whole desktop
   or a long full-page image. Exclude unrelated windows and private information.
4. Save PNG or WebP files under `docs/images/<exercise-folder>/`, for example
   `docs/images/1.ThreeJSButton/apercu.png`. Use stable names without timestamps.
   Keep image dimensions and file size reasonable while preserving legible text.
   These documentation images belong in version control, outside the ignored skill
   directory and generated build folders. Check that Git does not ignore them.
5. Inspect the saved image with an image-viewing tool to confirm it shows the
   intended result. Embed it near the lesson's objective or the relevant step,
   using a relative path from the root README, descriptive French alt text, and
   a short French caption explaining what the student should notice.
6. Prefer one overview image per exercise. Add an interaction state or intermediate
   milestone only if it teaches something the overview does not show. Capture
   actual states; do not fabricate an earlier state or modify application code
   just to stage an image. Replace obsolete images and retain earlier milestones
   only when the lesson still uses them.
7. Check all image links and captions against the saved files and current code.
   Stop temporary servers started solely for capture, leaving pre-existing user
   servers alone.

If the app cannot run or capture tooling cannot save an image, complete independent
documentation work and tell the user what blocked capture. Do not insert placeholder
links or generated mockups. Report capture verification in the response rather than
adding technical capture details to the beginner-facing lesson.

### Folder and file roles

Show a compact tree or table of essential files and folders with a short explanation of each.
Use relative Markdown links from the root README to real source files. Explain where
students will make changes and how the entry point connects the parts.

### Build it step by step

Organize the work into numbered milestones that a teacher can demonstrate in order.
For each milestone:

1. State the goal and the concept being introduced.
2. Identify the file to create or edit, with enough placement context to follow.
3. Show the essential command or a focused code excerpt consistent with the source.
4. Explain the important choices and how this step connects to earlier steps.
5. Give an observable checkpoint: what students should now see, run, or inspect.

Cover the main implementation steps, not every keystroke. Prefer short, purposeful
excerpts over full source dumps. Clearly label partial excerpts and keep ellipses or
placeholder code out of blocks presented as directly runnable.

### Object logic and interactions

Explain the actual runtime flow in beginner-friendly terms: initialization, objects
or components, their responsibilities, state, inputs, updates, and visible output.
Trace a concrete interaction from the event handler through the state change to
the rendered result. Discuss lifecycle, animation, or cleanup when implemented.

For a Three.js exercise, cover the scene, camera, renderer, geometry, materials,
meshes, lighting, animation loop, resizing, and pointer/raycast logic only where
they exist. For other exercises, use their actual concepts. A small flow diagram
or pseudocode block is useful when it makes relationships clearer.

### Run, check, and troubleshoot

List the available run/build/test commands that matter to the lesson and what
success looks like. Add a short manual checklist for the intended behavior.
Document encountered problems with their causes and fixes; label any additional
likely pitfalls as troubleshooting advice rather than recorded events.

Add a recap or optional student experiment only when requested, clearly separated
from the implemented features.

## README organization and final review

- Keep a project introduction and a lesson index linking to each folder's section.
- Use one `## <folder name> — <lesson title>` section per exercise, with subordinate
  headings for the teaching sequence. Keep the main tutorial in the root README;
  link existing folder READMEs for supplementary detail without duplicating them.
- Write for a student following the lesson independently and a teacher preparing
  a demonstration. Define new terms and explain reasons alongside instructions.
- Verify paths, relative links, dependency names, scripts, and excerpts against the
  current files. Verify documented commands when practical and authorized; do not
  reinstall or scaffold merely to write documentation. Report what was actually
  checked and distinguish unexecuted commands from successful verification.
- Do not alter application code just to make the tutorial fit. Never include secrets,
  machine-specific absolute paths, or private environment values in the README.
- Finish by telling the user which lesson sections were updated and identifying any
  missing evidence that affects the instructions.
