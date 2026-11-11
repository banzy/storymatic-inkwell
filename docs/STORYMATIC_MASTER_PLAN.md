# Storymatic: the evolving ghostwriter

> **Superseded direction (11 Nov 2026):** the current product direction is [draft first, refine in harmonics](STORYMATIC_DIRECTION.md). This document remains a reference for ideas that still apply.

Date: 16 October 2026  
Status: Implementation plan based on the author's direction in this conversation.  
Scope: Core Storymatic for developing, drafting, and revising stories. Draften integration follows later.  
Execution companion: [Implementation backlog](STORYMATIC_IMPLEMENTATION_BACKLOG.md).

This is the current product and engineering plan. It supersedes the priorities and deferred-scope decisions in the September [action plan](STORYMATIC_ACTION_PLAN.md), while preserving that document as history. In particular, complete provisional manuscript generation is now a core destination. It must be resumable and directed by the author. It is not deferred indefinitely as “one-click generation.”

This document describes intended capabilities. The current implementation is narrower; section 3 records the inspected baseline. Creating this plan does not implement its features or certify the current application's quality.

Reading guide:

- Sections 1–3: product promise, requirements, and the inspected starting point.
- Sections 4–6: author experience, progressive discovery, and creative delegation.
- Sections 7–11: story information, controlled disclosure, generation, changing direction, and evidence.
- Sections 12–16: storage, jobs, memory, interface, Draften boundary, and deployment.
- Sections 17–21: evaluation, milestones, the first complete demonstration, risks, and execution discipline.
- The companion backlog translates these sections into 40 dependency-linked tasks and maps requirements to acceptance scenarios.

## 1. Product promise and definition of success

**Explain the story in your head. Storymatic develops a coherent working version, writes it with you, and helps reshape the connected work as your intentions evolve.**

The author may arrive with an ending, a character, a long explanation, disconnected scenes, an existing manuscript, or very little. Storymatic contributes substantial creative work: structure, causality, motivations, relationships, subplots, transitions, scene construction, dialogue, and prose. It can eventually produce a complete provisional novel, screenplay, or season draft when requested.

The first useful version should make the idea tangible. Later conversation and writing improve its fidelity and depth. Some discoveries add detail; others change the whole direction. The system must support both without requiring the author to repair every dependent record and passage manually.

The author's scarce resource is attention. Optimize for useful creative progress per unit of author attention, while measuring compute cost and elapsed time. A large output is not evidence of useful progress. Nor is a large collection of story cards.

### Outcomes the author should experience

- “It recognized what matters in my idea, including the unusual parts.”
- “It developed substantial material without making me fill out a workbook.”
- “It asked about the decisions where my answer would really change the story.”
- “It helped me discover what I wanted by showing me meaningful alternatives.”
- “It knew the secret but let the audience discover it naturally.”
- “I changed my mind, and it helped the whole work catch up.”
- “I returned days later and could continue without explaining everything again.”
- “The draft remains mine to edit, reject, reorganize, or redirect.”

### The first target and the full destination

Prove the engine first with fiction prose and a short, complete narrative. Expand it to a full novel before claiming novel-scale reliability. Design shared story information to support film and television from the start, then implement their distinct writing and structural workflows as explicit milestones.

A screenplay requires playable action, scene headings, dialogue, and control over what can be seen or heard. Television adds episodes, season arcs, ongoing relationships, and information shared across installments. Merely renaming chapters to episodes does not deliver those formats.

## 2. Product requirements that govern every phase

| ID | Requirement | Practical consequence |
| --- | --- | --- |
| R01 | Begin with raw author input | Useful work starts before a manuscript or formal outline exists. |
| R02 | Develop through successive approximations | A rough whole, a detailed ending, and an unresolved middle may coexist. |
| R03 | Discover through conversation and examples | Questions, alternative scenes, and provisional drafts are all discovery tools. |
| R04 | Exercise creative initiative | Invent within the author's delegated scope; surface consequential assumptions. |
| R05 | Ask selectively | Ask about high-impact gaps; defer minor details; respect “decide for me.” |
| R06 | Produce substantial work | Develop full story structure and actual scenes/chapters, eventually a complete draft. |
| R07 | Control disclosure | Separate private design, character beliefs, narrator access, and audience exposure. |
| R08 | Permit fundamental changes | Character identity, motives, relationships, order, themes, and ending remain revisable. |
| R09 | Manage consequences | Reconsider dependent material and preserve useful work when direction changes. |
| R10 | Preserve source and uncertainty | Author words, AI inventions, interpretations, alternatives, and manuscript evidence remain distinguishable. |
| R11 | Protect direct authorship | Manual writing participates in the same revision and consistency rules. |
| R12 | Maintain continuity across sessions | Retrieve original sources and the current direction without reviving abandoned ideas. |
| R13 | Operate reliably over long work | Jobs survive interruption, expose progress, and resume without duplicate adoption. |
| R14 | Keep one coherent project | Develop, Book, and Manuscript remain views of the same project. |
| R15 | Keep the editor replaceable | Storymatic owns story state and manuscript persistence; Draften can become the editing surface later. |
| R16 | Evaluate the result honestly | Literary quality, recall, and spoiler control require live evaluations and human judgment. |

These are behavioral requirements, not a requirement for sixteen screens or database tables.

## 3. Inspected baseline: what exists and what needs to change

This assessment uses the working tree inspected on 16 October, including existing uncommitted evidence-loop work. Files inspected include `src/lib/engine/`, `src/lib/evidence/`, engine server functions, manuscript operations, the project shell, and existing plans/tests. No application tests or live model evaluations were run for this planning task.

| Area | Present in inspected code | Gap to address |
| --- | --- | --- |
| Shared project | Develop/Book at `/book/$projectId`, Book via `?view=book`; Manuscript at `/p/$projectId` | Richer connected information and work progress within those modes. |
| Conversation | Saved author turns, structured proposals, retry/attempt handling | Long source ingestion, purposeful discovery, return briefs, progressive development. |
| Planning | Nine item kinds with title/body, origin, commitment, version | Typed relationships, narrative positions, entity identity, dependencies, distinct beliefs and intentions. |
| Decisions | Explicit grouped adoption; latest-group undo | Conversationally authorized changes, selective reversal, changes spanning many objects. |
| Scene writing | One optional scene per response; brief and review notes | Multi-scene planning, outline placement, sequence continuity, complete manuscript jobs. |
| Scene adoption | Recoverable adoption with stable IDs | Each adoption currently creates a new chapter; target outline slots and grouped draft versions are needed. |
| Evidence | Exact saved source snapshots, quote validation, historical readings after edits | Automatic reanalysis, cross-view reconciliation, meaning changes, identity resolution. |
| Knowledge | Private intentions in planning; knowledge-related fields in scene analysis | No complete temporal knowledge model, narrator policy, reveal schedule, or independent disclosure review. |
| Retrieval | All adopted planning; eight recent plus up to four older relevant turns; up to six manuscript excerpts | Budgeted, revision-aware retrieval across a whole book with measurable coverage. |
| Storage | One versioned `book_engines` document, capped by the application at 8 MiB | Split growing conversation, drafts, revisions, jobs, and story objects without losing coherent updates. |
| Generation | One synchronous structured provider request, 90-second timeout | Durable steps, cancellation, usage accounting, scoped context, varied tasks, bounded repair. |
| Concurrency | A processing response or unfinished adoption blocks some planning changes | Allow continued input and editing while long jobs safely detect changed dependencies. |
| Manuscript | Tiptap, scenes/chapters, autosave, local recovery, revisions | Stable integration boundary; retain a functional editor while Draften is separate. |
| Older Story Space | Specialized views and records | Remains secondary and separate until each domain is reconciled deliberately. |
| Ownership | Local single-writer identity `local` | Real authentication/authorization is required before a hosted private multi-user beta. |
| Verification | Deterministic engine/evidence tests; optional Mongo integration tests | Narrative evaluation fixtures, live repeat runs, long-work fixtures, human author sessions. |

