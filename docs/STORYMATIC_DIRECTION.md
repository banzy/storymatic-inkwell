# Storymatic direction — draft first, refine in harmonics

Revised 13 December 2026
Status: story-development direction. The author has since expanded the standalone core to include provisional manuscript prose before integrations; the prose-only-through-Draften statements below are historical. It replaces the bit-by-bit approach in the [master plan](STORYMATIC_MASTER_PLAN.md) and [backlog](STORYMATIC_IMPLEMENTATION_BACKLOG.md), which remain as reference for ideas that still apply (creative authority, secrets and viewpoint, evidence from prose).

**The ghostwriter has creative freedom. The author has creative sovereignty.**

## Standalone ghostwriter workflow

See [the live evaluation and limitations](LIVE_GHOSTWRITER_EVALUATION.md) and [HappyVille and the structured story model](HAPPYVILLE_PHASE_ONE.md) for a working brief, proposed scenes, revision rules and optional background research.

In Develop, tell the story in any order and build a version. The current workflow uses Storymatic's existing MongoDB and model provider. It does not require Neuroflow or Draften.

1. The ghostwriter interprets the material, maps chronology, identifies fixed choices, deliberate omissions and rejected directions, and proposes inventions. Each extracted boundary must quote a single author source exactly. This checks the wording. The model still has to interpret who said it and what they meant.
2. The writer builds the complete story through scene plans. The working chronology can differ from presentation order.
3. A separate call to the same model reviews the draft against the sources, including when the audience and individual characters learn each secret. The system allows up to two revisions within the current scope. Structural problems block publication. If the final editorial review still reports problems, Book shows them prominently alongside the draft. The author judges the findings.
4. In Book, open **Ghostwriter’s reading** to inspect the initial plan and research leads. The plan reflects ideas considered before revision. The draft is the resulting story. Explore a proposal, edit it and preview its consequences before applying it. Unselected proposals are excluded from subsequent draft and change prompts.

A normal build uses three model calls and two revisions can bring the total to seven, excluding provider retries. Each pass still needs its full input to fit the model. Research leads are unverified. Long-term memory and the polished editor remain separate work. The standalone core now includes an initial sequential manuscript-writing workflow, still subject to the limitations documented in Phase One operations.

### HappyVille editorial check

Give the writer the instruction “Never reveal what is on the recordings.” Allow Adam to reconnect the stereo in Spain. Check the treatment, hidden truths, scene knowledge, alternatives and notes for an invented transcript or a definitive explanation. A good draft gives the discovery an emotional consequence while leaving the contents unknown. Then change Hermann’s motive and inspect how the friendship, betrayal and later revelations change together.

The scripted tests in `tests/ghostwriter.test.ts` exercise the workflow when a reviewer reports a leak. Live literary judgment needs separate evaluation with an author.

## 1. The idea

The author already has the story in their head: a book, a film or a series. They explain it by talking for ten minutes or five hours, and Storymatic acts as a ghostwriter. It creates **everything else** as one complete first draft:

- Premise and ending.
- Characters with arcs, and the relationships between them.
- World.
- Plot and subplots.
- Structure into acts, episodes or chapters.
- A plan for every scene.

The draft is expected to be wrong in many places and unfinished in others. Its value is that the author never starts from a blank page. Editing an existing draft is far less work than inventing one.

## 2. The model: a bidirectional Fourier series

- **Every version is complete.** Ten minutes of talk already gives the whole story, from beginning to end, at low resolution. It is never a perfect first half and an empty second half.
- **Refinement comes in harmonics:**
  1. Fundamental: what the story is about, who it follows, how it ends.
  2. Acts or episodes, main turns, subplots.
  3. Scenes, what happens in each, who knows what.
  4. Dialogue and prose. This level is written by Draften, not Storymatic.
- **What the author says are fixed points; the AI interpolates between them.** More talk means more fixed points and less invention. Any amount of time produces a usable result.
- **It works in both directions:**
  - _Top-down:_ the author changes the fundamental (a motive, an identity, the ending). Storymatic keeps everything still compatible and reworks only what breaks.
  - _Bottom-up:_ details reshape the base. A character who keeps behaving a certain way in scenes becomes that person in her definition. This is what remains of the original "learn along the way" idea, applied to a draft that already exists.
