# Storymatic implementation backlog

> **Superseded direction (11 Nov 2026):** the current product direction is [draft first, refine in harmonics](STORYMATIC_DIRECTION.md). This document remains a reference for ideas that still apply.

Date: 16 October 2026  
Status: T01 local baseline and T02 reference fixtures recorded 31 October 2026; remaining tasks planned.
Product and architecture contract: [Master plan](STORYMATIC_MASTER_PLAN.md).

This backlog is ordered by prerequisites. Each task should produce a reviewable behavior or foundation with a clear verification result. Suggested file locations are responsibility boundaries; use an existing module when it already fits. Do not create empty abstractions or move unrelated code merely to match a directory diagram.

The manuscript-evidence work is committed in the starting revision. The [31 October baseline](STORYMATIC_BASELINE_2026-10-31.md) records actual checks and a local bug fix. The legacy roadmap and current source describe useful starting points, not proof that later tasks are complete.

## Execution rules

1. Select a dependency-ready task; confirm current code before estimating its size.
2. State its observable outcome and required changes across model, command, UI, and tests.
3. Implement the smallest complete slice, preserving existing behavior and data.
4. Run deterministic checks relevant to the risk. Run Mongo integration tests when persistence changes, against isolated test databases.
5. Run live model evaluations when the claim concerns model behavior; keep credentials, cost, and fixture sources explicit.
6. Record actual results and limits. A skipped integration test is not a pass. A mock test is not a literary evaluation.
7. Demonstrate the behavior in the author journey before marking the task complete.

No task grants authority to publish, send messages, or deploy externally. The current work request is to prepare this plan.

## M0 — baseline and reference cases

### T01 — Record and verify the starting point

Dependencies: none

Status: Local baseline complete; live model and hosted deployment remain unverified as recorded in the baseline report.

- Inspect current diffs and classify existing work; preserve unrelated changes.
- Run current typecheck, deterministic tests, production build, and isolated Mongo integration tests when the local test database is available.
- Exercise conversation, proposal adoption/undo, scene adoption, direct edit, source inspection, and recovery in the browser.
- Record actual failures, local runtime requirements, schema versions, and any deployment mismatch.
- Primary locations: existing `tests/`, engine/evidence modules, manuscript route, operational docs.
- Done when: another development session can reproduce the baseline, and existing limitations are distinguished from regressions introduced later.

### T02 — Build the reference story and evaluation fixtures

Dependencies: T01

Status: Synthetic inputs, separated expectations and evaluation methods prepared in `tests/fixtures/storymatic/`; model and human runs remain future evaluation work.

- Create synthetic raw input with one secret, false belief, genuine kindness before betrayal, competing endings, subplot, and intentional ambiguity.
- Define expected author intentions, allowed inventions, required source passages, scene order, and prohibited disclosures.
- Add variants for sparse input, a long explanation, aliases, moved scenes, changed motives, and a new ending.
- Preserve evaluation input separately from hidden reference expectations so a blind reader task cannot see the answer key.
- Suggested locations: `tests/fixtures/storymatic/`, `scripts/evaluate-storymatic.ts`, evaluation documentation.
- Done when: E01–E16 in the master plan each have an input, expected observable behavior, and deterministic or human/model evaluation method.

### T03 — Implement a complete archive and prove restoration

Dependencies: T01

- Inventory every project-owned collection and artifact before defining the archive format.
- Export schema version, IDs, sources, engine state, scenes, revisions, evidence, and linked records; add future domains as migrations introduce them.
- Restore to a separate project/database with explicit handling of IDs and project membership.
- Check counts, source links, revision content, and unsupported schema versions; fail clearly on partial archives.
- Primary locations: manuscript/engine export paths, new archive server module, integration tests.
- Done when: the reference project survives export/restore with its creative and evidential history. This is required before destructive schema migration.

## M1 — connected state and durable work

### T04 — Introduce the minimum typed narrative model

Dependencies: T02