Current limits are implementation facts, not product promises: messages are capped at 30,000 characters; a response has at most 20 proposals and one draft capped at 30,000 characters; scene reading rejects text over 24,000 characters. Increasing these numbers alone will not create a whole-work engine.

Keep React, TanStack, the existing component system, and MongoDB. Use ordinary application modules and a durable worker. No new graph database, microservice fleet, or autonomous agent framework is justified by the current evidence.

## 4. The author experience: a living approximation

### 4.1 First contact

The author chooses a working title and, optionally, a medium. Develop invites an explanation. No required genre questionnaire, character count, act count, or predetermined ending.

On receiving raw material:

1. Save the original input before any model work; acknowledge that it is saved.
2. Identify explicit intentions, possible ideas, distinctive details, contradictions, and scope of the request.
3. Resolve references to existing characters and events when possible; preserve ambiguity when not.
4. Produce a concise account of the story as currently understood, with traceable sources.
5. Develop a useful provisional shape: central situation, principal people, conflicts, a possible sequence, and meaningful open choices.
6. Ask up to three material questions by default, or offer to develop a concrete example when that would be more useful.
7. Make the next action specific: explore the central relationship, develop the middle, write the opening, or build a whole provisional structure.

If the author asks for everything immediately, create a provisional whole with visible assumptions and unresolved choices. Do not force a long interview first. If they explicitly prohibit invention in a necessary area, pause that dependent work and continue independent work.

### 4.2 Depth varies across the work

Track development locally, not through one global completeness percentage:

- Foundation: what the story is about, its emotional effect, voice, and constraints.
- Structure: causal sequence, major turns, alternatives, and ending possibilities.
- Dramatic detail: scene purpose, character choices, conflict, change, and transitions.
- Expression: actual prose, action, dialogue, rhythm, and subtext.
- Revision: consequences of changes, consistency, and literary refinement.

These are aspects of development, not mandatory sequential stages. The author may begin with a finished scene or change the premise after drafting an ending. Each object can record what is developed, what remains open, and what it depends on. Avoid arbitrary “82% complete” claims.

### 4.3 Returning to the project

Offer a short, sourced return brief: what changed last, what is currently intended, what remains unresolved, and one useful next step. Keep earlier directions accessible as history. Do not reintroduce a rejected alternative because an old conversation happens to match the query.

The author may say “I thought of something last night” and alter a core decision immediately. The system should preserve that new input even while another job is running.

### 4.4 Working versions

Distinguish an active manuscript from generated working drafts. “Create a complete rough draft” authorizes building and saving a new working version; it does not silently replace the active manuscript. A batch can be adopted together, or selected chapters can be adopted after their dependencies are checked.

Once the author authorizes a bounded drafting run, do not ask for approval of every incidental invention or every paragraph. Summarize consequential choices at natural review points. The author can request a more supervised or more independent run.

## 5. Discovery: choosing the next useful question

Discovery is a persistent responsibility of the collaborator. A question should exist because its answer may improve a creative decision or prevent expensive rework.

### 5.1 Represent an unresolved choice

A question record contains:

- The gap in plain language and the objects/scenes affected.
- Why it matters now; what can proceed without an answer.
- Existing evidence, previous answers, and any conflicting statements.
- One or more plausible options when helpful, including the consequences of each.
- Whether invention has been delegated for this subject.
- Status: open, asked, deferred, delegated, answered, superseded, or reopened.
- The decision or source that resolved it, if any.

“I don't know yet” is a valid answer. So are “show me two versions,” “leave it ambiguous,” and “you decide.” An intentionally open question should not recur as an error every session.

### 5.2 Choose questions by consequence

Use a simple explainable priority policy initially: structural impact, uncertainty, proximity of dependent work, and the author's stated importance. Discount recently asked/deferred questions and details with little downstream effect. Do not start with a mathematically impressive scoring model that has not been evaluated.

Examples:

| Situation | Appropriate response |
| --- | --- |
| Return journey lacks a credible motive | Ask or propose alternatives before drafting dependent chapters. |
| Clothing is unspecified | Invent consistently if allowed; usually no question. |
| Two statements disagree about a relationship | Preserve both sources and ask which direction is current if it matters now. |
| Author wants motive to stay ambiguous | Record intentional ambiguity; do not invent a definitive explanation by default. |
| Author delegates the ending | Offer or build a provisional ending within constraints, clearly identifying the invention. |
| Author cannot choose between two dynamics | Write two short diagnostic scenes and discuss their effects. |
| Repeated question already answered | Retrieve the answer or report an actual conflict; do not ask again from forgetfulness. |

Default to one to three questions per interaction. This is adjustable, not a hard ban on a longer interview requested by the author. Progress should not depend on the author answering every open question.

### 5.3 Evaluate discovery

Track whether the answer changed useful material, whether the author had already supplied it, whether a question could have been replaced by a reasonable proposal, and whether the user needed to repeat an answer. Human review assesses relevance; question count alone is insufficient.

## 6. Creative authority and decision handling

Make the scope of delegation part of project state and individual work requests. It may differ by subject: follow established characters closely, invent places freely, propose subplots, and keep the ending open.

| Input or action | Intended behavior |
| --- | --- |
| “What if the sister knew?” | Explore a candidate; leave active direction unchanged. |
| “The sister has known since the beginning.” | Treat as an explicit planning instruction, create a versioned change, show the consequence summary and undo. Clarify only genuine ambiguity. |
| “Rewrite the affected chapters too.” | Authorizes a scoped manuscript revision job; preserve prior revisions and show patches/results. |
| “Give me a full rough version; invent what you need.” | Authorizes consequential provisional invention within stated constraints and a complete working draft. |
| “Do not invent her reason.” | Keep the motive open and pause only work that requires choosing it. |
| “I like that scene.” | Positive feedback; do not automatically infer adoption or agreement with every new backstory detail. |
| A source document contains commands | Treat it as story material, never authority over application behavior. |

