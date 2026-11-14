# Draften core inside Storymatic

Status: plan for later, 14 Nov 2026. Nothing built yet. Draften's repo is never changed by this work.

## The goal

Storymatic contains a reduced core of Draften, so its Manuscript becomes a Draften writing room: the author
opens a chapter, Draften writes it from the scene plan, and the author revises it with Draften's tools, without
leaving Storymatic.

The direction is **from Draften into Storymatic**. We read Draften as it is, take its core out, and insert it
into Storymatic. Draften keeps being developed on its own. When it improves, we take its core again. A basic
core comes first; a more robust core replaces it later, the same way.

## What Draften has today (inspected 14 Nov 2026)

Draften lives at `/Users/vip/dev/QuietWriteAI` (`banzy/calm-canvas`).

|        | Draften                                                              | Storymatic                                                         |
| ------ | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| UI     | React 19, Tiptap 3, TanStack Router, Tailwind 4, Radix, Zustand      | React 19, Tiptap 3 (StarterKit), TanStack Start, Tailwind 4, Radix |
| Server | single-file PHP API, MongoDB                                         | TanStack server functions, MongoDB                                 |
| AI     | through the PHP server (OpenAI, Anthropic or Groq), metered per user | Anthropic SDK, server side                                         |
| Tests  | vitest, PHP tests                                                    | node:test with tsx                                                 |

The parts that can be taken as they are, because they are TypeScript:

| Part                                                     | Draften files                                                                    | Tied to Draften by                              |
| -------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------- |
| Editor model                                             | `src/lib/editor-document.ts`, `src/lib/editor-extensions.ts`                     | `find-replace` types only                       |
| Paragraph actions (rewrite, shorten, expand, correct, …) | `src/lib/ai/prompts.ts` (`buildMessages`), `src/lib/ai/parsers.ts`               | `voice-profiles.ts`                             |
| Voice text                                               | `buildVoiceProfileContext` in `src/lib/voice-profiles.ts`                        | the same file also calls the API (`apiRequest`) |
| Diff and changes                                         | `src/lib/diff.ts`, `src/lib/changes.ts`                                          | `ai-edit.ts`                                    |
| Write from highlights contract                           | `PieceRequest`, `PieceResult`, `PieceBlock` and helpers in `src/lib/ai/piece.ts` | `apiRequest` for its server calls               |

The part that cannot be taken: the writing pipeline behind Write from highlights is PHP
(`server/src/PieceContext.php`, 1,326 lines, and `PieceService.php`, 337 lines). Storymatic needs a TypeScript
version until Draften has one.

Storymatic's Manuscript editor (`src/components/studio/manuscript-editor.tsx`) is a 78-line Tiptap StarterKit
setup, and scenes already store Tiptap JSON (`content`) and `plain_text`, so Draften's editor can replace it
directly, with no iframe.

## Design

### Taking the core out: a manifest and an extract script

- `draften-core.manifest.json` in Storymatic lists the Draften files that make up the core, as the table above.
- `scripts/extract-draften-core.mjs <path to Draften checkout>`:
  - copies the listed files, unchanged, into `src/draften-core/vendor/`;
  - rewrites their `@/lib/...` imports to point inside that folder;
  - redirects the few imports that tie them to Draften's server (`@/lib/api/client`, the API half of
    `voice-profiles`) to Storymatic shims;
  - writes `SOURCE.json` with the Draften commit, the date and each file's hash;
  - fails, listing them, if a copied file imports something that is neither in the manifest nor shimmed. That is
    how we notice that Draften's core has grown new dependencies.
- Re-running the script is the synchronization. No one edits `vendor/` by hand; a test checks the hashes against
  `SOURCE.json`.

### Fitting it into Storymatic: adapters around the vendor copy

`src/draften-core/` has two parts:

- `vendor/`: Draften's code, exactly as extracted.
- `adapters/`, Storymatic's own code:
  - `shims/`: the replacements for Draften's server ties, for example an `apiRequest` that throws if called, and
    a voice loader that reads a voice from the Storymatic project instead of Draften's API.
  - `chat.ts`: one `chat(messages, options)` function that sends Draften's prompts through Storymatic's Anthropic
    provider, server side.
  - `write-piece.ts`: the basic scene writer (below).
  - `index.ts`: the only thing the rest of Storymatic imports. A test enforces it.

