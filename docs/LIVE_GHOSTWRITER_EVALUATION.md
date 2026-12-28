# Live ghostwriter evaluation

The full user-provided HappyVille conversation was tested with the configured Anthropic Sonnet 5.6 model. The private source and model responses stay in `.evaluation-sonnet.local` and are excluded from Git. The evaluation uses a disposable database.

The input is a pasted conversation. It begins with an editorial assessment, contains examples and speculative suggestions, and later includes StoryMatic product discussion. It is not the original complete story interview. A matching quotation proves only that words appeared in the source. It does not prove that the author said, approved or intended them.

The live model returned a structurally valid working draft with 24 units, 46 scenes and 19 characters. It marked two information boundaries as withheld. The final review returned 12 findings, including viewpoint, motivation, missing causal steps and possible incorrect attribution. These are model judgments. They need review and are not independently verified facts. Storymatic displays all of them after its bounded correction passes. The previously displayed error listed only the first three.

The run exercised planning, initial drafting, three editorial reviews and two revisions. Whole-draft revision was slow and required large model responses. Cost and token usage were not recorded. No claim about historical accuracy, literary quality, provider reliability, uninterrupted production or performance across other stories follows from this one test.

The application now keeps a structurally valid draft accessible with outstanding findings. A schema-invalid draft or one failing deterministic structural checks still fails. Review text may include suggested creative fixes. These are advice, not author decisions. The current protection check and quotation match cannot reliably determine the meaning, speaker, approval status or truth of every statement in a pasted transcript. They cannot guarantee that a narrative never leaks a secret.

An interrupted approved change is retained with the failed version, including the selected scope, and can be retried. Completed model responses are cached temporarily for the same project, model and request. A successful build removes the checkpoints. This does not survive beyond their expiration or guarantee that a full-book change will remain selective.

Further validation is needed on genuinely varied stories, longer input and author-led review. Selective structural additions and deletions, durable background execution, reliable attribution in mixed transcripts, source-based historical research and consistent literary quality remain unfinished. This test does not establish that Phase One is complete.