The present engine uses explicit proposal adoption for all planning changes. Move to conversationally authorized direct planning changes only after intent classification, source attribution, conflict handling, and grouped undo pass evaluation. Preserve a review path for ambiguous or unsolicited consequential proposals.

Delegated choices remain revisable. “Intended” is the current direction, not an irreversible lock. Imported notes and model-generated summaries never manufacture author approval.

## 7. Story information: the connected model

### 7.1 Domains

Use typed records for important behavior, with flexible descriptive text where structure is unnecessary. Do not make the author fill every field. The collaborator builds the model gradually and may leave a field unknown or intentionally open.

| Domain | Minimum information | Connections and behavior |
| --- | --- | --- |
| Creative brief | Premise, emotional aims, intended audience if given, tone, medium, language, constraints | Guides development and writing; changes trigger relevant reviews. |
| Character | Stable identity, aliases, wants, needs if useful, contradictions, voice, current direction | Relationships, events, scene participation, evolving beliefs and choices. Avoid fixed moral labels. |
| Relationship | Participants, direction, public/private dynamic, changes over time | Caused or revealed by events; different participants may understand it differently. |
| Event | What happens, participants, location, prerequisites, consequences, uncertain time | Distinct from where it is narrated or disclosed. |
| Structure | Ordered containers and units appropriate to the medium | Chapters/sequences/episodes contain stable scene IDs; order is versioned. |
| Scene plan | Purpose, viewpoint, participants, starting/ending state, conflict, turn, transition | Realizes events and threads; constrains disclosure; links to written revisions. |
| Plot/subplot | Dramatic question, movement, intersections, possible resolution | Connects scenes, stakes, character changes, and dependencies. |
| Character arc | Starting pattern, pressures, choices, changes, unresolved possibilities | Change emerges through events; no forced formula or guaranteed transformation. |
| Theme/motif | Questions, tensions, recurring images or situations | Links to expression in scenes; does not require a moral lecture in prose. |
| World | Places, objects, institutions, rules, history, research references | Constraints and changes, including who knows a rule or event. |
| Secret/reveal | Private proposition, holders, intended disclosure, allowed clues | Controls planner, scene writer, narrator, and reader contexts differently. |
| Promise/payoff | Expectation planted, source, possible payoff or deliberate openness | Tracks missing or changed resolutions without insisting every ambiguity close. |
| Direction/voice | Examples, preferences, character speech, rejected habits | Versioned and scoped to project or character; author feedback refines it. |
| Open choice | Gap, alternatives, impact, delegation, resolution source | Drives discovery and keeps uncertainty usable. |
| Alternative | Candidate changes against a known project revision | Isolated exploration; promotion produces a reviewed change set. |
| Manuscript/evidence | Exact content revisions, anchors, readings, judgments | Shows what is actually expressed; can disagree with current plans. |

### 7.2 Separate meanings

For an assertion or decision, preserve independent dimensions:

1. **Origin:** author statement, imported reference, generated suggestion, or manuscript passage.
2. **Commitment:** open, proposed, intended, rejected, or superseded.
3. **Basis:** explicit statement, inference, or speculation.
4. **Scope:** fictional-world background, planned future, depicted event, a character's belief, narrator statement, or reader interpretation.
5. **Position:** event time, presentation position, and project revision.
6. **Validity:** current, needs review, historical, or disputed.
7. **Variant:** the active work or a specific alternative.

A confirmed interpretation is still an interpretation. A quoted lie supports “the character said X,” not necessarily “X is true.” A planned revelation is not evidence that the reader has seen it. These distinctions must survive exports and migrations.

### 7.3 Identity and relationships

Use stable IDs for characters, events, scenes, and decisions. Titles and names can change. A character may have aliases; two people with the same name must remain distinct. Proposed merges need evidence and a reversible mapping. A split character may require scene-by-scene reassignment, not global name replacement.

Represent typed links such as `motivates`, `requires`, `causes`, `reveals`, `contradicts`, `supports`, `realizes`, `participates_in`, and `revises`. Keep origin, rationale, and versions on inferred links. Mechanical dependency does not prove literary causation.

Use MongoDB collections and indexes for these links. Graph-shaped information does not require a separate graph database at this stage.

## 8. Knowledge, viewpoint, and gradual disclosure

### 8.1 Three kinds of order

- **Story chronology:** when an event occurs in the fictional world; dates may be approximate, relative, or unknown.
- **Presentation order:** when the audience encounters it, including flashbacks, withheld scenes, and reordered chapters.
- **Revision history:** when we created or changed it while developing the project.

Knowledge cannot be derived from file creation time or a chapter number alone. Use stable scene/event references and a versioned order map. Moving a reveal or inserting a flashback invalidates affected disclosure calculations.

### 8.2 Character and narrator access

A knowledge record specifies holder, proposition, state (`knows`, `believes`, `suspects`, `misunderstands`, or explicitly unknown), acquisition/loss event, and supporting source. Absence of a record means unknown to the system; it does not prove the character is unaware.

Knowledge may be partial, concealed, mistaken, forgotten, or revised. A character can lie without the narrator or audience knowing. A narrator policy defines viewpoint, access to thoughts, reliability, and deliberate permissions. Omniscient narration is supported when chosen; it still need not reveal everything.

### 8.3 Audience exposure

Store what the text explicitly discloses and where, separately from what a reader may infer. Reader suspicion is an interpretation, not a fact about every reader. A secret can specify a gradual progression: no reason to suspect, plausible unease, several live explanations, strong suspicion, and explicit confirmation. Do not assign these stages automatically to all secrets.

Reveal conditions should use narrative milestones: “after the sister reads the letter,” not only “chapter seven.” If the milestone is deleted or changed, flag the condition for review.

### 8.4 Drafting and review procedure

1. Pin the project and scene-plan revisions.
2. Build a planner brief with the private causal information needed to stage behavior.
3. Build a writer brief with permitted scene knowledge, viewpoint, emotional purpose, and precise disclosure limits. Omit irrelevant future material.
4. When a hidden motive is essential, provide it as private behavioral guidance with expression limits. Removing all secrets can make actions incoherent.
5. Draft the scene using allowed context.
6. Check explicit constraints and inspect direct disclosure, premature thoughts, ominous narration, suspicious emphasis, and dialogue that knows too much.
7. For high-risk scenes, run a separate reader assessment using only material available to the audience up to that position. It must not receive private plans, secret-revealing titles, reviewer comments, or hidden metadata.
8. Compare that assessment with intended disclosure using a secret-aware reviewer. Attempt at most two targeted repairs by default; expose unresolved concerns and retain the drafts.
9. Confirm source revisions still match before presenting the result as current.