- Define stable identities, typed records, version references, variant identity, and same-project relationships.
- First kinds: brief, character, relationship, event, scene plan, decision, question, and disclosure constraint.
- Keep origin, commitment, basis, applicability, validity, and source references distinct.
- Support unknown/intentional-open fields; retain legacy title/body information.
- Primary locations: `src/lib/engine/model.ts`, a focused `src/lib/narrative/` module, schema tests.
- Done when: the fixture can distinguish author intention, a lie, a false belief, a model interpretation, and a quoted manuscript action without overloading one truth field.

### T05 — Define versioned structure and narrative positions

Dependencies: T04

- Model stable scene/event IDs, ordered containers, partial/relative event chronology, and versioned presentation order.
- Preserve `/book/$projectId` and `/p/$projectId` routing and existing scene links.
- Add validation for missing parents, cycles where invalid, and same-project membership.
- Primary locations: narrative model, existing `moveNode`/`placeScene` paths in `manuscript.functions.ts`.
- Done when: moving a flashback changes presentation order without rewriting event chronology or breaking source references.

### T06 — Prove coherent state publication

Dependencies: T03, T04, T05

- Prototype staged immutable revisions, bounded manifest chunks, and a root compare-and-swap pointer on standalone MongoDB.
- Define canonical reads, operation IDs, conflicts, historical membership, and recovery after a successful pointer update but failed response.
- Include scene-head membership in the design before claiming atomic grouped prose adoption.
- Measure read/write cost with a realistic large fixture. Compare a simpler transactional alternative only with its explicit deployment prerequisite.
- Primary locations: `src/lib/engine/store.server.ts`, new repository implementation, storage design note.
- Done when: injected crashes at every publication boundary expose either the old or complete new state; no reader sees a partial group; manifests remain below their size bounds.

### T07 — Migrate growing state and preserve compatibility

Dependencies: T06

- Split turns, draft payloads, object revisions, and history from the current aggregate.
- Provide a composed/versioned engine view plus paginated conversation queries; avoid returning the entire project on every request.
- Add an idempotent migration with dry-run report, per-project switch, and conservative legacy provenance.
- Check saved draft/adoption recovery during migration. Do not migrate an actively writing project without a defined boundary.
- Migrate canonical scene-head reads/writes before grouped prose operations claim atomic publication; keep any legacy projections explicitly secondary.
- Primary locations: engine store/server functions, Develop queries, migration scripts, archive schema.
- Done when: a migrated project retains source links and works through existing routes; failed migration is recoverable; the 8 MiB root constraint no longer limits accumulated conversation/prose.

### T08 — Add the durable job runner

Dependencies: T06

- Implement job/step schemas, unique logical IDs, lease claiming, fencing, checkpoints, bounded retries, cancellation, and status queries.
- Start with one worker process using MongoDB; document local start/restart behavior.
- Persist model outputs before dependent steps; distinguish staged outputs from active story changes.
- Suggested locations: `src/lib/jobs/`, a worker entry under `scripts/`, server status functions.
- Done when: an interrupted fixture job resumes without duplicate adoption, and a late expired attempt cannot replace the active attempt's output.

### T09 — Centralize validated project commands

Dependencies: T07, T08

- Carry project ID, operation ID, expected versions, and explicit operation scope through mutation boundaries.
- Validate every referenced entity and variant; validate dependency groups for selective operations.
- Preserve current review/adoption APIs through adapters while introducing new commands.
- Primary locations: engine/manuscript server functions, repository and command modules.
- Done when: repeated identical requests are idempotent; reused IDs with different payloads fail; stale or cross-project operations leave state intact.

## M2 — discovery and progressive development

### T10 — Preserve and understand long author input

Dependencies: T07, T08

- Store full original material before processing; chunk with stable source offsets/IDs.
- Extract candidate intentions and unresolved choices in batches; reconcile the whole source with coverage tracking.
- Preserve contradictions and original wording instead of silently selecting one interpretation.
- Avoid merely raising the current 30,000-character request limit without request-size/runtime controls.
- Done when: relevant details at the beginning, middle, and end of the long-input fixture remain retrievable with sources, and interrupted ingestion resumes.

### T11 — Resolve identities and aliases conservatively

