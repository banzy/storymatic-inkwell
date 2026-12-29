# Standalone ghostwriter operation

Run the web application and `npm run worker` as separate processes with the same `.env`, MongoDB URI and database. The worker uses the configured model. Sonnet 5.6 is the configured default. A job created for another model waits until a matching worker is available. Production deployments should supervise and restart both processes.

Build requests persist a version and then a queued job containing the sources, previous version and approved change. A worker leases the job for 60 seconds and renews every 15 seconds. Expired jobs can be reclaimed. Version writes carry the lease token so an old worker cannot publish after reclamation. Completed model passes can be reused through the existing checkpoint cache. Provider-side work may still be billed twice after a crash. The version insert includes a recovery snapshot. The worker reconstructs a missing queue entry after a short delay, including the approved change, if the web process stops before enqueue. This is not an exactly-once execution guarantee.

Source attribution supports explicit `[author | Name]`, `[editor | Name]` and `[unknown | Name]` turn markers in mixed input. The system preserves offsets and exact text. Only explicitly marked author passages qualify as author evidence. These markers are user declarations, not independently verified speaker identities. Unlabelled content remains unidentified. Historical inputs require classification before their attribution is reliable.

Approved structural revisions request only edited and new entries. Removed entries are omitted and removed by the server. Unchanged entries are retained from the prior version. New units append and new scenes append within their unit. Reordering and arbitrary insertion positions remain unsupported. The merged story must pass structural checks and the approved edit permit before editorial review.

Run `npm test` with `STORYMATIC_TEST_MONGODB_URI` set to an isolated database server for integration tests. Never point tests at a production deployment. HappyVille remains evaluation material, and its suggested scenes are not author-approved canon.

This implementation provides explicit speaker attribution, bounded structural patching and persisted worker execution. Phase One still needs deployment-level crash/restart testing and live Sonnet validation of the new patch protocol. The automated tests do not establish production reliability or literary quality.

A local process-level test kills a worker during a synthetic HTTP request, expires its lease and confirms another process claims the job and records the synthetic provider failure. A live Sonnet 5.6 synthetic test successfully combined a world addition and removal with an updated scene and an added scene, without modifying an unrelated existing entry. These checks do not cover every crash window, production supervision, or complex structural changes.

The worker uses a monotonically increasing claim epoch as well as a lease token. A delayed older claim cannot replace a newer version lease, and only the worker that completes or fails the version can clear its checkpoints. A live Sonnet 5.6 synthetic patch also renamed a character while updating dependent scene references, added and removed world elements, and added a scene. This is one integration scenario, not a guarantee of reliability for all structural edits.
