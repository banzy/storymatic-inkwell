# Storymatic direction — draft first, refine in harmonics

Date: 11 November 2026
Status: current product direction. It replaces the bit-by-bit approach in the [master plan](STORYMATIC_MASTER_PLAN.md) and [backlog](STORYMATIC_IMPLEMENTATION_BACKLOG.md), which remain as reference for ideas that still apply (creative authority, secrets and viewpoint, evidence from prose).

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

That gives Draften enough to write from. The prose Draften writes comes back to Storymatic so characters can learn from what they actually did. Storymatic should not invest in paragraph-, page- or chapter-level writing tools. Those tools come from Draften's core, extracted into Manuscript (`docs/DRAFTEN_CORE_PLAN.md`).

## 6. Build order

0. **The AI works.** Done 11 Nov 2026: the engine uses Claude when `ANTHROPIC_API_KEY` is set and OpenAI otherwise.
1. **Talk → complete draft.** First version built 11 Nov 2026 (`src/lib/draft/`, Develop and Book views). The author talks or pastes without a length limit and presses one button. The whole story arrives at low resolution, with every element marked by origin, and the author chooses the format (book, film or series). This replaces approving proposals one by one.
2. **Add a harmonic.** Each new conversation refines the whole draft. Each session saves a version so the author can go back. The app shows what changed and where the story is still blurry. The memory layers from section 4 are built here. _Status 11 Nov 2026: what changed (`diff.ts`) and the three memory layers (`memory.ts`: fundamental, summary, focus around one unit, with the author's own words always included) exist and are tested. Nothing calls the layers yet; step 3 and 4 are their first users, and today's whole-draft build still sends everything._
3. **Change the fundamental.** A structural change shows its consequences, keeps what's compatible, and reworks what breaks, after the author sees the list. _Built 11 Nov 2026 (`change.ts`, `change.server.ts`, the "Change something fundamental" panel in Book): the author states the change, Storymatic lists what to rework, remove or add and what stays, and only on approval rebuilds a new version with the change as an approved, verbatim author decision. The analysis currently reads the full draft; the memory layers will be used when drafts outgrow the context._
4. **Learn from details, and hand off to Draften.** Scene plans go out to Draften, prose comes back, and characters update. _First version 12 Nov 2026: Book can copy each unit's scene brief as Markdown (`brief.ts`) for Draften, and "Learn from the written pages" reads every scene written in Manuscript and proposes updates (rework, add, remove, or "growth or mistake?" for a moment that goes against the draft); the author ticks which to apply and a new version is built. Learned updates are marked "deduced", never "said". Next: take Draften's core out of its repo and insert it into Manuscript (Draften itself unchanged), which replaces copy-and-paste; see `docs/DRAFTEN_CORE_PLAN.md`._

Deferred until there is a draft worth protecting: background job infrastructure, storage migration and a full archive format. A saved version per session covers safety until then.

## 7. How we know it works

After step 1 the author talks for ten minutes about a story they really have in their head and reads the result. The test: **does it feel like their story, even if it's wrong in many places?** Use the synthetic Flood Ledger fixture (`tests/fixtures/storymatic/`) for repeatable checks, and the author's own stories for the real judgment.
