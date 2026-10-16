# Storymatic manuscript evidence loop

Implemented October 2026 as the first revision-aware manuscript memory slice. It extends the existing React/TanStack/Tiptap and MongoDB app. Develop and Book remain views of the adopted planning aggregate; manuscript readings remain explicitly separate until a later reconciliation design is tested.

## What the writer can do

In Manuscript, write a scene, open **Manuscript insights**, and choose **Read this scene**. Storymatic stores the exact saved scene text before requesting a structured model reading. It keeps only claims whose source quote appears verbatim in that snapshot. The Story and Characters panels show each claim with its passage. Selecting a passage opens the saved source and, when it still matches the current scene, offers to open that passage in the editor. A changed scene makes the earlier reading historical immediately after save. The historical source remains inspectable.

**Ask about scene** and Develop select at most six relevant scene excerpts from the current manuscript. Current scene readings are included with their epistemic labels. Ask verifies every returned citation against the excerpt shown to the model. A manuscript change during answer generation makes the answer retryable rather than publishing an obsolete citation. Develop checks selected manuscript versions before accepting an AI response. Planning remains separate from manuscript evidence.

## Storage and consistency

- `scenes.content_version` is a UUID rotated by the MongoDB adapter whenever stored `plain_text` is updated. It detects a rewrite followed by a restore of identical text.
- `scene_revisions` retains the exact source snapshot for each reading and selected Ask passage. Question snapshots have stable IDs per scene version and are reused. These internal source snapshots are hidden from the author-facing revision list and writing activity count.
- `scene_readings` stores the source version, analysis version, status (`processing`, `complete`, `failed`, `stale`), unverified count and bounded claims. The scene's `evidence_reading_id` points at its last successfully published reading. Publishing uses one conditional MongoDB update that checks the scene text, content version, update time and previous reading pointer. A late or competing reading cannot replace the active one.
- Current retrieval requires both the source version and text to match the live scene. A historical reading can be displayed with its original source but cannot enter current Ask or Develop context. A writer's confirmation records their judgement; it does not change an inferred interpretation into manuscript fact.
- A source has stable project, scene and revision IDs. Server lookups enforce the current local owner and verify that the requested quote appears in the saved snapshot.

No database migration or new index is required for the current local single-writer setup. Older `story_claims` remain visible as legacy insights where they have not been replaced by a versioned scene reading. When a scene is read with the new path, its legacy claims no longer appear beside the new reading. The older Story Space modules are still not synchronized with Book planning.

## Limits and next slice

Analysis is explicitly on demand. Saves invalidate current readings but do not automatically reanalyse or reconcile dependent Story Space views. A reading accepts scenes up to 24,000 characters; longer scenes return a clear error instead of silently clipping the end. Retrieval uses lexical ranking and excerpts up to 4,000 characters, with at most eight relevant readings per scene. It cannot guarantee exhaustive novel-length recall, character knowledge by narrative cutoff, or factual correctness beyond quote provenance. Source matching verifies the quote's presence, not whether the model interpreted it correctly. There is no background analysis worker, semantic index, alias resolution, or cross-book memory in this slice.

The next increment should promote this source lifecycle into the shared narrative model, reconcile dependent views after edits, and add explicit reader/character knowledge cutoffs. It should be evaluated with multi-chapter fixtures before claiming continuity answers.

## Verification

`npm run typecheck`, `npm run build`, and `npm test` cover static checks and deterministic rules. Set `STORYMATIC_TEST_MONGODB_URI` to run the integration suites against a dedicated local MongoDB; they create and drop only uniquely named test databases. `tests/evidence.test.ts` covers exact quote support, retrieval, source snapshots, rewrite invalidation, historic inspection, edit/restore races, competing reads, failed generation, judgement, and project isolation with a deterministic generator.

For a manual browser check, use a disposable project with a synthetic scene. Read it, inspect the source, replace the supporting sentence, and verify that the claim becomes historical and the original source remains readable. Live model extraction still requires an authorized provider connection; the automated tests do not pretend to have called a model.
