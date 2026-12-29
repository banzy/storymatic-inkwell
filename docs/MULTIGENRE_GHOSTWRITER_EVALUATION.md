# Synthetic multi-genre evaluation

Two original short premises were run through the complete Storymatic pipeline with the configured `claude-sonnet-5-6` model. They were a cozy mystery with no murder or supernatural events, and science fiction on a generation ship with a deliberately unresolved signal. HappyVille was not used.

Both produced 24-unit story plans and completed an initial editorial review. The cozy draft contained 41 scenes. Its first review listed 11 issues. The science-fiction draft contained 30 scenes. Its first review listed 13 issues, and the second listed eight. Both correction passes produced revised candidates. The evaluation did not complete: Anthropic rejected subsequent requests because the account usage limit was reached. The local `.genre-cozy.local` and `.genre-scifi.local` folders contain private, resumable cached responses and reports. Each folder also contains its synthetic input as `input.txt` for an exact retry.

The reviews raised the same attribution concern in both genres: elements labelled `said` combined a genuine author premise with invented details. Quote matching verifies that the quote occurs; it cannot establish that all details in the element were supplied by the author. The reviewer itself is a model, so these findings need human assessment. The issue is serious enough that users should review origin labels rather than treating them as proof.

The science-fiction review also identified chronology and causality issues after revision. No independent literary or factual evaluation has yet been completed. No conclusion that either full pipeline completed successfully should be drawn from the presence of draft files.

All 58 automated tests, typechecking, lint and production build passed during the run, with an existing separate uncommitted `src/lib/draft/build.server.ts` edit present. The worker now requeues a job if its version remains building after execution, rather than marking it done. Live calls were made through the diagnostic builder, not through the separately supervised worker. Production worker reliability remains a separate concern.