Dependencies: T04, T10

- Resolve names and pronouns against existing identities with evidence; represent unresolved references.
- Support aliases without collapsing two similarly named characters.
- Propose merge/split operations with mappings and consequences; leave broad prose replacement to later revision commands.
- Done when: the identity fixture retains distinct people and supports a reversible correction to an incorrect mapping.

### T12 — Implement the discovery question lifecycle

Dependencies: T09, T10, T11

- Create/resolve/defer/delegate/reopen questions with affected objects and previous-answer sources.
- Rank by structural consequence and immediate relevance; start with a transparent rule policy.
- Ask one to three useful questions by default, support alternatives/examples, and recognize intentional ambiguity.
- Primary locations: discovery module, Develop response schema/UI, relevant Book detail views.
- Done when: a supplied answer is not asked again, a deferred choice stays deferred, and unrelated work continues while a consequential choice is open.

### T13 — Implement scoped creative delegation

Dependencies: T09, T12

- Store project and request-level invention permissions with precedence and source.
- Distinguish exploration, explicit planning instruction, prose request, and approval scope.
- Introduce direct versioned planning changes for clear author instructions only after the intent cases pass; retain grouped review for ambiguous proposals.
- Done when: “what if” stays exploratory, “I decided” changes the intended plan, and “invent the setting but preserve the characters” is honored in the fixture.

### T14 — Develop a connected provisional whole

Dependencies: T11, T12, T13

- Generate foundation, relationships, events, scene structure, plot/subplot movements, themes, world requirements, and unresolved choices in bounded connected batches.
- Expand domain schemas only as necessary for the behavior; avoid one opaque card per category as the final model.
- Check causal prerequisites, orphaned threads, transitions, and deliberate openness.
- Done when: the author can recognize a substantial working story from raw input, refine a major choice, and see related planning update with sources and undo.

### T15 — Present current understanding and return briefs

Dependencies: T14

- Evolve Book views around the shared model; show depth and uncertainty without completeness scores.
- Create a concise sourced return brief and next useful action.
- Paginate long conversations and link large artifacts from chat rather than repeating them in full.
- Primary locations: Develop route, `book-memory.tsx`, shared shell, story view adapters.
- Done when: closing/reopening the reference project recovers the current direction and unresolved choices without bringing back a discarded ending.

## M3 — controlled scene and sequence writing

### T16 — Implement character knowledge and reveal conditions

Dependencies: T05, T14

- Model knowledge/belief/suspicion/misunderstanding with holder, source, event boundaries, and validity.
- Add narrator policy and audience exposure distinct from likely audience inference.
- Support milestone-based disclosure conditions and invalidation on order changes.
- Done when: a flashback, false belief, unreliable narrator, and planned reveal produce different correct knowledge contexts.

### T17 — Compile scoped writing contexts

Dependencies: T16

- Assemble pinned scene briefs: purpose, viewpoint, causal requirements, starting/ending state, voice, relevant prior content, and permitted disclosure.
- Separate planner, writer, and blind-reader inputs; prevent hidden future information leaking through summaries or metadata.
- Record required/selected/omitted coverage and version dependencies.
- Done when: context inspection proves an early-scene reader task cannot access the ending or secret annotations, while the writer has necessary behavioral guidance.

### T18 — Generate and revise scenes against a brief

Dependencies: T08, T17

- Produce substantive scenes and short sequences; distinguish faithful editing from delegated creative drafting.
- Use adopted voice examples and character speech direction; track meaningful inventions.
- Keep revisions tied to source selection/scene versions and preserve formatting boundaries when applying text.
- Done when: the four-to-six-scene fixture maintains purpose, character differences, and continuity under human review; stale drafts remain recoverable but cannot apply over newer work.

### T19 — Review disclosure and literary constraints

Dependencies: T18

- Add deterministic validity checks, secret-aware review, and separate blind-reader assessment for high-risk scenes.
- Detect explicit leaks, premature thought access, ominous narration, suspicious emphasis, and clumsy overcorrection.
- Bound repair attempts; retain results and unresolved concerns with locations.
- Done when: E04–E06 pass repeat evaluation with reported sample size and human review. Never label an unreviewed output as passed.