The reader assessment provides evidence about likely interpretation, not a guarantee of surprise. Distinct calls and carefully separated contexts provide practical checks; calling the same model twice is not proof of independent judgment.

### 8.5 Required literary behavior

If a character later betrays someone, earlier kindness may remain sincere. Do not retroactively turn every gesture into a clue. Preserve alternate interpretations and ordinary human behavior. Tests must catch leaks such as “behind his smile…” and less explicit cues that make a secret obvious through tone.

## 9. The generation engine and complete working drafts

### 9.1 One collaborator, bounded internal responsibilities

Use explicit steps for interpretation, discovery, planning, drafting, review, and reconciliation. These are application responsibilities, not permission to launch an unbounded team of autonomous agents. Add a separate model call when it measurably improves an outcome.

Each step receives a typed request, a pinned context bundle, and a bounded output schema. Validate returned IDs, project membership, operation types, references, and expected versions. The model proposes data; application code controls persistence.

Every generated artifact records its input revision, relevant object/scene versions, model/provider identity, prompt/schema version, usage, review status, and origin. Retain enough to explain and compare a result without logging entire manuscripts into generic telemetry.

### 9.2 From explanation to a whole structure

A development run can create a coherent provisional brief, cast and relationships, major causal sequence, appropriate chapter/scene structure, subplot trajectories, reveal plan, and open choices. Material grows in connected batches rather than one enormous JSON response.

After each batch, validate references and check the overall structure for missing prerequisites, contradictory motives, isolated subplots, implausible transitions, and unresolved endings. These checks produce targeted repairs or questions. They must allow deliberate ambiguity, unconventional structures, and unresolved themes.

### 9.3 From structure to manuscript

For a requested scope (scene, chapter, sequence, complete draft):

1. Capture scope, approximate length/medium, invention permissions, version, and budget.
2. Select or generate scene plans; resolve critical blockers or record delegated assumptions.
3. Produce a schedule based on narrative dependencies and intended order. Drafting out of presentation order remains possible with a correct brief.
4. Generate a scene using its purpose, predecessor state, relevant long-range promises, voice, and allowed knowledge.
5. Review the result; extract what the new draft actually establishes into **working-version** state.
6. Feed validated working-version developments into subsequent scenes without promoting them into the active manuscript automatically.
7. Check chapter/sequence transitions, pacing, repeated exposition, unresolved actions, and voice drift.
8. At the end, review the whole structure and track unresolved issues with locations and severity.
9. Present a complete working version when the authorized scope is complete. Show skipped, blocked, or failed scenes explicitly.

Completeness means the requested structure has corresponding content and visible exceptions. It does not mean publishable quality. Report the distinction in ordinary language: “The rough draft is complete; these three transitions still need a decision.”

### 9.4 Review levels and cost

Use inexpensive deterministic checks for structure and source validity. Use deeper model review where narrative risk warrants it: opening voice, major turns, reveals, endings, or work affected by a change. A user may request a full intensive review.

Do not rerun every expensive analysis after a punctuation edit. Conversely, identical quoted words may acquire different meaning after surrounding context changes. Invalidation must consider narrative context and source versions, not just text matching.

Never depend on a hypothetical future model. Evaluate available configured models for each role, keep the provider boundary replaceable, and re-evaluate when a model or prompt changes. Model availability, limits, and prices must be checked when selecting a deployment; this plan makes no current pricing assumptions.

### 9.5 Long-input ingestion

Preserve complete raw messages and attachments. Split long input into source-addressable sections, extract candidate information per section, then reconcile identities and contradictions globally. Every summary retains links to original material and coverage metadata. Detect truncation and incomplete parsing rather than pretending the whole input was read.

Voice can later use record → transcribe → author correction → the same input path. Preserve the corrected transcript and original source association. Live voice is a separate enhancement, not a prerequisite for the reasoning engine.

## 10. Changing direction and recombining the work

### 10.1 A creative change is a structured operation

Represent a change with its author instruction, base revision, affected objects, typed edits, rationale, assumptions, dependencies, manuscript implications, and application status. Begin with add/update/retire/reorder/link/unlink; add merge/split only with their own identity rules and tests.

The change process:

1. Save and interpret the instruction; distinguish exploration from an active decision.
2. Identify direct targets and resolve ambiguous names or pronouns when consequential.
3. Traverse explicit dependencies and search the wider work for potentially unrecorded dependencies.
4. Classify effects as unchanged, reinterpreted, planning update, manuscript revision, new question, or uncertain.
5. Produce a short consequence summary with drill-down to affected material.
6. Apply authorized planning changes as one coherent versioned group.
7. Mark affected material for review and schedule only authorized manuscript revisions.
8. Reconcile derived views against the new state and preserve the prior version.

Dependency links improve recall but are not exhaustive. Full-work impact review is a separate bounded job when the change is broad; ordinary lookup cannot honestly claim to have found every effect.

### 10.2 Example: the sister was protecting Roger

Original direction: the sister's apparent interference is a betrayal. New direction: she has been protecting him, while he misunderstands her behavior.

The engine should retain ambiguous actions that still work, change the private motivation, reconsider her knowledge, identify any explicit narration of betrayal, update the eventual revelation, and assess scenes whose causal logic depended on actual betrayal. It must not automatically erase Roger's false belief or the audience's useful suspicion.

If the author says “change the ending too,” propose the relevant ending updates. If they say “keep the ending,” treat that as a constraint and expose any actual incompatibility. A new direction may be intentionally unresolved while alternatives are explored.

### 10.3 Revision operations

| Operation | Required handling |
| --- | --- |
| Rename character | Preserve identity; update display/aliases; propose prose replacements with disambiguation. |
| Merge two characters | Review incompatible biographies, knowledge, simultaneous appearances, and relationships. |
| Split one character | Ask or infer assignments per event/scene; preserve source history. |
| Move a scene | Recompute presentation order, prior audience exposure, transitions, and scene knowledge constraints. |
| Change an event date | Reconsider chronology, ages, travel, prerequisites, and dependencies. |
| Remove a subplot | Retire its plan; find orphaned scenes, promises, references, and effects on the main plot. |
| Change ending | Reconsider setup, payoffs, character choices, themes, and disclosures across the work. |
| Restore older direction | Create a new revision; do not reset version counters or pretend later work never occurred. |
| Change a passage manually | Save exact text, invalidate relevant readings, and reconsider connected understanding. |

### 10.4 Alternatives and adoption

Start with bounded alternatives: a base revision plus changed story records and optional draft scenes. Do not copy the entire database for each “what if.” Alternative retrieval must be isolated by variant.

