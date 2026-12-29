# Haiku 5.5 evaluation

These are synthetic test stories. HappyVille was not submitted. Haiku and Sonnet were run on different genres, so the results do not establish which model is the stronger ghostwriter. The prior same-genre Sonnet tests remain separately recorded.

Haiku 5.5 completed a science-fiction plan with 20 units and 22 scenes. Its final model review listed 11 issues. The initial candidate used character names in fields requiring stable IDs and did not pass the schema. A later candidate still lacked a required audience reveal. Storymatic's normalization now resolves only unambiguous exact character-name matches. Other references still require correction.

The initial retry budget counted schema repairs as editorial revisions, allowing a draft to reach its final review without an editorial correction. Structural failures and editorial reviews now have separately counted limits, with an overall cap of five draft attempts. The successful Haiku run used saved prior responses and continued through the revised workflow. The continuation reused the first saved candidate and made four further drafting calls. Review findings are model opinions and still need author judgment.

Haiku's cozy-mystery draft exceeded the provider output limit, leaving a saved planning response but no complete draft. With the user's permission, the existing author-classified Sonnet 5.6 cozy evaluation was resumed from its saved responses. Sonnet completed a 23-unit, 29-scene plan with seven remaining model-review findings. Neither test establishes literary quality or solves the outstanding findings automatically.

The project's `.env` was not changed. The chosen model was overridden for each diagnostic run. Source responses and reports remain in ignored local evaluation folders. Provider-side token usage and cost were not recorded. Automatic model switching inside the application was not implemented; model choice for these evaluations was made explicitly by the operator.