### T20 — Place drafts into the planned manuscript

Dependencies: T09, T19

- Replace mandatory new-chapter adoption with explicit existing/new scene slots and stable IDs.
- Validate target structure, source brief, content versions, and adoption idempotency.
- Preserve prior manuscript revision and provide a reversible grouped outcome.
- Done when: adopting/retrying into an existing chapter creates exactly the intended scene once and preserves its evidence/plan links.

## M4 — changes, alternatives, and evolving understanding

### T21 — Schedule evidence analysis after saved changes

Dependencies: T08, T09, T20

- Extend existing `src/lib/evidence/` snapshot and quote-validation code.
- Immediately exclude stale readings; deduplicate delayed analysis by exact source revision.
- Handle manual edits, deletion, restoration, and repeated edits while analysis is in progress.
- Done when: late/failed reads never overwrite a current reading, and original source snapshots remain inspectable.

### T22 — Reconcile evidence with the intended story

Dependencies: T16, T21

- Detect plan not yet expressed, contradiction, new interpretation, and unsupported extraction.
- Keep quote existence distinct from interpretive correctness; support author correction/rejection.
- Invalidate order- and meaning-dependent views even when the quoted sentence remains unchanged.
- Done when: the UI can explain a mismatch and offer updating the plan or revising the scene as distinct choices.

### T23 — Analyze consequences of a direction change

Dependencies: T14, T16, T22

- Combine explicit dependency traversal with wider source search.
- Classify retain/reinterpret/update-plan/revise-prose/new-question/uncertain effects.
- Support changes to motive, ending, identity, scene order, subplot, and chronology.
- Done when: seeded direct and distant effects are found or coverage limits are shown, and compatible prose is preserved in the sister-protecting-Roger case.

### T24 — Explore and promote bounded alternatives

Dependencies: T23

- Store candidate overlays against a known base revision and isolate their retrieval.
- Show consequential differences; allow adoption of coherent subsets.
- Detect changes made to the active work since the alternative was created.
- Done when: a rejected ending never enters active writing context and promotion into a changed project exposes conflicts rather than silently overwriting newer decisions.

### T25 — Apply grouped changes and reverse them safely

Dependencies: T09, T23, T24

- Apply authorized change sets with complete reference/dependency validation.
- Support immediate undo and an impact-aware reverse operation for older changes.
- Preserve successive author work; use fresh revisions even when restoring earlier content.
- Done when: crash/retry/undo cases produce coherent state and a historical reversal does not erase independent later edits.

### T26 — Revise affected manuscript regions

Dependencies: T19, T20, T25

- Generate scoped revisions for authorized affected scenes or chapters.
- Check every source scene version before adoption; preserve hand edits and unresolved conflicts.
- Re-run knowledge/disclosure checks where the change alters them.
- Done when: changing a motive and ending yields useful targeted revisions, an interpretable difference view, and a recoverable adopted result.

### T27 — Migrate older analysis views domain by domain

Dependencies: T22, T25

- Map each legacy Story Space domain to shared records/evidence without fabricating provenance.
- Compare old/new behavior on fixture projects; switch a view only after its shared path works.
- Remove duplicate writers/analyses for the migrated domain; retain clear legacy status for the remainder.
- Done when: the migrated views agree about current information and source validity, while unmigrated views remain explicitly secondary.

## M5 — whole manuscripts and scale

### T28 — Build measured full-work retrieval

Dependencies: T07, T17, T22

- Add identity-aware search, summaries with source revisions, dependency lookup, and token budgets.
- Enforce project/variant/version/knowledge filters; separate exact-source lookup from broad interpretation.
- Evaluate semantic retrieval against lexical/linked baselines before adding it.
- Done when: E09's required late-book and long-conversation evidence is recovered with sources, and full-work claims use coverage-tracked scanning.

### T29 — Orchestrate a complete working manuscript

Dependencies: T08, T14, T19, T20, T26, T28, T32