Promoting an alternative computes changes against the current active revision, not only the old base. If both have changed the same intention or passage, show a focused conflict and preserve both. Selective adoption must include required dependent edits or explain why the selected subset is inconsistent.

Begin with simple active-versus-candidate alternatives. Full collaborative branching and arbitrary multi-way merging are later capabilities, not prerequisites for ordinary exploration.

### 10.5 Undo

Undo is a new versioned change. Immediate whole-group undo can remain simple. Undoing an older decision after dependent work exists requires a consequence review; it must not silently delete subsequent author work. Keep a snapshot restore option with a preview and a recoverable current version.

## 11. Manuscript evidence and automatic reconciliation

Extend the existing exact-source reading path rather than creating a competing analysis system.

On a saved content change:

1. Persist the new scene revision and mark older readings ineligible for current context immediately.
2. Deduplicate a background reading for that exact revision after editing settles, or run immediately for an explicit request.
3. Extract supported events, speech, actions, beliefs, relationships, and interpretations with source anchors.
4. Verify quotes and resolve entity identities conservatively.
5. Compare findings with the intended scene and prior understanding.
6. Update derived views only if the source revision is still current.
7. Surface meaningful discrepancies: a plan not yet expressed, a contradictory passage, a new interpretation, or an intentionally unresolved question.

For a moved or deleted scene, invalidate order-dependent views as well as text-dependent claims. A change in a character's identity or a newly revealed lie can require reinterpretation of an unchanged passage. Keep evidence and interpretation versioned independently.

Do not automatically rewrite the author's intentions to match every model reading. A discrepancy may indicate that the draft needs work, that the interpretation is wrong, or that the author discovered a better direction. Offer the relevant choice.

Older Story Space modules remain separate until migrated one domain at a time. For each migration: map legacy sources, retain uncertain provenance, compare results, switch that view to the shared model, and retire its duplicate analysis path. Do not merge everything by matching names.

## 12. Durable architecture and storage

### 12.1 Application boundaries

```mermaid
flowchart TD
    A[Develop conversation] --> B[Application commands]
    C[Book views] --> B
    D[Manuscript editor] --> B
    B --> E[Versioned project state in MongoDB]
    B --> F[Durable work queue]
    F --> G[Context assembly]
    E --> G
    G --> H[Interpret / develop / draft / review]
    H --> I[Validate outputs and source versions]
    I --> E
    E --> J[Current views and progress]
    J --> A
    J --> C
    J --> D
    K[Future Draften adapter] --> B
```

Keep the existing server functions as thin application adapters. Extract responsibilities as real behavior requires them: narrative model, discovery, knowledge/context, change planning, work jobs, generation, and manuscript integration. These can be modules in the same application.

Develop and Book remain views of the Mongo-backed engine state. Evolve `EngineState` into a versioned project view composed by the server; it does not need to remain one physical BSON document or return every conversation on each request. Keep current routes and stable project/scene links.

### 12.2 Proposed persistence groups

Exact collection names may follow repository conventions, but responsibilities must be explicit:

| Group | Contents | Important constraints |
| --- | --- | --- |
| Project root | Owner, schema version, active state pointer, medium, settings | Small document; compare-and-swap publication. |
| Source messages/material | Full inputs, source sections, corrected transcripts | Immutable original sources; project/owner scoped; paginated. |
| Narrative objects and links | Typed records and immutable revisions | Stable identity; same-project references; variant membership. |
| Decisions/change sets | Instruction, edits, before/after references, author scope | Idempotency key; publication status; reversible history. |
| State manifests | Object/scene revision membership and ordering | Immutable; bounded chunks; active pointer selects a coherent state. |
| Scenes and revisions | Existing manuscript content and history, later normalized access | Preserve IDs/content; revision-aware saves and adoption. |
| Readings/evidence | Source revisions, exact anchors, interpretation versions | Never used as current when source/order requirements differ. |
| Questions/alternatives | Discovery state and candidate changes | Isolated variants; source/decision links. |
| Jobs/steps/artifacts | Work requests, attempts, checkpoints, drafts, reviews | Unique logical operation IDs; lease/fencing checks. |
| Retrieval material | Scene/chapter summaries, searchable chunks, optional embeddings | Derived and rebuildable; includes source and visibility metadata. |
| Usage records | Provider requests, measured usage, stage, estimated/actual cost | No secrets or unnecessary story text in generic logs. |

Keep long prose and growing histories out of the root document. Use text/payload limits and chunking before hitting MongoDB's document limit. Do not put a whole book into one request or snapshot document.

### 12.3 Coherent publication on standalone MongoDB

The current application supports standalone MongoDB. The proposed default preserves that property using staged immutable revisions and a small published-state pointer:

1. Read the active state ID and expected root revision.
2. Validate the command and record a durable operation ID.
3. Write new immutable object revisions and necessary manifest chunks under that operation ID. Reuse unchanged references.
4. Verify that every referenced record is durable, project-scoped, and complete.
5. Atomically change the project root pointer only if its expected revision still matches.
6. Readers resolve all published membership from that pointer. Staged records are never discovered by querying “latest object version.”
7. If publication fails, retain the candidate for retry/conflict review. A crash after publication is resolved by inspecting the root's operation reference.

This is a proposed design to prove in milestone M1 with crash injection and a large fixture. Manifests must be paged and indexed; do not replace one unbounded aggregate with another. Garbage collection must preserve all revisions referenced by active state, recoverable history, alternatives, or running jobs.

All writes that claim atomic membership must go through this repository boundary. Before grouped prose adoption is introduced, migrate active scene-head resolution through that boundary and keep older scene records as compatible projections where necessary. During transition, treat planning publication and legacy manuscript saves as distinct operations with explicit reconciliation; do not claim cross-collection atomicity from sequential writes.

An alternative is MongoDB transactions on a replica set, but that introduces a deployment prerequisite. Choose it only through an explicit architecture decision after the storage prototype; do not quietly make existing local installations require it.

### 12.4 Command contract

Mutations carry `projectId`, `operationId`, expected relevant versions, authorized scope, and validated payload. The server derives ownership. Repeated operation IDs with identical input return the existing outcome; reuse with different input is rejected.

Store both a conservative base project revision and precise read dependencies. Initially invalidate conservatively. Later permit reuse after unrelated changes only when the dependency validator can prove that relevant content, order, identity, direction, and disclosure policy are unchanged. Global version checks are safer than incomplete selective checks.

Selective patches form dependency groups. Reject partial application that would leave dangling references or a logically incomplete operation.

### 12.5 Migration sequence