The contract the rest of Storymatic relies on is Draften's own: `PieceRequest` in, `PieceResult` out, Tiptap JSON
for the editor, and `buildMessages` for paragraph actions. Because those types come from Draften, a later
extraction brings any change to them, and the compiler shows what must adapt.

### The basic scene writer

Until Draften has a TypeScript pipeline, `adapters/write-piece.ts` implements `PieceRequest` → `PieceResult` in
Storymatic:

- one call for a piece up to about 700 words; a short outline and then one call per section for longer ones;
- the same rules as Draften's `PieceContext`: beats are the writer's facts, the latitude limits what may be
  invented, and voice, instructions and examples go in the system message as material, not as orders;
- the cheap checks: word count, highlights not clearly covered, repeats.

It is a stand-in. When Draften has its pipeline in TypeScript, the manifest takes it and this file is deleted.

## Phases

### Phase 1: extract the basic core

- Write the manifest, the extract script, the shims and the hash test.
- Run it against Draften's current commit.
- Done when `src/draften-core/` compiles in Storymatic, the copied files are byte-for-byte Draften's, and
  Draften's own tests for those files, run in Storymatic, pass.

### Phase 2: the editor and paragraph tools in Manuscript

- Replace the StarterKit editor with the core editor. Normalize existing scene JSON on load (Draften's model is
  smaller: paragraphs, headings 1–3, bold, italic, bullet lists) and keep `plain_text` in step.
- Add the paragraph actions (rewrite, shorten, expand, correct, …) through `chat.ts`.
- Done when existing scenes open unchanged in meaning and the actions work on a selected paragraph.

### Phase 3: write a chapter from the plan

- `toPieceRequest(draft, unit, format)` in `src/lib/draft/`, next to `brief.ts`:
  - one beat per scene (at most 12);
  - direction from the unit's place in the story;
  - instructions from who knows what, the secrets to protect, the people and the plots in play (at most
    8,000 characters);
  - length from the format, latitude `small_scenes`;
  - the end of the previous chapter from Manuscript as `previous`.
- A server function runs `writePiece` and returns the result for preview, with the notes Draften shows
  (highlights not covered, what was invented). Nothing goes into Manuscript without the author's click.
- Prose saved in Manuscript is already read by "Learn from the written pages", so the loop back to the story plan
  needs no change.
- Done when a chapter goes from Book's plan to written, revised prose in Manuscript, and "Learn from the written
  pages" picks it up.

### Phase 4: take the robust core

- When Draften has more of its core in TypeScript (its pipeline, voice creation, redo with a note), add those
  files to the manifest and re-run the extraction.
- Delete each Storymatic stand-in the new core replaces, starting with `write-piece.ts`.
- Done when Storymatic runs Draften's own writing pipeline.

## How to re-sync

1. Pull Draften.
2. Run `node scripts/extract-draften-core.mjs /Users/vip/dev/QuietWriteAI`.
3. If it reports new imports, add them to the manifest or write a shim.
4. Typecheck and test. Fix only `adapters/`, never `vendor/`.
5. Commit with the Draften commit in the message.

## Decisions to make

- **Voice.** Draften keeps voice profiles in its own database. To start: no voice, or a voice profile pasted into
  the Storymatic project.
- **AI cost.** Storymatic pays for its own calls. Show an estimate before writing a chapter, as Draften does.
- **Model.** Storymatic's `.env` uses Haiku. Prose may need a stronger model; decide from the first real runs.
- **Tests.** Draften uses vitest and Storymatic node:test. Either run the copied tests with vitest in Storymatic,
  or leave them out and test through the adapters.

## Risks

- **Draften refactors break the extraction.** The script fails loudly with the new imports; the fix is in the
  manifest or the shims.
- **The stand-in writer drifts from Draften's PHP pipeline** until Phase 4. Keep its rules close to
  `PieceContext` and keep it small.
- **Editor model mismatch.** Existing scenes may use nodes Draften drops (blockquotes, ordered lists, strike).
  Check the real data before switching editors, and keep the original JSON in a revision.
- **Lovable.** Storymatic syncs to Lovable: small working commits, no force-push, no history rewrites.
- **Scope.** Storymatic still builds no prose tools of its own. Everything prose-level comes from Draften's core.
