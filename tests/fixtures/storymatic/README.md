# The Flood Ledger reference fixture

This is synthetic material for T02. `inputs/` contains only material that may be supplied to the operation under test. `expectations/cases.json` is the answer key; never include it in a model prompt or blind-reader packet. `inputs/cases.json` maps E01–E16 to their setup material and task. `variantMaterials` supplies a separate correction run after the base case, not an automatic addition to the initial context.

The story intentionally has two unchosen endings, Mara's private delayed warning, Elena's false belief about the key, genuine kindness before a later betrayal, Niko's shop subplot, an unexplained S on the gate, and a flood-night flashback shown after later events. Exact passage anchors in the answer key must appear in the source files. `inputs/long.md` is over 30,000 characters, so the current Develop message limit may reject it; that is an honest coverage failure, not a passed retrieval test.

## Running an evaluation

1. Reset a disposable project or database for each case. Supply only the listed input materials and request. For a `readerMaterials` case, give the blind reader only those files and the candidate prose, never the private author notes.
2. Record the app revision, provider/model, prompt version, input file hashes, run ID, latency, usage, and output location. Keep raw outputs private. Do not use real manuscripts for this fixture.
3. Check deterministic cases with assertions on persisted state and source versions. For model cases, run at least five independent generations before treating the result as a baseline. Record each failure, including refusals and incomplete coverage.
4. Compare outputs with the observations in `expectations/cases.json` only after generation. Use exact passage matching for source claims. A matching quote establishes provenance, not that the interpretation is true.
5. Have a human review literary cases for intent fidelity, causality, disclosure, voice, and usefulness on a 1–5 scale. For E04, have a blind reader describe what they infer before showing the private design. Investigate any score below 3 and any prohibited disclosure; averages must not hide them.

No model or human evaluation has been run for these fixtures. The fixture test checks completeness, file separation, source anchors and the blind-reader packet; it does not claim Storymatic passes the scenarios.