- Plan the requested units, schedule generation by dependency, and maintain isolated working-version state between scenes.
- Save every completed unit and update the run manifest; expose blocked/omitted units.
- Support complete batch adoption after validation, plus coherent partial adoption.
- Done when: the complete short-work fixture is produced, paused, resumed, reviewed, and adopted without missing units or contaminating active state prematurely.

### T30 — Review sequences and the completed work

Dependencies: T29

- Review transitions, causal movement, repetition, pacing, voice drift, setup/payoff, and unresolved promises.
- Separate intentional openness from accidental omission; offer concrete scene-level fixes.
- Track scope and sources so “whole work reviewed” has a verifiable meaning.
- Done when: seeded cross-chapter defects are found and author review finds the proposed repairs useful without flattening distinctive choices.

### T31 — Handle redirection during long runs

Dependencies: T29

- Accept new author messages and direct edits while a job is active.
- Cancel/replan affected steps using current attempts and read dependencies; preserve independently valid completed work.
- Expose resumed scope and remaining work; never silently switch the author's direction midway through an untracked result.
- Done when: E12 passes for both planning and manuscript edits, including a change during a provider call and during adoption.

### T32 — Add usage measurement and bounded budgets

Dependencies: T08

- Record real provider usage per stage and retries; distinguish measured from estimated costs.
- Add run/project limits, review reserve, progress preservation on exhaustion, and user-readable scope/cost estimates.
- Confirm current provider pricing only when implementing the estimator.
- Done when: a deliberately exhausted budget saves completed work and stops additional calls; cancellation and retries are accounted for honestly.

### T33 — Evaluate a complete novel workflow

Dependencies: T29, T30, T31, T32

- Run operational tests on a large synthetic/imported manuscript, then evaluate actual sustained generation separately.
- Measure retrieval coverage, recovery, latency, total usage, discarded work, repeated explanations, and manual repair burden.
- Conduct author sessions across days with a complete real project when authorized.
- Done when: M5's exit evidence exists; document failures and bounded claims rather than treating successful generation of many words as a quality pass.

## M6 — film and television

### T34 — Implement screenplay behavior

Dependencies: T16, T26, T29

- Add typed action/dialogue/scene-heading content, appropriate scene briefs, sequences, and export support.
- Keep internal motives distinct from visible/audible expression; preserve implied meaning through action and dialogue.
- Use an adaptation variant/project relationship to preserve the source work.
- Done when: a short screenplay fixture reads and exports correctly and a screenwriter reviews its dramatic coherence.

### T35 — Implement episodic development

Dependencies: T34

- Add episode/season containers, episode movement, season-spanning arcs, and cross-episode knowledge/reveals.
- Track recurring world/character information without treating all future episodes as already exposed to the audience.
- Support a provisional season structure and full episode drafting with the same resumable engine.
- Done when: changing an episode reveal identifies later consequences and preserves a coherent season-level working version.

## M7 — operational readiness and editor boundary

### T36 — Establish hosted account isolation

Dependencies: T09

- Replace fixed `local` ownership in every relevant read/write/job/export path before hosted multi-user use.
- Derive user identity server-side, enforce project membership, and reject cross-project IDs and variant/source references.
- Keep explicit local-only operation supported if it remains a desired mode.
- Done when: isolation tests cover normal commands, retries, background workers, exports, source inspection, and indirect linked IDs.

### T37 — Harden recovery, privacy, and author-facing operations

Dependencies: T03, T31, T32, T36

- Verify backup/restore, full archive compatibility, project deletion retention rules, worker monitoring, and error recovery.
- Document provider data flow and retention settings accurately for the deployed configuration.
- Limit content in telemetry; give actionable interruption and quota messages.
- Done when: a release candidate passes restore and failure drills and the user can retrieve their work independently of generation availability.

### T38 — Verify accessibility and sustained use

Dependencies: T15, T20, T26, T29

- Test keyboard author journeys, focus restoration, readable long drafts, status announcements, reduced motion, and narrow-screen input.
- Test large histories without UI stalls or gigantic query responses.
- Reduce unnecessary questions/notifications based on actual author sessions.
- Done when: the representative journey is usable without a pointer and across multiple writing sessions, with remaining limits recorded.