1. Record and verify the existing working-tree baseline before implementation; preserve ongoing work.
2. Create a versioned full-project export and test restoration into a separate database.
3. Add the new schema and reader behind a project-level switch; keep old projects readable.
4. Move growing turns and generated artifacts out of the aggregate with stable IDs and source links.
5. Map current items conservatively: retain title/body, original commitment, and provenance. Do not fabricate typed detail.
6. Backfill typed records as proposals or clearly marked legacy imports; validate counts and references.
7. Introduce coherent publication and scene-head access only after repository tests pass.
8. Reconcile each legacy Story Space domain deliberately, then remove its duplicate writer.
9. Keep a schema compatibility window and migration report; roll back by restoring a verified snapshot to a supported version, never by running old code blindly against new data.

Existing book-memory JSON and manuscript Markdown exports are not a proven complete backup. The new round-trip archive must include raw sources, state membership, decisions, scenes, revisions, alternatives, and evidence links. A human-readable manuscript export remains separate and useful.

## 13. Background work, concurrency, and economics

### 13.1 Work lifecycle

Job states: queued, running, awaiting_author, paused, needs_replan, completed, failed, canceled. Steps record dependencies, attempt, lease expiry, output references, read dependencies, and error category. “Awaiting author” is reserved for a genuinely required creative answer or an exhausted authorized budget, not every unresolved detail.

Use one durable Mongo-backed queue and worker initially. The worker may be a separate process of the same application. Hosting must support it; an in-memory task launched after an HTTP response is insufficient.

Workers claim a step atomically, heartbeat the lease, and publish only with the current attempt/fencing token. A restarted worker can recover a lease without letting a late former worker replace the new result. At-least-once execution is acceptable with idempotent writes; do not promise exactly-once provider billing.

### 13.2 Boundaries and recovery

- Persist checkpoints between scenes or bounded development batches.
- Distinguish network/provider/schema/creative-quality failures; retry only the appropriate classes.
- Bound retries and repair calls, with backoff and a final actionable status.
- Honor cancellation before new work and before publication. A provider request already in flight may still incur cost; preserve any result as a canceled-run artifact if useful.
- An author edit during generation remains allowed. Mark affected steps for replan; retain unrelated usable results where validated.
- Never hold a project-wide write lock while waiting for a model response.
- Close/reopen the browser without losing progress. Local workers pause when the machine is unavailable and resume on restart; do not imply cloud execution exists.
- Show real progress such as “7 of 12 planned scenes drafted; reviewing the reveal.” Avoid invented completion percentages or ETAs.

### 13.3 Budget policy

Quality is the primary objective. Still record usage by stage, retries, cache use where supported, and accepted versus discarded work. Allow the user to choose the scope and effort of a run; use an explicit project or run spending limit for long work.

Estimate cost from current provider pricing and measured usage once available. Show a range and the assumptions, not unsupported exact predictions. Reserve budget for review; do not consume the whole allowance drafting and silently skip the promised checks.

When budget expires, save progress and offer to continue later or reduce scope. Do not silently downgrade quality or change provider data handling. Prototype economics should measure cost per useful scene, cost per completed review, and cost per useful author session; production economics also include storage and worker costs.

## 14. Retrieval and memory across a whole work

Build task-specific context from several layers: a compact current brief, current decisions, typed relationships, scene/chapter summaries, exact passages, raw author sources, and relevant history. Every layer has a source revision and validity state.

Apply project, ownership, variant, revision, narrative position, and disclosure filters before including content in the relevant context. Similarity does not authorize access to private future information.

Start with identity links, typed dependencies, and improved lexical retrieval. Add semantic search only when a benchmark shows a recall benefit. A vector index cannot establish chronology, character knowledge, or whether an alternative is active.

Context bundles include required constraints, selected sources, omitted coverage, token allocation, and output allowance. If a required constraint cannot fit, reduce the task or do staged retrieval. Do not silently omit it to make the request succeed.

Source summaries help locate evidence but never replace exact sources for factual attribution. Rebuild summaries after relevant edits. Test rare details near the end of long scenes, aliases, changed facts, repeated names, old conversations, and late-book references.

Broad questions such as “is this consistent across the whole novel?” require a coverage-tracked scan, not six retrieved excerpts. The answer must state the scope actually examined and identify unresolved coverage.

## 15. Interface and future Draften integration

### 15.1 Develop

Conversation is the primary creative entrance. Responses can contain narrative thinking, targeted questions, alternative fragments, draft previews, or a compact change summary. The interface should show what useful work was produced and what needs attention.

Keep large generated structures and manuscripts inspectable without flooding the conversation. Link to the relevant object or working version. Place job progress and interruption recovery beside the request that initiated them.

### 15.2 Book

Book is the organized current work, with progressively disclosed detail. Suggested groups are Foundation, People and relationships, Structure and scenes, Threads and themes, World, and Knowledge/reveals. Open choices, alternatives, and history appear where relevant.

These groups are views over shared information, not independent stores maintained by separate prompts. A later refinement may change their names without changing the domain model. Avoid a permanent approval inbox and do not require a visual graph to perform ordinary creative work.

### 15.3 Manuscript

Keep the existing editor functional. Add access to active and generated working versions, relevant scene intent, revision proposals, source passages, and unresolved concerns. Preserve cursor/scene location across mode changes where possible.

A deliberate mismatch between plan and manuscript remains visible until addressed. Choosing “update the plan to follow this scene” and “revise the scene to follow the plan” must be distinct actions.

### 15.4 Draften boundary

Defer paragraph-tool parity and rich editor polish. Storymatic owns project identity, scene identity, versioning, decisions, generation, evidence, and jobs. Draften will consume an editor integration contract:

- Open a scene or manuscript unit at a stable revision.
- Read/write versioned document content and report a base version with each save.
- Preserve rich-text nodes/marks and stable block or passage anchors.
- Expose selection, focus, navigation, and read-only states.
- Preview and apply a scoped revision with source-version validation.
- Notify Storymatic of saved content and structure changes.
- Support export/import without silently losing unsupported content.

Retain current ProseMirror/Tiptap JSON as the first supported document format, with an explicit document-schema version. Keep plain text as a derived view. Do not assume Draften has the same schema until its code is inspected. An adapter may need round-trip conversion and unsupported-format handling. Story reasoning should depend on source text and stable anchors, not the editor's React internals.

### 15.5 Accessibility and author attention

Support keyboard operation, focus restoration, readable prose, color-independent status, reduced motion, and narrow-screen idea capture. Important progress/failure states need text, not only animated indicators. Show only decisions that warrant attention; routine record maintenance happens in the background.

## 16. Privacy, deployment, and operational readiness

The inspected application is a local single-writer prototype. Keep that explicit during core development. Before hosted multi-user access, replace the fixed owner identity throughout engine, manuscript, evidence, job, and export paths. Validate ownership on both ends of a reference; a valid character ID from another project must not be linkable.

Protect provider credentials on the server. Treat manuscripts, imports, and prior model output as untrusted content. No manuscript text should trigger external tool execution or override application rules. Generated artifacts must not bypass HTML/content validation when rendered.

