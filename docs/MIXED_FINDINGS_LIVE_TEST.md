# Mixed editorial findings live test

This test used a previously generated synthetic science-fiction book plan. HappyVille was not submitted. The recorded Haiku 5.5 plan, 22-scene draft and final review supplied the first three passes. The review contained 11 findings. The workflow selected one independently identifiable finding for a focused scene patch and deferred ten for the next full review.

The initial live patch returned the correct scene but an empty `voice` field. The system rejected that response and fell back to full correction. After restoring immutable top-level metadata from the reviewed candidate before validation, the same saved live patch passed schema and structural checks. This restoration does not supply or repair missing scene content.

The corrected-path run reused that live Haiku patch, then made live Haiku calls for a full-book review, a full correction and another full-book review. A local replay of those exact responses confirmed that the targeted patch left all untargeted entries byte-for-byte unchanged and that all ten deferred findings were present in the subsequent correction request. The final draft had 23 scenes and eight model-review findings. The review still identified a conflict between the corrected scene and its chapter summary. A valid scoped patch did not by itself resolve the cross-entry literary issue.

The initial fallback run and corrected-path run are distinct stochastic trials. The initial path ended with 15 findings. The counts are not a controlled comparison of model quality or evidence that all original issues were addressed. Reviews and suggested fixes are model judgments that require author scrutiny. Token usage and cost were not measured. The first planning, draft and review passes were recorded responses, so this is a live continuation of a complete-book workflow, not a fully fresh end-to-end generation.

The private `.mixed-eval.local` and `.mixed-verified.local` folders contain responses and reports. `scripts/test-live-mixed.ts` reproduces the workflow using the saved synthetic input, with `--reuse-patch` to replay the first Haiku patch. `scripts/check-mixed-replay.ts` checks that the saved corrected-path responses preserve untouched entries and pass deferred findings into the next correction without further API calls.

Phase One still requires broader live tests, reliable editorial resolution across dependent entries, production deployment and sustained worker supervision. Existing versions and the source-attribution rules have their own limitations described in `MULTIGENRE_GHOSTWRITER_EVALUATION.md`.

## Scene-and-chapter repair

A later targeted-repair run used the same saved synthetic book and findings. Storymatic included the identified scene and its containing unit in the patch. Haiku 5.5 returned both entries, and their revised descriptions agreed on the archive and public wall copy. The first subsequent model review did not repeat the original chapter-versus-scene contradiction, although it raised other issues. This is a model observation, not an independent proof of consistency.

Haiku generated the patch, the first full-book review and a broader correction. Its next review exceeded the output limit. The saved Haiku responses were replayed and the final full-book review ran with Sonnet 5.6. A local replay verified that the patch left all entries outside the selected scene and unit unchanged, and that all ten deferred findings reached the broader correction. The final Sonnet review listed 15 findings. It did not repeat the original contradiction but did flag other concerns involving the final chapter. The result remains a working draft and needs editorial judgment.

The initial plan, draft and review were saved responses, so this is a live continuation through the mixed-findings workflow, not a fully fresh end-to-end generation. Haiku and Sonnet participated in different stages. Costs were not measured. The earlier Haiku fallback run is preserved in `.mixed-fallback.local`; the chapter-and-scene responses are in `.mixed-eval.local` and their Sonnet continuation in `.mixed-chapter-sonnet.local`.

## Multi-scene chapter continuation

A separate test used a saved synthetic cozy-mystery plan with 29 scenes and an injected test finding about the timing of a storm. The chapter contained two scenes. Storymatic's expanded patch scope included the chapter and both scenes; it also included entries implicated by other independently identifiable findings. The batch selected five of eight findings and deferred three.

Haiku 5.5 generated the focused patch. It included both scenes and the chapter, and the edited scene placed the storm at the requested time. Haiku's full-book review exceeded its output limit. The saved patch was replayed, and Sonnet 5.6 performed the full-book review, broader correction and final review. An offline replay confirmed that entries outside the selected scope remained unchanged during the patch and that the three deferred findings reached the subsequent correction. The final Sonnet review listed eight findings. The original timing issue was not repeated, but other findings remained, including one involving a clue in the first scene.

The initial plan, draft and review were saved responses; this was a live continuation, not a fresh full generation. One additional test finding was deliberately inserted for the test. The model reviews are not independent proof of literary quality or semantic consistency. If a chapter's patch scope exceeds 16 entries, Storymatic falls back to a full correction rather than silently excluding sibling scenes.
