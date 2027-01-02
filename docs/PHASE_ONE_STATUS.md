# StoryMatic progress and release evidence

This is an assessment of the standalone ghostwriter, not a percentage-complete estimate. The product direction is in [StoryMatic direction](STORYMATIC_DIRECTION.md), and the first-release demonstration is in the [implementation plan](STORYMATIC_IMPLEMENTATION_PLAN.md).

## What exists

StoryMatic can turn author input into a structured story plan through the scene level, retain story and source identifiers, identify author decisions and proposed inventions, review a draft, and show unresolved editorial findings. It supports approved scoped changes, structural edits, persisted draft versions, restoration as a new version, and a background worker with leases, checkpoints and bounded retries. Restoration preserves the source history while excluding later abandoned sources from subsequent builds. Versions without a source manifest can be restored only when their original durable job still contains the exact source snapshot and its sources remain unchanged. The current workflow uses the existing MongoDB-backed application and configured model; it does not depend on connecting Neuroflow or Draften.

The standalone core also has an initial novel-prose workflow: a worker writes one planned scene at a time into a separate working manuscript, retains bounded continuity notes, and can resume after interruption. The author can inspect and export working prose, review model-identified concerns, and explicitly add it as new chapters without replacing existing manuscript pages. This is a first implementation, not evidence of full-book literary quality, complete continuity coverage, or production reliability.

Automated tests cover structural validation, attribution safeguards, revision scope, evidence checks and worker recovery. Live Sonnet 5.6 evaluations have exercised HappyVille as reference material and separate synthetic manuscripts across more than one genre. The model reviews remain editorial judgments. Evidence citations show what text was consulted, not whether an interpretation is correct or whether a draft is artistically successful.

## What remains before calling Phase One finished

- Run the first-release demonstration as a single author-led journey: the author recognizes their story, reviews a consequential change, confirms protected content remains intact, restores an earlier version, and recovers after an interruption. Record what the author needed to correct and how long it took.
- Complete the [author acceptance session](PHASE_ONE_AUTHOR_ACCEPTANCE.md), including verifying backup import and export with the author’s chosen material. Synthetic database checks cannot establish acceptance of an actual author’s work.
- Exercise the Develop and Book journey in the running application, including unresolved findings, source attribution and worker progress, with the current implementation.
- Validate sustained, supervised worker operation and crash/restart behavior in the intended deployment. Local worker and database tests do not establish production reliability or cost and latency at scale.
- Evaluate the new prose workflow with an author and a complete short work; continue improving author-directed prose revision, long-range consistency, and review quality before claiming reliable complete-book drafting. Evaluate fidelity and creative quality with an author and broader manuscript material. Long inputs still need to fit the provider context, and model-generated fixes can introduce new concerns.

The detailed evidence and its limits are in [Phase One operations](PHASE_ONE_OPERATIONS.md) and the [multi-genre evaluation](MULTIGENRE_GHOSTWRITER_EVALUATION.md). Historical plans contain unchecked items and some older status descriptions; they should not be treated as a measured completion percentage.

## Beyond the standalone phase

Neuroflow memory integration, Draften integration and the intended polished author interface remain subsequent work. Their acceptance depends on the standalone ghostwriter and the relevant integration journeys, not on the number of passing tests alone.