- **The target moves.** Seeing a draft changes what the author wants. That is how writing works, not a defect.

## 3. How the AI behaves

1. **Invent by default.** Fill every gap with the most plausible choice that fits. Ask only about choices that would break the story if guessed wrong.
2. **Mark the origin of everything:** _the author said it_, _deduced_ or _invented_. This is what makes bold invention safe to review.
3. **Deliver whole drafts.** The result of a session is the complete story at its current resolution, not items to approve one by one.
4. **Know which level a change touches.** "Her name is Elena" is a fine detail. "She is actually his mother" changes the fundamental.
5. **Show resolution.** Show which parts are sharp (defined by the author) and which are blurry (mostly invented), so the author knows where the next ten minutes of talk help most.
6. **Point out divergence, don't hide it.** When a character acts against their definition, ask briefly whether it's growth or a mistake.
7. **Stay format-independent.** One story underneath; book, film and series are different cuts of it.
8. **Protect secrets.** Keep the distinction between what is true, what each character believes, and what the reader or audience has seen.

## 4. Memory

The whole project can never fit in the AI's context at once, so memory is a core part of the design. The aim is that every request sees exactly what it needs and never assumes it saw everything.

- **The draft is the memory, not the transcript.** What the author said is distilled into the story model. Conversations are kept verbatim as sources, but they aren't reloaded wholesale.
- **Context follows the harmonics.**
  - The fundamental (a page or two: premise, ending, main characters, key decisions) is in every request.
  - The second level is usually included in summary form.
  - Scene plans and prose are brought in only around the place being worked on.
  - So the context is low resolution everywhere and high resolution where the work is happening.
- **Every element has a short and a full form.** The short form is included broadly and the full form narrowly.
- **Links decide what's relevant.** Working on a scene pulls in the characters present, the threads it touches, and the secrets with their reveal rules.
- **Author decisions are always in context.** They are a compact list that is never left out or contradicted silently.
- **What's learned is written back.** After each piece of work, new understanding (a character trait shown in scenes, a resolved question) is stored in the story model. That way memory grows in the structure, not in an ever-longer chat.
- **Be honest about coverage.** When the AI answers about the whole book, it says what it actually consulted.
- **Memory is a separable component.** It answers "what does this task need?" and "record this". That boundary is where Neuroflow, the author's memory-management app, can plug in later.

## 5. Division of work with Draften

Draften is the author's AI-powered word processor, and it writes and assists the actual pages. Storymatic produces the story up to the scene plan:

- What happens.
- Whose viewpoint.
- What the characters and the reader know.
- What must not be revealed yet.

That gives Draften enough to write from. The prose Draften writes comes back to Storymatic so characters can learn from what they actually did. Storymatic should not invest in paragraph-, page- or chapter-level writing tools. The [Draften core plan](DRAFTEN_CORE_PLAN.md) describes how to bring those tools into Manuscript while leaving Draften itself unchanged.

## 6. What works today

Develop saves typed or pasted input and builds a novel, film or series plan. Book shows completed versions, changes, origins and open questions. Authors can review a fundamental change, copy a Markdown brief for Draften, and select lessons from saved Manuscript pages. The three modes share one project. Older Story Space remains separate.

The prototype has no built-in voice capture. Input is capped at 600,000 characters per entry and 1.2 million per build. Builds still send all author input and the previous draft. The three memory layers exist but generation does not use them yet. Earlier versions can be viewed. Restoring one and exporting the whole project still need work.

## 7. Build order

Follow the [current implementation plan](STORYMATIC_IMPLEMENTATION_PLAN.md). Start with one short novel. Prove the first draft reflects the author's intentions, then make revisions predictable and recoverable. Use that foundation for long stories, learning from prose and Draften integration.

## 8. How we know it works

Run the [Flood Ledger scenarios](../tests/fixtures/storymatic/README.md) before and after each relevant change. Record missing author details, unsupported attributions, premature reveals and unrelated edits. Keep automated checks separate from live model results and author feedback.

For the first author session, collect ten minutes of explanation, build the whole plan and ask **“Where does this stop feeling like your story?”** Record the answer before offering suggestions. Add one detail, change one motive and compare the versions together. The milestone passes when the author recognizes the story through the ending, can identify what Storymatic invented and can explain every consequential change without rereading the whole plan.