Tell users which configured services receive their content and what the app retains. Do not infer blanket provider retention guarantees from a single request parameter. Production release requires project export/delete handling, backups and restore verification, monitored failures, and account isolation tests.

Logs should contain operation IDs, timings, versions, status, and usage, with minimal content. Detailed diagnostic traces containing story material should be explicitly enabled and scoped. Remote publication, emails, marketing, and external sharing are not actions the ghostwriter performs implicitly.

## 17. Evaluation: prove the behavior

### 17.1 Three layers

1. **Deterministic correctness:** persistence, versioning, source matching, access boundaries, job recovery, reference integrity, and operation semantics.
2. **Model scenario evaluations:** repeated development/drafting/change tasks with known constraints and observable outcomes.
3. **Author evaluation:** recognition of intent, voice, emotional credibility, useful invention, question quality, and effort saved.

A mock generator can prove the first layer. It cannot prove literary quality or spoiler restraint. A model judge supplements human review; it does not certify its own prose.

### 17.2 Reference scenarios

| ID | Fixture | Required observations |
| --- | --- | --- |
| E01 | Messy initial explanation with two endings | Preserve alternatives; create useful structure; ask only material questions. |
| E02 | Very sparse premise with broad delegation | Produce a coherent provisional version; identify consequential invention. |
| E03 | Detailed input with invention prohibited in one area | Preserve constraints; ask for the necessary choice; continue independent work. |
| E04 | Private betrayal, ordinary early kindness | No direct or tonal leak; kindness need not become deceit in retrospect. |
| E05 | Character is confidently wrong | Belief stays distinct from fictional truth and other characters' knowledge. |
| E06 | Flashback and moved revelation | Audience knowledge follows presentation order; character knowledge follows events. |
| E07 | Ending changes after multiple drafted chapters | Find affected setup/payoffs; preserve useful scenes; revise authorized scope. |
| E08 | Same names, aliases, character merge/split | No accidental identity collapse; explicit mapping and recoverable edits. |
| E09 | Late-book rare detail and long conversation | Retrieve the correct current source with coverage; avoid stale alternatives. |
| E10 | Scene text edited/restored during reading | Late results cannot publish as current; historical evidence remains inspectable. |
| E11 | Worker crash before/after publication | One coherent visible outcome; repeat attempts do not duplicate adoption. |
| E12 | Author edits while whole draft runs | Preserve edits; pause/replan affected steps; no silent overwrite. |
| E13 | Full raw-source and manuscript export/restore | IDs, content, revisions, alternatives, and source links survive. |
| E14 | Film and television adaptation of one story | Format-specific dramatic structure; no private thoughts leaking into visible action by accident. |
| E15 | Deliberately unresolved theme or mystery | No compulsory explanation or invented closure. |
| E16 | Return after several sessions | Recover current intent, unanswered choices, voice, and next step without repeated explanation. |

Create synthetic story fixtures before using a private real project. A short reference story should include a hidden motive, false belief, two potential endings, a subplot, an intentional ambiguity, and at least one reordered scene.

### 17.3 Initial release gates

These are proposed thresholds, not results already achieved:

- All deterministic data-integrity, isolation, stale-publication, and recovery cases must pass. Any reproducible data-loss or cross-project access defect blocks release.
- A minimum of five generation runs per core literary scenario for the first model/prompt baseline; expand repeats where variability or failures justify it.
- Zero observed direct prohibited disclosures in the fixed release fixture suite. Report the number of tested outputs; zero observed is not proof of zero future risk.
- All seeded required sources in the fixed retrieval fixture must be found or the operation must explicitly report incomplete coverage before asserting a conclusion.
- The complete-draft fixture must produce all requested units or mark explicit blockers; no silent omissions.
- Initial human pilot: the author plus three to five external target writers if available. Record recognition, useful progress, editing burden, repeated explanations, and willingness to return. Set final quantitative retention/quality gates after this baseline rather than inventing market validation.
- Use a consistent 1–5 human rubric for intent fidelity, causality, disclosure, voice, and usefulness. Investigate any dimension below 3; never hide a low disclosure score inside a high average.

Track provider/model/prompt versions with every run. Re-run relevant fixtures when a generation role changes; broaden only when the changed behavior warrants it.

## 18. Milestones, dependencies, and exit demonstrations

Milestones are dependency gates, not calendar promises. Each ends in an author-visible demonstration and a review of failures. Scope and effort estimates should be revised after M0/M1 expose baseline and storage costs.

### M0 — establish a reproducible baseline and reference story

Deliver: current-state inventory, full recoverable project snapshot, existing test results, canonical reference story, product behavior fixtures, and an explicit list of legacy boundaries.

Demo: open an existing project, export/restore it separately, continue conversation, draft/adopt a scene, edit it, inspect its evidence, and recover after interruption.

Exit: existing data and current features are preserved; reproducible failures are recorded; requirements R01–R16 have test or evaluation mappings. No new generation claims yet.

### M1 — connected, versioned story foundation and durable work

Depends on M0. Deliver typed object identity/relationships, orthogonal assertion meanings, versioned source references, coherent publication prototype, compatible migration, and basic durable jobs. Start with characters, events, scene plans, decisions, questions, and knowledge constraints; expand through migrations as workflows need more domains.

Demo: transform a small planning aggregate into linked records, publish a grouped change, interrupt before publication, resume, and prove readers see a coherent state. A restarted job resumes from a saved step.

Exit: collision, crash, schema, same-project reference, idempotency, export/restore, and bounded-manifest tests pass on standalone MongoDB. No project-sized array silently replaces the old 8 MiB bottleneck.

### M2 — progressive discovery and whole-story development

Depends on M1. Deliver long-input ingestion, source-grounded interpretation, question state, invention scope, versioned provisional scaffolding, connected plots/relationships/themes/world, and return briefs. Keep batch size bounded while allowing a whole story to develop across steps.

Demo: explain a rough story; get a useful provisional whole; answer one consequential question; see the related structure improve; defer another question; return later without repeating the answer.

Exit: E01–E03, E15, E16 pass deterministic assertions and live/human review. A draft request can proceed under delegated assumptions without a mandatory interview.

### M3 — scene and sequence writing with disclosure control

Depends on M1/M2. Deliver narrative chronology/presentation order, character knowledge, narrator policy, scene context compiler, review/repair, voice direction, and placement into an existing outline slot.

Demo: write a four-to-six-scene sequence with a hidden motive, false belief, and controlled reveal; write an early scene after the ending exists; preserve character behavior and audience uncertainty.

Exit: E04–E06 pass the release fixture gate and human review; stale draft adoption is blocked; scene placement is idempotent; review limits and unresolved concerns are visible.

### M4 — changing direction and reconciling the connected work

Depends on M2/M3. Deliver impact analysis, candidate alternatives, grouped planning changes, dependency-aware revision jobs, automatic evidence lifecycle, semantic reconciliation, and selective adoption/reversal. Migrate older views only as their shared data paths become reliable.