### T39 — Specify and prove the Draften adapter

Dependencies: T09, T20

- Inspect Draften when its separate implementation is available; document content-schema compatibility rather than assuming it.
- Prototype open/save/select/focus/preview/apply against one scene using Storymatic identity, revisions, and evidence hooks.
- Test rich-text round trips and unsupported structures; preserve original content on conversion failure.
- Done when: Draften can replace the editing surface for one scene without becoming a second authority for story state. Full editor migration follows this proof and does not block core milestones.

### T40 — Run the private pilot and define the release claim

Dependencies: T33, T37, T38

- Observe target writers using the full develop/write/change/return journey with their permission.
- Record intent recognition, usefulness, revision burden, question quality, costs, and desire to return.
- Compare against the user's prior workflow and, if explicitly tested, competing products on equivalent tasks.
- Done when: a concise evidence-based capability statement, known limits, release decision, and next priorities exist. Film/TV claims additionally require T34/T35 evidence; Draften claims require T39 and subsequent integration evidence.

## Work order and checkpoints

### Requirement coverage

| Requirement | Primary tasks | Acceptance scenarios or checks |
| --- | --- | --- |
| R01 Raw input first | T10, T14 | E01–E03; full source preserved before generation. |
| R02 Successive approximations | T12, T14, T23 | E01, E07; unequal detail and unresolved areas remain usable. |
| R03 Discovery through conversation/examples | T12, T18 | E01–E03; a diagnostic scene can resolve a question. |
| R04 Creative initiative | T13, T14, T29 | E02/E03; scoped invention and visible consequential assumptions. |
| R05 Selective questions | T12, T15 | E03/E16; no repeated answered/deferred question without a reason. |
| R06 Substantial and complete work | T14, T18, T29, T34, T35 | Complete-unit manifest; human review; E14 for film/TV. |
| R07 Controlled disclosure | T16–T19 | E04–E06; private metadata excluded from blind-reader context. |
| R08 Fundamental revision | T23–T26 | E07/E08; revised identity/motive/order/ending. |
| R09 Consequence management | T22, T23, T26, T31 | E07/E12; preserve compatible work and protect author edits. |
| R10 Sources and uncertainty | T04, T10, T21, T22 | E01/E05/E10; quote presence never proves an interpretation. |
| R11 Direct authorship | T20, T21, T26, T39 | E10/E12; versioned manual edits and safe patch application. |
| R12 Continuity across sessions | T07, T15, T28 | E09/E16; active versus rejected information stays distinct. |
| R13 Reliable long work | T06, T08, T29, T31, T32 | E11–E13; crashes, cancellation, budgets, and recovery. |
| R14 One coherent project | T09, T15, T27 | Shared routes/state; migrated views use one authoritative writer. |
| R15 Replaceable editor | T09, T20, T39 | Rich-text round trip, stable identity, source/version compatibility. |
| R16 Honest evaluation | T02, T19, T33, T40 | Actual repeat-run results and author review; no unrun checks reported as passes. |

### Selecting the next work

Start with T01–T03. Then prove T04–T09 and a thin slice of T10–T15. Deliver the first meaningful scene through T16–T20. Complete the eight-step author demonstration with the smallest useful T21–T26 scope before expanding full-novel generation.

T32 usage instrumentation should begin with T08. T36 is a prerequisite for hosted user testing even if the creative engine is still early. T39 is independently scheduled when Draften is ready. Tasks with no direct dependency may be worked concurrently by available contributors, but this backlog does not require multiple agents or a larger team.

At each milestone record:

- Demonstrated author outcome and fixture/project used.
- Files/data paths changed and migration implications.
- Deterministic, integration, browser, and live-model checks actually run.
- Literary review findings and unresolved failure cases.
- Measured latency/usage/cost where relevant.
- Known limits and the next dependency-ready tasks.

Estimate calendar effort after the first implementation slices. Larger task groups should be split into reviewable changes when their design is understood; avoid speculative dates for an unmeasured narrative engine.
