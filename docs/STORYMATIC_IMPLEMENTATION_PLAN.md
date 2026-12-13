# Storymatic implementation plan

13 December 2026 · Proposed work in execution order · [Product direction](STORYMATIC_DIRECTION.md)

**First release goal — the author recognizes their story in version one and trusts what survives into version two.** Use one short novel to prove this. Keep the existing novel, film and series choices available throughout.

## The demonstration that decides the first release

1. Give Develop ten minutes of unstructured explanation. Open Book and read a complete plan through the ending. Inspect one author quote and one invention.
2. Keep an invented subplot. Tell Storymatic that a character concealed a warning for a different reason. Review which scenes need to change and why.
3. Approve. Compare the versions. The motive and its consequences change. The protected subplot and unrelated scenes stay identical. An early act of kindness still feels sincere and the audience learns the secret at the intended moment.
4. Restore the first version, reopen the project and verify both versions remain accessible. Repeat the change with an interrupted build and recover without duplicating the decision.

Use [The Flood Ledger](../tests/fixtures/storymatic/README.md) for repeatable checks. Keep its answer key out of model requests. Run a separate author session with a story they know well. Ask where the draft first stopped feeling like theirs and record the time spent correcting it. A passing schema cannot answer that question.

## 1. Establish a trustworthy first draft

Start here. Each checkbox is a reviewable change. Work in the existing [draft module](../src/lib/draft/) and [Develop and Book UI](../src/components/studio/story-draft.tsx).

- [ ] **1A · Capture a baseline.** Add a repeatable script using a disposable MongoDB project, the fixture's opening and a later correction. Save the input references, model, timing, draft versions and diff privately. Keep live provider calls opt-in. Use a deterministic generator for routine tests. Record creative failures before changing prompts.
- [ ] **1B · Enforce completeness.** In `model.ts` and `build.server.ts`, validate the raw response before conversion can hide missing sections. Require one substantive premise, working ending and main plot, a central character, ordered units with scenes and unambiguous links. Check viewpoint and knowledge notes. Accept explicitly open alternatives alongside a working ending. Reject empty, duplicate or orphaned content with a useful retry message. Keep the last complete version visible.
- [ ] **1C · Make attribution inspectable.** Preserve input verbatim through the UI and `draft.functions.ts`. Attach each “said” claim to a source entry and exact text span. Render the original excerpt. Separate invented elaborations from the quoted claim. Downgrade unsupported attribution and retain provenance for alternative endings. Test punctuation, repeated phrases and cross-entry matches.
- [ ] **1D · Read with the author.** In Book, show the major inventions and unresolved structural choices first. Let the author add a correction in Develop without reviewing every element. Repeat the baseline and the author session. If the story feels generic, examine lost details and invented assumptions before adding features.

**Advance when** incomplete responses cannot become current, every displayed quote resolves to its exact source, and the author can recognize the central conflict, characters and ending or identify an explicit working guess.

## 2. Protect history before changing the model

- [ ] Make applying a proposal retryable in `store.server.ts` and `build.server.ts`. Bind the attempt to the proposal, selected impacts and base version. Mark it applied only after the new version is saved. Reconcile interrupted attempts and reject late results. Test failure before generation, after saving and during retry.
- [ ] Restore an earlier snapshot as a new version with its active decisions. Retain the full source history and prevent later abandoned decisions from silently returning on the next build. Leave manuscript prose untouched.
- [ ] Fix both exports. Include talk, decisions, proposals and draft versions alongside engine data. Fetch every manuscript scene, including unopened ones. Test a round trip into a separate project before changing stored records.

**Advance when** the interruption and restoration steps in the demonstration pass against MongoDB and an exported project reopens with matching text, history and active decisions.

## 3. Give story elements identity and creative authority

- [ ] Add a versioned reader for old snapshots. Assign persistent IDs to characters, relationships, threads, secrets, units and scenes. Store references by ID. Start with links needed for the demonstration. Keep prior snapshots immutable and flag ambiguous legacy matches.
- [ ] Separate origin (said, deduced, invented) from permission to change. Let authors protect or release an element. Preserve explicit decisions until superseded. Record intentions such as “the reader should trust her here” with their scope and source.
- [ ] Update `diff.ts`, `change.ts` and `brief.ts` to follow IDs across renames and moves. Keep labels readable in Book.

**Advance when** two scenes with the same title remain distinct, a rename preserves relationships, and protecting an invention leaves its origin intact.

## 4. Revise only what the decision affects

- [ ] Use links and model analysis to propose affected IDs and explain each consequence. Track story truth, character belief, audience knowledge and intended impression at the relevant scenes.
- [ ] Generate edits for approved targets. Merge them into a copy of the base snapshot on the server. Validate references, protected decisions and reveal order before saving. If another element must change, return it for review. Reject stale approvals.
- [ ] Apply the same preservation rules to ordinary follow-up input. Keep small corrections quick. Route structural conflicts through the existing impact review. Show actual before-and-after changes in Book.

**First release check** — run the full demonstration. Compare untouched records exactly, including their origins. Have a reader who has not seen private notes describe what the early scene implies. Investigate any unintended hint even if every automated check passes.

## 5. Scale memory and learn from pages

- [ ] Connect `memory.ts` to impact analysis first, then learning and repeat builds. Include active decisions, a compact story overview and full detail around affected scenes. Report coverage and omissions. For long initial input, process all parts and reconcile decisions before planning the whole story.
- [ ] Link each learned suggestion to manuscript scene IDs, content versions and supporting passages. Recheck them at approval. Ask about ambiguous divergence. Apply only selected deductions through the same revision path.
- [ ] Test the long fixture, a late correction, a changed source passage and a secret known by someone absent from the scene. Compare fidelity, latency and usage with the baseline.

**Advance when** a late correction persists across sessions, stale evidence cannot change the plan and an approved discovery updates the relevant character without rewriting unrelated material.

## 6. Complete one chapter with Draften

Follow the [Draften core plan](DRAFTEN_CORE_PLAN.md). Keep Draften's repository unchanged. Retain Markdown briefs until the embedded workflow passes. Preserve original editor content before converting any scene.

**Advance when** a chapter goes from Book to a Draften preview in Manuscript, the author accepts and edits it, and an approved discovery returns to Book with its evidence. Rejecting a preview must preserve existing prose.

## 7. Expand after the novel demonstration

Test a film and a short season from the same underlying story. Keep common decisions and give each adaptation its own structure and reveal order. Check that the film communicates visually and each episode has a dramatic question. Test native voice capture earlier if transcription is the main obstacle in author sessions.

## Engineering checks throughout

Keep Develop and Book on the existing project route and Manuscript in the shared shell. Leave legacy Story Space separate. Extend the existing MongoDB collections and immutable versions incrementally. A separate graph database or Neuroflow integration can wait until retrieval tests demonstrate a need.

For code changes, run targeted tests and `npm run typecheck`. Run the full suite with `STORYMATIC_TEST_MONGODB_URI` pointing to an isolated local instance for persistence changes. Run `npm run build` and exercise the affected browser journey before each milestone. Report skipped checks separately. Follow the fixture's repeated-run protocol for live quality claims.