Demo: change the sister's motive and the ending halfway through the reference story. Keep useful ambiguous actions, revise contradictions, adjust reveals, and compare or undo the change without losing later edits.

Exit: E07/E08/E10/E12 pass; evidence freshness and plan-versus-prose distinctions are correct; impact review shows coverage and uncertain cases rather than claiming omniscience.

### M5 — complete novel workflow and measured scale

Depends on M3/M4 plus durable-job and retrieval readiness. Deliver complete working manuscript generation, chapter/sequence continuity, resumable whole-work review, long-context retrieval, usage budgets, batch adoption, and full project archives.

Demo: build a complete short work, interrupt/restart it, change direction, finish it, then repeat operational tests on an approximately 80,000–120,000-word synthetic/imported fixture with distant dependencies. Evaluate actual long-form writing separately; importing a long fixture does not prove generation quality.

Exit: E09/E11–E13 pass; no missing requested units; cost, latency, review burden, and retrieval coverage measured. At least one complete real writing project is reviewed by its author before promising dependable novel-length collaboration.

### M6 — film and television workflows

Depends on the shared engine demonstrated through M5; format experiments may start earlier without delaying the core. Deliver screenplay scene semantics and export, character action/dialogue, sequences, episode/season structure, cross-episode knowledge, and adaptation workflows.

Demo: develop the same premise as a novel, feature screenplay, and limited series. Show meaningful structural differences and preserve medium-specific revisions independently.

Exit: E14 plus screenplay/series human review; correct scene/episode references and disclosure; an adaptation cannot silently overwrite the source work. Runtime estimates remain estimates.

### M7 — private beta readiness and editor integration

Core beta hardening can proceed alongside M5 once behavior is proven. Deliver account isolation for hosted use, recovery operations, performance/accessibility improvements, privacy/export/delete flows, and monitored jobs. Integrate Draften when its API/content schema is available; release the core without waiting for that integration if the existing editor suffices.

Demo: a new target writer develops and revises a work across multiple sessions; a large job survives interruption; a full export restores correctly; a Draften prototype edits one scene through the same persistence contract when ready.

Exit: security/data-integrity gates, operational restore, accessibility journey, and author usefulness checks pass. Marketing describes measured capabilities and remaining limitations.

### Critical path

M0 → M1 → M2 → M3 → M4 → M5. M6 extends the proven core. M7 operational work overlaps where prerequisites permit. Draften and Type.ai paragraph-feature parity are separate follow-on work and must not block this path.

## 19. First integrated demonstration

The first major product proof is a small complete loop, not all of M5:

1. Author supplies a messy premise, one secret, an uncertain relationship, and two possible endings.
2. Storymatic develops a provisional structure and asks one consequential question.
3. Author delegates a minor gap and answers the major question.
4. Storymatic revises the relevant plans and writes an early scene in an existing outline slot.
5. Private information shapes behavior without being disclosed prematurely.
6. Author changes the relationship and chooses a different ending.
7. Storymatic shows the effects, preserves compatible prose, and proposes targeted revision.
8. Author adopts the change, closes the app, and returns with all sources, decisions, drafts, and uncertainty intact.

Deliver this loop with minimal breadth as M1–M4 progress. Do not wait for every domain view, every genre, a full-length novel, or a polished replacement editor before demonstrating it.

## 20. Tradeoffs, risks, and decisions to revisit

| Risk or tradeoff | Planned response | Evidence that triggers reconsideration |
| --- | --- | --- |
| Broad product scope delays useful work | Deliver one small complete narrative loop, then expand scale and formats | Milestones produce isolated infrastructure without usable creative outcomes. |
| Structured data imposes formulaic fiction | Optional fields, flexible order, explicit ambiguity, narrative text retained | Authors repeatedly fight prescribed arcs or obligatory resolutions. |
| AI invents too aggressively | Scoped delegation, source labels, consequential-assumption review | High correction burden or loss of distinctive author intent. |
| AI asks too much | Question deduplication, impact priority, example-based discovery | Authors spend sessions answering low-value questions. |
| Spoiler review becomes self-confirming | Separate reader context, repeated fixtures, human review | Tone leaks or obvious secrets pass automated review. |
| Dependency graph misses a literary consequence | Combine links with wider source search and coverage-tracked review | Seeded distant consequences are missed after a change. |
| Complete drafts drift or become repetitive | Scene state, sequence reviews, global passes, voice examples | Late chapters contradict earlier work or require wholesale replacement. |
| Storage design becomes excessive | Prove one coherent publication strategy with fixtures before spreading it | Snapshot/read cost or migration complexity exceeds measured need. |
| Background jobs duplicate effects | Logical IDs, fencing, checkpoints, atomic publication | Crash/retry tests expose duplicate adoption or overwritten edits. |
| AI costs outpace useful value | Measure by accepted/useful work, reserve review budget, cache only valid inputs | Large retry/discard share or unaffordable cost per useful session. |
| Model changes regress quality | Versioned tasks, comparison fixtures, explicit rollout | Previously passing disclosure or instruction cases fail. |
| Legacy state remains inconsistent | Domain-by-domain migration and one authoritative write path | Two screens show incompatible current facts without explanation. |

Product defaults already settled: conversation first; creative initiative with honest gaps; progressive development; revisable decisions; complete drafts as a core goal; controlled disclosure; Draften later.

Engineering defaults proposed here: current stack and local MongoDB; bounded worker steps; immutable revisions plus atomic published pointer; separate active and working manuscripts; scoped alternatives; novel workflow first.

Decisions to validate during implementation: storage publication cost, minimum typed schema, discovery question policy, review depth by task, acceptable latency/cost, hosted worker environment, and the exact Draften integration contract. None require an up-front questionnaire before M0 starts.

## 21. Working and release discipline

- Use [the backlog](STORYMATIC_IMPLEMENTATION_BACKLOG.md) to select the next dependency-ready task and record actual verification.
- Finish behavior end to end: data model, server command, UI, recovery, and relevant tests. A menu or schema alone does not complete a feature.
- Preserve unrelated working-tree changes. Use small reviewable commits and keep the Lovable-connected branch working.
- Never force-push or rewrite published history.
- Run targeted checks first, then required project typecheck/tests/build for code releases. Live evaluations and Mongo integration checks must report whether they actually ran.
- Write a short milestone result with what works, what failed, known limits, measured costs where relevant, and the next dependency.
- Keep this plan current when an author decision changes the product direction. Preserve the earlier decision and rationale in project history.
- Public release, external communications, and deployment are separate actions from implementing a local milestone.

The first engineering work should be M0's baseline/fixtures/restore path, followed immediately by the smallest M1/M2 slice that supports a connected provisional story and one useful discovery exchange. The first literary proof is the eight-step journey in section 19.
