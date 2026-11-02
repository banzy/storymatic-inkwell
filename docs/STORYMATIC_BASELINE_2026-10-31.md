# Storymatic baseline — 31 October 2026

This is the T01 starting point for the [implementation backlog](STORYMATIC_IMPLEMENTATION_BACKLOG.md). All browser content below was synthetic and stored in an isolated local MongoDB database. No real manuscript was sent to an AI provider.

## Reproducible checks

- Runtime: Node 22.23.4, npm 10.9.9, MongoDB 8.0.28 (standalone), Vite 8.1.5.
- `npm run typecheck`: passed.
- `npm run build`: passed. It reported existing TanStack `inputValidator()` deprecation warnings and a Vite path-plugin suggestion.
- `STORYMATIC_TEST_MONGODB_URI=mongodb://127.0.0.1:27643 npm test`: 26 passed, 0 failed, 0 skipped against uniquely named test databases. Without this variable, the MongoDB suites skip.
- Focused lint for the changed persistence/evidence code and `git diff --check`: passed.
- Engine state declares `schemaVersion: 1`; scene analysis declares `ANALYSIS_VERSION = 1`. The MongoDB adapter has no separate versioned schema migration or complete project archive yet.

## Browser journey

The app ran at `127.0.0.1:5179` with both AI keys disabled and `MONGODB_DB=storymatic_baseline_20261031` on the isolated local server. In the synthetic **Silver Key Baseline** project:

1. A new project opened in Develop. The author message was saved before the unavailable-AI error, and it remained after reload with **Retry response** available.
2. A deterministic local generator completed that saved turn. The browser showed a proposed open question and a scene draft. **Add to manuscript** created a chapter and scene; the proposed prose opened in the editor.
3. **Keep in book** showed the tentative question in Book. **Undo last book change** removed it from active Book while retaining an **Undone** history entry. The manuscript scene remained.
4. Direct manuscript typing reached **Saved**. A deterministic scene reading displayed a verbatim source passage. Reopening unchanged prose kept the reading current. Changing the supporting sentence made it historical, and the old source remained inspectable. Restoring the exact old words did not revalidate the old reading.

The browser exposed a regression during this check: a redundant save on scene load rotated `content_version`, so an unchanged reading appeared historical. The MongoDB adapter now changes the version only when `plain_text` changes, with an integration regression test. The source inspector also now checks a reading's version, preventing an edit-and-restore from displaying a historical reading as current.

## Limits and next checkpoint

- One live OpenAI request with only the synthetic silver-key sentence and question returned HTTP 401. The configured key was rejected. No live model output or literary quality was verified; do not treat deterministic fixtures as model evaluation.
- The browser journey did not test hosted deployment or Lovable synchronization. This baseline establishes local behavior only.
- The isolated project is a disposable manual fixture, not a complete archive or restore test. T02 should add reusable reference-story fixtures; T03 should prove full project export and restoration before storage migration.
